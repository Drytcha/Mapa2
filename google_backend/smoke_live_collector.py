#!/usr/bin/env python3
"""One live collector cycle in a random isolated Firestore prefix; no Scheduler.

Writes real public-feed observations, verifies their presence and duplicate
suppression, and attempts to delete exactly its own test documents on exit.
A failed or interrupted run may leave isolated documents; log the prefix for
manual review. This is not a production collector or a continuous job.
"""
import secrets
import time
from google.cloud import firestore
from collector import document_id, fresh, prepare, write_mutations
from lease import acquire, release
from source import fetch_positions, fetch_trip_ids


def smoke(client, source=fetch_positions, trip_source=fetch_trip_ids):
    prefix = "smoke" + secrets.token_hex(8)
    print(f"Isolated collection prefix: {prefix}", flush=True)
    now = int(time.time() * 1000)
    positions = source()
    if not any(fresh(p, now) for p in positions):
        raise RuntimeError("No fresh non-technical vehicles; cannot verify collector writes")
    mutations = prepare(positions, trip_source(), now)
    if not any(table == "vehicle_position_observations" for table, _, _ in mutations):
        raise RuntimeError("No usable fresh GPS positions; cannot verify collector writes")
    references = {}
    for table, _, row in mutations:
        key = (table, document_id(table, row))
        references[key] = client.collection(f"{prefix}_{table}").document(key[1])
    claim = None
    try:
        claim = acquire(client, prefix)
        if not claim:
            raise RuntimeError("Could not acquire isolated lease")
        written = write_mutations(client, prefix, mutations)
        if written <= 0:
            raise RuntimeError("No mutations were written")
        if any(not ref.get().exists for ref in references.values()):
            raise RuntimeError("At least one expected document is missing")
        if write_mutations(client, prefix, mutations) != 0:
            raise RuntimeError("Retry unexpectedly changed documents")
    finally:
        cleanup_errors = []
        if claim:
            try:
                release(client, *claim)
            except Exception as exc:
                cleanup_errors.append(exc)
        # Only deterministic references from our own randomly named prefix.
        for ref in references.values():
            try:
                ref.delete()
            except Exception as exc:
                cleanup_errors.append(exc)
        if cleanup_errors:
            raise RuntimeError(f"Cleanup failed for {len(cleanup_errors)} items; inspect {prefix}") from cleanup_errors[0]
        print("Isolated test records and lease removed.", flush=True)
    print(f"PASS: live source, lease, {written} writes, read-back and retry", flush=True)


if __name__ == "__main__":
    smoke(firestore.Client())
