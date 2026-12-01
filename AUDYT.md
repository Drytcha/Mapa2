# Audyt Mapa2 — funkcjonalny i konstrukcyjny
**Data:** 2026-12-01 · **Branch:** `arena/97e9e749-mapa2` (z `main@4d59f51`) · **Build:** ✅ `vite build` (7.0 s)

> **Status wdrożenia:** punkty §2.1, §2.2, §2.3, §2.4, §2.5 oraz quick-winy z §3.1 są
> **zrobione** — szczegóły, liczby przed/po i lista commitów w §6. Otwarte zostają
> przebudowy z §4 (podział `MapPlanerApp` / `gtfsStore` / `MapView`) i reszta §3.2.

## 1. Obraz projektu

| Obszar | Stan |
|---|---|
| Stack | React 19 + Vite 7 + Tailwind 4 + Leaflet 1.9, statyczny GitHub Pages (`/Mapa2/`), bez backendu |
| Rozmiar kodu | **62 170 linii** TS/TSX, ~110 plików w `src/` (37 komponentów, 32 moduły `engine/`, 38 modułów `lib/`) |
| Role | `planner` / `dispatcher` / `traveler` — jeden `MapPlanerApp` obsługuje wszystkie trzy |
| Dane | GTFS Wałbrzych (ZIP, Worker + IndexedDB), GTFS-RT + positions z zbiorkom.live, OSRM, Nominatim, Overpass, livetransport.eu przez proxy |
| `dist/` | **4.1 MB** (patrz §3) |
| Testy | 40+ skryptów w `scripts/`, **brak runnera, brak CI** |

## 2. Krytyczne — zmienić najpierw (bugi funkcjonalne)

### 2.1 `process.env.NEXT_PUBLIC_*` jest martwe w Vite — `STATIC_PAGES` zawsze `false`
**Pliki:** `src/lib/services.ts:2-26`, `src/config/branding.ts:1`, `src/lib/engine/gtfsStore.ts:90`, `src/lib/travelerPlaces.ts:6`, `src/lib/engine/liveBrigades.ts:94` (11 wystąpień)

Vite nie definiuje `process.env`. W bundlu Rollup zamienia to na `var is={}` / `var Rw={}`:
```js
var Rw={}; const da=Rw.NEXT_PUBLIC_STATIC_EXPORT==="1" // zawsze false
```
Shim w `index.html:19-20` (`window.process.env.NEXT_PUBLIC_STATIC_EXPORT="1"`) **nie jest czytany przez bundle** — działa tylko przez przypadek, bo wszystkie odczyty mają fallbacki (`|| "https://router.project-osrm.org"` itd.).

Skutki: martwe gałęzie `STATIC_PAGES` w `gtfsStore` (proxy `/api/transit/gtfs`), `travelerPlaces` (`/api/traveler/...`) i `liveBrigades` — na GitHub Pages te endpointy nie istnieją, więc kod idzie złą ścieżką i ratuje go dopiero fallback.

**Fix:** migracja na `import.meta.env.VITE_*` + `define` w `vite.config.ts`, usunięcie shima z `index.html`. Jeden wzorzec już istnieje poprawnie: `lineRouteOverrides.ts:567` (`import.meta.env.VITE_ROUTE_OVERRIDES_URL`).

### 2.2 Duplikat `line-route-overrides` w bundlu — 2× 219 kB
`dist/assets/line-route-overrides-CX23IB4g.js` i `line-route-overrides-DtONH5Us.js` — identyczne. Jeden egzemplarz ciągnie main, drugi Worker (`gtfsWorker.ts` importuje `lineRouteOverrides`). JSON w repo ma 636 kB i rośnie bez limitu.

**Fix:** jeden chunk współdzielony, albo trzymanie overrides poza bundlem (fetch z `raw.githubusercontent.com` + cache IndexedDB — mechanizm już istnieje w `lineRouteOverrides.ts:706`), a w bundlu tylko pusty `emptyFile()`.

### 2.3 Brak egzekucji testów i typechecka w CI
`.github/workflows/deploy.yml` robi tylko `npm run build` (= `vite build`, **bez `tsc`**). `tsconfig` ma `strict + noUnusedLocals`, ale nic tego nie sprawdza. 40 skryptów testowych (`test:bus`, `test:stops`, …) nigdy nie odpala się automatycznie.

**Fix:** dodać kroki `npx tsc --noEmit` + `npm run test:*` (albo przenieść na Vitest) przed buildem. To najtańsza ochrona przed regresją w `gtfsStore` / `brigadeVerification`.

### 2.4 Token GitHub w `localStorage` + monkey-patch `fetch`
- `lineRouteOverrides.ts` trzyma PAT (`mapplaner.githubPublish.v1`) w `localStorage` — kradzież przez XSS = pełny zapis do repo. Przenieść do `sessionStorage` + ostrzeżenie, albo publikacja tylko przez PR.
- `src/embeddedGtfs.ts:14-30` podmienia globalny `window.fetch` regexem na `data/walbrzych-gtfs.zip` — kruche, psuje każdy inny fetch pasujący do wzorca. Lepiej: bezpośredni `import gtfsUrl from "./assets/walbrzych-gtfs.zip?url"` w `gtfsStore`.

### 2.5 Ciche `catch {}` i brak raportowania błędów
`gtfsRt.ts`, `lineRouteOverrides.ts`, `storage.ts` połykają błędy bez loga. Brak Sentry / telemetrii — nie dowiesz się, że GTFS padł u użytkowników. Dodać `console.error` + `PerfHud` już istnieje jako zalążek.

## 3. Największe optymalizacje (bundle + runtime)

### 3.1 Bundle — liczby z `npm run build`

| Chunk | Rozmiar | gzip | Problem |
|---|---|---|---|
| `latoFont-*.js` | **875 kB** | 437 kB | Cały TTF Lato jako base64 string, tylko do PDF |
| `index-*.js` | 443 kB | 140 kB | `MapPlanerApp` + `MapOverlays` + `gtfsStore` w jednym |
| `vendor-pdf-*.js` | 394 kB | 130 kB | jsPDF |
| `line-route-overrides` ×2 | 2× 219 kB | 2× 31 kB | duplikat (§2.2) |
| `html2canvas.esm` | 201 kB | 47 kB | ciągnięty przez jsPDF, **nigdy nieużywany** (brak `doc.html()`) |
| `vendor-react` | 193 kB | 60 kB | OK |
| `transit-data-*.js` | 171 kB | 34 kB | JSON-y ładowane **eager** dla każdego |
| `index.es` (jsPDF dep) | 159 kB | 53 kB | jw. |
| `vendor-leaflet` | 150 kB | 43 kB | OK |
| `gtfsWorker` | 138 kB | — | OK, ale duplikuje overrides |
| `vendor-luxon` | 71 kB | 22 kB | w głównym chunku, używany w 18 plikach |

**Quick wins (kolejność wg zysku):**
1. **Subset fontu Lato** (tylko PL znaki + cyfry) → 875 kB → ~40 kB. Największy pojedynczy zysk.
2. **Wyciąć `html2canvas`/`dompurify`** z jsPDF (import z `jspdf/dist/jspdf.es.min.js` bez pluginu `html`, albo `pdf-lib`) → −230 kB.
3. **Lazy `transit-data`** — `import()` tylko gdy rola tego wymaga; traveler nie płaci 171 kB.
4. **Rozbić `index` 443 kB** — `gtfsStore`, `MapView`, `MapOverlays` na osobne chunki (już jest `manualChunks`, dodać reguły).
5. **Luxon → `Intl`** — `core/time.ts` już używa cache'owanych `Intl.DateTimeFormat`; Luxon zostaje tylko do parsowania dat GTFS w Workerze (dynamic `import`).
6. **Lucide** — każdy icon to osobny chunk 0.2–0.8 kB (kilkadziesiąt requestów). Ujednolicić importy, rozważyć `vite-plugin-icons` / sprite.

### 3.2 Runtime
- **`useLiveFleetState.ts: fleetSignature()`** — buduje jeden gigantyczny string ze wszystkich pojazdów przy każdym pollu (`join("|")`). Przy ~100 autobusach to alokacja co sekundę. Zastąpić hashowaniem inkrementalnym / porównaniem referencyjnym.
- **Leaflet SVG renderer** — domyślny. Przy ~550 przystankach + poliliniach tras jest wolny. `L.canvas()` dla warstw tras/przystanków da duży zysk przy pan/zoom. Cullowanie przystanków do viewportu (`MapView.tsx: STOP_SHOW_PAD`) już jest — dobrze.
- **Polling bez WebSocket** — `runtimeHub` ma dobre `LruTtlCache` + `runDeduped` + demand (`fast/slow`), ale brak backoffu przy błędach zbiorkom.live i brak `visibilitychange` (polling w tle). Dodać pauzę w tle + wykładniczy backoff.
- **OSRM / Nominatim / Overpass** — publiczne instancje bez SLA i limitów (Nominatim: 1 req/s). Brak cache tras w IndexedDB. Dodać cache + debounce + fallback (np. Valhalla) dla planisty.

## 4. Konstrukcja — co przebudować

| Plik | Linie | Problem |
|---|---|---|
| `MapPlanerApp.tsx` | 3371 | 72× `useState`, prop-drilling do wszystkiego, 3 role w jednym |
| `gtfsStore.ts` | 3134 | God-module: fetch, parse, cache, brygady, geometria, overlaye |
| `MapView.tsx` | 2933 | 28× `useEffect`, imperatywny Leaflet mieszany z React, `forwardRef` + `MapHandle` |
| `MapOverlays.tsx` | 2520 | Karty, menu, HUD-y w jednym pliku |
| `CustomGtfsBuilderDialog.tsx` | 2761 | Dialog + logika GTFS + mapa |
| `LineRouteEditorPanel.tsx` | 2730 | jw. |
| `BrigadesPanel.tsx` | 2041 | jw. |

**Kierunek:** wyciągnąć stan per rola do store (Zustand — lekki, pasuje do `runtimeHub`), `MapView` podzielić na warstwy (stops / routes / vehicles / editor), `gtfsStore` na `gtfsFetch` / `gtfsParse` / `gtfsQuery`. Hooki `useLiveFleetState`, `usePlannerRouting`, `useCourseNavigation` to dobry zalążek — dokończyć.

**Braki ogólne:** brak ESLint/Prettier, brak README (tylko `ZMIANY.md` 57 kB), brak Service Workera / manifestu PWA (offline dla aplikacji transitowej to duży plus), brak CSP, `tsconfig` z `types: ["node"]` tylko po to, by `process`/`Buffer` się kompilowały — po migracji na `import.meta.env` da się to usunąć.

## 5. Plan działania

**< 1 dzień (quick wins):** — ✅ **zrobione** (patrz §6)
- [x] Migracja `process.env.NEXT_PUBLIC_*` → `import.meta.env.VITE_*`, usunięcie shima
- [x] Subset Lato + wycięcie `html2canvas` / `dompurify` / `canvg` z jsPDF
- [x] `tsc --noEmit` + testy w `deploy.yml`
- [x] Usunięcie duplikatu `line-route-overrides` z Workera
- [x] Token GitHub poza `localStorage`, koniec monkey-patcha `fetch`
- [x] Backoff pollingu floty

**1–2 tygodnie:**
- [x] Lazy `transit-data` + `vite-helpers` poza `vendor-pdf` (initial load bez jsPDF)
- [ ] Luxon tylko w Workerze, `L.canvas()` w Leaflecie
- [ ] Cache OSRM/Nominatim w IndexedDB, backoff pollingu, pauza w tle
- [ ] ESLint + Prettier + Vitest dla `scripts/test-*.ts`

**Większe:**
- [ ] Store per rola (Zustand), podział `MapPlanerApp` / `MapView` / `gtfsStore`
- [ ] Service Worker + manifest PWA
- [ ] Sentry / telemetria błędów GTFS i live


---

## 6. Co zostało wdrożone (faza 2)

### 6.1 Bundle — przed / po

| Metryka | Przed audytem | Teraz | Δ |
|---|---|---|---|
| **Initial load (HTML + preload + CSS)** | — | **864 kB raw / 255 kB gzip** | — |
| `vendor-pdf` w initial load | tak (394 kB / 130 kB gz) | **nie** | −130 kB gz |
| `transit-data` w initial load | tak (171 kB / 34 kB gz) | **nie** (lazy `import()`) | −34 kB gz |
| `latoFont` (TTF base64) | 875 kB / 437 kB gz | **0** (asset 57,5 kB pobierany przy 1. PDF) | −437 kB gz |
| `html2canvas.esm` | 201 kB | **0** | −201 kB |
| `index.es` (canvg + core-js) | 159 kB | **0** | −159 kB |
| `purify.es` | 29,6 kB | **0** | −29,6 kB |
| Duplikat `line-route-overrides` | 2× 219 kB | **1×** (Worker dostaje mapę przez `postMessage`) | −219 kB |
| `live-duty-snapshot.json` | 85,8 kB eager | lazy (prefetch po idle) | — |
| `line-route-overrides.json` | 648 kB (sformatowany) | **219 kB** (zminifikowany) | −429 kB |
| **`dist/` łącznie** | **4,1 MB** | **2,7 MB** | **−1,4 MB** |

### 6.2 Co dokładnie zmieniono

**Konfiguracja i środowisko (§2.1)**
- `src/config/env.ts` — jedno źródło prawdy: `import.meta.env.VITE_*` w przeglądarce,
  `process.env` w Node/CI. Usunięto shim `window.process` z `index.html`.
- `scripts/check-env-usage.ts` + `npm run check:env` — blokuje powrót `process.env` do `src/`.
- `src/vite-env.d.ts` — typy `VITE_*` i assetów (`*.zip?url`, `*.woff2?url`, `*.ttf?url`).

**Duplikat overrides w Workerze (§2.2)**
- `exportOverridesOverlay()` niesie w `base` gotową, scaloną mapę korekt; Worker nie
  importuje już `line-route-overrides.json` (wtyczka `workerOverridesStub()` w `vite.config.ts`
  podstawia pusty moduł, żeby Rollup nie wyemitował drugiej kopii).
- Kolejne zapytania do Workera nie wysyłają 219 kB ponownie — tylko numer rewizji.

**CI (§2.3)**
- `.github/workflows/deploy.yml`: przed buildem `npm run typecheck` oraz
  `npm run check:env && npm run test:unit`.
- `npm run test` = `typecheck → check:env → test:unit` (jedna komenda dla człowieka i CI).

**Bezpieczeństwo (§2.4)**
- Token publikacji na GitHubie trzymany wyłącznie w `sessionStorage`; stary zapis
  z `localStorage` jest czytany i przy pierwszym zapisie migrowany i usuwany.
  Test: `scripts/test-publish-config.ts` (w `test:unit`).
- `src/embeddedGtfs.ts` nie podmienia już `window.fetch` — rejestruje adres paczki
  w `src/lib/engine/bundledArchive.ts`, a `gtfsStore` pyta o niego wprost.
  Test regresyjny w `scripts/test-stop-fallback.ts`.

**Diagnostyka (§2.5)**
- `src/lib/core/diagnostics.ts` — pierścień błędów + `window.__mappaperf`; `gtfsStore`,
  `lineRouteOverrides`, `storage`, `gtfsRt` raportują błędy zamiast je połykać.

**PDF i fonty (§3.1 pkt 1–2)**
- `scripts/vite-plugin-jspdf-lite.ts` — atrapy `html2canvas`, `dompurify`, `canvg`
  (błąd dopiero przy realnym wywołaniu, którego jsPDF nie robi).
- `src/assets/fonts/lato-pl-subset.ttf` (57,5 kB) zamiast 656 kB base64 w JS;
  w Node plik czytany z dysku, w przeglądarce `fetch` z cache raz na sesję.

**Leniwe dane i podział chunku (§3.1 pkt 3–4)**
- `builtInData.ts` — rejestr lazy dla `officialStops / signals / turnarounds / dutySnapshot`
  + `prefetchBuiltInData()` po `requestIdleCallback`.
- Kaskada async w `officialStops`, `busStops`, `timetableStops`, `trafficSignals`,
  `turnarounds`, `brigades`, `gtfsStore`.
- `manualChunks`: `transit-data` tylko dla plików ≥ 10 kB; małe JSON-y zostają w entry.
- `vite-helpers` — wyciągnięty `vite/preload-helper`; wcześniej Rollup wkładał go do
  `vendor-pdf`, przez co entry importował cały jsPDF.
- `MapView` ładuje `gtfsStore` przez `import()` (kierunki autobusów w tle).

**Runtime (§3.2)**
- `computeFleetSignature` — FNV-1a zamiast `join("|")` po wszystkich pojazdach;
  `isSameFleetVehicles` porównuje pole-po-polu. Uwzględnia `upcomingStops[0]` i długość
  listy (bez tego flota nie odświeżała się po przejechaniu przystanku).
- `MapView` — `WeakMap` na stanie etykiet przystanków; `openTooltip`/`closeTooltip` tylko
  przy realnej zmianie (wcześniej każde przeliczenie klatki wołało oba).
- Polling floty: pauza przy `document.hidden` (już była) + **nowy wykładniczy backoff**
  po błędach (`computeFleetPollDelay`, sufit 60 s) i natychmiastowy powrót po sukcesie.

**Konstrukcja**
- Usunięto martwy `src/lib/engine/overridesData.ts` (bez konsumenta).
- 7 commitów na branchu; `npm run test` zielone po każdej zmianie.

### 6.3 Co zostaje otwarte

| Priorytet | Zadanie | Uzasadnienie |
|---|---|---|
| Wysoki | Podział `MapPlanerApp` (3379 l.) / `gtfsStore` (3134 l.) / `MapView` (2933 l.) | Zmiana ryzykowna bez testów komponentowych; wymaga stopniowego wyciągania store'a per rola |
| Wysoki | Cache OSRM / Nominatim / Overpass w IndexedDB | Publiczne instancje bez SLA; dotąd tylko `LruTtlCache` w pamięci |
| Średni | `L.canvas()` dla warstw przystanków | ~550 markerów DOM; zysk przy pan/zoom, ale wymaga sprawdzenia klikania w markery |
| Średni | ESLint + Prettier + Vitest | 40 skryptów jako `tsx` działa, ale nie ma watcha ani raportu pokrycia |
| Średni | `Luxon` tylko w Workerze | 71 kB / 22 kB gz w initial load; `core/time.ts` już używa `Intl` |
| Niski | Service Worker + manifest PWA | Aplikacja transitowa bez offline po pierwszej wizycie |
| Niski | Sentry / telemetria | `diagnostics.ts` zbiera błędy tylko lokalnie |
