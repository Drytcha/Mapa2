# Audyt Mapa2 — funkcjonalny i konstrukcyjny
**Data:** 2026-12-01 · **Branch:** `arena/97e9e749-mapa2` (z `main@4d59f51`) · **Build:** ✅ `vite build` przechodzi (7.8 s, 2514 modułów)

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

**< 1 dzień (quick wins):**
- [ ] Migracja `process.env.NEXT_PUBLIC_*` → `import.meta.env.VITE_*` + `define`, usunięcie shima
- [ ] Subset Lato + wycięcie `html2canvas` z jsPDF
- [ ] `tsc --noEmit` + testy w `deploy.yml`
- [ ] Usunięcie duplikatu `line-route-overrides` z Workera

**1–2 tygodnie:**
- [ ] Lazy `transit-data` + podział `index` 443 kB
- [ ] Luxon tylko w Workerze, `L.canvas()` w Leaflecie
- [ ] Cache OSRM/Nominatim w IndexedDB, backoff pollingu, pauza w tle
- [ ] ESLint + Prettier + Vitest dla `scripts/test-*.ts`

**Większe:**
- [ ] Store per rola (Zustand), podział `MapPlanerApp` / `MapView` / `gtfsStore`
- [ ] Service Worker + manifest PWA
- [ ] Sentry / telemetria błędów GTFS i live
