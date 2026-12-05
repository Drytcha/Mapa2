"""Opt-in isolated end-to-end Firestore query test. Deletes only synthetic records."""
import argparse
import os
import re
import time
from google.cloud import firestore
from app import create_app
from collector import prepare, document_id


def run(project, prefix):
    if not re.fullmatch(r"smoke[a-z0-9]{8,30}", prefix):
        raise ValueError("Expected unique smoke-prefixed collection name")
    client = firestore.Client(project=project)
    tables = ("vehicle_position_observations", "trip_observations", "hourly_observations",
              "stop_observations", "stop_observation_details", "control")
    for table in tables:
        if next(iter(client.collection(f"{prefix}_{table}").limit(1).stream()), None) is not None:
            raise ValueError(f"Test collection {prefix}_{table} is not empty")
    now = int(time.time() * 1000)
    from collector import date_hour
    day = date_hour(now)[0]
    payload = []
    for n in range(3):
        payload.append({"vehicle": {"id": f"test{n}"}, "routeName": "S1", "brigade": "01",
                        "timestamp": now, "location": [16.27, 50.81], "delay": 60_000,
                        "headsign": "Synthetic test", "upcomingStops": [{"name": "Test stop", "sequence": 1,
                                                                                 "scheduledDeparture": now - 60_000}]})
    mutations = prepare(payload, {}, now)
    references = [client.collection(f"{prefix}_{table}").document(document_id(table, row))
                  for table, _, row in mutations]
    os.environ.update(HISTORY_PREFIX=prefix, COLLECTOR_ENABLED="true", SCHEDULER_AUDIENCE="https://test.invalid",
                      SCHEDULER_SERVICE_ACCOUNT="smoke@example.invalid")
    app = create_app(client=client, clock=lambda: now, source=(lambda: payload, lambda: {}),
        token_verifier=lambda token, audience: {"email": "smoke@example.invalid", "email_verified": True})
    http = app.test_client()
    try:
        response = http.post("/internal/collect", headers={"Authorization": "Bearer synthetic-test-token"})
        if response.status_code != 200 or response.json.get("written") != len(mutations):
            raise RuntimeError(f"Collector test failed: {response.status_code}")
        for vehicle in ("test0", "test1", "test2"):
            response = http.get(f"/api/history/positions?vehicle={vehicle}&date={day}")
            if response.status_code != 200 or len(response.json.get("records", [])) != 1:
                raise RuntimeError(f"Position query failed: {response.status_code}")
        seen, cursor = [], None
        for _ in range(6):
            params = {"days": "1", "limit": "1"}
            if cursor: params["cursor"] = cursor
            response = http.get("/api/history/trips", query_string=params)
            if response.status_code != 200:
                raise RuntimeError(f"Trips query failed: {response.status_code}")
            seen.extend(record["vehicleId"] for record in response.json["records"])
            cursor = response.json.get("nextCursor")
            if not cursor: break
        if len(seen) != 3 or len(set(seen)) != 3:
            raise RuntimeError("Cursor pagination failed")
        for endpoint in ("hours?days=1", "stops?line=S1", "stops?vehicle=test0", "stops?line=S1&vehicle=test0"):
            response = http.get("/api/history/" + endpoint)
            if response.status_code != 200 or not response.json.get("records"):
                raise RuntimeError(f"Query {endpoint} failed: {response.status_code}")
        print("PASS: collection, indexes, pagination and all history query shapes", flush=True)
    finally:
        for reference in references:
            reference.delete()
        print("Synthetic test records removed; test indexes remain.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--prefix", required=True)
    parser.add_argument("--confirm-test-write", action="store_true")
    args = parser.parse_args()
    if not args.confirm_test_write:
        parser.error("Pass --confirm-test-write to create and delete synthetic records")
    run(args.project, args.prefix)

if __name__ == "__main__": main()
