#!/usr/bin/env bash
# Create a paid, reusable HTTPS edge pointing to an EMPTY isolated read-only API.
# EXPERIMENTAL: uses external sslip.io DNS, certificate issuance not guaranteed.
# No collector, production data, frontend or existing resource is modified.
# Never blindly retry after failure: all created resources (including billed
# resources) remain. Inspect the printed unique name and clean up deliberately.
set -euo pipefail
if [ "${1:-}" != "--confirm-paid-test-edge" ]; then
  echo 'Creates paid Cloud Armor + load balancer resources and a public test API.' >&2
  echo 'Pass --confirm-paid-test-edge after reviewing the costs and script.' >&2
  exit 2
fi
PROJECT=mapa2-516810
REGION=europe-central2
ACCOUNT="m2stage-712f8bf5a07a@$PROJECT.iam.gserviceaccount.com"
NAME="m2edge-$(date +%s)-$(printf '%04x' "$((RANDOM % 65536))")"
PREFIX="smoke$(printf '%x%04x' "$(date +%s)" "$((RANDOM % 65536))")"
HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
for service in compute.googleapis.com run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com; do
  if [ "$(gcloud services list --project="$PROJECT" --enabled --filter="config.name=$service" --format='value(config.name)')" != "$service" ]; then
    echo "Brak włączonego API: $service. Niczego nie utworzono." >&2; exit 1
  fi
done
# Free-trial projects can have zero Cloud Armor quota. Stop before creating
# any resources when either policies or rules cannot be provisioned.
gcloud compute project-info describe --project="$PROJECT" --format=json | python3 -c '
import json,sys
quotas={q["metric"]:q for q in json.load(sys.stdin).get("quotas", [])}
for metric, needed in [("SECURITY_POLICIES", 1), ("SECURITY_POLICY_RULES", 2), ("SECURITY_POLICY_CEVAL_RULES", 1)]:
    q=quotas.get(metric)
    if not q or q["limit"] - q.get("usage", 0) < needed:
        print("Brak wystarczającego limitu Cloud Armor: " + metric + ". Niczego nie utworzono.", file=sys.stderr)
        sys.exit(1)
'
echo "NAZWA ZASOBÓW: $NAME"
echo "PUSTY PREFIKS TESTOWY: $PREFIX"
echo 'UWAGA: od teraz mogą powstawać płatne zasoby. Nie uruchamiaj ponownie w razie błędu.'
# Test API uses the already-created project-wide Firestore viewer identity.
gcloud run deploy "$NAME" --project="$PROJECT" --region="$REGION" --source="$HERE" \
  --service-account="$ACCOUNT" --ingress=internal-and-cloud-load-balancing \
  --allow-unauthenticated --min-instances=0 --max-instances=1 --concurrency=8 --timeout=120 \
  --set-env-vars="HISTORY_PREFIX=$PREFIX,COLLECTOR_ENABLED=false,SCHEDULER_PROBE_ENABLED=false" --quiet
# A random empty prefix ensures the API does not expose actual history.
gcloud compute network-endpoint-groups create "$NAME" --project="$PROJECT" --region="$REGION" \
  --network-endpoint-type=serverless --cloud-run-service="$NAME" --quiet
gcloud compute security-policies create "$NAME" --project="$PROJECT" --description='Mapa2 isolated API test' --quiet
# Deny by default, allow only history endpoints at an approximate per-IP rate.
gcloud compute security-policies rules update 2147483647 --project="$PROJECT" \
  --security-policy="$NAME" --action=deny-403 --quiet
gcloud compute security-policies rules create 1000 --project="$PROJECT" --security-policy="$NAME" \
  --expression="request.path.startsWith('/api/history/')" --action=throttle \
  --rate-limit-threshold-count=60 --rate-limit-threshold-interval-sec=60 \
  --conform-action=allow --exceed-action=deny-429 --enforce-on-key=IP --quiet
gcloud compute backend-services create "$NAME" --project="$PROJECT" --global \
  --load-balancing-scheme=EXTERNAL_MANAGED --protocol=HTTP --quiet
gcloud compute backend-services update "$NAME" --project="$PROJECT" --global --security-policy="$NAME" --quiet
gcloud compute backend-services add-backend "$NAME" --project="$PROJECT" --global \
  --network-endpoint-group="$NAME" --network-endpoint-group-region="$REGION" --quiet
gcloud compute url-maps create "$NAME" --project="$PROJECT" --default-service="$NAME" --quiet
gcloud compute addresses create "$NAME" --project="$PROJECT" --global --ip-version=IPV4 --quiet
IP="$(gcloud compute addresses describe "$NAME" --project="$PROJECT" --global --format='value(address)')"
python3 -c 'import ipaddress,sys; a=ipaddress.ip_address(sys.argv[1]); assert a.version == 4 and a.is_global' "$IP"
HOST="${IP//./-}.sslip.io"
echo "Tymczasowy host (zewnętrzny DNS sslip.io): $HOST"
gcloud compute ssl-certificates create "$NAME" --project="$PROJECT" --global --domains="$HOST" --quiet
gcloud compute target-https-proxies create "$NAME" --project="$PROJECT" \
  --ssl-certificates="$NAME" --url-map="$NAME" --global --quiet
gcloud compute forwarding-rules create "$NAME" --project="$PROJECT" --global \
  --load-balancing-scheme=EXTERNAL_MANAGED --network-tier=PREMIUM \
  --address="$NAME" --target-https-proxy="$NAME" --ports=443 --quiet
echo "Utworzono testowy edge: $NAME, https://$HOST"
echo 'Certyfikat może długo oczekiwać lub nie zostać wydany; nie przełączono aplikacji.'
echo "Status: gcloud compute ssl-certificates describe $NAME --project=$PROJECT --global --format='value(managed.status)'"
