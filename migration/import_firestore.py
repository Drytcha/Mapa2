#!/usr/bin/env python3
"""Stage a verified local SQLite snapshot in isolated Firestore collections.

Defaults to a read-only dry run. This is NOT a production cutover tool: staging
collections must not be used by a running collector, and absent rows are not deleted.
"""
import argparse
import hashlib
import json
import math
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TABLES = (
    "trip_observations", "hourly_observations", "stop_observations",
    "stop_observation_details", "vehicle_position_observations",
)
# Conservative preflight bound, not an exact Firestore document-size calculation.
MAX_JSON_BYTES = 700_000


def schema(db):
    result = {}
    for name in TABLES:
        info = db.execute(f'PRAGMA table_info("{name}")').fetchall()
        if not info:
            raise ValueError(f"Missing table: {name}")
        result[name] = {
            "columns": [r[1] for r in info],
            "pk": [r[1] for r in sorted((r for r in info if r[5]), key=lambda r: r[5])],
        }
    return result


def expected_schema():
    with sqlite3.connect(":memory:") as db:
        db.executescript((ROOT / "worker/schema.sql").read_text(encoding="utf-8"))
        return schema(db)


def normalize_key_number(value):
    # SQLite INTEGER affinity stores 4.0 as integer 4. Use the same identity
    # for equivalent integral numbers from the live JSON feed and snapshots.
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return int(value)
    return value


def document(row, key_columns):
    values = [normalize_key_number(row[k]) for k in key_columns]
    if any(v is None for v in values):
        raise ValueError("NULL primary key cannot be migrated")
    key = json.dumps(values, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    doc_id = hashlib.sha256(key.encode("utf-8")).hexdigest()
    data = dict(row)
    for value in data.values():
        if isinstance(value, bytes) or (isinstance(value, float) and not math.isfinite(value)):
            raise ValueError("Unsupported binary or non-finite value")
    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    if len(encoded) > MAX_JSON_BYTES:
        raise ValueError("Record exceeds conservative migration size limit")
    return doc_id, data


def scan(db, schemas, writer=None):
    counts = {}
    for table in TABLES:
        count = 0
        for row in db.execute(f'SELECT * FROM "{table}"'):
            if table == "trip_observations":
                from datetime import datetime, timezone
                from zoneinfo import ZoneInfo
                try:
                    day = datetime.fromtimestamp(row["first_seen_ms"] / 1000, timezone.utc).astimezone(
                        ZoneInfo("Europe/Warsaw")).date().isoformat()
                except (ValueError, TypeError, OverflowError, OSError) as exc:
                    raise ValueError("Invalid trip first_seen_ms") from exc
                if row["date_id"] != day:
                    raise ValueError("Trip date_id does not match first_seen_ms in Warsaw; investigate before import")
            doc_id, data = document(row, schemas[table]["pk"])
            if writer:
                writer(table, doc_id, data)
            count += 1
        counts[table] = count
    return counts


def fingerprint(data):
    # SQLite REAL affinity can change an integer 0 to the numerically equal
    # float 0.0 on export. Compare numbers by exact numeric value while keeping
    # booleans, strings and null distinct. Integral floats are exact integers;
    # this does not hide rounding of large integers or fractional changes.
    normalized = {key: normalize_key_number(value) for key, value in data.items()}
    encoded = json.dumps(normalized, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                         allow_nan=False).encode("utf-8")
    return hashlib.sha256(encoded).digest()


def verify_destination(db, schemas, client, prefix):
    # One scan of each isolated collection, with no writes. The source hash map
    # scales with row count; run this on a machine with sufficient memory.
    expected = {table: {} for table in TABLES}
    def remember(table, doc_id, data):
        if doc_id in expected[table]:
            raise ValueError(f"Duplicate document ID in {table}")
        expected[table][doc_id] = fingerprint(data)
    scan(db, schemas, remember)
    result = {}
    for table in TABLES:
        missing = expected[table]
        matched = different = extra = 0
        for snapshot in client.collection(f"{prefix}_{table}").stream():
            source_hash = missing.pop(snapshot.id, None)
            if source_hash is None:
                extra += 1
            elif source_hash == fingerprint(snapshot.to_dict()):
                matched += 1
            else:
                different += 1
        result[table] = {"matched": matched, "different": different,
                         "missing": len(missing), "extra": extra}
    return result


def run(path, project=None, prefix=None, write=False, client_factory=None, verify=False):
    path = Path(path).resolve(strict=True)
    if not path.is_file():
        raise ValueError("Expected a local SQLite file")
    if write and verify:
        raise ValueError("Write and verify cannot run together")
    if (write or verify) and (not project or not prefix or not re.fullmatch(r"[a-z][a-z0-9_-]{0,39}", prefix)):
        raise ValueError("Writing requires a project and a lowercase staging prefix (1–40 characters)")
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        actual = schema(db)
        expected = expected_schema()
        for table in TABLES:
            if actual[table] != expected[table]:
                raise ValueError(f"Schema mismatch for {table}; check snapshot before import")
        # Fail before any writes when there are unsupported records.
        counts = scan(db, actual)
        if write or verify:
            if client_factory is None:
                from google.cloud import firestore
                client_factory = firestore.Client
            client = client_factory(project=project)
            if verify:
                return verify_destination(db, actual, client, prefix)
            batch = client.batch()
            pending = 0

            def put(table, doc_id, data):
                nonlocal batch, pending
                reference = client.collection(f"{prefix}_{table}").document(doc_id)
                batch.set(reference, data)
                pending += 1
                if pending >= 200:
                    batch.commit()
                    batch = client.batch()
                    pending = 0

            written = scan(db, actual, put)
            if pending:
                batch.commit()
            if written != counts:
                raise RuntimeError("Snapshot counts changed during import")
        return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", help="Local SQLite snapshot, not a live database")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--write", action="store_true", help="Actually write to isolated staging collections")
    modes.add_argument("--verify", action="store_true", help="Compare every destination document (incurs reads)")
    parser.add_argument("--project", help="Explicit Google Cloud project ID")
    parser.add_argument("--prefix", help="Staging collection prefix; use a fresh unique prefix")
    args = parser.parse_args()
    try:
        counts = run(args.database, args.project, args.prefix, args.write, verify=args.verify)
    except (OSError, sqlite3.Error, ValueError, ImportError, RuntimeError) as error:
        print(f"Migration stopped: {error}", file=sys.stderr)
        return 1
    print(json.dumps({"mode": "verify" if args.verify else "write" if args.write else "dry-run", "counts": counts}, indent=2))
    return 1 if args.verify and any(v["different"] or v["missing"] or v["extra"] for v in counts.values()) else 0


if __name__ == "__main__":
    sys.exit(main())
