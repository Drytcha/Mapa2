"""Generate an isolated API Gateway OpenAPI v2 candidate; not deployed.

API keys are PUBLIC client identifiers, not user authentication. Quotas are per
consumer project, not guaranteed global spend caps. CORS and enforcement must
be verified against a private Cloud Run staging backend before any cutover.
"""
import argparse
import json
from urllib.parse import urlsplit

ENDPOINTS = {"health": 1, "positions": 5, "trips": 10, "hours": 10, "stops": 10}


def generate(backend_url, units_per_minute=200):
    parsed = urlsplit(backend_url)
    if (parsed.scheme != "https" or not parsed.hostname or not parsed.hostname.endswith(".run.app")
            or parsed.username or parsed.password or parsed.port or parsed.path not in ("", "/")
            or parsed.query or parsed.fragment):
        raise ValueError("Expected an HTTPS Cloud Run service origin")
    if not isinstance(units_per_minute, int) or isinstance(units_per_minute, bool) or not 1 <= units_per_minute <= 100000:
        raise ValueError("Invalid quota")
    origin = backend_url.rstrip("/")
    paths = {}
    for endpoint, weight in ENDPOINTS.items():
        paths[f"/api/history/{endpoint}"] = {
            "get": {"operationId": f"history_{endpoint}", "security": [{"api_key": []}],
                    "x-google-quota": {"metricCosts": {"history_units": weight}},
                    "responses": {"200": {"description": "History response"}}},
            # Browser CORS preflight has no API key and never reaches a DB read.
            "options": {"operationId": f"preflight_{endpoint}", "security": [],
                        "responses": {"204": {"description": "CORS preflight"}}},
        }
    return {
        "swagger": "2.0", "info": {"title": "Mapa2 isolated gateway test", "version": "1.0.0"},
        "schemes": ["https"], "produces": ["application/json"],
        "x-google-backend": {"address": origin, "jwt_audience": origin,
                             "path_translation": "APPEND_PATH_TO_ADDRESS", "deadline": 60.0},
        "securityDefinitions": {"api_key": {"type": "apiKey", "name": "x-api-key", "in": "header"}},
        "x-google-management": {
            "metrics": [{"name": "history_units", "displayName": "History request units",
                         "valueType": "INT64", "metricKind": "DELTA"}],
            "quota": {"limits": [{"name": "history-units-per-minute", "metric": "history_units",
                                   "unit": "1/min/{project}", "values": {"STANDARD": units_per_minute}}]},
        },
        "paths": paths,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backend_url")
    parser.add_argument("--units-per-minute", type=int, default=200)
    args = parser.parse_args()
    print(json.dumps(generate(args.backend_url, args.units_per_minute), indent=2))

if __name__ == "__main__": main()
