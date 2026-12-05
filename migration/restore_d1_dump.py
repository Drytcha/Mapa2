#!/usr/bin/env python3
"""Convert a trusted D1 SQL export into a NEW local SQLite snapshot.

This never connects to Cloudflare and never modifies the dump. SQLite's
strict authorizer blocks attachments, views, triggers and arbitrary functions.
Keep both source and output private; this is not an online cutover tool.
"""
import argparse
import os
import sqlite3
import sys
from pathlib import Path
from import_firestore import run as preflight

ALLOWED = {
    sqlite3.SQLITE_CREATE_TABLE, sqlite3.SQLITE_CREATE_INDEX, sqlite3.SQLITE_INSERT,
    sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_READ, sqlite3.SQLITE_SELECT,
    sqlite3.SQLITE_TRANSACTION, sqlite3.SQLITE_REINDEX,
}


def authorize(action, arg1, arg2, database, source):
    if action == sqlite3.SQLITE_PRAGMA:
        return sqlite3.SQLITE_OK if arg1.lower() in {"foreign_keys", "defer_foreign_keys"} else sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_DELETE:
        # Wrangler exports can clear SQLite's autoincrement bookkeeping.
        return sqlite3.SQLITE_OK if arg1 == "sqlite_sequence" else sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK if action in ALLOWED else sqlite3.SQLITE_DENY


def restore(source, output):
    source = Path(source).resolve(strict=True)
    if not source.is_file():
        raise ValueError("Expected a SQL dump file")
    script = source.read_text(encoding="utf-8")
    fd = os.open(output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    success = False
    try:
        with sqlite3.connect(output) as db:
            db.enable_load_extension(False)
            db.set_authorizer(authorize)
            db.executescript(script)
            db.set_authorizer(None)
            if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("SQLite integrity check failed")
        counts = preflight(output)
        success = True
        return counts
    finally:
        if not success:
            os.unlink(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sql", help="Trusted D1 SQL export")
    parser.add_argument("sqlite", help="New private SQLite file; must not exist")
    args = parser.parse_args()
    try:
        print(restore(args.sql, args.sqlite))
    except (OSError, ValueError, sqlite3.Error, UnicodeError) as error:
        print(f"Snapshot restoration failed: {error}", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__": sys.exit(main())
