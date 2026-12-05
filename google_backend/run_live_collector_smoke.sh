#!/usr/bin/env bash
# Creates an isolated Cloud Run job and temporary project-wide Firestore writer.
# Billable resources and isolated live-feed records are created. The Python
# test attempts to delete its own records, and this script revokes the role.
# If interrupted or cleanup fails, review the printed account and job manually.
set -euo pipefail
PROJECT=mapa2-516810
REGION=europe-central2
NAME="m2cycle-$(date +%s)-$(printf '%04x' "$((RANDOM % 65536))")"
ACCOUNT="$NAME@$PROJECT.iam.gserviceaccount.com"
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
GRANTED=0
cleanup() {
  if [ "$GRANTED" = 1 ]; then
    echo "Odbieram testowe uprawnienie Firestore..."
    if ! gcloud projects remove-iam-policy-binding "$PROJECT" \
      --member="serviceAccount:$ACCOUNT" --role=roles/datastore.user \
      --condition=None --quiet --format=none; then
      echo "UWAGA: nie udało się odebrać roli kontu $ACCOUNT" >&2
    fi
  fi
}
trap cleanup EXIT

echo "Testowe konto i zadanie: $NAME"
gcloud iam service-accounts create "$NAME" --project="$PROJECT" \
  --display-name="Mapa2 test cyklu GPS" --quiet
GRANTED=1
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:$ACCOUNT" --role=roles/datastore.user \
  --condition=None --quiet --format=none
echo "Czekam na propagację uprawnienia..."
sleep 120
gcloud run jobs deploy "$NAME" --project="$PROJECT" --region="$REGION" \
  --source="$HERE" --service-account="$ACCOUNT" \
  --tasks=1 --max-retries=0 --task-timeout=300s \
  --command=python --args=smoke_live_collector.py --wait --quiet
