"""Generate a Firebase CLI Firestore index configuration for a chosen prefix.

Generation does not create or change cloud resources. Review before deployment.
"""
import argparse
import json
import re


def generate(prefix):
    if not re.fullmatch(r"[a-z][a-z0-9_-]{0,39}", prefix):
        raise ValueError("Invalid prefix")
    def index(table, fields):
        return {"collectionGroup": f"{prefix}_{table}", "queryScope": "COLLECTION",
                "fields": [{"fieldPath": field, "order": direction} for field, direction in fields]}
    asc, desc = "ASCENDING", "DESCENDING"
    indexes = [
        index("vehicle_position_observations", [("vehicle_id", asc), ("date_id", asc), ("observed_ms", asc)]),
        index("trip_observations", [("date_id", asc), ("first_seen_ms", desc), ("id", desc)]),
        index("hourly_observations", [("date_id", asc), ("hour", desc), ("line", asc), ("vehicle_id", asc)]),
    ]
    # Stop searches accept line, vehicle, or both. Equality fields precede sort fields.
    for filters in [("line",), ("vehicle_id",), ("line", "vehicle_id")]:
        fields = [("date_id", asc)] + [(name, asc) for name in filters] + [("observed_ms", desc)]
        fields += [(name, asc) for name in ("line", "vehicle_id") if name not in filters]
        fields += [("stop_name", asc), ("stop_sequence", asc), ("scheduled_ms", asc)]
        indexes.append(index("stop_observations", fields))
    return {"indexes": indexes,
            "fieldOverrides": [{"collectionGroup": f"{prefix}_vehicle_position_observations",
                                "fieldPath": "raw_json", "indexes": []}]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prefix")
    args = parser.parse_args()
    print(json.dumps(generate(args.prefix), indent=2))

if __name__ == "__main__": main()
