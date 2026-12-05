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
                "fields": [{"fieldPath": field, "order": "ASCENDING"} for field in fields]}
    return {"indexes": [
        index("vehicle_position_observations", ["vehicle_id", "date_id", "observed_ms"]),
        index("stop_observations", ["line", "date_id"]),
        index("stop_observations", ["vehicle_id", "date_id"]),
        index("stop_observations", ["line", "vehicle_id", "date_id"]),
    ], "fieldOverrides": [{"collectionGroup": f"{prefix}_vehicle_position_observations",
                            "fieldPath": "raw_json", "indexes": []}]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prefix")
    args = parser.parse_args()
    print(json.dumps(generate(args.prefix), indent=2))

if __name__ == "__main__": main()
