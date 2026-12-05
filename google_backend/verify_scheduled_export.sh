#!/usr/bin/env bash
# Verify a test cycle can be exported to SQLite and compared with Firestore.
# Stops the isolated test collector first. Never use this on production.
set -euo pipefail
PROJECT=mapa2-516810
REGION=europe-central2
NAME="${1:?Pass the test service/job name}"
if [[ ! "$NAME" =~ ^m2full-[0-9]+-[a-f0-9]{4}$ ]]; then
  echo 'Only a specific isolated m2full test resource is allowed.' >&2; exit 1
fi
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
STATE="$(gcloud scheduler jobs describe "$NAME" --project="$PROJECT" --location="$REGION" --format='value(state)')"
if [ "$STATE" != PAUSED ]; then
  echo "Scheduler is not paused ($STATE); refusing export." >&2; exit 1
fi
# Disable the isolated service too, to avoid starting another write during export.
COLLECTOR="$(gcloud run services describe "$NAME" --project="$PROJECT" --region="$REGION" --format=json | python3 -c '
import json,sys
s=json.load(sys.stdin)
env=s["spec"]["template"]["spec"]["containers"][0].get("env", [])
print(next((e.get("value", "") for e in env if e["name"]=="COLLECTOR_ENABLED"), ""))')"
if [ "$COLLECTOR" != false ]; then
  gcloud run services update "$NAME" --project="$PROJECT" --region="$REGION" \
    --update-env-vars=COLLECTOR_ENABLED=false --quiet
fi
PREFIX="$(gcloud run services describe "$NAME" --project="$PROJECT" --region="$REGION" --format=json | python3 -c '
import json,sys
s=json.load(sys.stdin)
env=s["spec"]["template"]["spec"]["containers"][0]["env"]
print(next(e["value"] for e in env if e["name"]=="HISTORY_PREFIX"))')"
if [[ ! "$PREFIX" =~ ^smoke[0-9a-f]{12,16}$ ]]; then
  echo 'Refusing unexpected collection prefix.' >&2; exit 1
fi
DIR="$(mktemp -d)"
chmod 700 "$DIR"
python3 -m venv "$DIR/venv"
"$DIR/venv/bin/pip" install -q -r "$ROOT/google_backend/requirements.txt"
echo "Test prefix: $PREFIX; private test backup directory: $DIR"
"$DIR/venv/bin/python" "$ROOT/migration/export_firestore.py" "$DIR/test.sqlite" \
  --project="$PROJECT" --prefix="$PREFIX" --writers-stopped
"$DIR/venv/bin/python" "$ROOT/migration/import_firestore.py" "$DIR/test.sqlite" \
  --project="$PROJECT" --prefix="$PREFIX" --verify
echo 'PASS: isolated test SQLite export compared successfully with Firestore.'
