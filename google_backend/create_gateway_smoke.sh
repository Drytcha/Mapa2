#!/usr/bin/env bash
# Isolated API Gateway test with quota and private Cloud Run backend.
# Creates cloud resources and service-level IAM; may incur usage charges.
# No production data, services, frontend, or billing plan is changed.
# Resources persist even on failure; never blindly retry. No API key is created.
set -euo pipefail
if [ "${1:-}" != "--confirm-test-gateway" ]; then
  echo 'Creates an isolated API Gateway and private read-only Cloud Run service.' >&2
  exit 2
fi
PROJECT=mapa2-516810
RUN_REGION=europe-central2
# API Gateway's documented supported locations do not include Warsaw.
GW_REGION=europe-west1
RUN_ACCOUNT="m2stage-712f8bf5a07a@$PROJECT.iam.gserviceaccount.com"
NAME="m2gw-$(date +%s)-$(printf '%04x' "$((RANDOM % 65536))")"
GW_ACCOUNT="$NAME@$PROJECT.iam.gserviceaccount.com"
PREFIX="smoke$(printf '%x%04x' "$(date +%s)" "$((RANDOM % 65536))")"
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
for service in apigateway.googleapis.com servicemanagement.googleapis.com servicecontrol.googleapis.com apikeys.googleapis.com; do
  if [ "$(gcloud services list --project="$PROJECT" --enabled --filter="config.name=$service" --format='value(config.name)')" != "$service" ]; then
    echo "Brak aktywnego API: $service. Niczego nie utworzono." >&2; exit 1
  fi
done
TEMP="$(mktemp -d)"
chmod 700 "$TEMP"
echo "NAZWA ZASOBÓW TESTOWYCH: $NAME"
echo "PUSTY PREFIKS TESTOWY: $PREFIX"
echo 'Nie ponawiaj w razie błędu: część zasobów może pozostać.'
gcloud api-gateway apis create "$NAME" --project="$PROJECT" --quiet
gcloud iam service-accounts create "$NAME" --project="$PROJECT" \
  --display-name='Mapa2 test Gateway invoker' --quiet
gcloud run deploy "$NAME" --project="$PROJECT" --region="$RUN_REGION" --source="$HERE" \
  --service-account="$RUN_ACCOUNT" --no-allow-unauthenticated --min-instances=0 \
  --max-instances=1 --timeout=120 --set-env-vars="HISTORY_PREFIX=$PREFIX,COLLECTOR_ENABLED=false" --quiet
gcloud run services add-iam-policy-binding "$NAME" --project="$PROJECT" --region="$RUN_REGION" \
  --member="serviceAccount:$GW_ACCOUNT" --role=roles/run.invoker --quiet --format=none
BACKEND="$(gcloud run services describe "$NAME" --project="$PROJECT" --region="$RUN_REGION" --format='value(status.url)')"
python3 "$HERE/gateway_spec.py" "$BACKEND" --units-per-minute=20 > "$TEMP/openapi.json"
gcloud api-gateway api-configs create test-v1 --project="$PROJECT" --api="$NAME" \
  --openapi-spec="$TEMP/openapi.json" --backend-auth-service-account="$GW_ACCOUNT" --quiet
gcloud api-gateway gateways create "$NAME" --project="$PROJECT" --location="$GW_REGION" \
  --api="$NAME" --api-config=test-v1 --quiet
HOST="$(gcloud api-gateway gateways describe "$NAME" --project="$PROJECT" --location="$GW_REGION" --format='value(defaultHostname)')"
case "$HOST" in *.gateway.dev) ;; *) echo "Nieoczekiwany host bramy: $HOST" >&2; exit 1;; esac
DIRECT="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 30 "$BACKEND/api/history/health")"
NO_KEY="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 30 "https://$HOST/api/history/health")"
echo "Bezpośrednie API Cloud Run (oczekiwane 401/403): $DIRECT"
echo "Brama bez klucza (oczekiwane 401/403): $NO_KEY"
if [[ "$DIRECT" != 401 && "$DIRECT" != 403 ]] || [[ "$NO_KEY" != 401 && "$NO_KEY" != 403 ]]; then
  echo 'FAIL: brama albo prywatny backend nie odrzuca nieautoryzowanego żądania.' >&2; exit 1
fi
echo "PASS wstępny: prywatny backend i wymaganie klucza; brama testowa $NAME ($GW_REGION)."
echo 'Nie utworzono klucza i nie sprawdzono limitu, CORS ani prawidłowego żądania.'
