# Google Cloud history backend — experimental, not production-ready

The code implements a Flask HTTP service, Firestore-backed prototype history endpoints, an opt-in scheduled collector and a Dockerfile for Cloud Run. Collection defaults to **disabled** and the internal collection endpoint requires an ID token for the explicitly configured scheduler service account and audience. No cloud resources are provisioned automatically. **Do not deploy publicly, connect the frontend or turn on the scheduler yet.**

## Unresolved production blockers

- Isolated real-service tests passed for Firestore transactions and queries, source access from Cloud Run, Scheduler OIDC and one authenticated Scheduler → Cloud Run → Firestore collector cycle (125 writes). The isolated cycle's SQLite export compared all 125 records successfully by value, not necessarily Firestore numeric type. `test_end_to_end.py` uses an in-memory fake. Sustained collection, production-scale queries and a full restore remain untested.
- Trips, hours and stops now use per-day indexed cursor pagination, and the branch frontend understands the cursors. Historical trips must have `date_id` matching their Warsaw `first_seen_ms` date; the import preflight rejects violations. Each request caps scanned records at 10,000, so an excessive run of excluded records can still fail rather than return incomplete data. Compatibility, index shapes, cost and latency remain untested against real volumes. Positions still uses offset pagination.
- Public history endpoints have **no effective cross-instance abuse/rate protection**. CORS is not access control. The user accepted the approximate cost of Cloud Armor and an external load balancer for three months; configuration and HTTPS/domain are still needed. Cloud Armor rate limits are approximate, not a hard spending cap. In-memory throttling alone is not sufficient.
- No 90-day retention job is enabled or implemented. Data is not automatically deleted. Agree on and test a safe retention/export strategy before production use.
- Production Cloud Scheduler, service identities, deployment/IAM configuration and frontend switch are not provisioned; isolated test resources remain. The finite Firestore lease reduces overlapping collection runs but expires; long-running jobs still need tested recovery/overlap handling. Worker-to-Firestore collector parity needs more fixture testing, especially partial failures and time boundaries.
- A small actual Firestore-to-SQLite export was verified by value; restoring it into a new Firestore collection and testing at scale remain outstanding. Firestore import is not an online replication mechanism and must not overwrite a live collector; see `migration/README.md` and `docs/google-cloud-migration-plan.md`.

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

The user opted not to migrate the existing three days of Cloudflare history. Keep the existing database intact; new Google history starts at cutover and older data will not appear in the new backend. Before cutover, test the collector and scheduler in isolation, plan and test access, costs and backup/export, stop the old cron and wait for it to finish, then enable one Google collector and switch the frontend. Record the cutover time and account for any collection gap. A rollback after Google has written data must preserve or migrate those new changes back too. The existing database must not be deleted.

For a more complete isolated query test, `configure_test_indexes.py` can create candidate indexes for a **unique smoke-prefixed collection only**, then `smoke_queries.py` writes, queries, and removes synthetic records. These commands change cloud resources and incur operations/storage; they require explicit flags. Test indexes persist after the test and must be reviewed separately for cleanup. Never point them at production history.

## Private staging deployment

`deploy_private_staging.py` is an opt-in helper to create a new Cloud Run staging service under an isolated `smoke...` prefix. It creates a service account with project-level `roles/datastore.viewer` (read-only but able to read all Firestore collections in the project), a private Cloud Run service with collector disabled, and an invoker binding for the active gcloud account. It builds an image and can incur charges; it does not create Scheduler or deploy a public service. The service, account, IAM binding and build/image artifacts persist and need explicit later review and cleanup. A partial failure can leave some resources; do not rerun blindly. `smoke_private_run.py` verifies that unauthenticated access is rejected and the authenticated caller can read health/history without printing the ID token.
