#!/usr/bin/env python3
"""Opt-in Firestore transaction smoke test using a random isolated collection.

Creates and deletes exactly one synthetic document; incurs Firestore operations.
It does not create indexes, deploy services, or touch history collections.
"""
import argparse
import secrets
import sys
from google.cloud import firestore
from collector import document_id, write_mutations


def smoke(project):
    client = firestore.Client(project=project)
    prefix = "smoke" + secrets.token_hex(8)
    print(f"Isolated test collection: {prefix}_vehicle_position_observations", flush=True)
    row = {"vehicle_id": "smoke-test", "observed_ms": 1, "date_id": "2026-01-01",
           "line": "TEST", "latitude": 50.0, "longitude": 16.0, "trip_id": None,
           "brigade": None, "delay_ms": None, "raw_json": "{}"}
    table = "vehicle_position_observations"
    reference = client.collection(f"{prefix}_{table}").document(document_id(table, row))
    try:
        if write_mutations(client, prefix, [(table, "insert_only", row)]) != 1:
            raise RuntimeError("First write failed")
        if write_mutations(client, prefix, [(table, "insert_only", row)]) != 0:
            raise RuntimeError("Duplicate write was not ignored")
        snapshot = reference.get()
        if not snapshot.exists or snapshot.to_dict() != row:
            raise RuntimeError("Read-back differs")
        print("PASS: transaction, duplicate suppression and read-back", flush=True)
    finally:
        # This reference is a newly generated random smoke-test ID, not history.
        reference.delete()
        print("Synthetic test document removed.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--confirm-test-write", action="store_true")
    args = parser.parse_args()
    if not args.confirm_test_write:
        parser.error("Test creates and deletes one synthetic record; pass --confirm-test-write")
    try:
        smoke(args.project)
    except Exception as error:
        print(f"Firestore test failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__": sys.exit(main())
