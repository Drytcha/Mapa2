#!/usr/bin/env python3
"""Probe isolated API Gateway; TEST_API_KEY must be in the environment, never printed."""
import json
import os
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def call(url, method="GET", headers=None):
    try:
        with urlopen(Request(url, method=method, headers=headers or {}), timeout=30) as response:
            return response.status, response.headers, response.read(65536)
    except HTTPError as error:
        return error.code, error.headers, error.read(65536)


def probe(origin, key):
    host = urlsplit(origin)
    if host.scheme != "https" or not host.hostname or not host.hostname.endswith(".gateway.dev") or host.path not in ("", "/") or host.query or host.fragment:
        raise ValueError("Unexpected gateway URL")
    if not key:
        raise ValueError("Missing test API key")
    url = origin.rstrip("/") + "/api/history/health"
    code, headers, _ = call(url, "OPTIONS", {"Origin": "https://example.test",
        "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "x-api-key"})
    if code not in (200, 204) or headers.get("Access-Control-Allow-Origin") != "*" or "x-api-key" not in headers.get("Access-Control-Allow-Headers", "").lower():
        raise RuntimeError(f"CORS preflight failed: status {code}")
    print("PASS: browser CORS preflight", flush=True)
    # Key or managed-service activation can be eventually consistent.
    for attempt in range(12):
        code, headers, body = call(url, headers={"x-api-key": key, "Origin": "https://example.test"})
        if code == 200:
            break
        if code not in (401, 403):
            raise RuntimeError(f"Valid-key request failed: HTTP {code}")
        time.sleep(10)
    else:
        raise RuntimeError(f"Valid-key request remained HTTP {code}; investigate provisioning")
    data = json.loads(body)
    if not data.get("ok") or not data.get("dbConfigured") or headers.get("Access-Control-Allow-Origin") != "*":
        raise RuntimeError("Unexpected health or CORS response")
    print("PASS: gateway invokes private backend with valid key", flush=True)
    # Test quota is 20 health units per minute. Never print responses or keys.
    for _ in range(35):
        code, headers, body = call(url, headers={"x-api-key": key, "Origin": "https://drytcha.github.io"})
        if code == 429:
            if b"quota" not in body.lower() and b"resource_exhausted" not in body.lower():
                raise RuntimeError("HTTP 429 not identified as quota enforcement")
            print("PASS: test request quota returned HTTP 429", flush=True)
            cors = headers.get("Access-Control-Allow-Origin", "BRAK")
            print("CORS HTTP 429:", "dostępny" if cors in ("*", "https://drytcha.github.io") else "BRAK", flush=True)
            return
        if code != 200:
            raise RuntimeError(f"Unexpected response during quota test: HTTP {code}")
    raise RuntimeError("No HTTP 429 observed; quota enforcement not confirmed")


if __name__ == "__main__":
    try:
        probe(sys.argv[1], os.environ.get("TEST_API_KEY", ""))
    except Exception as error:
        print(f"Gateway test failed: {type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(1)
