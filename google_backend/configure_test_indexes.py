"""Create isolated test indexes only; never deletes or modifies existing indexes."""
import argparse
import re
import subprocess
from generate_indexes import generate


def commands(project, prefix):
    if not re.fullmatch(r"smoke[a-z0-9]{8,30}", prefix):
        raise ValueError("A unique smoke-prefixed collection name is required")
    result = []
    for index in generate(prefix)["indexes"]:
        command = ["gcloud", "firestore", "indexes", "composite", "create", "--project", project,
                   "--database", "(default)", "--collection-group", index["collectionGroup"],
                   "--query-scope", "collection", "--quiet"]
        for field in index["fields"]:
            command += ["--field-config", f'field-path={field["fieldPath"]},order={field["order"].lower()}']
        result.append(command)
    result.append(["gcloud", "firestore", "indexes", "fields", "update", "raw_json", "--project", project,
                   "--database", "(default)", "--collection-group", f"{prefix}_vehicle_position_observations",
                   "--disable-indexes", "--quiet"])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--prefix", required=True)
    parser.add_argument("--apply", action="store_true", help="Create the isolated test indexes")
    args = parser.parse_args()
    import shlex
    for command in commands(args.project, args.prefix):
        print(shlex.join(command), flush=True)
        if args.apply:
            subprocess.run(command, check=True)
    if not args.apply:
        print("Dry run only; no cloud resources changed.")

if __name__ == "__main__": main()
