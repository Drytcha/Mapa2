#!/usr/bin/env bash
# Pobiera oficjalną paczkę GTFS Wałbrzycha do wskazanego pliku.
#
# Dlaczego osobny skrypt: build bez wbudowanej paczki traci linię 30 (brygady
# 30/01 i 30/02 od 1 grudnia) oraz linie planistyczne S1-S4, więc KAŻDE
# wdrożenie (GitHub Pages i Cloudflare Workers) musi ją mieć. Logika żyła tylko
# w `.github/workflows/deploy.yml`; drugi pipeline kopiowałby ją w ciemno.
#
# Użycie:
#   scripts/fetch-gtfs.sh [cel.zip] [snapshot-zapasowy.zip]
# Domyślnie: src/assets/walbrzych-gtfs.zip i data/fallback/walbrzych-gtfs.zip
#
# Kod wyjścia: 0 = paczka gotowa, 1 = brak danych i brak snapshotu w repo.
set -uo pipefail

DEST="${1:-src/assets/walbrzych-gtfs.zip}"
FALLBACK="${2:-data/fallback/walbrzych-gtfs.zip}"

mkdir -p "$(dirname "$DEST")"
tmp="$(mktemp /tmp/gtfs.XXXXXX.zip)"

valid_gtfs() {
  local file="$1"
  [ -f "$file" ] || return 1
  unzip -tq "$file" > /dev/null 2>&1 || return 1
  unzip -l "$file" > /tmp/gtfs-list.txt 2>/dev/null || return 1
  grep -qE '[[:space:]]stops\.txt$' /tmp/gtfs-list.txt || return 1
  grep -qE '[[:space:]]routes\.txt$' /tmp/gtfs-list.txt || return 1
  return 0
}

# gtfs.walbrzych.eu ma certyfikat niepasujący do hostname (curl 60), dlatego -k
# tylko dla tej domeny. Integralność sprawdzamy unzipem, nie TLS-em.
# WAŻNE: aplikacja potrzebuje paczki "GTFS (full).zip" — publiczny "GTFS.zip"
# NIE zawiera linii 30 ani S1-S4, więc "full" musi być PIERWSZY na liście.
urls="
  https://gtfs.walbrzych.eu/GTFS/ST/GTFS%20(full).zip
  http://gtfs.walbrzych.eu/GTFS/ST/GTFS%20(full).zip
  https://gtfs.walbrzych.eu/GTFS/ST/GTFS.zip
  http://gtfs.walbrzych.eu/GTFS/ST/GTFS.zip
  https://gtfs.walbrzych.eu/GTFS/ST/GTFS
"
used_url=""

for url in $urls; do
  echo "::group:: Próba: $url"
  args=(-fL --retry 3 --retry-delay 5 --connect-timeout 15 --max-time 300 -A "Mozilla/5.0 (CI; Mapa2)")
  if [[ "$url" == *"gtfs.walbrzych.eu"* ]]; then
    args+=(-k)
  fi
  if curl "${args[@]}" "$url" -o "$tmp" && valid_gtfs "$tmp"; then
    cp "$tmp" "$DEST"
    echo "Pobrano z: $url"
    used_url="$url"
    echo "::endgroup::"
    break
  fi
  echo "Nieudane: $url"
  rm -f "$tmp"
  tmp="$(mktemp /tmp/gtfs.XXXXXX.zip)"
  echo "::endgroup::"
done

if [ -z "$used_url" ]; then
  if valid_gtfs "$FALLBACK"; then
    echo "::warning title=GTFS:: Źródła niedostępne – używam snapshotu z repo ($FALLBACK)"
    cp "$FALLBACK" "$DEST"
  else
    echo "::error title=GTFS:: Brak danych i brak snapshotu w $FALLBACK"
    rm -f "$tmp"
    exit 1
  fi
fi
rm -f "$tmp"

chmod 644 "$DEST"
ls -lh "$DEST"

if [[ "$used_url" != *"(full)"* && -n "$used_url" ]]; then
  echo "::warning title=GTFS:: Użyto zwykłego GTFS bez wariantu (full): brak linii 30 i S1-S4"
fi

# Kontrola kompletności: czy brygady linii 30 (30/01, 30/02) są w paczce,
# gdy feed obejmuje 1 grudnia 2026 lub później.
feed_end="$(unzip -p "$DEST" feed_info.txt 2>/dev/null | tr -d '\r' | awk -F, 'NR==2{print $5}')"
blocks_30="$(unzip -p "$DEST" trips.txt 2>/dev/null | tr -d '\r' | grep -cE '(^|,)"?30/0[0-9]"?(,|$)' || true)"
echo "feed_end_date=${feed_end:-?}  kursy brygad 30/0x w paczce: ${blocks_30:-0}"
if [ "${feed_end:-0}" -ge 20261201 ] 2>/dev/null && [ "${blocks_30:-0}" -eq 0 ]; then
  echo "::error title=GTFS:: Feed obejmuje grudzień, ale brak brygad 30/01 i 30/02 (linia 30). Pobrano niepełną paczkę."
  exit 1
fi

npx --no-install tsx scripts/validate-deployed-gtfs.ts "$DEST" || exit 1
echo "GTFS gotowy: $DEST"
