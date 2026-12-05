#!/usr/bin/env python3
"""Export isolated Firestore history collections to a NEW local SQLite file.

Stop all writers before exporting: Firestore collection streams do not provide a
single cross-collection snapshot. Output contains sensitive operational data.
"""
import argparse
import os
import sqlite3
import sys
from pathlib import Path
from import_firestore import TABLES, document, expected_schema
import re


def export(output, project, prefix, client_factory=None):
    if not project or not prefix or not re.fullmatch(r"[a-z][a-z0-9_-]{0,39}", prefix):
        raise ValueError("Explicit project and valid collection prefix required")
    if client_factory is None:
        from google.cloud import firestore
        client_factory = firestore.Client
    client = client_factory(project=project)
    # Atomic exclusive creation; never overwrite an existing backup.
    fd = os.open(output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    success = False
    try:
        expected = expected_schema()
        counts = {}
        with sqlite3.connect(output) as db:
            db.executescript((Path(__file__).resolve().parent.parent / "worker/schema.sql").read_text(encoding="utf-8"))
            db.execute("BEGIN")
            for table in TABLES:
                columns = expected[table]["columns"]
                placeholders = ",".join("?" for _ in columns)
                column_sql = ",".join('"' + column + '"' for column in columns)
                count = 0
                for snapshot in client.collection(f"{prefix}_{table}").stream():
                    data = snapshot.to_dict()
                    if not isinstance(data, dict) or set(data) != set(columns):
                        raise ValueError(f"Unexpected fields in {table}")
                    doc_id, _ = document(data, expected[table]["pk"])
                    if doc_id != snapshot.id:
                        raise ValueError(f"Document key mismatch in {table}")
                    db.execute(f'INSERT INTO "{table}" ({column_sql}) VALUES ({placeholders})',
                               [data[column] for column in columns])
                    count += 1
                counts[table] = count
            db.commit()
            if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("SQLite integrity check failed")
        success = True
        return counts
    finally:
        if not success:
            os.unlink(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", help="New local SQLite file (must not exist)")
    parser.add_argument("--project", required=True)
    parser.add_argument("--prefix", required=True)
    parser.add_argument("--writers-stopped", action="store_true", help="Confirm all writers are stopped")
    args = parser.parse_args()
    if not args.writers_stopped:
        parser.error("Stop all writers first and pass --writers-stopped")
    try:
        print(export(args.output, args.project, args.prefix))
    except Exception as error:
        print(f"Export failed: {error}", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    sys.exit(main())
