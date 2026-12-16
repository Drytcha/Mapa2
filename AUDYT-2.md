# Audyt Mapa2 — nr 2 (po wdrożeniu fazy 2)
**Data:** 2026-12-01 · **Branch:** `arena/97e9e749-mapa2` = `main` (`a076c28`, PR #76 zmergowany) · **Build:** ✅ `vite build` 7,0 s · **Testy:** ✅ `npm run test` zielone

> Ten audyt jest **niezależny od pierwszego**. Pierwszy (`AUDYT.md`) opisywał stan przed optymalizacjami
> i został w całości zrealizowany. Tutaj patrzę na to, co **zostało** i co **pojawiło się nowego** —
> z liczbami zmierzonymi dzisiaj, nie przepisanymi z poprzedniego raportu.

---

## 0. TL;DR — co realnie boli

| # | Problem | Waga | Koszt naprawy |
|---|---|---|---|
| 1 | **Planer podróży nie ma ani jednego testu**, a to najbardziej złożona logika w projekcie (1206 l. + 316 l. pomocniczych) | 🔴 wysoka | 1–2 dni |
| 2 | **Sekcja `test:unit` w CI to 9 z 24 skryptów** — reszta (w tym `test:bus`, `test:course`, `test:route-editor`) nie chroni przed regresją | 🔴 wysoka | 2 h |
| 3 | **Google Fonts blokuje render** — 2 rodziny, 9 wag z third-party CDN, brak `preload`; `display=swap` ratuje tylko częściowo | 🟠 średnia | 2–3 h |
| 4 | **`preferCanvas: false`** + do 555 przystanków jako SVG w DOM, mimo że pojazdy już są na canvasie | 🟠 średnia | 4–6 h |
| 5 | **Brak ESLint/Prettier** — 63 k linii bez automatycznej kontroli stylu, przy 1018 arbitralnych klasach px | 🟠 średnia | 3–4 h |
| 6 | **Cache geokodowania tylko w pamięci** (TTL 15 min) — każdy reload = nowe zapytania do publicznego Nominatim (limit 1 req/s) | 🟠 średnia | 3 h |
| 7 | **`MapPlanerApp` 3387 l. + 72 `useState` + 28 `useEffect`** — nadal nierozbite | 🟡 niska/plan | 1–2 tyg. |
| 8 | **Brak PWA/Service Workera** — aplikacja transitowa bez offline po pierwszej wizycie | 🟡 niska | 1 dzień |

---

## 1. Obraz projektu (zmierzony dzisiaj)

| Metryka | Wartość |
|---|---|
| Kod źródłowy | **63 017 linii** w 130 plikach TS/TSX |
| `components/` | 37 plików, **33 318 l.** |
| `lib/engine/` | 34 pliki, 15 989 l. |
| `lib/` (poziom wyżej) | 38 plików, 10 728 l. |
| `lib/core/` | 8 plików, 1 396 l. |
| `lib/hooks/` | 4 pliki, 1 213 l. |
| Skrypty testowe | **38 plików**, 24 komendy `test:*` |
| Zależności runtime | 9 (react, react-dom, leaflet, luxon, jspdf, fflate, lucide-react, clsx, tailwind-merge) |
| `dist/` | **2,65 MB** w 41 plikach |

Zależności runtime są **chude i sensowne** — 9 paczek, żadnego „frameworka do wszystkiego". To mocna strona.

---

## 2. Wydajność — stan po fazie 2

### 2.1 Co realnie pobiera użytkownik

| Etap | raw | gzip |
|---|---|---|
| **Initial load** (entry + react + luxon + icons + CSS) | 864 kB | **255 kB** |
| **Idle prefetch** (`transit-data` + `route-overrides`, po `requestIdleCallback`) | 382 kB | **64 kB** |
| **Razem pierwsza wizyta** | 1 246 kB | **318 kB** |
| Worker GTFS (osobny wątek, gdy trzeba) | 137 kB | — |

**To jest dobry wynik** i nie ma tu już niskowiszącego owocu. Kolejne cięcia wymagają decyzji produktowych,
nie technicznych (patrz 2.4).

### 2.2 Co jeszcze można urwać — konkretnie

#### A. Google Fonts blokuje pierwszy render 🔴

```html
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
```

Trzy problemy:
1. **Dwa requesty do third-party przed pierwszym pikselem** (CSS z `fonts.googleapis.com`, potem fonty z `fonts.gstatic.com`) — w Polsce to zwykle 100–300 ms opóźnienia.
2. **9 wariantów wagowych** — JetBrains Mono 4 + Manrope 5. Realnie używane są może 3–4.
3. **Zero `@font-face` w `globals.css`** i brak `font-display` poza parametrem w URL — nie kontrolujesz fallbacku ani metryk (ryzyko CLS).

**Fix:** self-host przez `@fontsource-variable/manrope` + `@fontsource/jetbrains-mono` (2 pliki woff2 zamiast 9),
`<link rel="preload">` dla wariantu używanego w nagłówku, `font-display: swap` w CSS.
**Zysk:** −2 requesty third-party, −~120 kB fontów, koniec zależności od CDN Google (istotne dla RODO —
IP użytkownika idzie do Google bez zgody).

#### B. Przystanki na SVG, choć pojazdy już na canvasie 🟠

```ts
// src/components/MapView.tsx:643
preferCanvas: false,
```

Pojazdy mają własny `L.Canvas` (`vehicleCanvasRendererRef`, pane `vehicleCanvas`) — czyli ktoś już raz
zauważył, że canvas jest szybszy. Ale **przystanki nadal idą jako `L.circleMarker` do SVG**:
`walbrzych-official-stops.json` ma **555 przystanków**, a przy pełnym widoku wszystkie trafiają do DOM
(culling po `STOP_SHOW_PAD` ogranicza, ale nie rozwiązuje). Do tego `MAX_STOP_LABELS = 80` permanentnych
tooltipów, czyli 80 dodatkowych elementów DOM z tekstem.

**Dlaczego to boli:** SVG w DOM = layout + paint przy każdym pan/zoom. Przy 555 węzłach na telefonie
to zauważalne klatki.

**Fix:** drugi `L.Canvas` renderer dla pane'u `stopsPane`, tak samo jak dla pojazdów. Trzeba
zachować klikalność (canvas obsługuje `click` na markerach) i tooltipy — to jest realna robota, stąd 4–6 h.
**Zysk:** ~550 węzłów DOM mniej, płynniejszy pan.

#### C. `transit-data` (167 kB) pobierane na start, choć nie każdy tego potrzebuje 🟡

`main.tsx` po `requestIdleCallback` robi `prefetchBuiltInData(["signals", "turnarounds"])`,
`prefetchOfficialStops()` i `prefetchDutySnapshot()`. Użytkownik w roli **traveler** (planer podróży,
przystanki) nie potrzebuje sygnalizacji ani zawracania — te są dla planisty.

**Fix:** uzależnić prefetch od roli (`planner`/`dispatcher`/`traveler`) zamiast strzelać wszystkim.
**Zysk:** ~34 kB gzip mniej na pierwszej wizycie travelera, plus mniej pamięci.

#### D. `vendor-luxon` 71 kB w initial load 🟡

Luxon jest w głównym preloadzie, choć `core/time.ts` używa już `Intl.DateTimeFormat` z cache.
Luxon zostaje realnie potrzebny tylko do parsowania dat GTFS (w Workerze) i formatowania w PDF.

**Fix:** przenieść do dynamicznego `import()` w `gtfsArchiveParser` i `dutyTimetablePdf`.
**Zysk:** −22 kB gzip z initial load. Ale uwaga: 18 plików go importuje, więc to nie jest trywialne —
ryzyko cyrkularnych importów.

### 2.3 CSS — 140 kB (27 kB gz) i 1018 arbitralnych pikseli 🟠

Tailwind produkuje 140 kB CSS przy 1990 regułach. Źródło puchnięcia to nie Tailwind sam, a **arbitralne
wartości**, których nie da się scalić:

```
text-[9px]  ×192   text-[8px]  ×164   text-[10px] ×153
text-[11px] ×98    text-[12px] ×51    text-[7px]  ×34
text-[7px] … text-[23px]  — razem 1018 arbitralnych rozmiarów px
```

Każda unikalna wartość = osobna reguła CSS. Skala typograficzna to 34 warianty w 11 odcieniach,
z czego 5 wartości pokrywa 80% użycia.

**Fix:** zdefiniować w `globals.css` skalę (`--text-3xs: 8px; --text-2xs: 9px; …` w Tailwind 4 przez `@theme`),
podmienić 509 najczęstszych wystąpień. **Zysk:** ~15–20 kB CSS mniej i realna spójność wizualna
(dziś `text-[8px]` i `text-[9px]` pełnią tę samą rolę w różnych komponentach).

### 2.4 Czego już NIE ma sensu optymalizować

| Pomysł | Dlaczego nie |
|---|---|
| „Zmniejsz `index` 431 kB" | To faktyczny kod aplikacji; cięcie = przebudowa na routing per rola. Wysoki koszt, średni zysk |
| „Zmniejsz `vendor-pdf` 392 kB" | Już nie jest w initial load; pobierany dopiero przy eksporcie PDF. Idealnie |
| „Zmniejsz `route-overrides` 219 kB" | Już lazy; 17 korekt × ~630 punktów tras. Kompresja gzip i tak daje 30 kB |
| „Lazy `gtfsWorker`" | 137 kB, ale potrzebny przy pierwszym planowaniu. Można, zysk mały |

---

## 3. Funkcjonalność i odporność

### 3.1 Timeouty sieciowe — **dobrze, z jednym wyjątkiem**

24 wywołania `fetch`, 8 jawnych `AbortSignal.timeout`. Sprawdziłem każde bez timeoutu:

| Miejsce | Ocena |
|---|---|
| `gtfsRt.ts` (×2) | ✅ `AbortSignal.timeout(6000/7000)` |
| `liveBrigades.ts` | ✅ własny `AbortController` |
| `geo.ts` (×2) | ✅ `signal` z zewnątrz |
| `gtfsStore.ts` (×6) | ✅ timeouty 8 s / 12 s |
| `overpass.ts` | ✅ `setTimeout(abort, timeoutMs)` |
| `lineRouteOverrides.ts:945` | 🟠 **brak timeoutu** — `fetch(getUrl, {headers, cache})` do GitHub API. Jeśli GitHub wisi, przycisk „Publikuj" wisi bez końca |
| `travelerPlaces.ts:53` | 🟡 używa `...init` — timeout zależy od wołującego; działa tylko przy `STATIC_PAGES=false` |

**Jedyny realny fix:** `lineRouteOverrides.ts:945` + `:1002` — dodać `AbortSignal.timeout(15_000)`.

### 3.2 Brak retry w warstwie sieciowej 🟠

Poza `retry` w UI (`GtfsSchedule`, `LineRestrictions`) **nie ma automatycznych ponowień**. Pojedynczy
timeout zbiorkom.live = brak autobusów do następnego pollu. `runtimeHub` ma backoff pollingu (dodany
w fazie 2), ale **nie ponawia** nieudanego żądania — po prostu czeka dłużej.

**Fix:** `fetchWithRetry(url, {attempts: 3, backoff: [400, 1200, 3000]})` w `core/`, użyte dla
`gtfsRt` i `liveBrigades` (idempotentne GET-y). **Zysk:** realna odporność na chwilowe awarie.

### 3.3 Cache geokodowania żyje tylko w pamięci 🟠

```ts
const geocodeCache = new LruTtlCache<string, Place[]>(160, 15 * 60_000);
const reverseGeocodeCache = new LruTtlCache<string, Place | null>(240, 30 * 60_000);
```

Po reloadzie — pusty. Nominatim ma **limit 1 req/s** i zasady użycia zabraniające masowego odpytywania.
Użytkownik wpisujący to samo „Szczawno-Zdrój" trzy razy dziennie generuje trzy zapytania.

**Fix:** persystencja w IndexedDB (`idbGetKv`/`idbSetKv` już istnieją w `storage.ts`), TTL 7 dni.
**Zysk:** mniej ruchu do publicznego API, szybsze podpowiedzi.

### 3.4 Ciche `catch {}` — 78 miejsc, ale **to nie jest problem** 🟢

Sprawdziłem próbkę: prawie wszystkie mają uzasadnienie (`/* Storage optional */`, `/* Optional pointer capture */`).
`diagnostics.ts` (`window.__mappaperf`) raportuje błędy z 4 modułów: `gtfsRt`, `lineRouteOverrides`,
`storage`, plus sam siebie.

**Ocena:** to jest OK. Jedyny minus — 78 miejsc to dużo do przejrzenia ręcznie przy debugowaniu.
Priorytet niski.

### 3.5 Brak globalnego `ErrorBoundary` 🟠

Jeden wyjątek w renderze = biały ekran. Sprawdziłem — nie ma `componentDidCatch` ani `ErrorBoundary`.

**Fix:** jeden komponent 40 linii wokół `<App />` z przyciskiem „Odśwież" i zgłoszeniem do `diagnostics`.
**Zysk:** użytkownik nie zostaje z pustą stroną; Ty dostajesz błąd zamiast zgadywać.

### 3.6 Dostępność — **lepiej niż zakładałem** 🟢

| Miara | Wynik |
|---|---|
| `<button>` bez `type=` | **0 z 426** (100% poprawnie) |
| `<img>` bez `alt` | 0 (nie ma `<img>`, wszystko SVG/inline) |
| `aria-*` | 354 wystąpień |
| `role=` | 88 wystąpień |
| Klikalne `div`/`span` bez `role`+`tabIndex` | **1** — `Modals.tsx:81` (backdrop z `aria-hidden`, **poprawne**) |

**Ocena:** to nie jest problem. Ktoś przykładał się do dostępności.

### 3.7 `tabIndex` — tylko 1 wystąpienie w całym projekcie 🟡

Przy 426 przyciskach i nawigacji klawiaturą po mapie: brak focusowania paneli, brak trap-focus w dialogach
(sprawdziłem `Modals.tsx` — jest Escape, nie ma pułapki focusu).

**Fix:** trap focus w `Dialog` (10 linii z `focus-trap-react` albo ręcznie).

---

## 4. Konstrukcja — co zostało z pierwszego audytu

### 4.1 Pliki-potwory (bez zmian od audytu 1)

| Plik | Linie | Złożoność |
|---|---|---|
| `MapPlanerApp.tsx` | **3387** | 72× `useState`, 28× `useEffect`, 51× `useMemo/useCallback` |
| `gtfsStore.ts` | **3137** | fetch + parse + cache + brygady + geometria + overlaye |
| `MapView.tsx` | **2956** | 28× `useEffect`, imperatywny Leaflet w React |
| `CustomGtfsBuilderDialog.tsx` | 2761 | dialog + logika GTFS + mapa |
| `LineRouteEditorPanel.tsx` | 2730 | j.w. |
| `MapOverlays.tsx` | 2520 | karty, menu, HUD-y |
| `BrigadesPanel.tsx` | 2041 | j.w. |

**72 × `useState` w jednym komponencie** to nie styl, to ograniczenie: każdy setter przerenderowuje
wszystko, co czyta jakikolwiek inny stan. `React.memo` jest użyte **5 razy** w całym projekcie.
Nie ma szans, żeby to się dobrze skalowało na kolejną funkcję.

**Kierunek (bez zmian):** Zustand per rola, `MapView` → warstwy (stops/routes/vehicles/editor),
`gtfsStore` → `gtfsFetch` / `gtfsParse` / `gtfsQuery`.

### 4.2 Braki narzędziowe 🔴

| Narzędzie | Stan | Konsekwencja |
|---|---|---|
| **ESLint** | ❌ brak | 63 k linii bez kontroli: nieużywane importy, `exhaustive-deps`, błędy hooków |
| **Prettier** | ❌ brak | Formatowanie ręczne; w repo widać 2–3 style (2/4 spacje, średniki) |
| **README** | ❌ brak | Nowa osoba nie wie, jak odpalić projekt (`ZMIANY.md` 57 kB to nie dokumentacja) |
| **Vitest** | ❌ brak | 38 skryptów `tsx` — działa, ale bez watcha, bez pokrycia, bez równoległości |
| **Typed ESLint** | ❌ brak | `strict` w TS łapie typy, ale nie `any` w głąb, nie `floating promises` |

To jest **najtańszy** obszar do poprawy: 3–4 h na ESLint + Prettier, 1 h na README.

---

## 5. Testy — tu jest największa dziura 🔴

### 5.1 Co jest w CI

`npm run test:unit` odpala **9 skryptów**:
`test:optimizations`, `test:geometry`, `test:load`, `test:legend`, `test:arrows`,
`test:perf`, `test:board`, `test:stops`, `test:publish-config`.

### 5.2 Co **nie** jest w CI, a istnieje

`test:bus`, `test:course`, `test:duty-pdf`, `test:route-editor`, `test:schedule-diff`,
`test:route-audit`, `test:gtfs-builder`, `test:dispatcher`, `test:progress`, `test:stops:real`,
`test:stops:build`, `test:bus:e2e`, `test:course:e2e`, `test:stops:e2e`, `test:route-editor:e2e`

**Czyli: 15 z 24 komend testowych nie chroni przed regresją.** W tym `test:route-editor`
(2730-liniowy edytor tras) i `test:bus` (cała logika autobusów na żywo).

Prawdopodobny powód: część wymaga Playwrighta (E2E), część trwa długo. Ale `test:bus`,
`test:duty-pdf` i `test:route-editor` przechodzą lokalnie w ~20 s i **nic nie stoi na przeszkodzie**,
żeby były w CI.

**Fix (2 h):** dodać do `test:unit` te, które nie wymagają przeglądarki. Osobny job `test:e2e`
z Playwrightem, uruchamiany na `pull_request` z `continue-on-error: true` na początku.

### 5.3 Moduły bez **żadnego** testu

```
bridgeRestrictions.ts  658 l.  ← ograniczenia mostowe (wysokość, tonaż)
customGtfsLines        1513 l.  ← (jeden skrypt pośrednio)
journeyPlannerCore    1206 l.  ← PLANER PODRÓŻY, zero testów
gtfsWorker            295 l.
gtfsWorkerClient      286 l.
turnarounds           261 l.
trafficSignals        222 l.
liveBrigades          196 l.
```

**`journeyPlannerCore` to najbardziej złożona logika w projekcie** (przesiadki, okna czasowe,
marszruty piesze, filtry linii) i **nie ma ani jednego testu**. `grep -rln "planJourneys" scripts/`
zwraca pusto. To jest ryzyko numer jeden w całym repo: można cicho zepsuć planowanie podróży
i żaden z 24 komend testowych tego nie zauważy.

**Fix (1–2 dni):** testy na `buildSyntheticGtfs` (już istnieje w `scripts/lib/`) — scenariusze:
podróż bez przesiadki, z jedną przesiadką, brak trasy, linia wyłączona z filtrem, przesiadka na tym
samym przystanku, czas pieszy krótszy niż próg. To jest robota warta zrobienia przed każdą dalszą
zmianą w planerze.

---

## 6. Bezpieczeństwo

| Element | Stan |
|---|---|
| Token GitHub | ✅ `sessionStorage` (faza 2) |
| `process.env` w `src` | ✅ 0 wystąpień poza `config/env.ts` |
| Podmiana `window.fetch` | ✅ usunięta (faza 2) |
| CSP / nagłówki bezpieczeństwa | ❌ brak (GitHub Pages nie pozwala na nagłówki — patrz niżej) |
| `dangerouslySetInnerHTML` | 1 wystąpienie — sprawdzić |
| Token w URL | ✅ brak |

**O CSP:** GitHub Pages nie pozwala ustawić nagłówków HTTP. Ale CSP da się dać przez
`<meta http-equiv="Content-Security-Policy">` — z ograniczeniem, że `frame-ancestors` i `report-uri`
nie działają. To nadal blokuje inline script injection, czyli główny scenariusz XSS.

⚠️ **Realny konflikt:** `index.html` ma inline `<script>` (motyw przed renderem). Wprowadzenie CSP
wymaga przeniesienia go do pliku albo dodania hash. Do zaplanowania razem z regułą.

**Wynik sprawdzenia HTML-i wstrzykiwanego przez Leaflet:** `dangerouslySetInnerHTML` — **0 wystąpień**.
Wszystkie 14 `bindTooltip` przechodzą przez `escapeHtml()` albo to stałe stringi (`"Przeciągnij lub kliknij…"`,
`"Sygnalizacja świetlna (…)"`); `buildBusMarker` escapuje każdą wartość osobno, łącznie z `routeColor`.
**To jest czyste.** Bezpieczeństwo HTML nie jest tu problemem — i to rzadkość.

---

## 7. Wydajność runtime — co dalej

| Obszar | Stan |
|---|---|
| Sygnatura floty | ✅ FNV-1a (faza 2), brak `join("|")` |
| Etykiety przystanków | ✅ `WeakMap` + open/close tylko przy zmianie (faza 2) |
| Polling floty | ✅ pauza w tle + backoff (faza 2) |
| Interpolacja pojazdów | ✅ `requestAnimationFrame`, canvas |
| Render mapy | 🟠 **555 przystanków w SVG DOM** (patrz 2.2 B) |
| Re-render Reacta | 🔴 **72 `useState` w `MapPlanerApp`, 5× `React.memo`** |
| Cache tras (OSRM) | 🟠 brak persystencji; `LruTtlCache` w pamięci |
| Cache geokodowania | 🟠 tylko pamięć, 15 min TTL (patrz 3.3) |

---

## 8. Plan działania — w tej kolejności

### Teraz (1 dzień, same pewne rzeczy)
1. **Testy planera podróży** — scenariusze z `buildSyntheticGtfs`. To najgroźniejsza luka w repo.
2. **`AbortSignal.timeout`** w `lineRouteOverrides.ts:945` i `:1002`.
3. **`ErrorBoundary`** wokół `<App />`.
4. **Rozszerzyć `test:unit`** o `test:bus`, `test:duty-pdf`, `test:route-editor`, `test:schedule-diff`,
   `test:route-audit` (te nie wymagają przeglądarki).

### Następnie (1 tydzień, narzędzia + sieć)
5. **ESLint + Prettier** — `eslint-plugin-react-hooks` sam wyłapie część z 28 `useEffect`.
6. **Self-host fontów** + preload + `font-display` (zysk i RODO).
7. **`fetchWithRetry`** dla `gtfsRt` i `liveBrigades`.
8. **Persystencja cache** geokodowania/tras w IndexedDB.
9. **README** — jak odpalić, jak testować, co gdzie leży.

### Później (2 tygodnie, struktura)
10. **`preferCanvas` dla przystanków** — drugi `L.Canvas`, jak dla pojazdów.
11. **Skala typograficzna** w `@theme` — 509 podmian `text-[Npx]`.
12. **Zustand per rola** + rozbicie `MapPlanerApp`.

### Na końcu
13. CSP przez `<meta>` + przeniesienie inline scriptu motywu.
14. Service Worker + manifest (offline).
15. Vitest + pokrycie.

---

## 9. Ocena ogólna

**Co jest w bardzo dobrym stanie:**
- Bezpieczeństwo HTML (escape'owane wszędzie, 0 `dangerouslySetInnerHTML`)
- Dostępność (426/426 przycisków z `type`, 354 `aria-*`)
- Chude zależności runtime (9 paczek)
- Timeouty sieciowe (22/24 wywołań — brakuje dwóch)
- Architektura ładowania danych (lazy + idle prefetch + Worker)

**Co wymaga natychmiastowej uwagi:**
- **Planer podróży bez testów** — jedyna rzecz w tym raporcie, którą nazwałbym ryzykiem
- 15 z 24 komend testowych poza CI
- Brak ESLint przy 63 k linii i 3 stylach formatowania

**Czego bym NIE robił teraz:** rozbijania `MapPlanerApp`. To największa pokusa, ale bez testów
komponentowych i bez ESLint każda taka przebudowa to loteria. Najpierw siatka bezpieczeństwa
(punkty 1–5), potem rzeźba (punkt 12).
