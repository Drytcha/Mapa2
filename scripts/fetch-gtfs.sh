#!/usr/bin/env bash
# Pobiera paczkę GTFS Wałbrzych (full) do public/gtfs/gtfs-full.zip i waliduje ją.
# Użycie:
#   bash scripts/fetch-gtfs.sh              # pełna paczka (dla dev/CI build)
#   bash scripts/fetch-gtfs.sh --stops-only # tylko migawka przystanków do src/data/
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT/public/gtfs"
OUT_ZIP="$OUT_DIR/gtfs-full.zip"
URL_PRIMARY='https://gtfs.walbrzych.eu/GTFS/ST/GTFS%20(full).zip'
URL_FALLBACK='https://api.zbiorkom.live/api6-open/walbrzych/gtfs/default'
STOPS_ONLY=0
[[ "${1:-}" == "--stops-only" ]] && STOPS_ONLY=1

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

download() {
  local url="$1"
  local extra="${2:-}"
  echo "Pobieram: $url"
  # shellcheck disable=SC2086
  curl -fsSL $extra --retry 3 --retry-delay 1 --connect-timeout 15 --max-time 120 -o "$TMP" "$url"
}

# Tylko dla gtfs.walbrzych.eu: bywa z certyfikatem wymagającym -k (jak w specyfikacji).
if ! download "$URL_PRIMARY" "-k"; then
  echo "Primary GTFS niedostępny — próbuję fallback."
  download "$URL_FALLBACK"
fi

# Walidacja: poprawny ZIP z wymaganymi plikami CSV.
python3 - "$TMP" <<'PY'
import sys, zipfile
path = sys.argv[1]
try:
    zf = zipfile.ZipFile(path)
except zipfile.BadZipFile:
    print("BLAD: to nie jest poprawny ZIP", file=sys.stderr)
    sys.exit(1)
names = set(zf.namelist())
required = {"routes.txt", "stops.txt", "trips.txt", "stop_times.txt"}
missing = required - names
if missing:
    print(f"BLAD: brak plikow w paczce: {sorted(missing)}", file=sys.stderr)
    sys.exit(1)
print(f"OK: paczka GTFS poprawna ({len(names)} plikow)")
PY

if [[ "$STOPS_ONLY" -eq 1 ]]; then
  python3 - "$TMP" "$ROOT/src/data/walbrzych-official-stops.json" <<'PY'
import csv, io, json, sys, zipfile
zip_path, out_path = sys.argv[1], sys.argv[2]
zf = zipfile.ZipFile(zip_path)

def read(name):
    with zf.open(name) as fh:
        return list(csv.DictReader(io.TextIOWrapper(fh, encoding="utf-8-sig")))

stops = read("stops.txt")
stop_times = read("stop_times.txt")
trips = read("trips.txt")
routes = read("routes.txt")
route_of_trip = {t["trip_id"]: t.get("route_id", "") for t in trips}
line_of_route = {r["route_id"]: (r.get("route_short_name") or "").strip() for r in routes}
lines_by_stop = {}
for st in stop_times:
    line = line_of_route.get(route_of_trip.get(st["trip_id"], ""), "")
    if not line:
        continue
    lines_by_stop.setdefault(st["stop_id"], set()).add(line)

def technical(line):
    return line in {"PRZ", "WY", "ZJ"} or (len(line) <= 2 and not line.isdigit() and not line.startswith("S"))

result = []
for s in stops:
    sid = (s.get("stop_id") or "").strip()
    name = (s.get("stop_name") or "").strip()
    if not sid or not name:
        continue
    try:
        lon, lat = float(s["stop_lon"]), float(s["stop_lat"])
    except (KeyError, ValueError):
        continue
    lines = sorted(l for l in lines_by_stop.get(sid, set()) if not technical(l),
                   key=lambda x: (not x.isdigit(), int(x) if x.isdigit() else x))
    result.append({
        "id": int(sid) if sid.isdigit() else len(result) + 1,
        "name": name,
        "symbol": (s.get("stop_code") or "").strip(),
        "lon": round(lon, 4),
        "lat": round(lat, 4),
        "lines": lines,
    })
result.sort(key=lambda x: x["id"])
# Format stabilny: tablica JSON, jeden rekord w linii, bez BOM.
with open(out_path, "w", encoding="utf-8") as fh:
    fh.write("[\n")
    for i, rec in enumerate(result):
        fh.write("  " + json.dumps(rec, ensure_ascii=False, sort_keys=True))
        fh.write(",\n" if i < len(result) - 1 else "\n")
    fh.write("]\n")
print(f"OK: zapisano {len(result)} przystankow -> {out_path}")
PY
  exit 0
fi

mkdir -p "$OUT_DIR"
mv "$TMP" "$OUT_ZIP"
echo "Zapisano: $OUT_ZIP ($(wc -c < "$OUT_ZIP") bajtów)"
