# Mapa2 — mapa autobusów Wałbrzycha na żywo

Interaktywna mapa GPS autobusów Wałbrzycha: rozkład GTFS, kursówki/brygady wyprowadzane
**własnym silnikiem z surowego sygnału GPS**, opóźnienia, prędkość, przebieg kursu, przejazdy
przystanków oraz planery (podróży i tras). Trzy role: **pasażer** (domyślna, bez logowania),
**dyspozytor**, **planista**. Cały tekst UI po polsku, strefa `Europe/Warsaw`, formaty `pl-PL`.

> Własne rozwiązanie — **bez livetransport.eu** i innych zewnętrznych baz kursówek.
> Brygada/kursówka powstaje wyłącznie w potoku 6-etapowym z surowego GPS (sekcja 5.3).

## Szybki start

```bash
npm install            # zależności (w repo jest .npmrc z legacy-peer-deps)
bash scripts/fetch-gtfs.sh   # (opcjonalnie) lokalna paczka GTFS full -> public/gtfs/
npm run dev            # http://localhost:5173
```

Bez paczki GTFS aplikacja działa na migawce przystanków i pobiera rozkład z sieci
(oficjalny full → fallback); pełne funkcje offline po pierwszej wizycie (IndexedDB + SW).

## Skrypty

| Skrypt | Opis |
| --- | --- |
| `npm run dev` | serwer deweloperski (host `0.0.0.0`, dozwolone hosty podglądu) |
| `npm run build` | typecheck + build produkcyjny (`postbuild` kopiuje ścieżki dla Pages przy `VITE_STATIC_PAGES=1`) |
| `npm run typecheck` / `lint` / `format` | bramki jakości (TS strict, ESLint, Prettier 100/2) |
| `npm run check:env` | zakaz `process.env` poza `src/config/env.ts` i zakaz słowa-clue zewnętrznych baz |
| `npm test` / `test:unit` | typecheck + Vitest (34 testy: resolver, opóźnienia, geografia, RAPTOR, dekoder GTFS-RT, routing) |
| `bash scripts/fetch-gtfs.sh` | pobranie i walidacja paczki GTFS (wymaga linii 30) |
| `bash scripts/fetch-gtfs.sh --stops-only` | odświeżenie migawki przystanków w `src/data/` |
| `npx wrangler dev` | podgląd Workera (historia + nowe trasy) |

## Architektura

```
src/lib/core    — czyste narzędzia: czas (pl-PL/Warsaw), geo, fetch+retry, hub zdarzeń, IDB
src/lib/engine  — logika domenowa (bez Reacta):
                    gtfsArchiveParser → gtfsStore (seed/parse/IDB)
                    gtfsRt (własny dekoder protobuf) → fleetEnrich (operator/kolor/prędkość)
                    dutyResolver (JEDYNY właściciel kodu brygady) → passageDetector → dutyRoster
                    journeyPlannerCore (RAPTOR-lite), geo (OSRM/Nominatim/Overpass)
src/lib/stores  — zustand: rola/motyw/tekst, widoki sidebaru (routing pushState)
src/components  — mapa Leaflet (canvas), HUD, sidebar, panele (kursówki, planery, analityka…)
worker/         — Cloudflare Worker: cron co minutę (zapis historii do D1), /api/history/*,
                  /api/new-routes (klucz planisty, porównanie stałe-czasowe)
```

### Potok GPS → brygada (6 etapów, sekcja 5.3)

1. **Pobranie** — pozycje (3 próby/backoff/timeout, cache 3 s) + GTFS-RT (8 s), dedupe, pauza w tle.
2. **Walidacja** — odrzucanie per rekord; świeży timestamp tylko (`now−120 s…now+30 s`);
   `delay:0` bez `headsign`/`upcomingStops` **nie jest pomiarem** (`null`, nigdy 0).
3. **Wzbogacenie** — operator z numeru taborowego (MZUK/ŚKA/inny), kolor linii, prędkość
   z dwóch fixów (reset 180 s, `d<6 m → 0`, max 90 km/h, wygładzanie 0,35/0,65).
4. **Dowody brygady** — trip (≤90 s), rozkład (±30 min), sygnał (unikalny), pamięć (12 h),
   historia przejazdów (≥3 przystanki, ≤160 m, ±8 min, przewaga ≥2 → zawsze `inferred`).
5. **Rozstrzygnięcie 1:1** — margines ≥15 pkt, obustronna jednoznaczność;
   `confirmed` → historia; `inferred` (`~kod`) **nigdy** do kursówki/CSV/PDF/statystyk.
6. **Persystencja** — IDB + D1 (retencja 30 dni), osobne batche (50, 3 próby), `raw_json`.

Zakazy: nie sklejamy kodu brygady z `routeName`+`brigade`; jeden wóz = jedna brygada
w dniu rozkładowy (przed 03:00 dzień poprzedni); opóźnienie minus = później.

## Zrodła danych (bez zewnętrznych baz kursówek)

- GTFS full: `https://gtfs.walbrzych.eu/GTFS/ST/GTFS%20(full).zip` (+ fallback `api.zbiorkom.live`)
- Pozycje GPS: `https://api.zbiorkom.live/api6-open/walbrzych/positions/{bbox}`
- GTFS-RT (protobuf): `.../gtfsRealtime/default/vehiclePositions,tripUpdates` — własny dekoder
- Routing: OSRM (driving/FOSSGIS foot), geokodowanie: Nominatim (kolejka 1 req/s, cache IDB),
  sygnalizacje: Overpass; kafle OSM/Esri; publikacja tras: GitHub API (PAT tylko w sessionStorage)

Wszystkie adresy w ` CSP wymienia dokładnie te hosty.

## Role i widoki

- **Pasażer** (domyślna): mapa, linie, kursówki (podgląd), dojazd (RAPTOR), ulubione, ustawienia.
- **Dyspozytor**: + widok „kilometry” (rozliczenie brygad).
- **Planista**: + planer tras, analityka, edycja/nadawanie nowych tras (klucz `x-planner-key`).

Ścieżki (własny routing `pushState`): `/planista`, `/kilometry`, `/ulubione`, `/dojazd`,
`/linie`, `/kursowki`, `/analitycs`, `/historia`, `/nowe-trasy[/<slug>]`, `/ustawienia`,
`/widocznosc`, `/lokalizacja`.

## Wdrożenie

- **GitHub Pages** — `.github/workflows/deploy.yml`: pobranie GTFS (strażnik linii 30),
  bramki, build `VITE_STATIC_PAGES=1` + `NEXT_PUBLIC_BASE_PATH=/Mapa2`, artefakt Pages.
- **Cloudflare Workers** — `.github/workflows/deploy-cloudflare.yml` + `wrangler.toml`
  (assets `./dist`, cron `* * * * *`, D1 `mapa2-history`, sekrety: `PLANNER_WRITE_KEY`,
  `HISTORY_REBUILD_KEY`; PR-y nie dotykają produkcji dzięki preview D1).
- **CI** — `.github/workflows/ci.yml` (typecheck, lint, format, check:env, testy).
- **Przystanki** — `.github/workflows/stops-refresh.yml` (codziennie 04:07, `--stops-only`).

Sekrety wyłącznie jako sekrety repo/Workera — **nigdy** w kodzie i bundlu.

## Testy i jakość

- Vitest (środowisko node): jednoznaczność brygad, semantyka opóźnień, prędkość, detekcja
  przejazdów, parser CSV, geografia, RAPTOR-lite, dekoder GTFS-RT (ręczny protobuf), routing.
- Bramki: `typecheck && lint && format && check:env && test:unit` — muszą być zielone
  przed każdym commitem (Definition of Done).
