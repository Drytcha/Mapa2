#!/usr/bin/env bash
# Private one-off Scheduler OIDC probe: collector disabled, no Firestore writes.
# Creates a Cloud Run service and a Scheduler job, and pauses the job on exit.
# If interrupted, review the printed job; paused jobs may still be billable.
set -euo pipefail
PROJECT=mapa2-516810
REGION=europe-central2
ACCOUNT="m2stage-712f8bf5a07a@$PROJECT.iam.gserviceaccount.com"
NAME="m2sched-$(date +%s)-$(printf '%04x' "$((RANDOM % 65536))")"
PREFIX="smoke$(printf '%x%04x' "$(date +%s)" "$((RANDOM % 65536))")"
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
CREATING_JOB=0
cleanup() {
  if [ "$CREATING_JOB" = 1 ]; then
    echo "Wstrzymuję zadanie Scheduler $NAME..."
    if ! gcloud scheduler jobs pause "$NAME" --project="$PROJECT" --location="$REGION" --quiet; then
      echo "UWAGA: sprawdź, czy zadanie $NAME istnieje i jest wstrzymane." >&2
    fi
  fi
}
trap cleanup EXIT

echo "Testowa usługa i Scheduler: $NAME"
gcloud run deploy "$NAME" --source="$HERE" --project="$PROJECT" --region="$REGION" \
  --service-account="$ACCOUNT" --no-allow-unauthenticated \
  --min-instances=0 --max-instances=1 --timeout=120 \
  --set-env-vars="HISTORY_PREFIX=$PREFIX,COLLECTOR_ENABLED=false,SCHEDULER_PROBE_ENABLED=false,SCHEDULER_SERVICE_ACCOUNT=$ACCOUNT" --quiet
URL="$(gcloud run services describe "$NAME" --project="$PROJECT" --region="$REGION" --format='value(status.url)')"
case "$URL" in https://*) ;; *) echo 'Nieprawidłowy URL usługi' >&2; exit 1;; esac
gcloud run services update "$NAME" --project="$PROJECT" --region="$REGION" \
  --update-env-vars="SCHEDULER_AUDIENCE=$URL,SCHEDULER_PROBE_ENABLED=true" --quiet
gcloud run services add-iam-policy-binding "$NAME" --project="$PROJECT" --region="$REGION" \
  --member="serviceAccount:$ACCOUNT" --role=roles/run.invoker --quiet --format=none
# Yearly schedule plus an explicit run avoids enabling a minute-by-minute collector.
CREATING_JOB=1
gcloud scheduler jobs create http "$NAME" --project="$PROJECT" --location="$REGION" \
  --schedule='0 0 1 1 *' --time-zone='Etc/UTC' --uri="$URL/internal/scheduler-check" \
  --http-method=POST --oidc-service-account-email="$ACCOUNT" --oidc-token-audience="$URL" \
  --attempt-deadline=60s --max-retry-attempts=0 --quiet
gcloud scheduler jobs run "$NAME" --project="$PROJECT" --location="$REGION" --quiet
for attempt in 1 2 3 4 5 6; do
  sleep 10
  LOG="$(gcloud logging read "resource.type=cloud_run_revision AND resource.labels.service_name=$NAME AND textPayload:scheduler_probe_authenticated" --project="$PROJECT" --freshness=10m --limit=1 --format='value(textPayload)')"
  if [[ "$LOG" == *scheduler_probe_authenticated* ]]; then
    echo 'PASS: Scheduler dotarł do prywatnej usługi, OIDC zweryfikowano; zapis wyłączony.'
    exit 0
  fi
done
echo "Brak potwierdzenia w logach. Sprawdź zadanie $NAME; nie oznacza to automatycznie błędu." >&2
exit 1
