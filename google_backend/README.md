# Google Cloud history backend — experimental, not production-ready

The code implements a Flask HTTP service, Firestore-backed prototype history endpoints, an opt-in scheduled collector and a Dockerfile for Cloud Run. Collection defaults to **disabled** and the internal collection endpoint requires an ID token for the explicitly configured scheduler service account and audience. No cloud resources are provisioned automatically. **Do not deploy publicly, connect the frontend or turn on the scheduler yet.**

## Unresolved production blockers

- No real Firestore / Cloud Run integration tests have been run. `test_end_to_end.py` uses an in-memory fake, not the Firestore emulator or Google Cloud. Verify the transaction SDK behavior, query indexes, scheduler OIDC and source access in an isolated Google environment before using real data.
- Trips, hours and stops scan up to 40,001 candidate documents, then sort in memory. They deliberately fail above the cap, so larger 90-day datasets will not load. Every repeated request can incur thousands of reads. Replace this with scalable indexed pagination compatible with the frontend and test against real volumes. The positions endpoint also caps scans and offsets. These limits intentionally differ from D1; no complete parity claim is made.
- Public history endpoints have **no effective cross-instance abuse/rate protection**. CORS is not access control. Design cost controls before exposing them; in-memory throttling alone is not sufficient.
- No 90-day retention job is enabled or implemented. Data is not automatically deleted. Agree on and test a safe retention/export strategy before production use.
- Cloud Scheduler, service identities, deployment/IAM configuration and frontend switch are not provisioned. The finite Firestore lease reduces overlapping collection runs but expires; long-running jobs still need tested recovery/overlap handling. Worker-to-Firestore collector parity needs more fixture testing, especially partial failures and time boundaries.
- Test import and export using a real isolated snapshot and Firestore. Firestore import is not an online replication mechanism and must not overwrite a live collector; see `migration/README.md` and `docs/google-cloud-migration-plan.md`.

`generate_indexes.py PREFIX` prints a candidate Firebase index configuration, including exemption of large `raw_json` fields. It does not apply indexes. Test the index requirements with real Firestore before using the configuration. Collection names must match the import prefix. Never apply index configuration blindly if other application indexes exist; deployment tools can propose deleting indexes not present in their configuration.

## Local tests

```sh
python3 -m pip install -r google_backend/requirements.txt
python3 -m unittest discover -s google_backend -p 'test_*.py' -v
python3 -m unittest discover -s migration -p 'test_*.py' -v
```

`smoke_firestore.py` is an opt-in real Firestore smoke test using one synthetic document under a random isolated prefix, which it deletes afterwards. It tests basic transactional write, duplicate suppression and read-back, not indexes, scale, scheduler, data import or security. It requires Application Default Credentials and an explicit project and can incur small charges. Never provide credentials in chat or commit them. Run only after reviewing the code and authorizing this test:

```sh
python3 google_backend/smoke_firestore.py --project PROJECT_ID --confirm-test-write
```

Before a cutover, compare all five imported tables, take verified portable backups, stop the old cron and wait for it to finish, perform final synchronization and verification, and only then enable one Google collector and switch the frontend. A rollback after Google has written data must migrate those new changes back too. The existing database must not be deleted.
