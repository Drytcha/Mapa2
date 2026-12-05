#!/usr/bin/env bash
# Exercise a NEW test-only API key with the isolated Gateway. Key is never printed.
# Enables the gateway's managed service and creates/deletes one restricted test key.
# Cost: a few dozen Gateway calls, Cloud Run and Firestore reads. No history writes.
set -euo pipefail
PROJECT=mapa2-516810
GW_REGION=europe-west1
NAME="${1:?Pass the test Gateway name}"
if [[ ! "$NAME" =~ ^m2gw-[0-9]+-[a-f0-9]{4}$ ]]; then
  echo 'Only a specific m2gw test Gateway is allowed.' >&2; exit 1
fi
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
KEY_ID="m2test-$(date +%s)-$(printf '%04x' "$((RANDOM % 65536))")"
KEY_CREATED=0
cleanup() {
  unset TEST_API_KEY
  if [ "$KEY_CREATED" = 1 ]; then
    echo "Usuwam testowy klucz $KEY_ID..."
    # Google may include keyString in operation output on either stream.
    if gcloud services api-keys delete "$KEY_ID" --project="$PROJECT" --quiet >/dev/null 2>&1; then
      echo "Polecenie usunięcia testowego klucza zakończyło się poprawnie."
    else
      echo "UWAGA: sprawdź testowy klucz $KEY_ID w projekcie; mógł pozostać." >&2
    fi
  fi
}
trap cleanup EXIT
HOST="$(gcloud api-gateway gateways describe "$NAME" --project="$PROJECT" --location="$GW_REGION" --format='value(defaultHostname)')"
MANAGED="$(gcloud api-gateway apis describe "$NAME" --project="$PROJECT" --format='value(managedService)')"
case "$HOST" in *.gateway.dev) ;; *) echo 'Niepoprawny host bramy' >&2; exit 1;; esac
case "$MANAGED" in "$NAME"-*.apigateway.*.cloud.goog) ;; *) echo 'Niepoprawna usługa API' >&2; exit 1;; esac
echo "Test bramy: $NAME"
gcloud services enable "$MANAGED" --project="$PROJECT" --quiet
KEY_CREATED=1
if ! gcloud services api-keys create --project="$PROJECT" --key-id="$KEY_ID" \
  --display-name='Mapa2 temporary gateway test' --api-target="service=$MANAGED" --quiet >/dev/null 2>&1; then
  echo "Nie udało się utworzyć klucza testowego; sprawdź stan $KEY_ID." >&2
  exit 1
fi
# Command substitution prevents printing the test key in Cloud Shell.
export TEST_API_KEY="$(gcloud services api-keys get-key-string "$KEY_ID" --project="$PROJECT" --format='value(keyString)' 2>/dev/null)"
python3 "$HERE/probe_gateway.py" "https://$HOST"
