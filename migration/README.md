# Firestore staging importer (work in progress)

This is preparation, **not a complete migration or cutover**. A prototype Cloud Run backend exists separately, but the scheduler, production-scale Firestore query design and real-service verification are not ready. Do not switch the frontend or stop the existing collector.

`import_firestore.py` opens a **local SQLite snapshot** read-only, validates it against `worker/schema.sql`, preflights every record, then optionally stages each row as a Firestore document. It preserves all columns including technical-route records and NULLs. The SHA-256 document ID derives from the JSON array of primary key fields; rerunning against the same snapshot and prefix overwrites the same IDs. Tables map to separate `<prefix>_<table>` collections. Do not use these collections with a live collector. A re-import does **not** remove documents absent from the newer snapshot, so use a fresh prefix for each snapshot and do not treat this as final synchronization. Partial writes can remain after an error; use a new prefix or retry the same snapshot. Counts represent source records processed, not independent verification of destination contents.

The importer runs in a single read transaction, does not change the snapshot, and never deletes data. The 700,000-byte JSON preflight cap is deliberately conservative, not an exact check of Firestore's size and index limits. Firestore can still reject data or an operation; test with realistic snapshots and design field index exemptions (especially `raw_json`) before any production-scale import. Large imports incur reads/writes, storage and possibly transfer charges. Plan and approve cost and index configuration first.

Dry run (no Google SDK or credentials required):

```sh
python3 migration/import_firestore.py /path/to/private-snapshot.sqlite
python3 -m unittest discover -s migration -p 'test_*.py' -v
```

The tool expects a SQLite database file. Cloudflare D1 exports can be SQL text rather than a SQLite file; construct and validate an isolated SQLite copy separately before running it. Keep snapshots outside the repository and do not publish them. The tool refuses missing tables, schema mismatches, NULL keys, non-finite numbers, blobs, and overly large records.

A staging write requires the `google-cloud-firestore` Python package, Application Default Credentials scoped to the intended project, an explicit `--write`, `--project` and a unique `--prefix`. Do not put service account keys in chat or the repository. This write mode is experimental and has only been tested against a fake client; it must not be used on production data until the backend's schema and indexes are finalized, costs are reviewed, and the destination verification and safe cutover process are tested against real services.

`--verify --project PROJECT --prefix PREFIX` is a separate, read-only comparison of all staged documents against the source snapshot. It reports matched, missing, different and extra records for each table and exits nonzero on differences. It stores source IDs and hashes in memory and reads the complete staging collections, incurring Firestore read charges. Verification assumes no concurrent writes and does not validate Firestore indexes or API behavior. It compares integral floats and equal integers by exact numeric value, not by Firestore numeric type: SQLite REAL affinity can change an integer to a float during export. Other value differences still fail verification; this does not guarantee preservation of Firestore's integer-versus-double type.

`export_firestore.py` provides an experimental reverse export to a **new** local SQLite file. It validates schema fields and document IDs and removes its own incomplete output on error. All writers must be stopped before export: streamed collections do not form a consistent cross-collection snapshot. Run only after isolated integration tests and cost review.

### Restoring a D1 SQL export for inspection

A D1 export **blocks other requests to that database while running**; schedule it
with that production impact in mind. An export is only a point-in-time snapshot:
rows written after it require a separate, coordinated final sync/cutover. Do not
commit the dump or SQLite file; keep private, independently verified backups.

For a trusted Wrangler SQL export, create a new SQLite file without overwriting
an existing one:

```sh
python migration/restore_d1_dump.py /private/path/export.sql /private/path/snapshot.sqlite
```

The restore runs an integrity check and the importer's schema/data preflight;
it removes an incomplete output on failure. It does not compare the snapshot
against live D1, establish completeness, or make a cutover safe. The SQL is
loaded into memory and executed with a restrictive SQLite authorizer; this is
not a general-purpose sandbox for untrusted SQL. It has only been tested with
synthetic SQLite dumps, not an actual D1 export. Inspect failure messages rather
than bypassing checks. A reported D1 export issue can round large integers beyond
JavaScript's safe range or emit invalid SQL for infinite floats; source-versus-
backup verification remains necessary:
https://github.com/cloudflare/workers-sdk/issues/15378
