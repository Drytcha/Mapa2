"""Single-writer lease for scheduled polls; Firestore transactions are required."""
import time
import uuid

LEASE_MS = 300_000


def acquire(client, prefix, now_ms=None):
    from google.cloud import firestore
    now = int(time.time() * 1000) if now_ms is None else now_ms
    reference = client.collection(f"{prefix}_control").document("collector_lease")
    owner = uuid.uuid4().hex

    @firestore.transactional
    def claim(tx):
        snapshot = reference.get(transaction=tx)
        current = snapshot.to_dict() if snapshot.exists else {}
        if current.get("expires_ms", 0) > now:
            return False
        tx.set(reference, {"owner": owner, "expires_ms": now + LEASE_MS})
        return True

    return (reference, owner) if claim(client.transaction()) else None


def release(client, reference, owner):
    from google.cloud import firestore

    @firestore.transactional
    def unlock(tx):
        snapshot = reference.get(transaction=tx)
        if snapshot.exists and snapshot.to_dict().get("owner") == owner:
            tx.delete(reference)

    unlock(client.transaction())
