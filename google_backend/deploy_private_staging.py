#!/usr/bin/env python3
"""Create a NEW private read-only Cloud Run staging service.

Requires explicit confirmation. Creates a service account, project-level Firestore
viewer binding, a Cloud Run service and build/image artifacts. May incur charges.
Does not enable collection or create a scheduler. Does not reuse existing services.
"""
import argparse
import json
import re
import subprocess
from pathlib import Path

REGION = "europe-central2"
ROOT = Path(__file__).resolve().parent


def run(args, *, capture=False):
    return subprocess.run(args, check=True, text=True, capture_output=capture).stdout.strip() if capture else subprocess.run(args, check=True)


def names(prefix):
    if not re.fullmatch(r"smoke[a-z0-9]{8,16}", prefix):
        raise ValueError("A unique smoke-prefixed collection name is required")
    suffix = prefix[5:]
    return f"m2stage-{suffix}", f"m2stage-{suffix}"


def deploy(project, prefix):
    service, account_id = names(prefix)
    account = f"{account_id}@{project}.iam.gserviceaccount.com"
    print(f"Project: {project}; region: {REGION}; service: {service}; prefix: {prefix}", flush=True)
    existing = json.loads(run(["gcloud", "run", "services", "list", "--project", project,
                               "--region", REGION, "--format=json"], capture=True))
    if any(item.get("metadata", {}).get("name") == service for item in existing):
        raise RuntimeError("Service already exists; refusing to modify it")
    active = run(["gcloud", "auth", "list", "--filter=status:ACTIVE", "--format=value(account)"], capture=True)
    if not active or "\n" in active:
        raise RuntimeError("Expected exactly one active gcloud account")
    principal = ("serviceAccount:" if active.endswith(".gserviceaccount.com") else "user:") + active
    run(["gcloud", "iam", "service-accounts", "create", account_id, "--project", project,
         "--display-name", "Mapa2 staging read-only backend", "--quiet"])
    run(["gcloud", "projects", "add-iam-policy-binding", project, "--member", "serviceAccount:" + account,
         "--role", "roles/datastore.viewer", "--condition=None", "--format=none", "--quiet"])
    run(["gcloud", "run", "deploy", service, "--source", str(ROOT), "--project", project,
         "--region", REGION, "--service-account", account, "--no-allow-unauthenticated",
         "--min-instances", "0", "--max-instances", "1", "--concurrency", "4", "--timeout", "120",
         "--set-env-vars", f"HISTORY_PREFIX={prefix},COLLECTOR_ENABLED=false", "--quiet"])
    run(["gcloud", "run", "services", "add-iam-policy-binding", service, "--project", project,
         "--region", REGION, "--member", principal, "--role", "roles/run.invoker", "--quiet", "--format=none"])
    url = run(["gcloud", "run", "services", "describe", service, "--project", project,
               "--region", REGION, "--format=value(status.url)"], capture=True)
    if not url.startswith("https://"):
        raise RuntimeError("Cloud Run returned an invalid service URL")
    print("Private staging service created. Collector is disabled.", flush=True)
    print("SERVICE_URL=" + url, flush=True)
    return url


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--prefix", required=True)
    parser.add_argument("--confirm-create-staging", action="store_true")
    args = parser.parse_args()
    if not args.confirm_create_staging:
        parser.error("Creates billable resources and IAM bindings; pass --confirm-create-staging")
    deploy(args.project, args.prefix)

if __name__ == "__main__": main()
