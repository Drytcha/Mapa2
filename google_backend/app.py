"""Cloud Run service; collection is disabled by default until explicitly enabled."""
import logging
import os
import time
from flask import Flask, jsonify, request
from google.cloud import firestore
from google.auth.transport import requests as auth_requests
from google.oauth2 import id_token
from positions import BadRequest, FirestorePositionsStore, positions
from history import FirestoreHistoryStore, hours, stops, trips
from collector import prepare, write_mutations
from lease import acquire, release
from source import fetch_positions, fetch_trip_ids


def create_app(client=None, token_verifier=None, clock=None, source=None, collection_writer=None,
               lease_acquire=None, lease_release=None):
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 4096
    now = clock or (lambda: int(time.time() * 1000))
    state = {"client": client}
    prefix = os.environ.get("HISTORY_PREFIX", "")
    if not prefix:
        raise RuntimeError("HISTORY_PREFIX is required")

    def db():
        if state["client"] is None:
            state["client"] = firestore.Client()
        return state["client"]

    @app.after_request
    def headers(response):
        if request.path.startswith("/api/history/"):
            response.headers["Access-Control-Allow-Origin"] = "*"
            response.headers["Access-Control-Allow-Methods"] = "GET, OPTIONS"
            response.headers["Access-Control-Allow-Headers"] = "Content-Type, X-API-Key"
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.errorhandler(BadRequest)
    def bad_request(error):
        return jsonify(ok=False, error=str(error)), 400

    @app.errorhandler(Exception)
    def failure(error):
        from werkzeug.exceptions import HTTPException
        if isinstance(error, HTTPException):
            return error
        app.logger.exception("Request failed")
        return jsonify(ok=False, error="History service unavailable"), 503

    @app.route("/api/history/<endpoint>", methods=["GET", "OPTIONS"])
    def history(endpoint):
        if request.method == "OPTIONS":
            return "", 204
        params = request.args.to_dict()
        if endpoint == "positions":
            return jsonify(positions(params, FirestorePositionsStore(db(), prefix), now()))
        if endpoint in ("trips", "hours", "stops"):
            store = FirestoreHistoryStore(db(), prefix)
            return jsonify({"trips": trips, "hours": hours, "stops": stops}[endpoint](params, store, now()))
        if endpoint == "health":
            # A limited read is intentional: do not count the entire collection on each health request.
            next(iter(db().collection(f"{prefix}_trip_observations").limit(1).stream()), None)
            # The 90-day query window is not a deletion/retention policy.
            return jsonify(ok=True, dbConfigured=True, retentionDays=None,
                           queryWindowDays=90, automaticDeletionEnabled=False)
        return jsonify(ok=False, error="Not found"), 404

    def authorized():
        audience = os.environ.get("SCHEDULER_AUDIENCE", "")
        expected = os.environ.get("SCHEDULER_SERVICE_ACCOUNT", "")
        header = request.headers.get("Authorization", "")
        if not audience or not expected or not header.startswith("Bearer "):
            return False
        try:
            verify = token_verifier or (lambda token, aud: id_token.verify_oauth2_token(
                token, auth_requests.Request(), audience=aud))
            claims = verify(header[7:], audience)
            return claims.get("email") == expected and claims.get("email_verified") is True
        except Exception:
            return False

    @app.post("/internal/scheduler-check")
    def scheduler_check():
        # Isolated deployment tests can check the same OIDC policy without writes.
        if os.environ.get("SCHEDULER_PROBE_ENABLED", "false").lower() != "true":
            return jsonify(ok=False, error="Not found"), 404
        if not authorized():
            return jsonify(ok=False, error="Unauthorized"), 401
        app.logger.warning("scheduler_probe_authenticated")
        return jsonify(ok=True)

    @app.post("/internal/collect")
    def collect():
        if not authorized():
            return jsonify(ok=False, error="Unauthorized"), 401
        # Safety switch defaults off even when the service is deployed.
        if os.environ.get("COLLECTOR_ENABLED", "false").lower() != "true":
            return jsonify(ok=False, error="Collector disabled"), 503
        live = source or (fetch_positions, fetch_trip_ids)
        payload = live[0]()
        # Empty or stale feeds must not access the database, including the lease.
        from collector import fresh
        stamp = now()
        if not any(fresh(pos, stamp) for pos in payload):
            return jsonify(ok=True, positions=len(payload), mutations=0, written=0)
        client = db()
        claim = (lease_acquire or acquire)(client, prefix)
        if claim is None:
            return jsonify(ok=True, skipped="already running"), 200
        try:
            mutations = prepare(payload, live[1](), stamp)
            written = (collection_writer or write_mutations)(client, prefix, mutations)
        finally:
            (lease_release or release)(client, *claim)
        app.logger.warning("collector_cycle_complete written=%d mutations=%d", written, len(mutations))
        return jsonify(ok=True, positions=len(payload), mutations=len(mutations), written=written)

    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    create_app().run(host="0.0.0.0", port=int(os.environ.get("PORT", "8080")))
