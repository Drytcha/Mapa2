#!/usr/bin/env python3
"""Read-only live-feed probe. No Firestore writes and no cloud resources changed."""
import time
from collector import fresh, prepare
from source import fetch_positions, fetch_trip_ids


def main():
    now = int(time.time() * 1000)
    positions = fetch_positions()
    trips = fetch_trip_ids()
    selected = sum(1 for pos in positions if fresh(pos, now))
    mutations = prepare(positions, trips, now)
    print(f"Feed received: {len(positions)} positions; {selected} fresh non-technical vehicles")
    print(f"GTFS-RT vehicle trip IDs: {len(trips)} (zero can mean unavailable or empty)")
    print(f"Candidate mutations: {len(mutations)} (not written)")
    print("PASS: source read and collector preparation; no database or scheduler used")

if __name__ == "__main__": main()
