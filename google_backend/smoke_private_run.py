"""Verify private Cloud Run access and read-only health without printing credentials."""
import argparse
import subprocess
import requests


def check(url, get=requests.get, token_getter=None):
    if not url.startswith("https://"):
        raise ValueError("Expected HTTPS service URL")
    url = url.rstrip("/")
    unauth = get(url + "/api/history/health", timeout=30)
    if unauth.status_code not in (401, 403):
        raise RuntimeError(f"Private service check failed, unauthenticated status {unauth.status_code}")
    token = (token_getter or (lambda: subprocess.check_output(
        ["gcloud", "auth", "print-identity-token"], text=True).strip()))()
    response = get(url + "/api/history/health", headers={"Authorization": "Bearer " + token}, timeout=30)
    response.raise_for_status()
    body = response.json()
    if body.get("ok") is not True or body.get("dbConfigured") is not True:
        raise RuntimeError("Unexpected health response")
    response = get(url + "/api/history/trips?days=1", headers={"Authorization": "Bearer " + token}, timeout=30)
    response.raise_for_status()
    if response.json().get("dbConfigured") is not True:
        raise RuntimeError("History query failed")
    print("PASS: service is private; authenticated health and history query work")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("service_url")
    args = parser.parse_args()
    check(args.service_url)

if __name__ == "__main__": main()
