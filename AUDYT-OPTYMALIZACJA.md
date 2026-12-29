# Audyt optymalizacyjny Mapa2 — co jeszcze da się zoptymalizować

**Data:** 2026-12-26 · **Branch:** `arena/9e646e95-mapa2` (z `main@3d830a2`)
**Metoda:** pełny build Vite + analiza sourcemapów chunków, inwentaryzacja importów,
grep po sieci/pollingu/CI/Workerze. Wszystkie liczby poniżej pochodzą z tego builda,
nie z poprzednich audytów. Baseline: `npm run build` przechodzi (9,3 s),
`npm run typecheck` przechodzi (~20 s).

> To jest audyt **przyrostowy** wobec `AUDYT.md` (2026-12-01) i `AUDYT-2.md`.
> Większość tamtejszych punktów została wdrożona — §2 sprawdza je po kolei na
> dzisiejszym kodzie. Rozdziały 3–6 to wyłącznie to, co **nadal** się da poprawić.

---

## 1. Obraz projektu dziś (pomiar)

| Obszar | Stan zmierzony |
|---|---|
| Kod aplikacji | **90 766 linii** TS/TSX w `src/` (+ ~4,5 k w `worker/`, 27 k w `scripts/`) |
| Testy | **117 plików** `scripts/test-*`, 95 skryptów w `package.json`, Vitest skonfigurowany |
| `dist/` (bez paczki GTFS, której lokalnie nie ma) | **3,4 MB**, 55 plików w `assets/` |
| Initial load (HTML + preloadowane JS/CSS) | **962 kB raw / ~291 kB gzip** |
| Fonty preloadowane (`latin`) | +65 kB (Manrope 25 kB + JetBrains Mono 40 kB) → **~1,03 MB / ~356 kB** do pierwszego malowania |
| Build | 9,3 s, 2407 modułów |

### Chunki w initial load (z `dist/index.html`)

| Chunk | Raw | gzip | Uwaga |
|---|---:|---:|---|
| `index-*.js` (entry) | 447 kB | 146,6 kB | cały `MapPlanerApp` + `gtfsStore` + `MapInfoSidebar` |
| `vendor-react` | 192 kB | 60,4 kB | OK, niezastępowalny |
| `vendor-luxon` | 71 kB | 22,2 kB | **do wyjęcia z initial** — patrz §3.1 |
| `cards-support` | 40 kB | 15,1 kB | **do wyjęcia z initial** — patrz §3.2 |
| `vendor-icons` (lucide) | 40 kB | 12,8 kB | OK (jeden wspólny chunk, nie dziesiątki requestów) |
| `index-*.css` | 165 kB | 31,2 kB | Tailwind + Leaflet + 1599 linii własnego CSS |
| `vite-helpers` + `themeBoot` + HTML | ~6 kB | ~2,8 kB | OK |

### Chunki leniwe — najważniejsze

| Chunk | Raw | gzip | Kiedy pobierany |
|---|---:|---:|---|
| `vendor-pdf` (jsPDF+pako) | 392 kB | 129 kB | tylko przy eksporcie PDF — dobrze |
| `route-overrides` | 314 kB | 50 kB | przy każdym starcie (init korekt tras) — patrz §3.3 |
| `transit-data` | 170 kB | 34 kB | na żądanie / role-prefetch — dobrze |
| `vendor-leaflet` + `MapView` | 150 + 59 kB | 43,5 + 20 kB | przy pierwszym pokazaniu mapy |
| `gtfsWorker` | 142 kB | 47,7 kB | przy pierwszym planowaniu/parsowaniu — zawiera własny Luxon i React |
| `NewRoutesPanel` | 126 kB | 40,9 kB | panel planisty (w środku `@dnd-kit` ~55 kB gzip) |

### Co siedzi w entry (analiza sourcemapy, rozmiary źródeł)

`MapPlanerApp` 174 kB znaków źródła · `gtfsStore` 128 kB · `MapInfoSidebar` 83 kB ·
`brigadeVerification` 61 kB · `lineRouteOverrides` 42 kB · `analyticsHistoryStore` 40 kB ·
`routeEditorGeometry` 36 kB · `geo` 30 kB. Entry to 107 modułów — to jest powód,
dlaczego initial load jest taki, a nie jeden konkretny „zły” import.

---

## 2. Zweryfikowane jako ZROBIONE (z AUDYT.md / AUDYT-2.md)

Żeby nie audytować drugi raz tego samego, potwierdziłem na kodzie, że wdrożono:

- **Migracja-env** — `process.env.NEXT_PUBLIC_*` zniknęło z `src/`; jedno źródło
  w `src/config/env.ts`, shim z `index.html` usunięty.
- **jsPDF bez `html2canvas`/`canvg`/`dompurify`** — atrapy w
  `scripts/vite-plugin-jspdf-lite.ts`; font Lato tylko subset
  (57 kB asset pobierany przy pierwszym PDF, nie 875 kB base64 w bundlu).
- **Duplikat korekt w Workerze** — stub w `vite.config.ts` + mapa przez
  `postMessage` (`exportOverridesOverlay`); `vendor-pdf` i `transit-data`
  poza initial loadem.
- **CSP + PWA** — CSP przez `<meta>` (bez skryptów inline, motyw jako osobny
  plik), manifest, Service Worker z dwufazowym precache, `ErrorBoundary`
  (też per-widok: `SidebarViewBoundary`).
- **ESLint + Prettier + Vitest** — działają; CI na PR (`ci.yml`) odpala pełne
  `npm test`. **Planer podróży ma testy** (`scripts/test-journey-planner.ts`
  w `test:unit`) — ryzyko nr 1 z AUDYT-2 zamknięte.
- **Skala typograficzna** — `@theme` w `globals.css`, arbitralne rozmiary tekstu
  prawie zniknęły z komponentów (pilnuje test).
- **Sieć odporna** — `AbortSignal.timeout` w `lineRouteOverrides.ts` (GitHub),
  `fetchWithRetry` dla GTFS-RT / brygad / pozycji ODT, pauza pollingu w tle
  i backoff w `runtimeHub`, sygnatura floty FNV-1a (bez wielkich stringów).
- **Cache trwały** — geokodowanie, trasy piesze OSRM i Overpass mają
  `PersistentCache` w IndexedDB (nie tylko pamięć, jak w AUDYT-2).
- **Role-prefetch** — `main.tsx` pobiera migawki zależnie od roli
  (`startupPrefetchKeys`); pasażer nie płaci za sygnalizację/zawracania.
- **Store'y** — Zustand dla preferencji per rola i nawigacji sidebara
  (świadomie nie więcej — reszta w §6).
- **Token GitHub** tylko w `sessionStorage`; `window.fetch` już nie jest
  monkey-patchowany (`embeddedGtfs.ts` rejestruje URL wprost).

---

## 3. Bundle — co jeszcze da się odjąć (kolejność od najpewniejszego zysku)

### 3.1 Luxon w initial loadzie **i** w Workerze 🔴 (~−22 kB gzip na starcie, ~−45 kB w Workerze)

`vendor-luxon` (71 kB / 22 kB gzip) trafia do preloadu, bo importują go moduły
grafa wejściowego: `gtfsStore`, `brigadeVerification`, `schedule`, `gtfsRt`,
`liveBusProgress` (+ w Workerze dodatkowo `gtfsArchiveParser` i
`journeyPlannerCore`). W sumie 24 pliki, ale realnie używane API to wąski
podzbiór: `DateTime.now/fromMillis/fromFormat(...).setZone(ZONE)`,
`.startOf("day")`, `.toFormat("yyyyLLdd"|"yyyyMMdd"|"yyyy-MM-dd")` i daty ISO —
czyli dokładnie to, co `src/lib/core/time.ts` już umie na `Intl.DateTimeFormat`
(`warsawDayKey`, `warsawMinutesToMs`) albo umiało być dopisane w godzinę
(np. `warsawDayStartMs`, `formatYyyyLlDd`).

- **Fix:** wyciągnąć helpery do `core/time.ts`, podmienić użycia w modułach
  entry+worker. Panele leniwe (BrigadesPanel, GtfsSchedule…) mogą Luxona
  używać dalej — wtedy chunk zostaje, ale **nie jest preloadowany**.
- **Zysk:** −22 kB gzip z pierwszego malowania; `gtfsWorker` z 142 kB spada
  o ~⅓ (Luxon to 262 kB z 653 kB źródeł Workera). Mniej parsowania JS na
  słabym telefonie.
- **Ryzyko:** strefa Europe/Warsaw i dni DST — ale repo ma na to testy
  (`test:brigades-date`, `test:live-delay`, `test:traveler…` itd.), a
  `warsawMinutesToMs` już obsługuje zmianę czasu poprawnie.
- **Wysiłek:** 0,5–2 dni (najwięcej w `schedule.ts`, który używa też
  `plus({hours})`/`diff` — tam helper `addHoursUtcMs` wystarczy).

### 3.2 `cards-support` wraca do initiala przez `schedule.ts` 🟠 (−15 kB gzip)

Reguła `manualChunks` zakłada, że moduły `delay/lineLegend/schedule/…`
trafiają do bundla wyłącznie przez leniwe karty. Tymczasem `MapPlanerApp`
importuje `schedule.ts` **statycznie** (ustawienia harmonogramu,
`scheduleSummaryLines`), więc cały chunk `cards-support` (40 kB) ląduje
w preloadzie entry — odwrotnie niż zamierzono.

- **Fix:** wydzielić z `schedule.ts` mały moduł startowy (domyślne ustawienia
  + klucz storage + linie podsumowania, bez Luxona — patrz też 3.1), albo
  ładować ustawienia harmonogramu leniwie przy pierwszym użyciu. Reszta
  `cards-support` zostaje leniwa.
- **Zysk:** −15 kB gzip z initiala. **Wysiłek:** godziny.

### 3.3 Korekty tras: ten sam plik pobierany **dwa razy** przy każdym starcie 🔴

Największy pojedynczy marnotrawstwo transferu w aplikacji:

1. `initLineRouteOverrides()` przy starcie pobiera wbudowany chunk
   `route-overrides` (314 kB / 50 kB gzip, 22 korekty, ~7,6 tys. punktów),
2. po czym `refreshRemoteLineRouteOverrides(false)` **zawsze** odpytuje
   kolejno: dev-API `/api/line-route-overrides` (w produkcji Pages/Workera
   to pewny 404 — strata do 2,5 s i requesta), opcjonalny custom URL,
   a na końcu `raw.githubusercontent.com` — **cały plik źródłowy
   927 kB** (sformatowany), z twardym `cache: "no-store"`,
3. i zapisuje go w całości do IndexedDB (structured clone),
   **nawet gdy się nie zmienił**. Znacznik `lastRemoteFetchAt` jest
   zapisywany, ale nigdy nie jest czytywany jako bramka TTL.

- **Fix (godziny, bez zmiany formatu):**
  - bramka TTL: jeśli `lastRemoteFetchAt` z dziś/wczoraj i brak tokena —
    pomiń refresh w tle (świeżość „wczoraj” wystarcza trasom, które i tak
    są w bundlu z builda dzień wcześniej),
  - pomiń próbę dev-API, gdy build nie jest dev (flaga z `config/env.ts`),
  - dla GET z GitHub Raw/`VITE_ROUTE_OVERRIDES_URL` użyj warunkowego
    pobrania (ETag/`If-None-Match`) zamiast `no-store` dla każdego zapytania,
  - porównaj `updatedAt`/hash przed `rebuildMerged` + `idbSetKv` — nie
    przepisuj identycznego pliku.
- **Zysk:** przy każdym powrocie użytkownika −1 request (404) i do
  ~900 kB pobierania+parsowania+klonowania, których nie trzeba było robić.
- **Opcja na później:** kwantyzacja współrzędnych do 5 miejsc po przecinku
  (~1 m — niewidoczne na grubości linii): 314→308 kB raw, 50→45 kB gzip.
  Mały zysk; większy da dopiero podział pliku per linia (fetch na żądanie
  tylko linii widocznej w edytorze) — patrz §7 P2. Format pliku jest
  zapisywany przez edytor, więc zmiana formatu wymaga migracji zapisu.

### 3.4 `fflate` wklejony do 4 chunków naraz 🟠

Z sourcemapów: `fflate` występuje w `gtfsWorker`, `vendor-pdf`,
`gtfsArchiveParser`, `ScheduleDiffDialog` i `customGtfsLines`.
Każdy leniwy chunk niesie własną kopię (drzewo-wstrząs usuwa tylko część),
a cache przeglądarki nie deduplikuje tych samych bajtów w różnych plikach —
otwarcie trzech paneli pobiera bibliotekę ZIP trzy razy. (W Workerze kopia
jest nieunikniona — osobny kontekst.)

- **Fix:** jedna reguła `manualChunks` → wspólny `vendor-zip` dla
  `fflate` (i świadoma decyzja dla `pako`: jsPDF używa pako, reszta pako
  nie potrzebuje — zostaje w `vendor-pdf`).
- **Zysk:** rzędu 10–20 kB gzip **na każdy dodatkowy** panel GTFS/PDF;
  poprawia też cache'owalność. **Wysiłek:** godziny + pomiar przed/po
  (chunk może pociągnąć `vendor-zip` do awalnych paneli — ten sam
  mechanizm co w 3.2, pilnować preloadu w `dist/index.html`).

### 3.5 React w Workerze + sygnały z builda do naprawy za darmo 🟡

- `gtfsWorker` (142 kB) zawiera `react.production.js`, bo `runtimeHub`
  eksportuje hook `useSharedClock` i Worker importuje ten moduł dla
  `runDeduped`/cache. Podzielić `runtimeHub` na część bez Reacta
  (cache, dedup, event bus, koordynator floty) i hook — Worker przestaje
  ciągnąć Reacta (~5 kB gzip, ale i mniej parsowania przy pierwszym
  planowaniu podróży).
- Build ostrzega o nieskutecznych `import()` `gtfsStore` (statycznie
  importowany przez entry, więc dynamiczny import niczego nie leniwi).
  Albo usunąć te atrapy, albo — docelowo — przenieść ciężkie zapytania
  `gtfsStore` za Workerze (część już tam jest: parsowanie i planer).

### 3.6 CSS 165 kB — da się wyczyścić na marginesie 🟡

- CSS Leafleta (~15 kB źródła) jest importowany w `globals.css` (entry),
  choć `MapView` jest leniwy. Przeniesienie importu do `MapView.tsx`
  wypchnie go do chunka mapy (kosmetyka FOUC — mapa i tak się ładuje
  leniwie, więc ryzyka nie ma dużo). Zysk mały, ale darmowy.
- Własne CSS to 1599 linii — kawałek jest martwy po ewolucji klas
  (np. reguły pod stare warianty markerów). Jedno przejście
  „coverage” w DevTools na żywych widokach + usunięcie niezachodzących
  selektorów da pewnie kilka procent. Nie priorytet.
- Pozostałe klasy arbitralne (2453 w całym `src/`) to dziś głównie
  promienie/gapy/szerokości dialogów — **nie** czasy fontów (te są
  w skali). Nie warto ruszać dla samego CSS; robiłaby to tylko zmiana
  globalnych szerokości dialogów.

### 3.7 Fonty — preload Mono jest za szeroki 🟡

Preloadujemy oba fonty `latin`, choć JetBrains Mono (40 kB) służy głównie
liczbom/godzinom. Opcje: instancjonowanie zmiennych czcionek do wag
faktycznie używanych (fonttools `varLib.instancer`) albo subset Mono do
cyfr+łańcucha łacińskiego. Potencjał: −30–50% z 65 kB preloadu.
Warunek: zmierzyć wcięcia (DevTools → Network: które pliki realnie
pobierają się na typowym ekranie — `latin-ext` dokleja się przy polskich
znakach i to jest zamierzone). Niski priorytet po 3.1/3.2.

### Brak budżetu bundla — regresja jest niewidzialna 🟠

Nie ma żadnej bramki rozmiaru: `chunkSizeWarningLimit` nieustawiony,
żaden test nie sumuje preloadów z `dist/index.html`. `cards-support`
i Luxon **wróciły** do initiala właśnie dlatego, że nikt nie zauważył.
Fix w stylu repo: skrypt `scripts/test-bundle-budget.ts` (jak
`test-pwa`/`test-assets-policy`, które już czytają `dist/`), suma gzip
JS+CSS z preloadów + limity per chunk (`index`, `vendor-pdf` poza
initialem itd.), dopięty do `test:unit`. Godziny pracy, trwała ochrona.

---

## 4. Runtime — mapa, polling, sieć

### 4.1 Interwały poza `runtimeHub` nie pauzują w tle 🟠

Flota (główny poll) jest wzorowa: jeden koordynator, 10 s, backoff,
pauza przy `document.hidden`. Ale 6 innych timerów używa gołego
`setInterval` i odpytują sieć także przy ukrytej karcie (przeglądarka
po 5 min dławi je do 1/min, ale radio i tak się budzi):

| Miejsce | Rytm |
|---|---|
| `MapOverlaysLazy` (odjazdy terminala) | 10 s |
| `AnalyticsPanel` ×2 | 15 s, 60 s |
| `MapPlanerApp` (odświeżanie danych widoku) | 30 s |
| `StopHistoryPanel` | 60 s |
| `BrigadesPanel` | 120 s |
| `MapView` (tick etykiet docelowych) | 30 s (tylko stan, bez sieci) |

Wszystkie da się przepiąć na istniejący `useSharedClock` /
`subscribeSharedClock` z `runtimeHub` (zliczanie współdzielone,
widoczność obsługiwana centralnie) — pół dnia roboty, zero nowych API.

### 4.2 Brak danych polowych (field) — optymalizujemy w ciemno 🟠

Jest `PerfHud` (`?perf=1`) i lokalne `recordTiming` etapów GTFS, ale
**nic nie mierzy realnych użytkowników**: brak LCP/INP/CLS
(`PerformanceObserver` jest dostępny bez zależności), diagnostyka
zapisywana w `sessionStorage` trafia do autora tylko ręcznie
(przycisk „kopiuj raport” w ErrorBoundary). Decyzje „canvas czy DOM”,
„lazy MapView czy nie” są dziś zgadywane.

- **Fix:** lekki beacon (Web Vitals przez `PerformanceObserver`,
  agregaty p75 per ekran) do istniejącego Workera Cloudflare —
  jeden endpoint POST, sampling np. 10%, bez identyfikatorów.
  ~1 dzień. Dopiero z tymi danymi warto robić §6.

### 4.3 Mapa: przystanki wciąż w DOM (świadomie, ale policz) 🟡

`MapView` (3464 linie, `preferCanvas: false`) renderuje przystanki jako
`L.marker`+`divIcon` z cullowaniem do widoku i dokładaniem porcjami
per klatkę (dobrze). Na gęstym środku przy zoom ≥14,5 to nadal setka+
elementów DOM z tooltipami i fokusem klawiaturowym — dlatego canvas
nie jest „oczywistym fixem”: traci się dostępność (fokus, aria-label
per przystanek). Możliwy kompromis: warstwa canvas z kropkami +
jeden DOM-marker tylko dla hover/selected/etykiet w pobliżu.

**Warunek:** najpierw pomiar (§4.2) na słabym urządzeniu — tak jak
w `test-stop-canvas`, który już pilnuje pewnej części tej ścieżki.
Jeśli jank występuje tylko przy pan szybkim panowaniu, wystarczy
istniejący mechanizm `map-busy` (ograniczanie animacji) — nie przebudowa.

### 4.4 Kafle mapy: przyciemnianie OSM w canvasie zamiast ciemnych kafelków 🟡

Tryb ciemny pobiera jasne kafle z `tile.openstreetmap.org` i przyciemnia
każdy w kanwie (`mapTiles.ts`, filtr `ctx.filter`). Działa, jest
szybszy niż filtr CSS (był), ale:

- każdy kafelek = decode PNG + `drawImage` na canvas przy panie/zoomie,
- `tile.openstreetmap.org` w polityce użycia zabrania obciążającego
  używania w aplikacjach — dostawca CDN-a (np. CARTO `dark_all`/
  `light_all`, dane OSM) jest do tego przeznaczony i zwraca gotowe
  ciemne PNG jednym żądaniem mniej pracy po stronie klienta.

- **Fix:** zmiana `TILES` w `services.ts` na CARTO dla light/dark
  (satelita Esri bez zmian — bibliotekę etykiet dokłada się osobno,
  bez zmian). Kolory tras/trasy celnej dobrane są pod obecny raster —
  wymaga przejrzenia kontrastu na nowym podkładzie.
- **Bonus:** CORS-owane kafle CARTO da się cache'ować w SW
  (stale-while-revalidate) — dziś SW celowo nie rusza cross-origin,
  więc mapy przy powrocie są zawsze „zimne”. To największy zysk
  powracającego użytkownika po initial loadzie.

### 4.5 Prefetch ignoruje `Save-Data` i słabe łącza 🟡

Po pierwszej klatce `main.tsx` bezwarunkowo docieka `KursowkiDialog`
(86 kB chunk) + `CoursePreviewCard` + `getGtfsLines()`, a SW fazą 2
doprecache'owuje **wszystkie** assety (~3 MB) — także na
`Save-Data: on` i 2G/3G. Aplikacja nie sprawdza
`navigator.connection` **nigdzie** (grep: zero wystąpień).

- **Fix:** jedna funkcja `prefersDataSaving()` — przy `saveData` lub
  `effectiveType` 2g/3g: pomiń idle-prefetch Kursówek, pomiń
  `PRECACHE_REST` (runtime-cache i tak zapisze assety użyte na żywo),
  migawki pobieraj na żądanie zamiast w tle. Godziny.
- Uwaga: dane **floty** (10 s) celowo zostają — to żywa mapa, nie prefetch.

### 4.6 GTFS — waterfall jest tylko w ścieżce awaryjnej 🟢/🟡

Start jest dobry: archiwum + sparsowana baza z IndexedDB + obserwacje
GPS ruszają równolegle (`loadAndBuild`). Sekwencyjność pojawia się
dopiero, gdy zawiedzie paczka wbudowana: proxy (12 s) → zbiorkom (12 s)
→ stary IndexedDB. Biorąc pod uwagę, że wbudowana paczka jest
same-origin, to dopuszczalne; ewentualny `Promise.any` dla dwóch
źródeł sieciowych skróciłby najgorszy przypadek o ~12 s kosztem
podwójnego pobrania przy sukcesie obu. Niski priorytet.

### 4.7 Retry jest tylko w trzech modułach 🟢

`fetchWithRetry` używają `gtfsRt`, `liveBrigades`, `odtPositions`.
Reszta ma timeouty (dobrze), ale bez ponowień — w praktyce dotyczy
głównie geokodowania/wyszukiwarki miejsc, gdzie użytkownik i tak
ponawia sam. Nie dopłacać złożoności; ewentualnie objąć retry
endpoity historyczne Workera przy pierwszym błędzie 5xx.

---

## 5. Backend (Worker + D1) i CI

### 5.1 `raw_json` trzymany 30 dni, choć potrzebny tylko do 90 minut 🟠

Cron co minutę zapisuje pozycje wraz z surowym JSON-em źródłowym
(`vehicle_position_observations.raw_json NOT NULL`), a retencja kasuje
dopiero po 30 dniach. Komentarz w kodzie sam liczy: ~1,17 kB/wiersz →
90 dni to ~5,8 GB (ponad limit D1 5 GB), czyli 30 dni to rząd
~1,9 GB — z czego surowy JSON to zapewne większość. A `raw_json`
jest czytany wyłącznie przez rebuild (okno: ostatnie 90 minut).

- **Fix:** dwupoziomowa retencja — cron jednym `UPDATE` dziennie/co godzinę
  zeruje `raw_json` (albo `''`) dla wierszy starszych niż np. 2 dni
  (zapisane kolumny parsowane zostają). Kolumna `NOT NULL` wymaga
  migracji do `''` zamiast NULL albo zmiany schematu przy okazji.
- **Zysk:** rząd ~60–80% mniejszego zapisu per wiersz pozycji —
  dokładnie to ograniczenie, które wymusiło skrócenie historii
  z 90 do 30 dni; po fixie można rozważyć powrót do dłuższej historii.
- Do sprawdzenia przy okazji: endpointy historii dla **przeszłych dat**
  zwracają `no-store` (poza `trips`: 30 s) — daty historyczne są
  niezmienne, więc `public, max-age=3600` + Cloudflare Cache ścięłoby
  powtarzalne odczyty D1 dla zapytań wielu użytkowników.

### 5.2 CI dubluje pracę na PR 🟠

Na jednym pull-requestie uruchamiają się równolegle `ci.yml`
(lint + format + `npm test` = typecheck + ~108 skryptów) oraz
`deploy-cloudflare.yml` (typecheck + lint + format + test Workera),
każdy z osobnym `npm ci`. To samo lintowanie/formatowanie liczy się
dwukrotnie, a `deploy.yml` po merge powtarza je trzeci raz.
Do tego `test:unit` to jeden łańcuch `&&` z ~108 uruchomień `tsx` —
sekwencyjnie, bez równoległości, mimo że Vitest (równoległy,
z watch/coverage) jest już skonfigurowany, tylko **nieużywany w CI**,
a 9 plików testowych jest poza `test:unit` (część celowo:
niehermetyczne e2e/real-GTFS).

- **Fix:**
  1. w `deploy-cloudflare.yml` na PR zostawić tylko typecheck Workera
     + `test:worker` (lint/format/typecheck aplikacji już robi `ci.yml`),
  2. w CI puścić `vitest run` dla hermetycznej większości +
     dotychczasowy łańcuch tylko dla plików wyłączonych w
     `vitest.config.ts` — albo podzielić `test:unit` na nazwane grupy
     i odpalać je macierzą (matrix) z cache npm,
  3. rozważyć `workflow_run`/reusable workflow dla builda, zamiast
     przepisywania kroków w trzech miejscach.
- **Zysk:** PR feedback z ~dwóch pełnych przebiegów do jednego +
  testy krócej o równoległość. Ryzyko niskie (same yml-e), efekt
  natychmiastowy przy każdym przyszłym PR-ze.

### 5.3 `public/_headers` dla Cloudflare 🔴 (godzina, duży efekt na produkcji CF)

GitHub Pages nie pozwala nagłówków, więc CSP jest w `<meta>` — ale
wdrożenie na Workerze (base `/`) jest równorzędne, a tam da się
prawdziwe nagłówki: brak pliku `_headers` oznacza brak m.in.
`frame-ancestors 'none'` (w `<meta>` ignorowane), `Permissions-Policy`
i — co ważniejsze — jawnego `Cache-Control: public, max-age=31536000,
immutable` dla `/assets/*` (nazwy z hashem). SW łagodzi to po pierwszej
wizycie, ale pierwsza wizyta po wdrożeniu i tak leci na żywca
każdorazowo bez reguły immutable po stronie CDN-a.
Plik jest ignorowany przez Pages — zero wpływu na drugie wdrożenie.
Przy okazji zweryfikować na produkcji CF, czy assety ściskane są
Brotli (Pages serwuje tylko gzip); jeśli nie — prekompresja jest
osobnym eksperymentem (§7).

---

## 6. Konstrukcja — co naprawdę blokuje dalszy wzrost

### 6.1 Trzy pliki-potwory (stan bez zmian od AUDYT-2, tylko urosły)

| Plik | Linie | Sygnały |
|---|---:|---|
| `MapPlanerApp.tsx` | **4578** | 79× `useState`, 38× `useEffect`, 63× `useCallback` |
| `gtfsStore.ts` | **3606** | store stanów aplikacji (nie Zustand): fetch+parse+cache+brygady+geometria |
| `MapView.tsx` | **3464** | 32× `useEffect`, imperatywny Leaflet |

`React.memo` użyto 5 razy w całym `src/`. Zustand przejął tylko
preferencje roli i nawigację sidebara. Pozostały stan (wybór
przystanku/trasy/wozu, otwarty panel, pozycja kamery, kolejny kurs)
żyje w `MapPlanerApp` i jest przekazywany propami w głąb — każda
zmiana stanu z pollingu (co 10 s) lub wyboru na mapie przerenderowuje
drzewo, które przejmuje propsy (częściowo łagodzą to hooki
`useLiveFleetState` z odrzucaniem niezmienionej sygnatury i
`SidebarViewBoundary`).

**Kolejność bezpieczna (nie odwrotnie):**

1. dodać telemetrię (§4.2) i budżet bundla (§3.7) — inaczej rzeźba w ciemno,
2. wyciągnąć domeny stanu do store'ów Zustand **po selektorze**
   (selekcja, panel boczny, kamera mapy) — po jednej domenie, z testami,
   które już istnieją (`test:render-loop`, `test:store-snapshot-cache`,
   `test:role-store` są gotowym wzorcem),
3. `MapInfoSidebar` (2104 linie, statycznie w entry) — podzielić widoki
   na chunk'i per widok (jak panele leniwe), zachowując powłokę widoczną
   na pierwszym malowaniu,
4. dopiero potem `gtfsStore` → `gtfsFetch`/`gtfsParse`/`gtfsQuery`
   (część parsowania już jest w Workerze — to naturalna granica).

**Eksperyment wart odnotowania:** React Compiler (`@vitejs/plugin-react`
z `babel-plugin-react-compiler`) — nieobecny dziś w ogóle. Przy 5× memo
automatyczna memoizacja paneli mogłaby zdjąć sporą część pracy
re-renderów bez ręcznego owijania. Ryzyko: imperatywny Leaflet/refy —
dlatego próba na jednym-dwóch panelach z `test:render-loop` jako
strażnikiem, nie globalnie.

### 6.2 Drobiazgi narzędziowe

- `npm ci` ostrzega, że `eslint@^9.39.5` jest oznaczone jako deprecated
  — zaplanować migrację ESLint major w osobnym PR (konfiguracja jest
  krótka i świadoma, więc powinno być tanio).
- `package.json`: nazwa `react-vite-tailwind`, wersja `0.0.0` —
  kosmetyka; przydałaby się choćby nazwa pakietu pod przyszłe narzędzia.
- Dokumentacja: `AUDYT.md`/`AUDYT-2.md` oznaczają jako „otwarte” rzeczy
  dawno wdrożone (§2) — dopisać im nagłówek „archiwalne, patrz
  AUDYT-OPTYMALIZACJA”, żeby nikt nie wdrażał ich ponownie.
  `ZMIANY.md` (2426 linii) warto archiwizować rocznikami.

---

## 7. Plan w kolejności wdrażania

### P0 — quick wins (godziny–1 dzień, pewne zyski)

| # | Akcja | Zysk | Wysiłek |
|---|---|---|---|
| 1 | Budżet bundla jako test CI (§3.7) | regresje initiala widoczne od razu | godziny |
| 2 | `_headers` dla CF: immutable assets + `frame-ancestors` (§5.3) | cache CDN, clickjacking, zero ryzyka dla Pages | godzina |
| 3 | Korekty tras: TTL refreshu + brak dev-probe w prod + warunkowe GET (§3.3) | −1 request i do ~900 kB mniej na powrót użytkownika | godziny |
| 4 | `cards-support` poza initialem: mały `schedule` startowy (§3.2) | −15 kB gzip initial | godziny |
| 5 | Interwały → `useSharedClock` (§4.1) | mniej pobrań w tle, jedno miejsce polityki widoczności | godziny |
| 6 | Bramka Save-Data/słabe łącze dla prefetchu i `PRECACHE_REST` (§4.5) | mniej danych na słabych łączach | godziny |
| 7 | Wymienić atrapy dynamicznych importów `gtfsStore` (§3.5) | czystszy build, mniej mylących ostrzeżeń | godzina |

### P1 — pewne zyski, trochę pracy (1–3 dni każdy)

| # | Akcja | Zysk |
|---|---|---|
| 8 | Luxon → helpery `core/time.ts` w grafie entry+Worker (§3.1) | −22 kB gzip initial, Worker mniejszy o ~⅓ |
| 9 | Współdzielony `vendor-zip` (`fflate`) (§3.4) | deduplikacja chunków paneli/PDF |
| 10 | RuntimeHub bez Reacta dla Workera (§3.5) | mniej parsowania w Workerze |
| 11 | CARTO dark/light zamiast OSM+canvas-tint + SW cache kafli (§4.4) | szybsze rysowanie mapy, mapa offline po pierwszej wizycie, zgodność z polityką kafli OSM |
| 12 | Telemetria polowa Web Vitals → Worker (§4.2) | decyzje §6 na danych, nie przeczuciach |
| 13 | D1: dwupoziomowa retencja `raw_json` + cache przeszłych dat (§5.1) | baza mniejsza o rząd wielkości zapisu pozycji; dłuższa możliwa historia; mniej odczytów D1 |
| 14 | CI: usunąć duplikaty lint/typecheck na PR, Vitest równolegle w CI (§5.2) | krótszy feedback PR, mniej minut runnerów |
| 15 | Migracja ESLint major (§6.2) | koniec ostrzeżeń deprecated przy instalacji |

### P2 — strukturalne (tygodnie, dopiero po P0/P1 i telemetrii)

| # | Akcja | Uwaga |
|---|---|---|
| 16 | Store'y per domena (Zustand po selektorze), `MapInfoSidebar` per widok (§6.1) | po jednej domenie, z istniejącymi testami render-loop |
| 17 | Próba React Compiler na panelach (§6.1) | izolowanie, nie globalnie |
| 18 | Canvas przystanków (hybryda z DOM dla fokus/hover) (§4.3) | tylko jeśli telemetria pokaże jank na mapie |
| 19 | Korekty tras poza bundlem: pliki per linia w `public/`, fetch na żądanie edytora + walidacja przy zapisie (§3.3) | zmienia przepływ publikacji na GitHubie — wymaga migracji zapisu |
| 20 | Split `gtfsStore` na fetch/parse/query (§6.1) | granica Worker jest naturalna; robić po 12 |
| 21 | CSS Leafleta do chunka mapy + instancjonowanie fontów (§3.6, §3.7) | kosmetyka rozmiarów |
| 22 | Prekompresja Brotli — **tylko po weryfikacji**, jak serwują CF/Pages (§5.3) | Pages i tak nie poda `.br`; potencjalny zysk głównie na CF |

---

## 8. Czego NIE ruszać

- **`vendor-pdf` (392 kB)** — jest leniwy i potrzebny tylko przy eksporcie;
  przepisywanie na `pdf-lib` to osobny projekt o niepewnym zysku.
- **`index` 447 kB jako cel sam w sobie** — to realny kod aplikacji;
  cięcie ma przyjść z §6 (store'y/lazy widoki), nie z ręcznego
  krojenia chunków.
- **`vendor-react`/`vendor-leaflet`** — rozmiary rynkowe tych bibliotek;
  alternatywy (Preact, maplibre) to zmiana jakościowa, nie optymalizacja.
- **Pollingu floty co 10 s** — to sens aplikacji na żywo; architektura
  (jeden koordynator, dedup, backoff, pauza w tle) jest dobra.
- **Orbitowania `route-overrides` do formatu binarnego** — przy 50 kB
  gzip zysk byłby jednocyfrowy; najpierw P0.3 (nie pobierać ponownie),
  per-liniowy podział tylko jeśli plik urośnie >2×.
- **Przepisywania `MapPlanerApp` hurtem** — bez telemetrii (§4.2) to
  loteria; siatka (testy + budżet + pomiary) już częściowo istnieje,
  dokończyć ją przed rzeźbą.

---

## 9. Ocena ogólna

**Bardzo dobre (potwierdzone pomiarem):** architektura ładowania
(Worker GTFS, IndexedDB z parsowaną bazą, leniwe panele), odporność
sieci (timeouty+retry+backoff+pauza w tle), CSP/PWA/ErrorBoundary,
dostępność z poprzednich audytów, brak `dangerouslySetInnerHTML`,
testy (117 plików, w tym planer podróży).

**Największe pozostałe rezerwy, w kolejności:** (1) ponowne pobieranie
pliku korekt tras przy każdym starcie, (2) Luxon + `cards-support`
w initial loadzie i Workerze, (3) brak bramki rozmiarowej w CI —
przez co regresje 3.1/3.2 przechodzą niezauważone, (4) telemetria
polowa (dziś optymalizacje opierają się na pomiarach laboratoryjnych),
(5) `raw_json` w D1 ograniczający retencję historii.

Po wdrożeniu całego P0 initial load powinien spaść z ~291 do
**~250 kB gzip JS+CSS** (bez fontów), a powracający użytkownik przestać
pobierać ~900 kB korekt tras przy każdym wejściu — to jest więcej niż
daje jakakolwiek pojedyncza zmiana biblioteki.

---

## 10. Status wdrożenia (2026-12-26, branch `arena/9e646e95-mapa2`)

Wdrożono pakiet P0 oraz większość P1/P2. Pomiar po zmianach (build
produkcyjny, gzip): graf wejścia **261 kB** (JS+CSS; było ~291 kB bez
fontów), wszystkie chunki JS 808 kB, `route-overrides` 46,2 kB
(było 50,1 kB), chunk Workera GTFS 142 → **72 kB**, `vendor-luxon`
**usunięty** (pakiet wyrzucony z zależności).

**Zrobione:**

- **Preload Kursówek (główny cel):** `src/lib/kursowkiPreload.ts`
  startuje od razu po renderze (nie w idle) i równolegle z mapą grzeje
  chunki `KursowkiDialog`/`CoursePreviewCard`, linie GTFS oraz katalog
  brygad dla dzisiejszego dnia. `KursowkiDialog` inicjuje się z migawki,
  `BrigadesPanel` zużywa ją raz (initializer stanu + synchroniczne
  `applyResult`) — lista brygad jest od pierwszej klatki, bez spinnera.
  Na Save-Data/2g pełny preload odpala intencja (hover/focus pozycji
  kursówek w sidebarze). Migawka unieważniana przez `gtfs:updated`
  i po północy (panel sam przelicza na zeseedowanej bazie).
- **Luxon → `core/time.ts`:** dodane helpery (`formatWarsawDateId`,
  `parseWarsawDateId`, `warsawDayStartMs`, `shiftWarsawDayStart`,
  `warsawWeekday`, formaty `dd.MM.yyyy`/`cccc, d LLLL yyyy` itd.,
  `warsawLocalCandidates` pod DST). Przepisane entry, Worker GTFS,
  planer podróży, panele i skrypty testowe. `luxon` i `@types/luxon`
  usunięte z `package.json`, `vendor-luxon` z `manualChunks`.
- **`scheduleSettings.ts`:** ustawienia startowe planera wydzielone
  z `schedule.ts`; `MapPlanerApp`/`lastRoute` ich nie ciągną już ze
  statycznego importu ciężkiego modułu (część `cards-support`).
- **Budżet bundla w CI:** `scripts/check-bundle-budget.mjs`
  (`npm run check:bundle`) + kroki w `ci.yml` (PR) i `deploy.yml`.
  Bramki: graf wejścia ≤285 kB gzip, wszystkie chunki JS ≤900 kB,
  pojedynczy chunk ≤165 kB.
- **`public/_headers`** dla Cloudflare Workers Static Assets:
  `/assets/*` immutable rok, HTML/SW `no-cache`, manifest 1 dzień.
- **Korekty tras:** TTL 6 h dla odświeżania w tle + warunkowe GET
  (`If-None-Match`/ETag dla GitHub Raw i custom URL, 304 = tylko
  nowy znacznik czasu). Współrzędne zaokrąglone do 5 miejsc
  (−4,1 kB gzip; edytor publikuje nadal pełną precyzję).
- **Interwały → `subscribeSharedClock`** (jeden timer per rytm,
  ticki pomijane w tle): AnalyticsPanel 15 s/60 s, MapOverlaysLazy
  10 s, MapPlanerApp 30 s i 5 min, StopHistoryPanel 60 s,
  BrigadesPanel 120 s, MapView destinationTick 30 s.
- **Atrapy dynamicznych importów `gtfsStore` → statyczne** w
  komponentach (AnalyticsPanel, HistoricalTripDetail, MapView,
  StopHistoryPanel, VehicleHistory). W `brigadeVerification`,
  `fleetForecast`, `gpsDutyEstimates` import dynamiczny **zostaje
  celowo**: to prawdziwe cykle modułów (Worker GTFS nie może pociągnąć
  `gtfsStore`; `gtfsRt` rejestruje callbacki na top-levelu modułu) —
  statyczna wersja wywalała TDZ w teście GPS.
- **Wspólny `vendor-zip`** (fflate) w `manualChunks`.
- **Service Worker:** bramka Save-Data/2g dla `PRECACHE_REST`
  (leniwe chunki cache'ują się przy pierwszym użyciu) oraz cache
  kafli mapy (OSM/Esri, cache-first, przycinanie do 400 wpisów) —
  mapa działa offline po obejrzaniu obszaru.
- Bramki jakości: `tsc` (app+Worker), ESLint, Prettier i pełne
  `test:unit` przechodzą.

**Świadomie nie wdrożono / zostało:**

- Telemetria Web Vitals → Worker (wymaga nowej tabeli/configu D1
  i zgody na telemetrię — osobna decyzja produktowa).
- Dwupoziomowa retencja `raw_json` w D1 (wymaga migracji schematu
  na produkcji; trigger retencji jest osobną zmianą operacyjną).
- Dedup lint/typecheck między workflowami Cloudflare/deploy/CI
  i migracja ESLint major (osobny PR, ryzyko churnu).
- `schedule.ts` nadal w `cards-support` przez `usePlannerRouting`
  (`calculateJourney` synchronicznie w renderze) — wyniesienie go
  poza gord wymagałoby async przeróbki hooka; jest już bez Luxona.
- Canvas dla przystanków i React Compiler — tylko po telemetrii
  polowej, zgodnie z §8.

## 11. Status wdrożenia (2026-12-29, branch `arena/523580d8-mapa2`)

Druga tura po §10. Punkt wyjścia zweryfikowany świeżym buildem na HEAD
(`ba4928b`): graf wejścia **261,4 kB gzip**, Luxon już usunięty, bramki
zielone. Po tej turze graf wejścia **248,4 kB gzip** (budżet 278,3 kB),
wszystkie chunki JS 811,1 kB — bez wzrostu sumy, czyste przesunięcie
z preloadu do leniwych ścieżek.

**Bundle:**

- **`schedule.ts` → osobny chunk `schedule-core`** (10,7 kB raw / 3,7 kB gzip)
  zamiast całej grupy `cards-support` w grafie wejścia.
- **Usunięto chunk `cards-support`.** Założenie reguły („moduły tylko dla
  kart nad mapą”) przestało być prawdą: `gtfsStore`, `transit`,
  `liveBusProgress`, `courseRoute` i `stopBoard` importują te moduły
  statycznie z entry, więc wymuszona grupa preloadowała na starcie także
  moduły czysto leniwe (`dutyWindowMileage`, `lotsForecast`, `dutyPdfDays`).
  Bez reguły Rollup odkłada je do chunków paneli, a współdzielone trzyma
  w entry — dokładnie tak, jak każe graf.
- **`CourseNavigationHud` leniwy** (render tylko z aktywną nawigacją kursu);
  jako import statyczny ciągnął `delay.ts` (i przez dawną regułę cały
  `cards-support`) do entry.
- **CSS Leafleta przeniesione z `globals.css` do `MapView.tsx`** — arkusz
  (3,5 kB gzip) leci teraz z leniwym chunkem mapy, nie z preloadem.

**Runtime / konstrukcja:**

- **`memo(MapView)`** po stabilizacji propsów w `MapPlanerApp`: ok. 25
  handlerów/funkcji przeszło z inline/plain na `useCallback` (m.in.
  `handleMapClick`, `assignStopToPoint`, `clearMapContent` — przeniesione
  przed użyciem, żeby tablice zależności nie wpadały w TDZ), stała
  `EMPTY_WAYPOINTS`. Render przy tyknięciach niezwiązanych z mapą (toast,
  zegar planera) jest teraz pomijany; tyki floty nadal renderują (świadomie).
- **Widoki sidebara `trip`/`lines`/`kursowki` montują się przy pierwszej
  aktywacji** i zostają zamontowane (stan paneli przetrwa zamknięcie).
  Wcześniej węzły renderowały panele od startu, więc leniwe chunki
  (30 + 18 + 92 kB) pobierały się bez otwarcia widoków.
- **Interwał nawigacji 170 ms** (`usePlannerRouting`) przeszedł na
  `subscribeSharedClock` — nie ticka w ukrytej karcie.
- **`public/_headers`**: nagłówki bezpieczeństwa na `/*`
  (`frame-ancestors 'none'`, `X-Frame-Options`, `nosniff`,
  `Referrer-Policy`, `Permissions-Policy`). Działają na wdrożeniu
  Workers; GitHub Pages plik ignoruje (tam broni SW/meta CSP).

**Backend (Worker + D1):**

- **Dwupoziomowa retencja `raw_json`**: po 7 dniach (`RAW_JSON_RETENTION_DAYS`)
  collector zeruje payload do `'{}'` w tej samej partii co DELETE retencji
  30-dniowej. Kolumna zostaje `NOT NULL` (brak migracji na produkcji),
  konsumenci traktują `{}` jak brak danych; kolumny pozycji/opóźnienia
  zostają. Rebuild i replay świeżych dat działają jak dotąd.
- **Cache zamkniętych zakresów historii**: `positions`, `stops`, `visits`,
  `trips` z zakresem kończącym się przed dziś dostają
  `Cache-Control: public, max-age=86400` (nie `immutable` — ręczny rebuild
  może nadpisać przeszłe dni); zakres z „dziś” bez zmian.

**CI:**

- Wspólny composite action `.github/actions/setup-node` (Node 22 + cache npm)
  zamiast trzech kopii w `ci.yml` / `deploy.yml` / `deploy-cloudflare.yml`.
- `deploy-cloudflare.yml` pomija lint/typecheck na PR-ach (robi je `ci.yml`
  wraz z typecheckiem Workera); przy pushu na main i `workflow_dispatch`
  bramki bronią wdrożenia jak dotąd. `deploy.yml` celowo zostawia swoje
  bramki — cron GTFS i bezpośrednie pushe na main nie przechodzą przez PR CI.

**Świadomie nie wdrożono / zostało:**

- **Split `gtfsStore` (3614 linii)** — naturalne granice to: typy i stałe
  (linie ~64–279) → nowy moduł typów; cykl życia store'a (seed/sync/preview,
  singleton `memoryStore`) ↔ rozwiązywanie kształtów ↔ zapytania
  (`getDutyCatalog`, `getStopDepartures`…). Wymaga osobnego PR-a
  z weryfikacją w przeglądarce; sama kosmetyka typów dawałaby ~4% pliku.
- **`vitest isolate: false`** — odrzucone: wykluczenie `test-shape-repair.ts`
  („zależy od stanu pamięci”) dowodzi, że singletony stanu przeciekałyby
  między plikami testów. Zysk (~22 s) nie jest wart flakiness.
- Telemetria Web Vitals, React Compiler, canvas dla przystanków — nadal
  tylko po danych polowych (§8 bez zmian).
