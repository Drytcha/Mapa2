#!/usr/bin/env bash
# Read-only pomiar bazy D1 `mapa2-history`: które tabele rosną, ile zajmuje wiersz
# pozycji, ile wozów i jak często realnie przychodzą próbki. Zero zapisów do bazy.
#
# Użycie (z katalogu repo, na Twoim komputerze):
#   bash scripts/d1-budget-probe.sh                 # domyślnie: dziś
#   bash scripts/d1-budget-probe.sh 2026-12-06      # wybrany dzień (YYYY-MM-DD)
#   bash scripts/d1-budget-probe.sh 2026-12-06 --json
#
# Wymaga: node + zalogowanego wranglera (`npx wrangler login`), chyba że
# ustawisz CLOUDFLARE_API_TOKEN i CLOUDFLARE_ACCOUNT_ID w środowisku.
set -euo pipefail

cd "$(dirname "$0")/.."

DB_NAME="mapa2-history"
DAY="${1:-}"
JSON_OUT=0
for arg in "$@"; do
  case "$arg" in
    --json) JSON_OUT=1 ;;
    -*) echo "Nieznana opcja: $arg" >&2; exit 2 ;;
    *) DAY="$arg" ;;
  esac
done

# Domyślnie „dziś" w strefie Europe/Warsaw — dokładnie tak, jak liczy to worker.
if [ -z "$DAY" ]; then
  DAY="$(node -e 'console.log(new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw"}).format(new Date()))')"
fi
case "$DAY" in
  [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;;
  *) echo "Data musi być w formacie YYYY-MM-DD (dostałem: $DAY)" >&2; exit 2 ;;
esac

if [ "$JSON_OUT" -eq 1 ]; then
  MODE="--json"
else
  MODE=""
fi

query() {
  # shellcheck disable=SC2086
  npx --yes wrangler@4 d1 execute "$DB_NAME" --remote --command "$1" ${MODE:-} 2>/dev/null
}

echo "== D1: $DB_NAME  |  dzień: $DAY (Europe/Warsaw) =="
echo

echo "-- 1. Wiersze w każdej tabeli tego dnia (vs licznik zapisów w panelu) --"
query "SELECT 'trip_observations' AS tabela, COUNT(*) AS wiersze FROM trip_observations WHERE date_id='$DAY'
 UNION ALL SELECT 'hourly_observations', COUNT(*) FROM hourly_observations WHERE date_id='$DAY'
 UNION ALL SELECT 'vehicle_position_observations', COUNT(*) FROM vehicle_position_observations WHERE date_id='$DAY'
 UNION ALL SELECT 'stop_observations', COUNT(*) FROM stop_observations WHERE date_id='$DAY'
 UNION ALL SELECT 'stop_observation_details', COUNT(*) FROM stop_observation_details WHERE date_id='$DAY'"
echo

echo "-- 2. Rozmiar wiersza pozycji (decyduje o GB, nie o liczbie zapisów) --"
query "SELECT COUNT(*) AS probki,
        CAST(AVG(LENGTH(raw_json)) AS INTEGER) AS sredni_bajtow,
        MAX(LENGTH(raw_json)) AS max_bajtow,
        CAST(SUM(LENGTH(raw_json)) / 1024.0 / 1024.0 AS INTEGER) AS razem_mb
 FROM vehicle_position_observations WHERE date_id='$DAY'"
echo

echo "-- 3. Ile wozów i ile próbek w każdej godzinie --"
query "SELECT strftime('%H', datetime(observed_ms / 1000, 'unixepoch', '+1 hour')) AS godzina,
        COUNT(DISTINCT vehicle_id) AS wozy,
        COUNT(*) AS probki
 FROM vehicle_position_observations WHERE date_id='$DAY'
 GROUP BY godzina ORDER BY godzina"
echo

echo "-- 4. Realny odstęp między próbkami tego samego wozu --"
query "SELECT ROUND(AVG(diff) / 1000.0, 1) AS srednio_sek,
        MIN(diff) / 1000 AS min_sek,
        MAX(diff) / 1000 AS max_sek,
        COUNT(*) AS przerw
 FROM (SELECT observed_ms - LAG(observed_ms) OVER (PARTITION BY vehicle_id ORDER BY observed_ms) AS diff
       FROM vehicle_position_observations WHERE date_id='$DAY')
 WHERE diff IS NOT NULL"
echo

echo "-- 5. Ile wierszy „przed przystankiem” zebrał stop_observations i ile z nich ma GPS --"
query "SELECT COUNT(*) AS probki,
        SUM(CASE WHEN d.latitude IS NOT NULL THEN 1 ELSE 0 END) AS z_gps,
        COUNT(DISTINCT s.line || '|' || s.vehicle_id) AS wozow
 FROM stop_observations s
 LEFT JOIN stop_observation_details d
   ON s.line = d.line AND s.vehicle_id = d.vehicle_id AND s.stop_name = d.stop_name
  AND s.stop_sequence = d.stop_sequence AND s.scheduled_ms = d.scheduled_ms
  AND s.observed_ms = d.observed_ms
 WHERE s.date_id='$DAY'"
echo
echo "Gotowe. Wklej mi wynik sekcji 1–5 (albo surowy JSON), a policzę realny koszt zapisu przyjazdu."
