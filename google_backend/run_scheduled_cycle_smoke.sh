#!/usr/bin/env bash
# One authenticated Scheduler invocation, isolated real GPS data, no minute cron.
# Records, service, identities and paused job remain for review. Project-wide
# Firestore writer access is temporary; interrupted cleanup may leave it granted.
set -euo pipefail
PROJECT=mapa2-516810
REGION=europe-central2
NAME="m2full-$(date +%s)-$(printf '%04x' "$((RANDOM % 65536))")"
ACCOUNT="$NAME@$PROJECT.iam.gserviceaccount.com"
PREFIX="smoke$(printf '%x%04x' "$(date +%s)" "$((RANDOM % 65536))")"
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
GRANTED=0
CREATING_JOB=0
cleanup() {
  if [ "$CREATING_JOB" = 1 ]; then
    echo "Wstrzymuję Scheduler $NAME..."
    if ! gcloud scheduler jobs pause "$NAME" --project="$PROJECT" --location="$REGION" --quiet; then
      echo "UWAGA: sprawdź, czy zadanie $NAME istnieje i jest wstrzymane." >&2
    fi
  fi
  if [ "$GRANTED" = 1 ]; then
    echo "Odbieram testową rolę Firestore..."
    if ! gcloud projects remove-iam-policy-binding "$PROJECT" --member="serviceAccount:$ACCOUNT" \
      --role=roles/datastore.user --condition=None --quiet --format=none; then
      echo "UWAGA: nie udało się odebrać roli kontu $ACCOUNT" >&2
    fi
  fi
}
trap cleanup EXIT

echo "Usługa, konto i Scheduler: $NAME"
echo "Izolowany prefiks danych: $PREFIX"
gcloud iam service-accounts create "$NAME" --project="$PROJECT" --display-name='Mapa2 test Scheduler i GPS' --quiet
GRANTED=1
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$ACCOUNT" \
  --role=roles/datastore.user --condition=None --quiet --format=none
# Existing build service account has run.builder; no production service is modified.
gcloud run deploy "$NAME" --source="$HERE" --project="$PROJECT" --region="$REGION" \
  --service-account="$ACCOUNT" --no-allow-unauthenticated --min-instances=0 --max-instances=1 \
  --timeout=240 --set-env-vars="HISTORY_PREFIX=$PREFIX,COLLECTOR_ENABLED=false,SCHEDULER_SERVICE_ACCOUNT=$ACCOUNT" --quiet
URL="$(gcloud run services describe "$NAME" --project="$PROJECT" --region="$REGION" --format='value(status.url)')"
case "$URL" in https://*) ;; *) echo 'Nieprawidłowy URL usługi' >&2; exit 1;; esac
gcloud run services update "$NAME" --project="$PROJECT" --region="$REGION" \
  --update-env-vars="SCHEDULER_AUDIENCE=$URL,COLLECTOR_ENABLED=true" --quiet
gcloud run services add-iam-policy-binding "$NAME" --project="$PROJECT" --region="$REGION" \
  --member="serviceAccount:$ACCOUNT" --role=roles/run.invoker --quiet --format=none
echo 'Czekam na propagację uprawnienia...'
sleep 120
CREATING_JOB=1
gcloud scheduler jobs create http "$NAME" --project="$PROJECT" --location="$REGION" \
  --schedule='0 0 1 1 *' --time-zone='Etc/UTC' --uri="$URL/internal/collect" \
  --http-method=POST --oidc-service-account-email="$ACCOUNT" --oidc-token-audience="$URL" \
  --attempt-deadline=240s --max-retry-attempts=0 --quiet
gcloud scheduler jobs run "$NAME" --project="$PROJECT" --location="$REGION" --quiet
for attempt in {1..30}; do
  sleep 10
  LOG="$(gcloud logging read "resource.type=cloud_run_revision AND resource.labels.service_name=$NAME AND textPayload:collector_cycle_complete" --project="$PROJECT" --freshness=15m --limit=1 --format='value(textPayload)')"
  if [[ "$LOG" == *collector_cycle_complete* ]]; then
    if [[ "$LOG" =~ written=[1-9][0-9]* ]]; then
      echo "PASS: zakończony cykl Scheduler → Cloud Run → Firestore: $LOG"
      exit 0
    fi
    echo "Cykl zakończył się bez nowych zapisów, test jest nierozstrzygnięty: $LOG" >&2
    exit 1
  fi
done
echo "Nie znaleziono potwierdzenia cyklu w logach. Dane częściowe mogły pozostać pod prefiksem $PREFIX." >&2
exit 1
