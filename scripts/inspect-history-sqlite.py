#!/usr/bin/env python3
"""Read-only inventory of a local SQLite history copy (never accesses production)."""
import argparse
import json
import sqlite3
import sys
from pathlib import Path

TABLES = {
    "trip_observations": ("id",),
    "hourly_observations": ("date_id", "hour", "line", "vehicle_id"),
    "stop_observations": ("line", "vehicle_id", "stop_name", "stop_sequence", "scheduled_ms"),
    "stop_observation_details": ("line", "vehicle_id", "stop_name", "stop_sequence", "scheduled_ms"),
    "vehicle_position_observations": ("vehicle_id", "observed_ms"),
}


def inventory(path: Path) -> dict:
    path = path.resolve(strict=True)
    if not path.is_file():
        raise ValueError("Expected a SQLite database file")
    uri = path.as_uri() + "?mode=ro"
    with sqlite3.connect(uri, uri=True) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")  # All counts and schema checks share one consistent snapshot.
        existing = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        result = {}
        for table, expected_pk in TABLES.items():
            if table not in existing:
                result[table] = {"error": "missing table"}
                continue
            columns = db.execute(f'PRAGMA table_info("{table}")').fetchall()
            primary_key = [row[1] for row in sorted((r for r in columns if r[5]), key=lambda r: r[5])]
            count = db.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            result[table] = {"rows": count, "columns": [row[1] for row in columns],
                             "primary_key": primary_key, "primary_key_matches": primary_key == list(expected_pk)}
        return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="Path to a local SQLite copy of D1")
    args = parser.parse_args()
    try:
        result = inventory(args.database)
    except (OSError, ValueError, sqlite3.Error) as error:
        print(f"Cannot inspect database: {error}", file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 1 if any("error" in table or not table["primary_key_matches"] for table in result.values()) else 0


if __name__ == "__main__":
    sys.exit(main())
