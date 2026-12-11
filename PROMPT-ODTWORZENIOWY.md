# Prompt odtworzeniowy: Mapa2 — mapa autobusów Wałbrzycha na żywo

> **Jak używać:** wklej cały blok poniżej jako pierwszą wiadomość w nowej sesji, w pustym repozytorium. Prompt jest samowystarczalny: opisuje produkt, architekturę, modele danych, API, UI, konfigurację i kolejność budowy. Nie odwołuje się do obecnego repozytorium (poza sekcją 9, która jest listą błędów do NIEpowtórzenia — tam intencjonalnie cytuję obecny stan).

```markdown
# Zadanie: zbuduj od zera aplikację „Mapa2” — mapa autobusów Wałbrzycha na żywo

Budujesz kompletną aplikację webową od zera w pustym repozytorium. Aplikacja istnieje
już w wersji produkcyjnej (React + Vite + Tailwind + Leaflet, statyczny hosting +
opcjonalny Cloudflare Worker z D1). Twoim zadaniem jest **odtworzenie tej samej
funkcjonalności, architektury i zachowania**, ale bez długu technicznego i błędów
opisanych w sekcji 9. Traktuj ten dokument jako specyfikację produktową i
architektoniczną. Jeśli coś jest niejednoznaczne — sekcje zawierają oznaczenia
**[WERYFIKUJ]** (obecny kod robi tak, ale to warto świadomie potwierdzić) oraz
**[DO POPRAWY]** (obecny kod robi to źle albo niespójnie — zbuduj docelowo).

**Wymóg nadrzędny (czytaj przed sekcją 1):** aplikacja musi **sama pobierać
surowe dane GPS autobusów z Wałbrzycha** z publicznego feedu i **z tych pozycji
wyprowadzać dane pochodne** — brygadę/kursówkę, opóźnienie, prędkość, przebieg
kursu, przejazdy przystanków — zamiast czekać, aż ktoś poda je gotowe. To jest
sedno produktu, a nie dodatek: sekcja **5.3** opisuje pełny, sześcioetapowy potok
„surowe GPS → brygada” wraz z regułami dowodowymi i progami. Żadna inna część
aplikacji nie może tworzyć kodu brygady ani interpretować surowego sygnału
samodzielnie.

Wszystkie teksty interfejsu, komunikaty błędów, etykiety i nazwy plików eksportów
pisz **po polsku** (z polskimi znakami diakrytycznymi). Kod, identyfikatory, nazwy
zmiennych i komentarze w kodzie — po angielsku lub po polsku, konsekwentnie w obrębie
modułu. Strefa czasowa wszędzie: `Europe/Warsaw`. Waluty/formaty liczb: `pl-PL`.

---

## 1. Cel i zakres aplikacji

### 1.1 Co to jest

Interaktywna mapa komunikacji miejskiej Wałbrzycha (Dolny Śląsk, Polska) dla trzech
grup użytkowników:

1. **Pasażer (traveler)** — domyślna rola, bez logowania. Widzi mapę, pozycje GPS
   autobusów MZUK i ŚKA na żywo, przystanki, najbliższe odjazdy, planer podróży
   (A → B z przesiadkami po rozkładzie GTFS), rozkład jazdy, opóźnienia.
   Nie widzi kursówek (brygad służbowych), sygnalizacji świetlnej, zawracania,
   wariantów tras S1–S4 ani narzędzi planisty.
2. **Dyspozytor (dispatcher)** — logowanie „służbowe”. Kursówki i brygady, kalkulator
   kilometrów w przedziale godzin, nadzór floty GPS, historia kursów, ulubione,
   nowe trasy (tylko podgląd), linie. Bo brak uprawnień planisty: bez analityki,
   bez edytora tras, bez raportu ograniczeń wiaduktów.
3. **Planista (planner)** — pełny zestaw: wszystko co dyspozytor plus planer tras
   autobusowych z profilami pojazdów, edytor przebiegu tras (warianty geometrii),
   audyt jakości tras, porównanie rozkładów (diff NS/NH), eksport kursówek do PDF/CSV,
   eksport własnego GTFS (builder), analityka opóźnień, warianty S1–S4 („linie
   planistyczne”), publikacja korekt tras przez GitHub API, raporty, logowanie.

### 1.1a Skąd biorą się dane (i co jest z czego wyprowadzane)

Jedynym źródłem danych o pojazdach jest **publiczny strumień pozycji GPS**
(`api.zbiorkom.live`, bbox Wałbrzycha) plus **GTFS** (rozkład) i **GTFS-RT**
(podpisy kursów). Feed **nie podaje** brygady, przewoźnika, prędkości ani
potwierdzonego kursu — te wartości aplikacja musi **wyprowadzić sama**:

| Dana w UI | Skąd | Metoda |
|---|---|---|
| Pozycja, kierunek jazdy | feed `positions` | bezpośrednio (`location`, `bearing`) |
| Linia i kolor | feed `routeName` + tabela barw | normalizacja + mapa kolorów |
| **Brygada / kursówka** | **wyprowadzona** | 8 dowodów, rozstrzygnięcie 1:1 (sekcja 5.3) |
| **Opóźnienie** | feed `delay` lub GTFS-RT | walidacja `hasUsableDelay`, milisekundy → sekundy |
| **Prędkość** | **wyprowadzona** | dwa kolejne fixy GPS (sekcja 5.3, etap ③) |
| **Przebieg kursu / następne przystanki** | feed `upcomingStops` + GTFS | scalenie z rozkładem |
| **Przejazd przystanku (fakt)** | **wyprowadzony** | detektor `next_advanced`/`dwell` (sekcja 5.12) |
| Przewoźnik (MZUK/ŚKA) | **wyprowadzony** | numer taborowy + nadpisania ręczne |
| Model pojazdu | **wyprowadzony** | numer taborowy (heurystyka) |

To rozróżnienie („co dostajemy” vs „co wyliczamy”) musi być widoczne w kodzie
jako granica modułów: `gtfsRt.ts` (pobranie + walidacja), `fleetEnrich.ts`
(wzbogacenie), `dutyResolver.ts` (brygady), `passageDetector.ts` (przejazdy).

Aplikacja jest **statyczną stroną** (GitHub Pages lub Cloudflare Workers): cała logika,
parsowanie GTFS, planowanie podróży i trwała baza działają w przeglądarce (Web Worker
+ IndexedDB). Opcjonalny Cloudflare Worker dokłada **wspólną** historię kursów w D1
(retencja 30 dni) i API planera nowych tras — aplikacja działa bez niego (wtedy historia
jest lokalna per przeglądarka).

### 1.2 Główne scenariusze użytkownika (user flows)

**F1. Pasażer sprawdza autobus na żywo**
1. Otwiera stronę → mapa Wałbrzycha (ciemny motyw domyślnie), ikony autobusów z
   numerem linii i kolorem opóźnienia.
2. Klika ikonę autobusu → panel boczny „Autobus na żywo”: linia, wóz (numer taborowy),
   przewoźnik, opóźnienie, kierunek, prędkość, przebieg całego kursu (wszystkie
   przystanki od początku do końca, przebyte wyszarzone), kursówka/brygada jeśli
   potwierdzona, „Udostępnij” (kopiowanie linku).
3. Mapa rysuje pełną trasę kursu (odcinek przejechany wygaszony, przed autobusem
   pogrubiony), z zaznaczonym autobusem na osi i statycznymi strzałkami kierunku.

**F2. Pasażer sprawdza przystanek i odjazdy**
1. Klika przystanek → panel „Przystanek”: nazwa, linie, odjazdy pogrupowane po
   liniach i kierunkach, godzina z rozkładu + prognoza GPS z różnicą, litera wariantu
   z oficjalnej legendy (np. `2b`, `5*`, `18q`), „Teraz” / wybór dnia.
2. Klika odjazd → szczegóły: wóz, przewoźnik, kursówka, przebieg kursu, „Trasa do
   przystanku” (przycięcie kursu do wybranego przystanku z czasem jazdy).

**F3. Pasażer planuje podróż A → B**
1. Otwiera panel „Wyznacz dojazd” (rail: ikona). Ustawia start i cel: wyszukiwarka
   przystanków/miejsc, albo kliknięcie na mapie (z reverse geocoding adresu), albo
   „moja lokalizacja”.
2. Ustawia czas: „Od teraz”, konkretna godzina odjazdu lub przyjazdu (tryb now/departure/
   arrival), opcjonalnie z priorytetem „najszybciej” vs „najmniej chodzenia”.
3. Dostaje do 4 propozycji połączeń: odcinek pieszy do przystanku (zweryfikowany po
   sieci pieszej OSRM), przejazd autobusem (z opóźnieniem GPS, jeśli wóz jest na
   trasie), ewentualne przesiadki (≤ 2), odcinek pieszy na końcu. Każdy wariant:
   godzina wyjazdu/przyjazdu, czas łączny, metry chodzenia, liczba przesiadek.
4. Kliknięcie wariantu rysuje go na mapie; kliknięcie autobusu otwiera kartę kursu.
5. Może zapisać miejsce („Dom”, „Praca”) i ostatnią podróż — trwałe w IndexedDB.

**F4. Dyspozytor sprawdza kursówki i brygady**
1. Loguje się (login/hasło dyspozytora) → panel „Kalkulator km kursówki”.
2. Wybiera dzień i zakres godzin → lista kursówek z brygadami, liniami, przewoźnikiem,
   godziną pierwszej i ostatniej jazdy, liczbą kursów; Filtruje po linii/przewoźniku.
3. KLika brygadę → szczegóły: wszystkie kursy brygady w ciągu dnia, przystanki,
   przebieg, eksport PDF/CSV, ręczne korekty przypisania brygad do wozów.
4. Widzi flotę na żywo i rozliczenie km w przedziale godzin (z postojami i jazdą).

**F5. Planista edytuje przebieg trasy**
1. Loguje się jako planista → „Linie autobusowe” → wybiera linię → „Edytuj przebieg”.
2. Edytor na mapie: tryby `vertices`/`draw`/`segment`/`delete`/`box-delete`;
   przesuwanie punktów, dorysowywanie odcinka po drogach (OSRM), zaznaczanie
   prostokątem, cofanie zmian, podgląd oryginału GTFS.
3. Zapisuje korektę lokalnie (IndexedDB + localStorage diff), a „Publikuj” wysyła
   plik `src/data/line-route-overrides.json` do GitHuba przez Contents API
   (wymaga fine-grained PAT z Contents: Read and write; token trzymany wyłącznie
   w sessionStorage).

**F6. Planista analizuje opóźnienia**
1. Panel „Analityka” (planner only): kafelki KPI (liczba wozów, kursów, średnie/
   maksymalne opóźnienie, punktualność), wykresy rozkładu opóźnień, heatmapa godzin,
   filtr przedziału godzin, lista wozów offline, wejście w historię kursu/wariantu.
2. Źródło: lokalne IndexedDB (dane zbierane w trakcie używania aplikacji) + opcjonalne
   API wspólnej historii (Worker) — scalane po kluczu rekordu (sekcja 4.3).

**F7. Każdy użytkownik skanuje QR z linkiem do nowej trasy**
1. Link postaci `/<base>/nowe-trasy/<slug>` (slug 12 znaków, alfabet bez
   `0/O/1/I/L`). Otwiera podgląd trasy „Nowa trasa (nieautoryzowana)” z mapą
   i listą przystanków. Zapis trasy wymaga klucza planisty (nagłówek
   `x-planner-key`).

### 1.3 Przypadki brzegowe (edge cases), które MUSZĄ być obsłużone

- **Kurs po północy** (np. odjazd 24:10 w service day poprzedniego dnia) jest
  widoczny przed północą w „odjazdach” i w planerze; data service day ≠ data
  kalendarzowa.
- **Brak opóźnienia w źródle** (np. linia 30: `delay: 0` bez `headsign` i bez
  rozkładu): opóźnienie `null`, nie „0 = punktualnie”. Kurs nadal trafia do historii.
- **Zmiana czasu letni/zimowy**: godziny liczone per-chwila (offset strefy dla
  konkretnego timestampu), nie stałe +1h/+2h.
- **Brak sieci / tryb offline**: mapa działa do ostatnio wczytanych danych, service
  worker serwuje powłokę i assety, a API/GTFS/live są pomijane przez SW (świeżość
  ważniejsza niż cache); każdy panel ma własny stan „błąd + spróbuj ponownie”.
- **Brak IndexedDB** (tryb prywatny): cała warstwa trwała degraduje się do pamięci,
  bez crasha.
- **Brak klucza API / API zwraca `dbConfigured: false`**: aplikacja działa na
  historii lokalnej, bez błędu dla użytkownika.
- **Przesiadka < 0 minut lub ujemny czas marszu** nie może być zaproponowana.
- **Odrzucony kurs bez pomiaru** nie może wyzerować wcześniej zmierzonego opóźnienia
  (SQL: `COALESCE`/`MAX` z NULL-safe semantyką).
- **Autobus bez potwierdzonej brygady**: nie wolno sklejać `${linia}/${sygnatura}`
  (sygnał operatora bywa tylko sufiksem `01`). Pokazuj „brak potwierdzenia” i
  osobno „dobraną” brygadę (inferred) — ta nie trafia do historii ani kursówki.
- **Wiele przystanków o tej samej nazwie** (perony): dopasowanie po współrzędnych
  z tolerancją, nigdy tylko po nazwie.
- **Linia 30 i pętla** (Wałbrzych ↔ Świebodzice): 40-minutowa przerwa na pętli nie
  jest „postojem na przystanku”; po zawróceniu kurs się kończy, a nie jedzie dalej
  z opóźnieniem +48 min.
- **Puste odpowiedzi feedu** (brak `positions`) nie mogą zerować historii — system
  odtwarza przejazdy z pozycji już zapisanych (dławione raz na 5 min, wersjonowane).
- **Wyścig żądań routingu** (szybkie zmiany punktów): ostatnie żądanie wygrywa,
  poprzednie jest anulowane (AbortController), odpowiedzi out-of-order odrzucane.

---

## 2. Stos technologiczny i zależności

### 2.1 Runtime — pinowane wersje (użyj dokładnie tych majorów)

| Paczka | Wersja | Uzasadnienie |
|---|---|---|
| `react` / `react-dom` | 19.2.x | Równoległe renderowanie, `lazy`/`Suspense`, nowe API `useSyncExternalStore` |
| `zustand` | 5.1.x | Stan preferencji i panelu bocznego po selektorze — bez przerenderowywania mapy (patrz sekcja 3.6); **każdy hook selektora musi zwracać prymityw** (patrz 9.1) |
| `leaflet` | 1.9.4 (+ `@types/leaflet` 1.9.x) | Mapa: kafle raster, panele markerów, canvas dla pojazdów; bez własnej abstrakcji |
| `luxon` | 3.7.x (+ `@types/luxon`) | Parsowanie dat GTFS i strefa `Europe/Warsaw` w złożonych przypadkach (DST, service day); w gorących pętlach UI użyj cache'owanego `Intl` |
| `fflate` | 0.8.x | Dekompresja ZIP GTFS w Workerze (szybkie, małe, synchroniczne API) |
| `jspdf` | 4.2.x | Eksport PDF (kursówki, trasy, timetable); import tylko leniwie |
| `lucide-react` | 1.75.x | Ikony (tree-shake'owalne) |
| `clsx` | 2.1.1 | Składanie klas — **bez `tailwind-merge`** (patrz 9.1) |
| `@fontsource-variable/manrope`, `@fontsource-variable/jetbrains-mono` | 5.3.x | Self-host fontów (2 pliki woff2 per rodzina, tylko `latin` + `latin-ext`) |

**NIE dodawaj:** `tailwind-merge`, `react-router`/`wouter`, `axios`, `date-fns`,
`moment`, `mapbox-gl`, `next`. Routing to własne `history.pushState` + dopasowanie
ścieżek (sekcja 3.4). HTTP to `fetch` + własny `fetchWithRetry`.

### 2.2 Dev / build / test

| Paczka | Wersja | Rola |
|---|---|---|
| `vite` | 7.3.x | Build + dev server |
| `@vitejs/plugin-react` | 5.1.x | JSX + Fast Refresh |
| `@tailwindcss/vite` + `tailwindcss` | 4.1.x | CSS utility, `@theme` (skala typograficzna, paleta) |
| `typescript` | 5.9.3 | `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch` |
| `eslint` + `@eslint/js` + `typescript-eslint` + `eslint-plugin-react-hooks` + `eslint-plugin-react-refresh` | 9.x / 8.x / 5.x / 0.4.x | `0 errors`; budżet ostrzeżeń jawnie w `--max-warnings` |
| `prettier` | 3.10.x | `printWidth 100`, `tabWidth 2`, `semi true`, `doubleQuote`, `trailingComma all`, `endOfLine lf` |
| `vitest` + `@vitest/coverage-v8` | 5.1.x | Drugi runner (watch, pokrycie) na tych samych plikach testowych |
| `tsx` | 4.23.x | Uruchamianie testów i skryptów bez kompilacji (bramka CI) |
| `jsdom` | 31.x | Testy DOM (focus, dialogi) |
| `@types/node` | 22.x | Skrypty Node |
| `playwright-core` | 1.65.x | Tylko testy E2E (poza CI) |

Node **22+** (wymagane `AbortSignal.any`, `AbortSignal.timeout`, `import.meta.glob`,
`import.meta.dirname`).

### 2.3 Backend (opcjonalny)

Cloudflare Worker (TypeScript, bez frameworka) + D1 (SQLite) + Cron Trigger co minutę.
`wrangler` 4.x wołany przez `npx` (nie jako zależność projektu). Compatibility date
`2026-01-01`.

### 2.4 Integracje zewnętrzne (bez kluczy API, publiczne)

| Usługa | Adres | Rola |
|---|---|---|
| GTFS Wałbrzych (ZDKiUM) | `https://gtfs.walbrzych.eu/GTFS/ST/GTFS%20(full).zip` | Rozkład jazdy — **tylko wariant „full”** (publiczny `GTFS.zip` nie ma linii 30 ani S1–S4) |
| zbiorkom.live — pozycje | `https://api.zbiorkom.live/api6-open/walbrzych/positions/16.00,50.55,16.60,50.95` | GPS floty (JSON `{ positions: [...] }`) |
| zbiorkom.live — GTFS-RT | `https://api.zbiorkom.live/api6-open/walbrzych/gtfsRealtime/default/vehiclePositions,tripUpdates` | Protobuf GTFS-RT (własny dekoder, zero zależności) |
| zbiorkom.live — przystanki | `https://api.zbiorkom.live/api6-open/walbrzych/stops` | Lista przystanków feedu |
| zbiorkom.live — GTFS | `https://api.zbiorkom.live/api6-open/walbrzych/gtfs/default` | Awaryjna paczka GTFS (fallback) |
| livetransport.eu | `https://api.livetransport.eu/walbrzych/...` | Kursówki/brygady (CORS tylko dla własnego originu → proxy tekstowe: `r.jina.ai`, `api.allorigins.win/raw`, `api.codetabs.com/v1/proxy`) |
| OSRM (driving) | `https://router.project-osrm.org` | Trasy pojazdów |
| OSRM (foot) | `https://routing.openstreetmap.de/routed-foot` | Dojścia piesze w planerze podróży |
| Nominatim | `https://nominatim.openstreetmap.org` | Geokodowanie (limit 1 req/s — kolejka) |
| Overpass | `https://overpass-api.de/api/interpreter` (+ `overpass.kumi.systems`) | Sygnalizacja, zawracanie, wiadukty |
| Kafle OSM | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Mapa podstawowa (jasna i ciemna po tintowaniu w canvasie) |
| Esri World Imagery | `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}` | Wariant satelitarny |
| GitHub API | `https://api.github.com` | Publikacja korekt tras (PAT użytkownika, sessionStorage) |

Wszystkie adresy z jednego miejsca: `src/config/env.ts` + `src/lib/services.ts`
(zmienne `VITE_*`, sekcja 8). CSP musi wymieniać dokładnie te hosty (sekcja 8.3).

---

## 3. Architektura i struktura projektu

### 3.1 Warstwy

```
src/
├── main.tsx                 # bootstrap: installEmbeddedGtfs(), warmUpStorage(),
│                            #   <ErrorBoundary><App/></ErrorBoundary>, idle prefetch per rola,
│                            #   registerServiceWorker()
├── App.tsx                  # <MapPlanerApp /> (jeden ekran aplikacji)
├── app/
│   ├── globals.css          # Tailwind 4, @theme (skala typograficzna, paleta), warstwy mapy,
│   │                        #   fonty @font-face, ctl-h-* (skalowane wysokości kontrolek)
│   ├── themeBoot.ts         # osobny entry → assets/themeBoot-<hash>.js; motyw + textScale
│   │                        #   PRZED pierwszym renderem (bez mignięcia); BRAK importów z src/
│   ├── serviceWorker.ts     # rejestracja SW (poza dev i single-file)
│   └── sw.template.js       # szablon SW → sw.js (__SW_VERSION__, __PRECACHE_ASSETS__)
├── components/              # tylko komponenty React (+ typy eksportowane)
├── lib/
│   ├── core/                # fundamenty bez zależności od domeny:
│   │                        #   runtimeHub (event bus, LRU+TTL, dedupe, fleet demand, shared clock),
│   │                        #   fetchRetry, persistentCache, storage-agnostic time/int/text/spatial,
│   │                        #   diagnostics (+ window.__mappaperf), perfMarks, cooperative,
│   │                        #   clipboard, dutyCode, historyRoutes, rtEvidence, delayQuality,
│   │                        #   tripDirection, overpass, focus… 
│   ├── engine/              # GTFS i domena transportowa (patrz 3.3)
│   ├── hooks/               # useLiveFleetState, usePlannerRouting, useTravelerJourneyState,
│   │                        #   useCourseNavigation
│   ├── stores/              # Zustand: rolePreferences, sidebarNavigation
│   └── *.ts                 # logika domenowa: geo, schedule, types, data, favorites, fleet,
│                            #   busStops, journeyPlanner(+Core), stopBoard, departureGroups,
│                            #   lineLegend, delay, payment… 
├── config/                  # env.ts, ui.ts (LAYERS), branding.ts, classMerge.ts, transitExemptions.ts
├── data/                    # migawki JSON (przystanki, sygnalizacja, zawracanie, roster brygad,
│                            #   korekty tras)
└── assets/fonts/            # Lato subset TTF (PDF) + licencja OFL
worker/                      # Cloudflare Worker: index.ts, schema.sql, migrations/, stopPassages.ts,
                             #   stopObservations.ts, stopProximity.ts, migrations.ts, tsconfig.json
scripts/                     # testy (105 plików test-*), narzędzia (refresh GTFS, roster, fetch-gtfs.sh),
                             #   pluginy Vite (history-csp, jspdf-lite), fixtures, vitest/setup.ts
public/                      # ikony PWA, manifest.webmanifest
.github/workflows/           # deploy.yml (Pages), deploy-cloudflare.yml, stops-refresh.yml,
                             #   duty-operators.yml, history-rebuild.yml, inspect-live-duties.yml
```

Zasada: **`lib/core` nie zna domeny transportowej; `lib/engine` nie zna Reacta;
`components` nie importuje `worker/`.** Worker importuje wyłącznie czyste moduły z
`src/lib/core/*` i `src/data/*.json` (te same funkcje muszą liczyć identyczne klucze
po obu stronach — pilnuje tego test `test:worker`).

### 3.2 Konwencje nazewnictwa

- Pliki modułów: `camelCase.ts`; komponenty: `PascalCase.tsx`; testy:
  `scripts/test-<obszar>.ts` (kebab-case).
- Typy: `PascalCase`; stałe: `SCREAMING_SNAKE_CASE`; funkcje: `camelCase`,
  czasowniki (`load*`, `ensure*`, `resolve*`, `build*`, `format*`, `get*`).
- Klucze storage: `mapplaner.<obszar>.v<N>` (np. `mapplaner.favorite-buses.v1`,
  `mapplaner.visibility.v3`, `mapplaner.last-route.v4`). Podbicie `N` = świadoma
  migracja; stare klucze czytaj w kodzie migracji, nie zostawiaj martwych.
- Klasy CSS: tylko skala z `@theme` (`text-tiny`, `text-body`, `text-lg2`…);
  **zakaz `text-[13px]`** (pilnuje test `test:type-scale`).
- Konfiguracja z-index: **wyłącznie** `LAYERS` z `src/config/ui.ts`, nigdy `z-[950]`.

### 3.3 Moduły `lib/engine` (dokładny podział odpowiedzialności)

| Modul | Odpowiedzialność |
|---|---|
| `gtfsArchiveParser.ts` | Parser ZIP→CSV→struktury (`routes`, `trips`, `stops`, `stop_times`, `calendar`, `calendar_dates`, `shapes`, `feed_info`, `agency`). CSV z cudzysłowami, BOM, CRLF. Pure, bez DOM |
| `gtfsWorker.ts` | Web Worker: `parseArchive`, `parseShapes` (leniwie), `syncArchive`, `planJourneys`, `abort`. Postęp przez `{type:"progress"}` |
| `gtfsWorkerClient.ts` | Klient Workera: request-id, `AbortController` per żądanie, fallback do wątku głównego gdy `Worker` niedostępny (testy Node), przekazanie `overridesOverlay` |
| `gtfsStore.ts` | Magazyn rozkładu: seed z wbudowanej paczki → `parseArchiveViaWorker` → IndeksedDB (`gtfs_parsed_*`); statusy, `getGtfsLines`, `getDutyCatalog`, `getDutyDetail`, `getStopDepartures`, `getLineRouteGeometry`, `getCoursePreview`, `getVehicleRouteOverlay`, `resolveTripShape`, `shapeForTripStops`, `stopPointFor`, `connectEndsToStops`, `trimShapeToStops`, `ensureShapesReady`, `syncWalbrzychGtfs`, `restoreOriginalGtfsArchive`, `loadCustomGtfsArchivePreview`, `WALBRZYCH_ROUTE_COLORS`, `DUTY_SCHEMA_VERSION` |
| `gtfsRt.ts` | Własny dekoder protobuf GTFS-RT (varint, wire types, `TripUpdate`/`VehiclePosition`), polling floty przez `runtimeHub`, łączenie z rozkładem, `LiveBusVehicle[]`, `LiveTrafficSummary`, retry, `trackSpeed`, `subscribeObservationUpdates` |
| `liveBrigades.ts` | Kursówki z `api.livetransport.eu` przez proxy tekstowe, ekstrakcja JSON z Markdown, cache IDB (bloki 30 min, kursy 7 dni) |
| `brigades.ts` | Model brygad: `loadBrigades`, `loadBrigadeTrips`, `mergeFallbackBrigades`, `buildBrigadesCsv`, `computeWorkSpans`, `brigadeNumber`, `mergeDutyTimes`, `getActiveDates`, `describeServiceIds` |
| `brigadeVerification.ts` | Resolver brygad: `resolveFleetDuties`, `rosterDutiesForTrips`, `assignTripFallbackDuties`, `resolveDutyOperator`, `ensureDutyRosters`, `registerLineSevenRosters`, `dutyAssignmentStats`, `dutyLabel`, `expectedDutyNumbersForServices`, prefetch snapshotu per rola |
| `brigadeBuilder.ts` / `brigadeInference.ts` / `dutyAssignment.ts` | Budowa brygad z `block_id`, jednoznaczne dopasowanie zastępcze (linia+operator+godzina), przypisanie kursów do wozów |
| `lineRouteOverrides.ts` | Korekty przebiegu tras: model pliku, diff lokalny, overlay do Workera, publikacja GitHub (Contents API, timeout 15 s, merge z aktualnym remote, obsługa 401/403/404/409), import/eksport JSON, config w localStorage (token **tylko** sessionStorage) |
| `lineRoutes.ts` | Katalog linii: warianty z `shapes.txt` + korekt (per `shape_id` lub per `direction`), headsign = ostatni przystanek kursu, `approximate` gdy brak shape |
| `scheduleDiff.ts` | Porównanie rozkładów dwóch paczek (diff kursów/wariantów/okresów, CSV), wybór domyślnego porównania, pary NS/NH, podsumowanie |
| `routeQualityAudit.ts` | Audyt geometrii: `missing-shape`, `stop-off-route` (>60 m), `straight-jump` (>120 m), `sharp-zigzag` (≥155°), `length-mismatch` |
| `bridgeRestrictions.ts` | Overpass: wiadukty/kładki/tunele/limity w pasie 55 m od trasy, `on-route`/`over-route`/`under-route`/`near`, ryzyko (wysokość < 3,5 m krytyczna), cache 30 dni |
| `dutyTimetablePdf.ts` / `dutyPdfDays.ts` | PDF kursówek (zakres: brygada/linia/przewoźnik), legenda wariantów, font Lato z subsetem PL |
| `shapeRepair.ts` / `shapeTripMatching.ts` | Łatanie dziur geometrii, dopasowanie kształtu do kursu |
| `stopScheduleFallback.ts` / `boardableStops.ts` / `officialStops.ts` / `timetableStops.ts` / `mergeTimetableStops.ts` | Przystanki: z GTFS, migawki, OSM; które są „czynne/boardowalne”; scalanie nazw i peronów |
| `fleetForecast.ts` / `gpsDutyEstimates.ts` / `gpsDutyMatching.ts` / `liveStopDeviation.ts` / `vehicleSpeed.ts` | Prognoza najbliższego przystanku, szacunek brygady z historii GPS (hipoteza, nie dowód), odchylenie przy przystanku (≤ 50 m, jednoznacznie), prędkość z 2 fixów |
| `trafficSignals.ts` / `turnarounds.ts` | Detekcja sygnalizacji i miejsc zawracania wzdłuż trasy (Overpass + migawki) |
| `technicalTrips.ts` / `transitExemption.ts` | Kursy techniczne (`PRZ`, `WY`, `ZJ` — poza historią), wyjątki „nie dotyczy KM” |
| `lineSevenDuty.ts` / `manualDutyAssignments.ts` / `dutySuggestions.ts` | Rekonstrukcja brygady 7/xx, ręczne przypisania (persist), propozycje okien |
| `customGtfsLines.ts` / `bundledArchive.ts` | Własny GTFS z buildera, rejestracja wbudowanej paczki (`setBundledGtfsUrl`) |
| `storage.ts` | IndexedDB: baza `mapplaner-walbrzych-v1` v1, store `kv` (bez keyPath), `live_observations` (keyPath `tripId`), `traffic_signals` (keyPath `bboxKey`); `warmUpStorage`, `idbGetKv/idbSetKv/idbDeleteKv`, `loadLiveObservations/upsertLiveObservations`, `getCachedTrafficSignals/setCachedTrafficSignals`; fallback do pamięci |

### 3.4 Routing (bez biblioteki)

Ścieżki w adresie są **stanem UI** (deep linki), parsowane przy starcie:

```
/<base>/                      → mapa (panel zamknięty)
/<base>/planista              → panel: planer tras
/<base>/kilometry             → kalkulator km kursówki
/<base>/ulubione              → ulubione
/<base>/dojazd                → planer podróży
/<base>/linie                 → linie
/<base>/kursowki              → kursówki i brygady
/<base>/analitycs             → analityka (uwaga: ta pisownia jest w istniejących linkach)
/<base>/historia              → historia kursów
/<base>/nowe-trasy            → lista nowych tras
/<base>/nowe-trasy/<slug>     → podgląd konkretnej trasy (slug 6–24 znaków alfabetu bez 0/O/1/I/L)
/<base>/ustawienia            → ustawienia
/<base>/widocznosc            → widoczność na mapie
/<base>/lokalizacja           → moja lokalizacja
```

Zasady (zachowaj dokładnie, opisane w `src/lib/sidebarRoutes.ts`):
- widoki nieadresowalne (`stop`, `bus`, `course`, `home`) **nie zostawiają** ścieżki
  w pasku adresu — zamknięcie panelu robi `history.replaceState` na czystą mapę
  (inaczej F5 otwiera historię ponownie);
- wejście w widok adresowalny = `pushState`; powrót do mapy = `replaceState`;
- parametry zapytania są zachowywane, `hash` czyszczony przy powrocie do mapy;
- uprawnienia widoku: `planner` i `analytics` → tylko planista; `mileage` → planista
  lub dyspozytor; reszta → wszyscy;
- hosting statyczny (GitHub Pages) nie zna deep linków → CI kopiuje `index.html`
  do katalogów tych ścieżek; Worker ma `not_found_handling: single-page-application`.

### 3.5 Przepływ danych

```
                ┌───────────────────────────── przeglądarka ────────────────────────────┐
GTFS zip ──► gtfsWorker (parse) ──► IndexedDB (parsed maps) ──► gtfsStore (cache w RAM)
GTFS-RT  ──► dekoder protobuf ──► runtimeHub (fleet snapshot) ──► useLiveFleetState ──► UI
positions ──┘  (retry+timeout)     (event bus, LRU+TTL, dedupe)
   │
   └─► pipeline 6 etapów (sekcja 5.3): walidacja → wzbogacenie → dowody brygady
       → przypisanie 1:1 → IndexedDB/D1 → UI (dutyCode + dutyStatus + dutyNote)
OSRM/Nominatim/Overpass ──► PersistentCache (RAM+IDB, TTL) ──► geo/planer/Overpass
localStorage ──► preferencje (rola, motyw, styl, widoczność, textScale, ulubione, ostatnia trasa)
IndexedDB ──► historia kursów lokalna + obserwacje + cache ZTP
Worker (opcjonalnie) ──► D1 (historia wspólna 30 dni) ◄── fetch z CORS ── analyticsHistoryStore
```

`runtimeHub` to serce współdzielenia: typowany event bus (`gtfs:updated`,
`observations:updated`, `operators:updated`, `fleet:updated`, `fleet:loading`,
`routes:overrides-updated`), `LruTtlCache`, `runDeduped(key, task)`, `registerFleetFetcher`,
`setFleetDemand` (`slow`/`fast` polling), pauza gdy karta w tle (`visibilitychange`),
backoff po błędach, `useSharedClock` (jeden interwał 1 s dla wszystkich zegarów UI),
`getLatestFleetSnapshot` + `isSameFleetVehicles` (porównanie pole-po-polu zamiast
sklejania stringów).

### 3.6 Zarządzanie stanem

Trzy poziomy:
1. **Zustand (`src/lib/stores/`)** — tylko preferencje i stan jednego panelu:
   - `useRolePreferences`: `role`, `theme`, `mapStyle`, `visibility`, `textScale`
     + akcje; eksportuje stałe `rolePreferenceActions` (referencje akcji, używalne
     w `useEffect` bez zależności) i selektory prymitywów (`useRole`, `useIsPlanner`,
     `useIsDispatcher`, `useIsStaff`, `useRoleFlags`).
   - `useSidebarNavigation`: `open`, `view`, `setOpen`, `setView`, `openView`,
     `toggleOpen` + `sidebarActions`. Start: otwarty tylko dla służb na ≥1024 px;
     widok startowy: planner→`planner`, dispatcher→`mileage`, traveler→`home`.
2. **Lokalny stan w hookach** — `useLiveFleetState` (flota, filtr przewoźnika,
   wybrany wóz), `usePlannerRouting` (trasa, sygnalizacja, nawigacja symulowana,
   zegar), `useTravelerJourneyState` (A→B, miejsca, ostatnia podróż),
   `useCourseNavigation` (nawigacja po kursie, tryb GPS/symulacja).
3. **Stan ekranu w `MapPlanerApp`** — to, co jest zbyt sprzężone z efektami Leafleta:
   waypointy, pojazd, unikanie, prędkości, rozkład/brigada, zaznaczony przystanek/
   autobus, overlaye kursów, dialogi. **[DO POPRAWY]** — w obecnej wersji ten
   komponent ma 3,6 k linii i ~71 `useState`; przy odbudowie podziel go od razu na
   ≤ 6 hooków domenowych (patrz 9.1) i trzymaj każdy ≤ 500 linii.

### 3.7 Wydajność ładowania (budżety, które masz utrzymać)

- Pierwsze ładowanie (gzip): aplikacja ~125 kB, react ~60 kB, luxon ~22 kB, ikony
  ~12 kB, CSS ~28 kB; karty (`LiveBusCard`, `BusStopCard`, `NavigationHud`…) w
  osobnym chunku po pierwszym kliknięciu; `cards-support` 15 kB preload.
- Migawki JSON: duże (`live-duty-snapshot` 82 kB, `walbrzych-official-stops` 64 kB,
  sygnalizacja 11 kB, zawracanie 8 kB) w osobnym chunku `transit-data`, pobierane
  leniwie po `requestIdleCallback` **per rola** (`startupPrefetchKeys`): pasażer
  dostaje tylko przystanki, planista dodatkowo sygnalizację i zawracanie, służby —
  roster brygad. Małe pliki (`live-duty-lines.json`, `live-duty-operators.json`)
  zostają w chunku głównym.
- `manualChunks`: `vendor-react`, `vendor-leaflet`, `vendor-pdf`, `vendor-luxon`,
  `vendor-icons`, `vite-helpers` (preload-helper!), `transit-data`, `route-overrides`,
  `cards-support` (moduły importowane wyłącznie przez lazy karty).
- jsPDF: dynamiczny import + wtyczka stubująca `html2canvas`/`canvg`/`dompurify`
  (~430 kB nieużywanego kodu) i osobny `workerOverridesStub` (Worker nie może
  dostać 219 kB JSON-a korekt — dostaje overlay przez `postMessage`).
- Fonty: 2 pliki woff2 per rodzina (latin, latin-ext), `<link rel="preload">` dla
  latin generowany przy buildzie, `font-display: swap`.
- Service Worker: `sw.js` emitowany z szablonu, wersja = hash nazw assetów z builda
  (automatyczne unieważnienie), precache 4 równolegle, nawigacja network-first,
  `/assets/*` cache-first z walidacją content-type, trzymane 3 wersje cache,
  cross-origin (API, kafle) nietknięte.

---

## 4. Model danych, baza i schematy

### 4.1 Encje TypeScript (`src/lib/types.ts`) — pełna lista pól

```ts
type VehicleId = string;
type MapStyle = "osm" | "light" | "dark" | "satellite";   // "osm" = alias "light"
type ThemeMode = "light" | "dark";                          // domyślnie dark
type AppRole = "planner" | "dispatcher" | "traveler";       // domyślnie traveler
type SpeedOverrides = Partial<Record<VehicleId, number>>;
const MAX_WAYPOINTS = 50;

interface TrafficSignalIntersection { id: string; lat: number; lon: number; routeOffsetMeters: number; }

interface ScheduleSettings {
  mode: "now" | "departure" | "arrival";
  date: string; time: string;              // data lokalna YYYY-MM-DD, godzina HH:mm
  trafficEnabled: boolean; peakDelayPercent: number;
  liveTrafficEnabled: boolean; trafficLightsEnabled: boolean;
  secondsPerSignal: number; bufferMinutes: number;
  occurrence: "earlier" | "later";
}

interface JourneyTiming {
  mode: ScheduleSettings["mode"]; zone: "Europe/Warsaw";
  departure: number; arrival: number; targetArrival?: number;
  baseSeconds: number; signalCount: number; signalSeconds: number;
  travelSeconds: number; delaySeconds: number; bufferSeconds: number;
  trafficEnabled: boolean; liveTrafficEnabled: boolean; trafficLightsEnabled: boolean;
  peakDelayPercent: number;
}

interface BrigadeInfo { line: string; duty: string; }

interface Waypoint { id: string; label: string; short: string; lat: number; lon: number; empty?: boolean; }
interface Place { id: string; label: string; short: string; lat: number; lon: number;
  source: "local" | "osm"; kind?: string; }

interface BusStop {
  id: string; name: string; lat: number; lon: number; lines: string[];
  shelter: boolean; operator?: string; ref?: string; direction?: string;
  towards?: string; side?: string; platformKey?: string;
  kind?: "platform" | "bus_stop" | "stop_position";
  kinds?: Array<"platform" | "bus_stop" | "stop_position">;
  merged?: number;
  gtfsId?: string; gtfsIds?: string[]; snapshotIds?: string[];
  source?: "timetable" | "snapshot" | "osm";
}

interface RouteStep { instruction: string; distance: number; duration: number;
  maneuver: string; modifier?: string; leg: number; location?: [number, number]; }
interface RouteLeg { distance: number; duration: number; }
interface RouteData {
  coords: [number, number][]; distance: number; duration: number;
  steps: RouteStep[]; legs?: RouteLeg[]; engine: "osrm" | "demo";
  labels: string[]; warnings?: string[];
}
interface AvoidOptions { tolls: boolean; ferries: boolean; unpaved: boolean; }
interface VehicleProfile {
  id: VehicleId; name: string; short: string; description: string;
  lengthM: number; weightT: number; heightM?: number; widthM?: number;
  averageSpeed: number; custom?: boolean; timeFactor: number; distanceFactor: number;
  icon: string; limits: { motorway: number; expressway: number; rural: number; urban: number };
  note: string;
}
interface ProfileMetrics { id: VehicleId; name?: string; short?: string;
  profile?: VehicleProfile; distance: number; duration: number; restrictions: number;
  toll: number; customSpeed?: number; automaticDuration: number; journey?: JourneyTiming; }

type WalbrzychOperatorKey = "mzuk" | "ska" | "other";

// Pola duty* wypełnia WYŁĄCZNIE resolver z sekcji 5.3; etap wzbogacenia zostawia
// dutyCode: null, dutyStatus: "unresolved", kursowka: "".
interface LiveBusVehicle {
  vehicleId: string; model: string | null;
  operatorKey: WalbrzychOperatorKey; operatorName: string;
  operatorSource: "auto" | "manual";
  routeName: string; routeColor: string;
  brigade: string;            // surowy sygnał (często tylko sufiks "01") — NIGDY pełny kod
  rawBrigade?: string;
  dutyCode?: string | null;   // potwierdzony kod "9/01" albo null
  dutyStatus?: "confirmed" | "inferred" | "unresolved" | "invalid";
  dutyLine?: string | null;
  dutySource?: "trip" | "schedule" | "signal" | "memory" | "fallback" | "history" | "none";
  dutyNote?: string;
  gpsDutyEstimate?: { code: string; tripId: string; dayStartMs: number; destination: string;
    matchedStops: number; latestMs: number;
    proximity?: { stopName: string; observedMs: number; delaySeconds: number } | null } | null;
  dutyTripStartMs?: number | null;
  tripStartMs?: number | null; tripServiceDate?: string | null; tripRouteShort?: string | null;
  kursowka: string;           // pełny potwierdzony kod, "" gdy brak dowodu
  tripId: string | null; lat: number; lon: number; bearing: number | null;
  delaySeconds: number;
  legacyPositionDelay?: { seconds: number | null; defaulted: boolean; verified: boolean };
  delayKnown?: boolean;       // false = brak użytecznego opóźnienia (0 bywa placeholderm)
  delaySource?: "positions" | "trip-update" | null;
  rtStopUpdates?: RtStopUpdate[]; rtUpdateMs?: number | null;
  liveGpsProximity?: { observedMs: number; delaySeconds: number; stopSequence: number } | null;
  modelForecast?: { delaySeconds: number; gpsMs: number; stopSequence: number; estimatedTrip: boolean } | null;
  modelDeparture?: { atMs: number; gpsMs: number; remainingMinutes: number } | null;
  speedKmh: number | null; headsign: string | null; timestamp: number;
  upcomingStops: Array<{ sequence: number; name: string;
    scheduledArrival: number; scheduledDeparture: number }>;
}

interface LiveTrafficSummary {
  totalVehicles: number; trackedOnTripCount: number;
  avgDelaySeconds: number; maxDelaySeconds: number;
  delayedCount: number; onTimeCount: number;
  congestionLevel: "niski" | "umiarkowany" | "wysoki";
  recommendedPeakPercent: number;
  operatorBreakdown: { mzuk: number; ska: number; other: number };
  fetchedAt: number;
}

interface StopDepartureItem {
  tripId: string; canPreviewCourse?: boolean;
  serviceDateId: string;           // service day GTFS (YYYYMMDD) ≠ data kalendarzowa po północy
  kursowkaId: string; kursowka: string; brigadeSource: string;
  routeShort: string; routeColor: string; routeTextColor: string;
  routeLong: string; headsign: string; finalStop: string;
  legendCode?: string; legendText?: string;   // litera wariantu z legendy linii
  direction: number; minutes: number; atMs: number; clock: string; dateLabel: string;
  isRealtime: boolean; delaySeconds: number;
  vehicleId: string | null; operatorName: string | null; operatorKey: WalbrzychOperatorKey | null;
}
```

Osobno (moduły domenowe): `GtfsRouteRecord`, `GtfsTripRecord`, `GtfsStopRecord`,
`GtfsStopTimeRecord`, `GtfsKursowkaRecord`, `GtfsFeedInfo`, `GtfsMemoryStore`,
`DutySummary`, `DutyCatalogCounts`, `GtfsLineItem`, `DutyDetailPayload`, `Journey`,
`JourneyLeg`/`JourneyWalkLeg`/`JourneyBusLeg`, `JourneyPlan`, `HistoricalTripRecord`,
`HourlyObservation`, `StopObservation`, `StopVisit`, `VehiclePositionObservation`,
`ScheduleTripSnapshot`, `LineScheduleDiff`, `ScheduleDiffResult`, `LineEntry`,
`LineVariant`, `RouteQualityIssue`, `BridgeRestriction`, `NewRouteRecord`,
`NewRoutePoint`, `BrigadeItem`, `BrigadeTripView`, `LineRouteOverride`,
`LineRouteOverridesFile`, `GitHubPublishConfig`, `PublishResult`.

### 4.2 IndexedDB (frontend)

| Nazwa | Wejście | Store | Klucz | Zawartość |
|---|---|---|---|---|
| `mapplaner-walbrzych-v1` v1 | `engine/storage.ts` | `kv` | klucz tekstowy | paczka GTFS (`gtfs_archive_*`), sparsowana baza (`gtfs_parsed_*`), cache brygad, cache korekt tras, cache geokodowania/marszrut (`PersistentCache` z prefiksami i indeksem `namespace:__index__`), cache wiaduktów, diffy publikacji |
| 〃 | 〃 | `live_observations` | `keyPath: "tripId"` | obserwacje kursów (kursówka, wóz, operator, czas) — max kilka tysięcy |
| 〃 | 〃 | `traffic_signals` | `keyPath: "bboxKey"` | sygnalizacja per bbox z `fetchedAt` |
| `mapplaner_history_v1` v1 | `analyticsHistoryStore.ts` | `trip_observations` | `keyPath: "id"` | historia kursów: `id = ${dateId}|${vehicleId}|${tripKey}` |

Reguły:
- Każdy odczyt/zapis przez `try/catch` → fallback do mapy w pamięci; **brak IDB
  nie może wywalić aplikacji**.
- `ARCHIVE_MAX_AGE_MS = 12 h`; `DUTY_SCHEMA_VERSION` (np.
  `"walbrzych-eu-st-387-388-v7-full"`) unieważnia sparsowaną bazę przy zmianie
  rosteru przewoźników lub generatora — podbijaj świadomie.
- Historia lokalna: retencja `MAX_HISTORY_DAYS = 30`, czyszczenie przy zapisie po
  `cutoffDateId`.

### 4.3 Klucz rekordu historii (musi być identyczny w przeglądarce i Workerze)

```
id      = `${dateId}|${vehicleId}|${tripKey}`
dateId  = kalendarzowa data w Europe/Warsaw "YYYY-MM-DD" (Worker: `sv-SE`)
hour    = godzina w Europe/Warsaw (0–23)
tripKey = tripId z GTFS-RT, a bez niego:
          `${linia}_${kierunek}_${slot}`
          slot = floor(scheduledDeparture[0] / 30 min)  (gdy znamy plan)
                 floor(nowMs / 45 min)                  (gdy nie znamy)
delay: API zbiorkom podaje MILISEKUNDY; frontend dzieli przez 1000 (sekundy),
       do D1 i UI trafia MINUTA całkowita. Brak pomiaru → NULL, nigdy 0.
```

Scalanie lokalne+zdalne po `id`; duplikaty przy różnicy klucza są zakazane —
test `test:worker` porównuje obie implementacje.

### 4.4 Cloudflare D1 — schemat (`worker/schema.sql`)

```sql
-- Kurs (jedna obserwacja kursu = jeden wiersz, aktualizowany w trakcie jazdy)
CREATE TABLE IF NOT EXISTS trip_observations (
  id TEXT PRIMARY KEY, date_id TEXT NOT NULL, hour INTEGER NOT NULL,
  line TEXT NOT NULL, brigade TEXT NOT NULL, vehicle_id TEXT NOT NULL,
  destination TEXT NOT NULL, first_stop TEXT NOT NULL, last_stop TEXT NOT NULL,
  scheduled_start_ms INTEGER, actual_start_ms INTEGER,
  scheduled_end_ms INTEGER, actual_end_ms INTEGER,
  first_delay_min INTEGER, last_delay_min INTEGER, max_delay_min INTEGER,  -- NULL-owalne!
  first_seen_ms INTEGER NOT NULL, last_seen_ms INTEGER NOT NULL
);
CREATE INDEX idx_trip_obs_date ON trip_observations(date_id);
CREATE INDEX idx_trip_obs_line ON trip_observations(line, date_id);
CREATE INDEX idx_trip_obs_vehicle ON trip_observations(vehicle_id, date_id);

-- Ostatnia wiarygodna próbka pojazdu w godzinie (NIE rekord kursu)
CREATE TABLE IF NOT EXISTS hourly_observations (
  date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL,
  vehicle_id TEXT NOT NULL, delay_min INTEGER NOT NULL, observed_ms INTEGER NOT NULL,
  PRIMARY KEY (date_id, hour, line, vehicle_id)
);

-- „Prognoza”: próbka GPS przy wskazaniu następnego przystanku
CREATE TABLE IF NOT EXISTS stop_observations (
  date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL, vehicle_id TEXT NOT NULL,
  destination TEXT NOT NULL, stop_name TEXT NOT NULL, stop_sequence INTEGER NOT NULL,
  scheduled_ms INTEGER NOT NULL, observed_ms INTEGER NOT NULL, delay_min INTEGER NOT NULL,
  PRIMARY KEY (line, vehicle_id, stop_name, stop_sequence, scheduled_ms)
);
CREATE INDEX idx_stop_obs_date ON stop_observations(date_id);
CREATE INDEX idx_stop_obs_line_date ON stop_observations(line, date_id);
CREATE INDEX idx_stop_obs_vehicle_date ON stop_observations(vehicle_id, date_id);

CREATE TABLE IF NOT EXISTS stop_observation_details (
  line TEXT NOT NULL, vehicle_id TEXT NOT NULL, stop_name TEXT NOT NULL,
  stop_sequence INTEGER NOT NULL, scheduled_ms INTEGER NOT NULL, date_id TEXT NOT NULL,
  trip_id TEXT, brigade TEXT, latitude REAL, longitude REAL,
  delay_ms INTEGER, observed_ms INTEGER NOT NULL,
  PRIMARY KEY (line, vehicle_id, stop_name, stop_sequence, scheduled_ms)
);
CREATE INDEX idx_stop_detail_date ON stop_observation_details(date_id);

-- Świeże pozycje GPS (surowy JSON źródła + dowody GTFS-RT)
CREATE TABLE IF NOT EXISTS vehicle_position_observations (
  vehicle_id TEXT NOT NULL, observed_ms INTEGER NOT NULL, date_id TEXT NOT NULL,
  line TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL,
  trip_id TEXT, brigade TEXT, delay_ms REAL, raw_json TEXT NOT NULL,
  PRIMARY KEY (vehicle_id, observed_ms)
);
CREATE INDEX idx_vehicle_position_date ON vehicle_position_observations(date_id);

-- FAKTYCZNY przejazd przystanku (dowód z upcomingStops[0].sequence), nie prognoza
CREATE TABLE IF NOT EXISTS stop_visits (
  date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL, vehicle_id TEXT NOT NULL,
  trip_id TEXT NOT NULL, stop_sequence INTEGER NOT NULL, stop_name TEXT NOT NULL,
  scheduled_ms INTEGER, observed_ms INTEGER NOT NULL,
  arrived_ms INTEGER, departed_ms INTEGER,
  window_from_ms INTEGER NOT NULL, window_to_ms INTEGER NOT NULL,
  dwell_s INTEGER, delay_min INTEGER, method TEXT NOT NULL,  -- next_advanced|dwell|jumped|coarse
  PRIMARY KEY (date_id, line, vehicle_id, trip_id, stop_sequence, scheduled_ms)
);
CREATE INDEX idx_stop_visits_vehicle ON stop_visits(vehicle_id, date_id);

-- Stan wozu (jeden wiersz na pojazd) — zapis tylko przy zmianie lub co 2 min
CREATE TABLE IF NOT EXISTS vehicle_progress (
  vehicle_id TEXT PRIMARY KEY, date_id TEXT NOT NULL, trip_id TEXT,
  next_sequence INTEGER NOT NULL, next_stop_name TEXT NOT NULL,
  scheduled_ms INTEGER, observed_ms INTEGER NOT NULL,
  lat REAL NOT NULL, lon REAL NOT NULL, near_since_ms INTEGER
);

-- Plan kursu szacowanego (linia 30 bez rozkładu) — stały przez cały kurs
CREATE TABLE IF NOT EXISTS estimated_trip_plans (
  trip_id TEXT PRIMARY KEY, plan_json TEXT NOT NULL, created_ms INTEGER NOT NULL
);

-- Planer nowych tras (tworzony leniwie z pierwszego użycia API)
CREATE TABLE IF NOT EXISTS new_routes (
  slug TEXT PRIMARY KEY, group_name TEXT NOT NULL, line TEXT NOT NULL,
  label TEXT NOT NULL, note TEXT NOT NULL, status TEXT NOT NULL,
  points_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_new_routes_created ON new_routes(created_at DESC);
```

Migracja `001-nullable-delay.sql`: SQLite w D1 nie zdejmuje `NOT NULL` przez
`ALTER` → utwórz `trip_observations_nodely`, `INSERT OR IGNORE … SELECT`, `DROP`,
`RENAME`, odtwórz indeksy. Idempotentna (bezpieczna wielokrotnie). Worker
dodatkowo wykrywa stary schemat i wykonuje migrację sam (`delayColumnsNeedMigration`,
`nullableDelayMigrationSql` w `worker/migrations.ts`).

### 4.5 Migawki JSON w `src/data/` (formaty)

| Plik | Format | Uwagi |
|---|---|---|
| `walbrzych-official-stops.json` | `[{ id:number, name, symbol, lon, lat, lines: string[], zone? }]` (~520 przystanków) | generowane `npm run db:refresh`; `id` i `zone` dziedziczone ze snapshotu |
| `walbrzych-signals.json` | `[{ type:"node", id:number, lat, lon, tags:{ highway:"traffic_signals" } }]` | Overpass |
| `walbrzych-turnarounds.json` | `[{ id:"n…"/"r…", kind:"roundabout"\|"crossing", arms:number, lat, lon }]` | Overpass |
| `live-duty-snapshot.json` | `{ version:number, source, feedVersion, generatedAt, zone, feed:{from,to}, routes: string[], dutyOperators: {"<serviceId>\|<duty>":"ska"\|"mzuk"}, patterns:[{ id, label, sourceDate, signature, dates: string[], duties: { "<duty>": { operator?, servedLines: string[], windows: Record<line,[min,max][]> } } }] }` | `serviceId` np. `388_NH`, kursówka np. `15/02`, windows w minutach od północy service day |
| `live-duty-operators.json` | `{ "<serviceId>\|<duty>": "ska"\|"mzuk" }` | roster z paczek „1 - SKA” i „2 - MZUK” (MZUK nadpisuje) |
| `live-duty-lines.json` | `["2","4",…,"S4"]` | małe, w chunku głównym |
| `line-route-overrides.json` | `{ version:1, updatedAt:ISO, overrides: { "<linia>\|<klucz>": { lineShort, variantKey, directionId?, path: [[lat,lon]…], note?, updatedAt, updatedBy? } } }` | ~219 kB (216 KiB); klucz `variant` = `shape_id`, `direction` = `dir<directionId>`; leniwe ładowanie + overlay do Workera |
| `duty-operator-overrides.json` | `[{ duty:"15-02", serviceId?, operator:"mzuk"\|"ska", note? }]` | ręczne korekty dyspozytora nakładane przez generator |

---

## 5. Funkcjonalności i logika biznesowa (krok po kroku)

### 5.1 Bootstrap i role

1. `main.tsx`: `installEmbeddedGtfs()` (rejestracja URL wbudowanej paczki przez
   `import.meta.glob` z `?url` — **nie** patchuj `window.fetch`),
   `warmUpStorage()` (IDB otwiera się równolegle z krytycznym chunkiem),
   render `<App/>` w `<ErrorBoundary scope="app">` w `StrictMode`.
2. Po pierwszej klatce (`requestIdleCallback`, fallback `setTimeout 400`):
   `prefetchBuiltInData(startupPrefetchKeys(role))` i `prefetchDutySnapshotForRole(role)`.
3. `registerServiceWorker()` dopiero po `load`, tylko poza dev.
4. Rola: `localStorage["mapplaner.role"]`, domyślnie `traveler`. Zmiana roli:
   wyczyść overlaye/panel/kursówkę/nawigację, ustaw widok startowy panelu, toast.
   - planner: „Zalogowano jako Planista: pełny planer tras, kalkulator km kursówek, PDF, raporty i flota.”
   - dispatcher: „Zalogowano jako Dyspozytor: kursówki, kalkulator kilometrów w przedziale godzin i nadzór GPS.”
   - traveler: „Wylogowano. Widok użytkownika: mapa, GPS, rozkład oraz wybór startu i celu prawym na mapie.”

### 5.2 Flota live (GPS)

1. Polling `positions` + `gtfsRealtime` równolegle (`runtimeHub`), retry
   `attempts 2–3`, timeout 6–7 s, backoff wykładniczy; tryb `slow`/`fast` sterowany
   `setFleetDemand` (szybciej gdy otwarta karta autobusu/kursu), pauza w tle.
2. Dekodowanie protobuf GTFS-RT (varint, field/wire) → `TripUpdate` (tripId,
   opóźnienia per stop), `VehiclePosition` (lat/lon/bearing/speed). Brak zależności.
3. Budowa `LiveBusVehicle`:
   - `vehicleId` = `vehicle.id`; `model` z heurystyki numeru taborowego;
   - operator: `resolveWalbrzychOperator` (roster + nadpisania), `operatorSource`;
   - `routeName`, `routeColor` z palety `WALBRZYCH_ROUTE_COLORS` (22 linie z
     oficjalną barwą; fallback szary);
   - `brigade`/`rawBrigade` = surowy sygnał (często sufiks); **nie twórz z nim kodu**;
   - `delayKnown`: `hasUsableDelay(pos)` — `delay: 0` bez `headsign`/`upcomingStops`
     nie jest pomiarem; `delaySeconds` z ms→s, `delaySource`;
   - `speedKmh` z dwóch kolejnych fixów (`trackSpeed`, przerwa >180 s resetuje);
   - dowody RT: `rtStopUpdates`, `liveGpsProximity` (≤ 50 m od unikalnego przystanku,
     świeżość ≤ 90 s), `modelForecast`, `modelDeparture` (hipotezy, nie pomiary);
   - `upcomingStops` posortowane po `sequence`.
4. Agregat `LiveTrafficSummary`: liczniki, średnie/maks. opóźnienia, kategoria
   korków (`niski`/`umiarkowany`/`wysoki` po progu średniego opóźnienia), zalecany
   bufor szczytu, rozbicie per operator.
5. Filtrowanie: `isPlanner` widzi wszystkie linie; pozostali bez linii
   planistycznych `/^S\d+$/`. Domyślnie tylko `mzuk` i `ska` (bez `other`), filtr
   przewoźnika persystowany (`mapa2.fleet-operators.v1`).
6. `recordLiveVehiclesToHistory` przy każdym snapshotcie: zapis/aktualizacja rekordu
   kursu (sekcja 4.3). Kursy techniczne (`PRZ`, `WY`, `ZJ`) wyłączone. Rekord
   z `delaySource === "trip-update"` nie tworzy pomiaru.
7. **Krok 3 to tylko wzbogacenie** — brygada nie powstaje tutaj. Cały łańcuch
   „surowe GPS → walidacja → dowody → rozstrzygnięcie 1:1 → persystencja” jest
   opisany osobno i szczegółowo w **sekcji 5.3**; implementuj go jako jedyny
   właściciel pola `dutyCode`/`dutyStatus`.

### 5.3 Potok „surowe GPS → brygada” (najważniejsza logika domenowa)

To jest sedno aplikacji: z **niczego więcej niż publiczny strumień pozycji GPS**
(plus rozkład GTFS i GTFS-RT) system ma wyprowadzić, który wóz jedzie którą
brygadą, jaka jest jego linia, opóźnienie, prędkość i przebieg kursu. Zbuduj to
jako **jawny, testowalny łańcuch** o sześciu etapach. Każdy etap jest czystą
funkcją (wejście → wyjście), każdy ma własne testy, a UI widzi wyłącznie wynik
ostatniego — nigdy nie skleja pól samodzielnie.

```
① POBRANIE      HTTP → JSON/Protobuf (surowy rekord, zero interpretacji)
② WALIDACJA     odrzuć śmieci, znormalizuj typy            → RawFix
③ WZBOGACENIE   operator, model, kolor, opóźnienie, prędkość → LiveBusVehicle (bez brygady)
④ DOWODY        GTFS-RT trip, okno rozkładu, sygnał wozu    → DutyEvidence[]
⑤ ROZSTRZYGNIĘCIE  przypisanie 1:1 wóz↔brygada              → dutyCode + dutyStatus
⑥ PERSYSTENCJA  IDB/D1 + historia + UI                      → wpis z dowodem
```

#### Etap ① Pobranie surowych danych

Dwa niezależne źródła, pobierane **równolegle**, każde z własną polityką
ponowień. Nie łącz ich w jeden `Promise.all` z jednym `catch` — awaria jednego
nie może wyłączyć drugiego.

| Źródło | URL | Format | Rola |
|---|---|---|---|
| Pozycje GPS | `https://api.zbiorkom.live/api6-open/walbrzych/positions/16.00,50.55,16.60,50.95` | JSON `{ positions: [...] }` | **obowiązkowe** — bez niego nie ma mapy |
| Feed GTFS-RT | `https://api.zbiorkom.live/api6-open/walbrzych/gtfsRealtime/default/vehiclePositions,tripUpdates` | Protobuf (binarne) | opcjonalne — dowód kursu (tripId) |

Zasady pobierania (dokładne wartości, przetestowane na tym feedzie):

```ts
// Pozycje: 3 próby, backoff 300 ms, timeout 7 s, nagłówek cache: "no-store"
const pos = await fetchWithRetry(POSITIONS_URL, { cache: "no-store" },
  { attempts: 3, baseDelayMs: 300, timeoutMs: 7_000 });
// GTFS-RT: 3 próby, backoff 350 ms, timeout 6 s
// (feed zwraca 429/503 przy burstach — bez ponowień giną podpisy kursów)
```

- **Cache pozycji 3 s** (`LIVE_CACHE_TTL_MS = 3_000`) i **deduplikacja
  równoległych wywołań** jednym `Promise` (`liveInFlight`): interwał UI nie może
  generować dwóch requestów HTTP.
- **Osobny cache GTFS-RT 8 s** (`RT_CACHE_TTL_MS = 8_000`) — trip updates zmieniają
  się rzadziej niż pozycje, więc jedno pobranie protobufu obsługuje ~3 cykle pozycji.
- **Polityka pollingu sterowana popytem** (`setFleetDemand`): `2 500 ms` gdy
  otwarta jest karta pojedynczego autobusu, `4 000 ms` gdy widoczna warstwa floty,
  `20 000 ms` (heartbeat) gdy wszystko ukryte, `null` = pauza gdy karta w tle
  (`document.hidden`). Backoff po błędach mnoży interwał; powrót z tła wymusza
  natychmiastowe odświeżenie.
- **Nie loguj pełnych URL-i** (bbox jest w ścieżce) ani nagłówków w `console.error`.

#### Etap ② Walidacja i normalizacja (każdy rekord osobno)

Odrzucenie jednego rekordu **nigdy** nie może wywalić całej partii. Reguły:

| Pole źródła | Reguła | Wartość przy naruszeniu |
|---|---|---|
| `vehicle.id` | `String(...).trim()`, niepuste | odrzuć rekord |
| `location` | tablica `[lon, lat]`, oba `Number.isFinite` | odrzuć rekord |
| `location` (zakres) | `lon ∈ [-180,180]`, `lat ∈ [-90,90]`, nie `(0,0)` | odrzuć rekord |
| `timestamp` | liczba skończona, `≥ now − 120 000`, `≤ now + 30 000` | rekord **nieświeży**: pokaż na mapie jako „brak łączności”, ale nie licz opóźnienia/prędkości/historii |
| `routeName` | `trim()`, puste → `""` | wóz bez linii: widoczny, ale bez brygady |
| `brigade` | `trim()`; `"0"`/`""`/`"null"` → brak sygnału | `brigade=""`, `rawBrigade=""` |
| `delay` | **milisekundy**; konwersja `Math.round(delay / 1000)` | `delayKnown=false`, nie `0` |
| `bearing` | liczba, w przeciwnym razie `null` | `null` |
| `routeColor` | uzupełnij brakujący `#`, brak → `#0d4f3b` | fallback |
| `upcomingStops` | tablica; sortuj po `sequence` rosnąco | `[]` |

**`delay: 0` nie jest pomiarem.** Reguła `hasUsableDelay(pos)`: opóźnienie jest
użyteczne tylko gdy `delay` jest liczbą **i** rekord ma `headsign` albo niepusty
`upcomingStops`. Linia 30 wysyła `delay: 0` bez tych pól — wtedy opóźnienie jest
**nieznane** (`null`), a nie „punktualnie”. To rozróżnienie MUSI przetrwać do UI,
bazy i API (sekcja 5.4).

Surowy rekord zachowuj **w całości** (`raw_json` w D1) — to jedyny sposób, żeby
po zmianie logiki przeliczyć historię bez czekania na nowe dane.

#### Etap ③ Wzbogacenie (deterministyczne, bez sieci)

Wejście: `RawFix`. Wyjście: `LiveBusVehicle` **bez żadnego kodu brygady**.

1. **Operator** — wyłącznie z numeru taborowego (feed nie podaje przewoźnika
   rzetelnie): MZUK `01–20` (wodorowe) i `201–204`; ŚKA `3xx–5xx`; reszta `other`.
   Nadpisanie ręczne użytkownika (`localStorage`, mapa `vehicleId → operator`)
   ma pierwszeństwo i ustawia `operatorSource: "manual"`. Model pojazdu
   wyprowadź z tego samego przedziału numerów (`inferVehicleModel`), ale pole
   `vehicle.model` z feedu, gdy istnieje, wygrywa.
2. **Kolor linii** — z tabeli `WALBRZYCH_ROUTE_COLORS` (22 linie + S1–S4),
   fallback `#0d4f3b`; nigdy nie ufaj `routeColor` z feedu bez walidacji `#RRGGBB`.
3. **Opóźnienie** — patrz etap ②; `delaySource: "positions" | "trip-update" | null`.
4. **Prędkość** (`trackSpeed`) — feed **nie podaje prędkości**, więc licz ją z
   dwóch kolejnych fixów **tego samego wozu**, po znacznikach czasu źródła
   (nie po czasie żądania):
   - pierwszy fix → `null`; `dt = (ts − prev.ts)/1000`;
   - `dt > 180 s` → reset historii (nowy fix jako pierwszy) → `null`;
   - `dt < 4 s` → zwróć poprzednią wartość (szum);
   - `d = distanceCoords(prev, curr)`; `d < 6 m` → `0 km/h` (stoi na przystanku);
   - `instant = min((d / dt) · 3,6, 90)`; wygładzanie
     `smoothed = prev === null ? instant : 0.35·prev + 0.65·instant`;
   - historia per wóz czyszczona po 10 min (`pruneSpeedHistory`), żeby mapa
     `vehicleId → fix` nie rosła w nieskończoność przy dobowym przebiegu wozów.
5. **Dowód GTFS-RT** — dopasuj rekord pozycji do encji protobufu **po etykiecie
   pojazdu** (`VehicleDescriptor.label` albo ostatni segment `id` po `:`), nie po
   numerze taborowym z JSON-a — to dwa różne identyfikatory. Dowód jest ważny
   tylko gdy `isCurrentRtEvidence`: `|sourceMs − position.timestamp| ≤ 120 s`,
   ten sam `tripId`, świeżość ≤ 120 s. W przeciwnym razie `tripId = null` —
   **nie przypisuj kursu z innego wozu**.
6. **Pochodne hipotezy** (oznaczone jako hipoteza, nigdy jako pomiar):
   `liveGpsProximity` — fix ≤ 50 m od **jednego** przystanku kursu, odstęp do
   drugiego kandydata ≥ 20 m, `|fix − planowana godzina| ≤ 8 min`, świeżość ≤ 90 s;
   `modelForecast` / `modelDeparture` — prognoza najbliższego przystanku z
   geometrii kursu.

#### Etap ④ Dowody brygady (kolejność siły dowodu)

Tu jest miejsce, w którym większość podobnych projektów robi błąd: skleja
`linia` + `sygnał` w kod (`"19/01"`, `"8/WY/04"`). **Zakaz.** Sygnał wozu to
licznik pomocniczy, a `WY/ZJ/PRZ` to kody przejazdów technicznych, nie linie.

Zbierz wszystkie dowody i ponumeruj je od najmocniejszego:

| # | Dowód (`dutySource`) | Warunek akceptacji | Punktacja |
|---|---|---|---|
| 1 | `trip` (kurs rozkładowy) | `tripId` z GTFS-RT istnieje w rozkładzie brygady **i** `|startRozkładowy − tripStartMs| ≤ 90 s` | 120 |
| 2 | `trip` (kurs przybliżony) | ten sam `tripId`, różnica startu ≤ 15 min | `60 − min·2` |
| 3 | `schedule` (następny przystanek) | rozkładowy czas `upcomingStops[0].scheduledDeparture` mieści się w oknie brygady ±30 min | 40 |
| 4 | `schedule` (przybliżony) | odległość od okna ≤ 25 min | `25 − min` |
| 5 | `signal` (numer wozu) | sygnał **nie powtarza się** na tej linii w tym ticku (`line\|suffix` unikalne) i równa się sufiksowi brygady | +45 |
| 6 | `memory` (pamięć wozu) | ten sam wóz, ta sama data rozkładowa, ≤ 12 h, ten sam operator | +8 |
| 7 | `history` (przebieg GPS) | co najmniej 3 punkty wozu pokrywają ≥ 3 przystanki **jednego** kursu (≤ 160 m, ±8 min), przewaga ≥ 2 przystanki nad drugim kandydatem | promocja do `inferred` |
| 8 | `fallback` (przejazd techniczny) | `PRZ/WY/ZJ`: brygada potwierdzona wcześniej kursem tego wozu **albo** jedyna wolna brygada z tym numerem w przerwie | — |

**Twarde filtry — kandydat odpada, zanim dostanie punkty:**
- linia wozu musi być linią obsługiwaną przez brygadę w tym dniu
  (`dutyServedLines`, wieloliniowe brygady są normą w Wałbrzychu);
- **operator musi się zgadzać** (MZUK vs ŚKA). Bez tego numer „02” z wozu MZUK
  wygrywał z prawdziwą brygadą ŚKA stojącą w tym samym oknie;
- brygada musi być aktywna: trwa kurs albo przerwa ≤ 45 min od okna
  (`MAX_GAP_MINUTES`), tolerancja 20 min na opóźnienie;
- `tripId` wskazany przez dwa wozy jednocześnie = sprzeczność → **żaden** z nich
  nie dostaje dowodu kursu;
- powtórzony sygnał (`line|suffix` występuje > 1 raz w ticku) nie jest dowodem —
  to licznik wozu, nie numer brygady.

#### Etap ⑤ Rozstrzygnięcie: przypisanie 1:1 i status

Dowody zbiera się w pary `(woz, brygada)` i rozwiązuje **obustronnie
jednoznacznie**: para wygrywa tylko wtedy, gdy jest najlepsza zarówno dla tego
wozu, jak i dla tej brygady, z **marginesem ≥ 15 punktów** nad drugim
kandydatem (`unambiguousDutyAssignments`). Dwie brygady z podobnym wynikiem =
brak przypisania, nie losowanie. Globalny warunek: **jedna brygada = jeden wóz,
jeden wóz = jedna brygada** (w obrębie dnia rozkładowego).

Wynik zapisuj w czterech polach, nigdy jako jeden string:

| `dutyStatus` | Znaczenie | `dutyCode` | `kursowka` | Trafia do historii/statystyk? | UI |
|---|---|---|---|---|---|
| `confirmed` | dowód z rozkładu albo kursu | `"9/01"` | `"9/01"` | **tak** | pełny kod |
| `inferred` | hipoteza z przebiegu GPS | `"9/01"` | `""` | **nie** | `~9/01` |
| `unresolved` | za mało dowodów | `null` | `""` | nie | „brygada nieustalona” |
| `invalid` | sprzeczność (np. operator) | `null` | `""` | nie | „brygada błędna” |

Dodatkowo `dutyNote` — **jedno zdanie po polsku** wyjaśniające, który dowód
zadziałał („Kurs linii 12 z 21:38 należy do brygady 12/02. Źródło: GTFS.”,
„Brygada 9/01 z przebiegu GPS: 7 punktów wozu pokrywa się z rozkładem tego
kursu… (dobrana, nie potwierdzona).”). Ta notka jest wymagana w UI karty wozu —
użytkownik musi widzieć, **dlaczego** wierzyć numerowi.

**Dzień rozkładowy**: `tripServiceDate` z GTFS-RT, inaczej data z `timestamp`
w `Europe/Warsaw`, a **przed 03:00 — dzień poprzedni** (kursy nocne `25:xx`).
Oba frontend i Worker muszą liczyć to identycznie, inaczej rekordy się rozjadą.

**Migawka rostera vs sieć**: wzorce typów dni (roboczy, sobota, niedziela/święto)
są wbudowane; dla pozostałych dni roster jest doczytywany w tle i zapisywany.
Gdy kursy z GTFS-RT przestają pasować do wbudowanego wzorca (zmiana rozkładu),
wzorzec jest **odrzucany** na rzecz bieżącego rostera — nie odwrotnie.

#### Etap ⑥ Persystencja i pętla zwrotna

1. **Pamięć wozu** (`localStorage`, wersjonowana): `{ vehicleId: { dateId, code, at } }`
   — zapisywana tylko dla `confirmed`, TTL 12 h, podbicie wersji klucza
   unieważnia złe wpisy ze starych wersji logiki.
2. **Stan ticku** (D1 `vehicle_progress`, IDB): `nextSequence`, `nextStopName`,
   `scheduledMs`, `nearSinceMs` — wejście do detektora przejazdów (sekcja 5.12).
3. **Historia** — tylko `confirmed`; klucz `${dateId}|${vehicleId}|${tripKey}`.
4. **Pętla zwrotna**: historia pozycji zasila dowód #7 (`history`) w kolejnych
   tickach, ale wynik zawsze zostaje `inferred` i **nigdy** nie podnosi się do
   `confirmed` bez rozkładu. Dowód z przebiegu może też **unieważnić** błędne
   `confirmed` (konflikt kodów) — wtedy wóz wraca do `unresolved`.

#### Zasady, których nie wolno złamać (testy regresyjne)

1. Kod brygady powstaje **wyłącznie** w resolverze z dowodu; nigdy ze sklejenia
   `routeName` + `brigade`.
2. Brak dowodu → `null`, nigdy domysł „bo tylko ta jedna pasuje”, jeśli
   jakikolwiek inny wóz tej linii jest nierozstrzygnięty.
3. Dwa wozy nie mogą mieć tej samej brygady w tym samym dniu rozkładowym.
4. `inferred` nigdy nie trafia do kursówki, CSV, PDF ani statystyk.
5. Zmiana pozycji GPS (ten sam kurs, ten sam wóz) **nie może** zmienić brygady —
   dopasowanie zależy od kursu, nie od współrzędnych (stąd memoizacja po
   sygnaturze: `woz~linia~tripId~start~sygnał~następny przystanek~data`).
6. Wóz bez `routeName` nie dostaje brygady, ale zostaje na mapie.
7. `PRZ/WY/ZJ` są wykluczone z historii, ale nie z dopasowania brygad.

#### Testy, które muszą istnieć dla tego potoku

`test-gps-duty-matching` (dopasowanie przebiegu: próg 3 przystanków, remis
2 przystanków = odrzucenie), `test-inferred-duty` (promocja i konflikt kodów),
`test-brigade-signal` (sygnał powtórzony/nieprawidłowy/w formacie `WY/04`),
`test-brigade-merge`, `test-duty-assignment` (jednoznaczność obustronna, margines),
`test-technical-duty` (PRZ/WY/ZJ), `test-brigade-inference` (filtr operatora,
okno 45 min), `test-live-delay` (brak użytecznego opóźnienia), `test-vehicle-model`,
`test-fetch-retry`, `test-render-loop`.

### 5.4 Dokładność opóźnień (semantyka UI)

- Konwencja pasażerska (myBus 3.0): **minus = opóźnienie**, **plus = przyspieszenie**.
  `formatDelay(s)`: `>0` → `-M:SS`, `<0` → `+M:SS`, `0` → `0:00`.
- Ton: `>180 s` = `late-high` (czerwony `#dc2626`), `1–180 s` = `late` (`#fca5a5`),
  `-60–0 s` = `early-small` (`#86efac`, „Na czas”), `< -60 s` = `early-big`
  (`#15803d`). Osobne style: planowy odjazd (`#1d4ed8`), „czeka na odjazd” (`#cbd5e1`).
- Brak pomiaru: `null` + etykieta „brak danych”; **nigdy 0**.
- Ujemne opóźnienia mogą wynikać z dławienia planu — pokazuj jawnie (zielony).

### 5.5 Przystanki i odjazdy

1. Źródła przystanków: GTFS `stops.txt` (czynne), migawka operatora (522), OSM
   (fallback). Scalone po nazwie+odległości; id GTFS przypisane (`gtfsId`, `gtfsIds`),
   wiele peronów o tej samej nazwie grupowane (`groupStopsByName`).
2. `getStopDepartures`: rozkład z GTFS na wskazany dzień/service date, kursy po
   północy (24:xx) dołączone do właściwego service day; kursy techniczne ukryte;
   połączenie z live (jeśli wóz na kursie) → `isRealtime`, `delaySeconds`, `vehicleId`.
3. Legenda wariantów: `lineLegend(line)` mapuje literę wariantu na opis (np. linia 2:
   `b` = Stary Lesieniec, `k` = Kuźnice, `v` = przez Galerię Victoria; linia 5:
   `*` = Głuszyca Górna, `^` = przez Jedlinę-Zdrój; 8: `s` = Struga; 18: `q` = ul.
   Ratuszowa/Aqua Zdrój). Wariant rozpoznawany **po kierunku i trasie kursu**, nie po
   pierwszej literze headsign. Brak litery = kurs podstawowy. Legenda pod listą i na PDF.
4. Tablica odjazdów: grupowanie po linii → kierunkach, `minutesUntil` (ETA z
   prognozy), sortowanie, filtr dnia/„od teraz”, pusta lista → „brak odjazdów”.
5. Szczegóły odjazdu: wóz, przewoźnik, kursówka (jeśli potwierdzona), przebieg kursu
   (`canPreviewCourse`), „trasa do przystanku”.

### 5.6 Kursówki i brygady

> Ten podrozdział opisuje **warstwę rozkładową** (jak zbudować roster brygad z GTFS
> i żądań do `livetransport.eu`). Warstwa **runtime** — czyli jak z surowych pozycji
> GPS przypisać konkretny wóz do brygady i kiedy wynik wolno nazwać dowodem —
> jest w sekcji 5.3. Nie duplikuj tej logiki: resolver z 5.3 czyta roster z tego
> podrozdziału, a nie odwrotnie.

1. Źródła: GTFS (`block_id` kursów) + roster (SKI/MZUK) + `livetransport.eu`
   (rzeczywiste kursówki) + ręczne przypisania. Kolejność zaufania: GTFS-RT trip →
   rozkład (jednoznaczne dopasowanie kursu czołem do pierwszego przystanku) →
   pamięć wozu (ostatnio potwierdzona) → fallback jednoznaczny → historia. Sygnał
   samego operatora **nie jest** dowodem.
2. `DutyStatus`: `confirmed` (trafia do kursówki i historii), `inferred` (pokazywana
   jako „dobrana”, **nie** trafia do kursówki ani historii), `unresolved`, `invalid`.
3. Dni: `getActiveDates(now)` — poprzedni, bieżący, następny service day (po północy
   kursy 24:xx nadal w poprzednim).
4. Lista kursówek: kod (`15/02`, z myślnikiem `15-02` na wejściu — normalizacja),
   operator, linie, `computeWorkSpans` (okna pracy z przerwami), liczba kursów, km.
5. Ręczne przypisanie brygady do wozu (`manualDutyAssignments`) i korekty
   przewoźnika — persystowane, z konfliktami (jeden wóz = jedna brygada w oknie).
6. Eksport: CSV (średniki, cudzysłowy, BOM dla Excela) i PDF (kursówka per brygada/
   linia/przewoźnik, przystanki z godzinami, legenda wariantów, Lato PL subset).

### 5.7 Planer podróży (RAPTOR w Workerze)

Parametry (dokładne, z `journeyPlannerCore.ts`):
`WALK_SPEED_MPS = 1.3`, `ACCESS_RADIUS_FALLBACK_M = 1600`, `TRANSFER_RADIUS_M = 320`,
`SAME_STOP_TRANSFER_S = 90`, `BOARDING_BUFFER_S = 30`, `MAX_WALK_REFINEMENTS = 4`,
`MAX_ROUNDS = 3` (≤ 2 przesiadki), `MAX_JOURNEYS = 4`, `MAX_ITERATIONS = 10`,
`SEARCH_WINDOW_S = 4 h`, `MAX_NEAREST_ACCESS_CHECKS = 4`, `WALK_VERIFICATION_BUDGET = 6`,
`SAME_ACCESS_GROUP_M = 50`, `EXTRA_TRANSFER_GAIN_S = 300`.

Przepływ:
1. Wyznacz „bazowe” przystanki dostępu: przystanki w promieniu 1,6 km od punktów;
   dojście liczone **po sieci pieszej** (FOSSGIS `routed-foot`), bez potwierdzenia
   nie pokazuj skrótu w linii prostej; weryfikacja ograniczona budżetem.
2. RAPTOR po `stop_times` (service day, >4 h horyzont, 10 iteracji), transfery
   piesze ≤ 320 m, ten sam przystanek = ≥ 90 s, buffer wejścia 30 s.
3. Scalanie wariantów: jeśli dodatkowa przesiadka daje ≥ 5 min (`EXTRA_TRANSFER_GAIN_S`),
   zaproponuj osobny wariant.
4. Wynik wzbogacony o live: `delaySeconds` z dopasowanego wozu (tripId), `live` obiekt.
5. Sortowanie: domyślnie wg godziny odjazdu; tryb „najszybciej”. Pierwszy wariant z
   rzeczywiście najbliższego przystanku (potwierdzonego pieszo), dalsze z własną
   odległością dojścia.
6. Warianty mapowe: `journeyToMapGeometry` (naprawa dziur `repairShapeGaps`).
7. Odświeżanie listy co 30 s; anulowanie poprzedniego żądania.
8. Planer działa w Workerze; w środowiskach bez `Worker` (testy) fallback do
   `planJourneysFromBase` w wątku głównym.

### 5.8 Planer tras (planista)

1. Waypointy (`MAX_WAYPOINTS = 50`), start/via/cel, drag&drop na mapie, wybór z
   wyszukiwarki (lokalne `PLACES` + Nominatim), kliknięcie prawym (menu kontekstowe),
   „moja lokalizacja”.
2. Routing OSRM (`/route/v1/{profile}/…`), batching po 20 punktów
   (`splitWaypointBatches`), scalanie kroków/legów/nawigacji; timeout + retry;
   anulowanie poprzedniego żądania; ostatnie żądanie wygrywa.
3. Profile pojazdów (`DEFAULT_FLEET`: autobus 12 m/12 t i 18 m/20 t; edytowalna flota,
   `mapplaner.fleet.v1`), limity prędkości per typ drogi, `timeFactor`,
   `distanceFactor`, średnia prędkość; myto (`estimateToll`: 0,26/0,48/0,72 zł/km
   wg masy). **Publiczny OSRM nie weryfikuje gabarytów** — to komunikuje nota.
4. Rozkład jazdy (`schedule.ts`): tryb now/departure/arrival, data/godzina,
   ruch (procent opóźnienia szczytu wg profilu dnia), sygnalizacja (`secondsPerSignal`),
   bufor minut, „wcześniej/później”; `calculateJourney` → `JourneyTiming` z
   `departure/arrival/baseSeconds/signalSeconds/delaySeconds/bufferSeconds`.
5. Detekcja sygnalizacji i miejsc zawracania wzdłuż trasy (55 m pas, Overpass + cache).
6. Zapis ostatniej trasy (`mapplaner.last-route.v4`): waypointy (bez geometrii przy
   starcie — **każda wizyta zaczyna się od pustej trasy**), pojazd, flota, prędkości,
   rozkład, unikanie, brygada. Snapshot z `planKey` i `signature` (bez zapisu, gdy
   bez zmian; `compactRoute` do 6000 punktów).
7. Nawigacja symulowana po trasie (`currentStepForProgress`, `pointAtProgress`,
   postęp, „dotarłeś do celu” toast).
8. Eksport: PDF trasy (mapa narysowana na canvasie + tabela kroków, branding
   `{{APP_NAME}}`), CSV.

### 5.9 Edytor przebiegu tras (planista)

Tryby: `vertices` (przesuwanie), `draw` (dorysuj po OSRM między punktami), `segment`
(podmień odcinek), `delete`, `box-delete` (prostokąt). Zaznaczanie prostokątem,
cofanie, podgląd oryginału GTFS, „przywróć oryginał”. Zapis:
- klucz `variant:<shape_id>` albo `direction:<dirId>` (dziedziczenie dla kierunku),
- `path` jako `[lat,lon]` z 6 miejscami,
- diff lokalny (saved/deleted) + overlay do Workera (`overridesOverlay`) — Worker
  **nie** dostaje pełnego pliku,
- publikacja GitHub: GET contents (sha + merge z aktualnym remote) → PUT;
  401/403 → czytelny komunikat o brakujących uprawnieniach; 409 → „spróbuj ponownie”;
  404 = nowy plik; timeout 15 s; token w **sessionStorage**, konfiguracja (owner/repo/
  branch/path) w localStorage; po sukcesie `commitUrl` do podglądu.
- import/eksport JSON całego pliku korekt; statusy `none/published/local-modified/local-deleted`.

### 5.10 Audyt tras, diff rozkładów, builder GTFS

- **Audyt** (`routeQualityAudit`): 5 klas błędów (5. w tabeli 3.3) z lokacjami na
  mapie, severities, „napraw w edytorze”.
- **Diff rozkładów** (`scheduleDiff`): porównanie bieżącej paczki z importowaną;
  kursy added/removed/changed/unchanged, warianty, godziny, przystanki; podsumowanie
  NS/NH (nowe relacje), CSV, wybór domyślnego porównania, tryb „diff tylko dla linii”.
- **Builder własnego GTFS** (`customGtfsLines` + `CustomGtfsBuilderDialog`):
  rysowanie nowych linii po przystankach, przystanki własne, eksport ZIP GTFS,
  podgląd w aplikacji (z możliwością przywrócenia oryginalnej paczki), nadawanie
  numerów kursów i godzin — walidacja kompletności przed eksportem.

### 5.11 Nowe trasy (wspólne, w D1)

`/api/new-routes`: GET lista (max 50) lub `?slug=`; POST/PUT wymaga
`x-planner-key` (stałe-czasowe porównanie `safeEqual`); DELETE wymaga klucza.
Walidacja: `line` ≤ 24 znaki i wymagane, ≥ 2 punkty, `points` ≤ 400, nazwa ≤ 120,
nota ≤ 600, współrzędne w zakresach i zaokrąglone do 1e-6, punkty bez nazwy odrzucane.
`status` zawsze `"nieautoryzowana"` (nie da się ustawić z żądania), `group_name`
domyślnie „Nowe trasy (nieautoryzowane)”. Slug: 12 znaków z alfabetu
`23456789ABCDEFGHJKMNPQRSTUVWXYZ`, regex `^[2-9A-HJKMNP-Z]{6,24}$`.

### 5.12 Worker: cron i detekcja przejazdów

Cron `* * * * *` (`scheduled`):
1. Pobierz `positions` (bbox jak frontend). Puste → **odtwórz** przejazdy z pozycji
   w D1 (ostatnie 90 min, dławik 5 min, `FALLBACK_LOGIC_VERSION` wersjonuje logikę).
2. Filtr pozycji: id wozu, linia nie `PRZ/WY/ZJ`, timestamp w `now-120 s … now+30 s`.
3. `ensureSchema/ensurePositionSchema` (CREATE IF NOT EXISTS, raz na izolat — Promise
   cache kasowany przy błędzie).
4. Dowody RT (`fetchGtfsRtEvidence`): tripId + opóźnienie per stop, tylko świeże.
5. Batche D1 **osobno** dla pozycji, godzin, kursów (jeden zły wiersz nie zabiera
   reszty); chunk 50 statementów, 3 próby z backoffem.
6. `stop_visits`: detektor `detectStopVisit` (`worker/stopPassages.ts`):
   - `MAX_GAP_MS = 180_000`, `NEAR_STOP_M = 25`, `LEFT_STOP_M = 40`,
     `MIN_MOVE_M = 30` (kursy szacowane), `MAX_DWELL_MS = 15 min`;
   - `next_advanced` (sequence +1 → przejazd, czas interpolowany z odległości),
     `dwell` (2 fixy w promieniu 25 m → przyjazd+odjazd+dwell), `jumped` (skok > 1),
     `coarse` (przerwa > 3 min → tylko przedział, `arrived_ms = NULL`);
   - `vehicle_progress` zapisywany tylko przy zmianie przystanku/kursu/postoju lub
     co 2 min; `estimated_trip_plans` dla linii bez rozkładu (stały plan per kurs,
     `tripId = estimated:<linia>:<woz>:<startMs>`);
   - wykrywanie zawrócenia na pętli (promień 100 m, `TURNAROUND_M`) kończy kurs.
7. Retencja: usuwaj starsze niż `MAX_HISTORY_DAYS = 30` (`shiftDateId`).
8. Log: `cron: pozycji N, zapisanych kursów M`; błąd → `console.error` (nie cichy).

**Lekcja (wbuduj od początku):** klucz planu musi powstawać z tego samego `startMs`
co identyfikator kursu (nie z poprzedniego startu — `estimated:…:NaN` dawał
6 przejazdów tego samego przystanku w 15 min i opóźnienia ±50 min), a plan kursu nie
może się przesuwać w trakcie kursu.

---

## 6. Interfejs API i integracje

### 6.1 API Workera (CORS `*`; nagłówki: `Access-Control-Allow-Origin: *`,
`Methods: GET, OPTIONS`, `Headers: Content-Type`; OPTIONS → 204)

| Endpoint | Metoda | Parametry | Odpowiedź |
|---|---|---|---|
| `/api/history/health` | GET | — | `{ ok, dbConfigured, count, retentionDays, lastPositionMs, lastWriteAgeMs, coverage24h: [{line, gpsFixes, lastGpsMs, stopEvents, missingStopEvents}] }` |
| `/api/history/trips` | GET | `days` (1–30, dom. 30), `from`, `to` (YYYY-MM-DD), `offset`, `limit` (≤ 20000) | `{ records: [...], nextCursor, dbConfigured, days, limit }`, `Cache-Control: public, max-age=30` |
| `/api/history/hours` | GET | `days`, `offset`, `limit` | `{ records, nextCursor, dbConfigured, limit }`, `no-store` |
| `/api/history/stops` | GET | `line` **lub** `vehicle`, `from`, `to`, `offset` | `{ records, dbConfigured, limit }` (JOIN `stop_observation_details`) |
| `/api/history/visits` | GET | `line` **lub** `vehicle`, `from`, `to`, `offset` | `{ records, dbConfigured, limit }` |
| `/api/history/positions` | GET | `vehicle` (wym.), `date` (wym., w retencji), `line` (opc.), `fromMs`, `offset`, `compact=1` | `{ records, dbConfigured, limit }` |
| `/api/history/rebuild` | GET | `from`, `to` (wym.), `line`, `commit=1`; nagłówek `x-history-rebuild-key` | `{ ok, positions, vehicles, visits, … }`; 503 bez klucza, 401 zły klucz |
| `/api/new-routes` | GET | `slug` (opc.) | `{ ok, dbConfigured, status, groupName, routes }` lub `{ ok, route }` |
| `/api/new-routes` | POST/PUT/DELETE | body JSON / `?slug=`; nagłówek `x-planner-key` | `{ ok, slug, route }`; 401 bez klucza, 400 walidacja |

Kody błędów (spójny format `{ ok:false, error: string }`):
- `400` — nieprawidłowy link/date range/linia/woz/fromMs/body (komunikaty PL),
- `401` — brak/zły klucz (`Brak uprawnień do zapisu tras`, `Brak uprawnień do odtworzenia`),
- `405` — `Metoda nieobsługiwana`,
- `503` — brak D1 (`dbConfigured:false`), błąd zapytania (`D1 unavailable`).
Walidacja dat: format, poprawność kalendarzowa, zakres retencji (30 dni), `from ≤ to`.
`limit`/`offset` clampowane; odpowiedzi z 1 wierszem ponad limit → `nextCursor`.
Assets: `env.ASSETS.fetch(request)`; jeśli `/assets/*` wraca `text/html` (SPA fallback),
zwróć `404 Asset unavailable` (nigdy nie udawaj HTML jako JS/CSS).

### 6.2 Zbiorkom API — kształty (źródło prawdy)

```jsonc
// GET /positions/{minLon,minLat,maxLon,maxLat}
{ "positions": [ {
  "vehicle": { "id": 24, "model": "Mercedes Citaro" },
  "routeName": "15", "brigade": "02",
  "location": [16.2843, 50.7714],            // [lon, lat]!
  "timestamp": 1765000000000,
  "delay": 120000,                            // MILISEKUNDY
  "bearing": 87, "headsign": "Biały Kamień",
  "upcomingStops": [ { "sequence": 12, "name": "Rynek",
    "scheduledArrival": 1765000020000, "scheduledDeparture": 1765000040000 } ]
} ] }
```

`vehicle.id` może być number lub string → zawsze `String(...).trim()`.
`location` bywa w złej kolejności w innych feedach — sprawdzaj zakresy.

**Dwa różne identyfikatory pojazdu:** JSON `positions` podaje numery taborowe
(`"24"`, `"415"`), a protobuf GTFS-RT podaje etykietę pojazdu
(`VehicleDescriptor.label`, np. `"415"`, albo `id` w formacie `operator:415`).
Dopasowanie pozycji do kursu rób **po etykiecie** (`label || id.split(":").pop()`),
nie po `vehicle.id` z JSON-a — inaczej część wozów nigdy nie dostanie `tripId`.
To ten sam problem, który w obecnej wersji powodował „brak kursu” u części floty.

**Surowy `brigade` z JSON-a jest sygnałem, nie kodem** — patrz sekcja 5.3, etap ④.

### 6.3 OSRM (routing pojazdów)

`GET {OSRM_URL}/route/v1/{profile}/{lon,lat};{lon,lat};…?overview=full&geometries=geojson&steps=true&alternatives=false`
→ `{ code:"Ok", routes:[{ distance, duration, geometry:{ coordinates:[[lon,lat]…] }, legs:[{ steps:[{ maneuver:{ type, modifier }, name, distance, duration } ] }] }] }`.
Batching po 20 punktów; `polishInstruction` tłumaczy manewry na PL (np.
„Skręć w prawo w ul. …”), `unpaved`/`tolls`/`ferries` obsługiwane opcjami
(i ostrzeżeniami, bo demo OSRM ich nie egzekwuje). Fallback `engine:"demo"` =
łagodna łamana po punktach z szacunkiem czasu — zawsze z etykietą „Schemat / demonstracja”.

### 6.4 OSRM pieszy + Nominatim

Foot: `https://routing.openstreetmap.de/routed-foot/route/v1/foot/{coords}` (profile `foot`).
Nominatim: `/search?format=jsonv2&q=…&limit=8&addressdetails=1&accept-language=pl`
i `/reverse?format=jsonv2&lat=…&lon=…`. Kolejkowanie: max 1 żądanie/s na host
(`withGeocodingSlot`), User-Agent identyfikujący aplikację, cache dwupoziomowy
(RAM `LruTtlCache` + IDB `PersistentCache`: geokodowanie TTL 7 dni / 160–1600 wpisów,
reverse 30 dni / 240, marszruty piesze 30 dni). Brak `User-Agent` w przeglądarce jest
OK (niedozwolony nagłówek) — nie ustawiaj go.

### 6.5 Overpass

`POST {OVERPASS_URL}` body: `data=[out:json][timeout:25];(node[highway=traffic_signals](bbox);way[highway=…];…);out body;`
z fallbackiem hostów (`overpass.kumi.systems`). Sygnalizacja: `traffic_signals`;
zawracanie: `highway=turning_circle|turning_loop` i rondka (`junction=roundabout`) z
liczbą wjazdów; wiadukty: `bridge|tunnel|man_made=bridge` + `maxheight`/`maxweight`.
Cache IDB per bbox (sygnalizacja: 7 dni; wiadukty: 30 dni).

### 6.6 livetransport.eu przez proxy

`{API}/blocks?date=…` i `{API}/trips?…` (JSON tablica). CORS tylko własny origin →
3 proxy tekstowe w kolejności (`r.jina.ai` → `allorigins` → `codetabs`), ekstrakcja
JSON z Markdown (marker `Markdown Content:`, obcięcie do `[… …]`), cache IDB
(bloki 30 min, kursy 7 dni), retry 2 próby, timeout.

### 6.7 GitHub Contents API (publikacja korekt)

`GET /repos/{owner}/{repo}/contents/{path}?ref={branch}` → `{ sha, content(base64) }`;
`PUT` z `{ message, content(base64), branch, sha }` → `{ commit: { html_url } }`.
Nagłówki: `Accept: application/vnd.github+json`, `Authorization: Bearer <PAT>`.
Timeout 15 s (osobny `signal`), bogate komunikaty PL dla 401/403/404/409.
Konfiguracja: `mapplaner.githubPublish.v1` (bez tokena), token:
`mapplaner.githubPublish.token.v1` w `sessionStorage` (starsze wersje w localStorage
odczytaj tylko do migracji i usuń).

### 6.8 Cloudflare Worker — konfiguracja

```toml
name = "mapa2"
main = "worker/index.ts"
compatibility_date = "2026-01-01"

[triggers]
crons = ["* * * * *"]

[observability]
enabled = true

[assets]
directory = "./dist"
binding = "ASSETS"
html_handling = "auto-trailing-slash"
not_found_handling = "single-page-application"
run_worker_first = ["/api/*", "/assets/*"]

[[d1_databases]]
binding = "DB"
database_name = "mapa2-history"
database_id = "<twoje-id>"

[[previews.d1_databases]]     # PR-y nigdy nie dotykają historii produkcyjnej
binding = "DB"
database_id = "<twoje-preview-id>"
```

Sekrety Workera: `PLANNER_WRITE_KEY`, `HISTORY_REBUILD_KEY` (osobne, o różnych
uprawnieniach).

---

## 7. UI/UX i nawigacja

### 7.1 Układ (jeden ekran, mapa na całości)

- **≥ 768 px (rail):** mapa pełnoekranowa; przy lewej krawędzi pionowy pasek ikon
  (`map-icon-rail`): Planer, Dojazd, Kilometry, Linie, Kursówki, Analityka, Historia,
  Nowe trasy, Ulubione, Widoczność, A−/A+, motyw, Ustawienia, logowanie służbowe.
  Panel boczny (`map-info-sidebar`) o regulowanej szerokości (`mapplaner.sidebarWidth`,
  uchwyt `sidebar-resize-handle`), zwijany. Karty nad mapą (podgląd kursu, szybki
  pasek, banery) jako pływające panele.
- **< 768 px (mobile):** mapa pełnoekranowa; panel boczny jako szuflada nad mapą
  (`sidebar-menu-overlay`); karta autobusu i podgląd kursu jako dolne karty z
  uchwytem; kluczowe akcje w dolnym pasku (A−/A+, GPS, szybki dostęp A–B).
- Powłoki kart wspólne (`config/ui.ts`): `MAP_PANEL_SURFACE`, `MAP_PANEL_HEADER`,
  `MAP_HUD_SURFACE`, `MAP_POPOVER_SURFACE`.
- Warstwy z-index **tylko** z `LAYERS`: mapHud 500, mapPanel 560, mapEdgeTab 600,
  mobileCard 620, sidebar 650, sidebarRail 660, mapSelection 700, mapSelectionBar 710,
  mapProgress 800, developerHud 900, contextMenu 1150, modal 3000, toast 4000
  (odstępy ≥ 10; test pilnuje zapasu).

### 7.2 Panel boczny — widoki

| Widok | Kto | Zawartość |
|---|---|---|
| `home` | wszyscy | brak treści (panel zamknięty / powitanie mapy) |
| `planner` | planista | Planer tras: waypointy, unikanie, flota, prędkości, rozkład, brygada, nawigacja, podsumowanie (czas/dystans/myto/limity), eksport PDF/CSV |
| `mileage` | planner+dispatcher | Kalkulator km kursówki: dzień, przedział godzin, kursówki, km, godziny pracy, postoje |
| `favorites` | wszyscy | Ulubione przystanki/linie/autobusy (już w localStorage) |
| `trip` | wszyscy | Planer podróży A→B (sekcja 5.7): pola, wybór na mapie (Esc anuluje), zapisane miejsca, lista połączeń, odświeżanie 30 s |
| `lines` | wszyscy (edycja: planista) | Katalog linii i wariantów, ulubione linie, „Pokaż przebieg”, „Edytuj”, nawigacja po kursie |
| `kursowki` | wszyscy (edycja: służby) | Kursówki/brygady (sekcja 5.6), diff NS/NH (planista), eksport |
| `analytics` | planista | KPI live + historia, wykresy, heatmapa, offline wozy, przedział godzin, wejście w kurs |
| `history` | wszyscy | Historia kursów: filtr linii/dni, lista, szczegóły (oś przystanków, przejazdy vs prognozy, replay pozycji wozu) |
| `newRoutes` | wszyscy (zapis: planista) | Nowe trasy: lista, edycja (kreator po przystankach), podgląd mapy, QR/link |
| `stop` | wszyscy | Przystanek: linie, odjazdy, legenda, dodaj do trasy (via/start/end), ulubione |
| `bus` | wszyscy | Autobus na żywo: linia, wóz, opóźnienie, kierunek, kursówka, przebieg kursu, „Jak jedzie” |
| `course` | wszyscy | Przebieg kursu: wszystkie przystanki z czasami plan/GPS, „trasa do przystanku”, nawigacja |
| `settings` | służby | Informacje o aplikacji, logowanie/wylogowanie, branding wydruku |
| `visibility` | wszyscy | Przystanki (wszystkie/trasy/wyłączone), autobusy, szczegóły markera (kursówka, numer wozu, prędkość), sygnalizacja, zawracanie |
| `location` | wszyscy | Moja lokalizacja GPS: dokładność, prędkość, kierunek, świeżość (po 15 s „nieaktualna”, >100 m „słaba”) |

### 7.3 Komponenty bazowe (`components/UI.tsx`, `Modals.tsx`)

- `Button` (warianty primary/secondary/ghost/highlight, `loading`), `IconButton`
  (z `label` → `aria-label` + `title`), `Pill`, `Logo` (compact/showName;
  pasażer bez nazwy produktu), `VehicleGlyph`, `CollapseToggle`, `FieldLabel`, `Toast`.
- `CONTROL_RADIUS = rounded-[10px]`, `CONTROL_FOCUS` (ring 2px brand/40 + offset),
  `PANEL_ICON_BUTTON`, `PANEL_TITLE`, `PANEL_EYEBROW`.
- `Dialog` / `Drawer` z pułapką fokusu (`lib/dialogFocus.ts`, test w jsdom):
  fokus wchodzi do środka (pierwsze pole formularza przed „Zamknij”), Tab/Shift+Tab
  zawijają, Esc zamyka, po zamknięciu fokus wraca na przycisk otwierający, a gdy go
  nie ma — na `[data-testid="map-sidebar-toggle"]`. **Każde nowe okno modalne buduj
  na `Dialog`/`Drawer`.**
- `SidebarViewBoundary`: błąd podwidoku panelu nie montuje mapy (mapa zostaje, toast
  + decyzja użytkownika o odświeżeniu).
- `ErrorBoundary` (app): ekran z akcjami „Ponów”, „Wczytaj od nowa”, „Wyczyść dane
  lokalne”; tłumaczenie numerów błędów React (np. #185 = zapętlony `setState`),
  kopiowanie raportu do schowka, `reportDiagnostic`.
- `PerfHud`: opt-in (`?perf=1` lub `localStorage mapplaner.perf=1`) — FPS, najdłuższa
  klatka, liczba węzłów DOM; domyślnie nic nie renderuje.

### 7.4 Stany: loading / empty / error

Każdy panel: szkielet lub spinner z tekstem PL („Ładowanie planera…”, „Ładowanie
historii kursów…”), pusty stan z instrukcją (np. „Brak odjazdów w tym dniu”, „Nie ma
zapisanych ulubionych — dodaj przystanek”)+ akcja naprawcza, błąd z przyczyna i
„Spróbuj ponownie”. Baner offline (`networkOnline`), komunikat o nieaktualnej
lokalizacji, „dane z ostatniej kopii (nieaktualne)” dla cache. Toasty: 1 na raz,
auto-close z `X`.

### 7.5 Dostępność (WCAG AA, testy)

- Nazwa dostępna zawiera widoczny tekst (WCAG 2.5.3) — np. przycisk „A+” ma
  `aria-label` „Powiększ rozmiar tekstu, A+ (teraz: Duży)”.
- Kontrast liczony z warstw (bez `opacity-*` na małych tekstach 10–11 px).
- Fokus widoczny na klawiaturze (`CONTROL_FOCUS`) w każdym klikalnym elemencie.
- `prefers-reduced-motion` wyłącza animacje markera i przejścia.
- `<html lang="pl">`, mapa ma `aria-label` i alternatywę tekstową w panelach.
- Testy: `test-accessibility` (aria, nazwy, `type="button"` wszędzie),
  `test-dialog-focus`, `test-text-controls`, `test-mobile-legibility`.

### 7.6 Typografia i rozmiar tekstu („A− / A+” dla seniorów)

- Skala w `@theme`: `--text-3xs` 8 px, `2xs` 9, `tiny` 10, `mini` 11, `2sm` 12,
  `sm2` 13, `body` 14, `md` 15, `lg2` 16, `xl2` 17, `2xl2` 20, `3xl2` 24, `4xl2` 32 —
  każdy `calc(Npx * var(--text-scale))`. Domyślne `xs…4xl` też podpięte pod skalę.
- 5 stopni na `<html data-text-scale>`: `compact` 0,9 / `default` 1 / `large` 1,15 /
  `xlarge` 1,3 / `xxlarge` 1,5; nazwy: Mniejszy, Standardowy, Duży, Bardzo duży,
  Największy. Lista stopni musi być identyczna w CSS, `lib/textScale.ts` i
  `app/themeBoot.ts` (test).
- Kontrolki z tekstem mają `ctl-h-*` (`min-height: Npx × --text-scale`, dolna granica
  16 px) zamiast `h-*`; centrowanie pionowe jedną regułą po `class*="ctl-h-"`.
  Kolumny tabel w `em`, nie `px`.
- `themeBoot.ts` ustawia motyw i `data-text-scale` przed pierwszym renderem
  (osobny klasyczny `<script>`, brak importów — CSP bez `unsafe-inline`).
- Fonty: Manrope Variable (tekst) i JetBrains Mono Variable (liczby/godziny),
  tylko `latin`+`latin-ext`, self-host (RODO — bez Google CDN).

### 7.7 `cn()` bez `tailwind-merge`

`cn()` = `clsx` + własny merge (`config/classMerge.ts`): każda klasa → grupa
konfliktów (własność + modyfikatory `md:`/`hover:`), wygrywa późniejsza. `text-*`
rozstrzyga lista stopni skali (`TEXT_SCALE_CLASS_NAMES`), a kolory z `@theme`
(`THEME_COLOR_NAMES`), więc `text-lg2 text-mute` zostaje w całości, a
`text-tiny text-body` → `text-body`. Wyjątki: `border` i `rounded` (cząstki łańcucha).
**Nie dodawaj `tailwind-merge`** (94 kB, nie zna skali — gubił rozmiar przy kolorze
w 63 miejscach).

---

## 8. Konfiguracja, zmienne środowiskowe i wdrożenie

### 8.1 Zmienne (tylko przez `src/config/env.ts`; przeglądarka czyta **wyłącznie**
`import.meta.env.VITE_*` zapisane dosłownie — bez aliasów i rzutowań)

| Zmienna | Domyślnie | Znaczenie |
|---|---|---|
| `VITE_STATIC_PAGES` | auto: `true` w przeglądarce, `false` w Node | Brak backendu: bez `/api/transit/*` i `/api/traveler/*`; `"0"` wyłącza |
| `VITE_OSRM_URL` | `https://router.project-osrm.org` | Routing pojazdów |
| `VITE_OSRM_PROFILE` | `driving` | Profil OSRM (sanitacja `[a-z0-9_-]`) |
| `VITE_OSRM_BUS_URL` | = `VITE_OSRM_URL` | Osobny OSRM dla autobusów |
| `VITE_WALKING_OSRM_URL` | `https://routing.openstreetmap.de/routed-foot` | Profil pieszy |
| `VITE_NOMINATIM_URL` | `https://nominatim.openstreetmap.org` | Geokodowanie |
| `VITE_OVERPASS_URL` | `https://overpass-api.de/api/interpreter` | Overpass |
| `VITE_HISTORY_API_URL` | puste | API historii: `self` (ten origin), `off` (tylko lokalna), `https://…` (Worker z innego originu — **build dopisze host do `connect-src`**); puste = `self` dla builda z backendem, `off` dla statycznego |
| `VITE_ROUTE_OVERRIDES_URL` | puste | Alternatywne URL-e pliku korekt tras |
| `VITE_APP_NAME` | `MapPlaner` | Nazwa produktu w nagłówkach i nazwach plików PDF/CSV |
| `BASE_PATH` / `NEXT_PUBLIC_BASE_PATH` | `/` | Prefiks dla GitHub Pages (`/Mapa2`) |
| `VITE_STATIC_PAGES` (build Pages) | `1` | — |
| `SINGLE_FILE` | puste | `1` = build jednoplikowy (bez SW, bez assetów) |
| `VITE_HISTORY_API_URL` (build Workers) | `self` | API na własnym originie |
| `WORKERS_CI` / `CF_PAGES` | puste | `1` → `prebuild` pobiera GTFS |

Zasady:
- `check:env` pilnuje: brak `process.env` w `src/` poza `env.ts`, dosłowne
  `import.meta.env`, jawne eksporty.
- Wszystkie zmienne mają sensowne wartości domyślne — build działa bez `.env`.
- **Nie** czytaj `process.env` w kodzie przeglądarki (Vite nie definiuje `process`;
  wszystkie wartości po cichu wpadały w fallback — to był realny błąd).
- Sekrety backendu (nigdy w repo): `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
  (CI), `PLANNER_WRITE_KEY`, `HISTORY_REBUILD_KEY` (sekrety Workera), PAT GitHub
  użytkownika (tylko sessionStorage przeglądarki planisty).

### 8.2 Skrypty `package.json` (nazwy zachowaj)

`dev`, `build`, `build:worker`, `preview`, `typecheck` (app + worker),
`check:env`, `lint` (`eslint src scripts worker --max-warnings 35`), `lint:fix`,
`format`, `format:fix`, `worker:dev`, `worker:logs`, `d1:create`, `d1:migrate`,
`d1:migrate:nullable-delay`, `deploy:worker`, `db:refresh`, `db:check`,
`test` (= typecheck + check:env + test:unit), `test:unit` (bramka CI — 50+ komend
`test:*` połączonych `&&`), `test:vitest`, `test:watch`, `test:coverage`,
`test:worker`, `bench:load`, `prebuild` (fetch GTFS na CI), oraz per-obszar
`test:bus`, `test:stops`, `test:duty-pdf`, `test:journey-planner`,
`test:route-editor`, `test:schedule-diff`, `test:route-audit`, `test:gtfs-builder`,
`test:history-insights`, `test:brigade-*`, `test:live-bus-*`, `test:a11y`,
`test:csp`, `test:pwa`, `test:new-routes`, `test:qr-code`, … z zachowaniem
testu `test:ci-coverage` (każdy `test:*` musi być w `test:unit` albo aliasie/E2E;
żaden test nie może budować aplikacji; pliki `scripts/.foo.ts` nie mogą być
commitowane).

### 8.3 Bezpieczeństwo: CSP (`<meta http-equiv>` — GitHub Pages nie daje nagłówków)

```
default-src 'self';
script-src 'self';
style-src 'self' 'unsafe-inline';           /* Leaflet/React ustawiają style= */
img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org
        https://server.arcgisonline.com https://*.arcgisonline.com;
font-src 'self' data:;
connect-src 'self' https://api.zbiorkom.live https://api.livetransport.eu
        https://routing.openstreetmap.de https://router.project-osrm.org
        https://nominatim.openstreetmap.org https://overpass-api.de
        https://overpass.kumi.systems https://r.jina.ai https://api.allorigins.win
        https://api.codetabs.com https://api.github.com https://raw.githubusercontent.com
        <dopisany host VITE_HISTORY_API_URL>;
worker-src 'self' blob:; child-src 'self' blob:;
object-src 'none'; base-uri 'self'; form-action 'self';
```

Motyw w osobnym pliku `assets/themeBoot-<hash>.js` (synchroniczny `<script src>` w
`<head>`) → `script-src 'self'` wystarcza. Wtyczka `vite-plugin-history-csp.ts`
dopisuje host historii (tylko `https:`, bez duplikatów).

### 8.4 Build (pluginy Vite — kolejność ma znaczenie)

1. `lineRouteOverridesDevApi` — dev-owe `GET/PUT /api/line-route-overrides` (zapis
   atomowy `tmp→rename`, limit body 12 MB, walidacja struktury).
2. `fontPreloadPlugin` — `<link rel="preload">` dla `*-latin-wght-normal-*.woff2`.
3. `themeBootPlugin` — osobny entry `themeBoot` → `assets/themeBoot-[hash].js`,
   wstawiany synchronicznie przed `</head>`.
4. `serviceWorkerPlugin` — `sw.js` z szablonu, wersja = sha256 nazw assetów (12 znaków),
   `__PRECACHE_ASSETS__` = js/css z `assets/`.
5. `historyCspPlugin` — host API historii w `connect-src`.
6. `jspdfLitePlugin` — stuby `html2canvas`/`dompurify`/`canvg`.
7. `react()`, `tailwindcss()`, opcjonalnie `viteSingleFile()`.

`worker.plugins: [workerOverridesStub]` — Worker dostaje pusty moduł korekt (overlay
przez `postMessage`). `manualChunks` jak w 3.7. `define: __APP_STATIC_PAGES__`.
`optimizeDeps.include: [jspdf, leaflet, luxon, fflate]`. Alias `@` → `src`.

### 8.5 Wdrożenie

**GitHub Pages** (główny): `deploy.yml` — checkout → Node 22 → `npm ci` →
( diagnostyka GTFS, tolerancja błędów ) → `scripts/fetch-gtfs.sh` („full” pierwszy,
`-k` tylko dla gtfs.walbrzych.eu, walidacja unzipem, strażnik linii 30 gdy feed
obejmuje 12.2026) → `validate-deployed-gtfs.ts` → `configure-pages` → `typecheck` →
`lint && format` → `check:env && test:unit` → build z `VITE_STATIC_PAGES=1`,
`NEXT_PUBLIC_BASE_PATH=/Mapa2`, `VITE_HISTORY_API_URL=${vars.WORKERS_ORIGIN ||
'https://<worker>'} ` → `.nojekyll` + kopie `index.html` do katalogów wszystkich
ścieżek routingu → artefakt → deploy.
**Cloudflare Workers** (`deploy-cloudflare.yml`): typecheck → lint/format →
`test:worker` → (przy sekretach, tylko `main`) fetch GTFS → `build:worker` (base `/`,
`VITE_HISTORY_API_URL=self`) → `check-worker-history-build.mjs` (brak `/Mapa2/` w
`dist/index.html`) → `wrangler secret put` × 2 → `wrangler deploy` → smoke test
historii w przeglądarce → `deployments list`.
**Workflow pomocnicze:** `stops-refresh.yml` (codziennie 04:07 — `db:refresh`
`--stops-only`, commit na tę samą gałąź, testy, deploy, `gh workflow run deploy.yml`),
`duty-operators.yml` (roster z paczek „1 - SKA”/„2 - MZUK”, commit, deploy),
`history-rebuild.yml` (manual, klucz, domyślnie podgląd, zapis tylko po „commit”),
`inspect-live-duties.yml` (diagnostyka, bez commitów).

### 8.6 Lokalny start

```bash
npm install
npm run dev            # http://localhost:5173
npm run typecheck && npm run lint && npm run test:unit
npm run worker:dev     # Worker + D1 lokalnie (wrangler dev)
```

Dev server: `host: 0.0.0.0`, `allowedHosts: [".e2b.app"]` (podgląd w sandboxie),
base `/`. Brak paczki GTFS lokalnie = fallback `ZBIORKOM_FALLBACK_GTFS_URL` + migawka
przystanków; pełne funkcje (linia 30, S1–S4) wymagają `bash scripts/fetch-gtfs.sh`.

---

## 9. Czego unikać — lekcje z obecnego repozytorium

Każdy punkt to realny dług lub błąd dzisiejszej wersji. Przy odbudowie **zaprojektuj
inaczej**, nie kopiuj.

### 9.1 Architektura i stan
1. **`MapPlanerApp` 3 665 linii, 71 × `useState`, 33 × `useEffect`.** Podziel od
   początku: `useMapWorkspace` (waypointy/pojazd/unikanie/prędkość), `useStopSelection`,
   `useBusSelection`, `useOverlayEpoch` (anulowanie podglądów kursów), `useDialogs`.
   Żaden hook ≤ 500 linii, żaden komponent nie importuje `MapView` cyklicznie.
2. **`MapView` 3 027 linii** (warstwy przystanków, pojazdów, tras, edytora, kontekstu
   w jednym efekcie). Wydziel kontrolery Leafleta do klas/funkcji (`stopsLayer`,
   `vehiclesLayer`, `routeLayer`, `editorLayer`) z jawnym `attach(map)/detach()`.
3. **Binarny znak w źródle:** `src/lib/pdf.ts` zawiera **dosłowny bajt NUL** w
   komentarzu (offset 828; ktoś wpisał surowy znak zamiast sekwencji `\u0000`), przez
   co `grep`, `git diff` i część narzędzi traktują plik jako binarny. Wszystkie pliki
   `src/**` muszą być czystym UTF-8 bez znaków sterujących; filtrowanie znaków
   sterujących z CSV rób stałą z escape'owanym `\u0000`, nie surowym bajtem.
4. **Nazwy bardzo podobne przy różnych rolach** — w obecnym repo są dwie pary:
   `lib/fleetOperators.ts` (7 linii: typ filtru `OperatorSelection` + domyślne
   przełączniki) i `engine/fleetOperators.ts` (150 linii: nazwy przewoźników,
   heurystyka modelu, nadpisania) oraz `lib/journeyPlanner.ts` (fasada) +
   `lib/journeyPlannerCore.ts` (RAPTOR). To nie duplikacja kodu, ale mylące nazwy —
   przy odbudowie nazwij role wprost: `fleet/operatorFilter.ts` i
   `fleet/operators.ts`, `journey/planner.ts` (fasada) + `journey/raptor.ts`.
5. **`usePlannerRouting` z ~10 efektami zależnymi od siebie** — zamień na maszynę
   stanów (`idle → routing → ready | error`) z jednym efektem orkiestrującym.
6. **Selektory Zustand zwracające obiekty** → `Maximum update depth exceeded`
   (React #185). Tylko prymitywy albo `useShallow` (i test regresyjny).
7. **`rolePreferences` z akcjami jako referencje** — zostaw, to dobre. Nie odtwarzaj
   akcji przez selektory (`(s) => s.toggleTheme` zmienia tożsamość przy zmianie stanu).

### 9.2 Dane i logika
8. **Klucz planu kursu z innego `startMs` niż `tripId`** → `estimated:30:<woz>:NaN`,
   6 przejazdów tego samego przystanku w 15 min, opóźnienia ±50 min. Klucz planu i
   identyfikator kursu muszą powstawać z tej samej wartości; plan stały przez kurs.
9. **`MAX(NULL, x)` w SQLite = NULL** — w UPSERT kursu użyj
   `MAX(COALESCE(a,b), COALESCE(b,a))`; brak pomiaru nie może wyzerować zmierzonego.
10. **Sygnatura brygady jako kod** (`${linia}/${sygnał}` → „19/01”, „8/WY/04”) —
    zakaz. Tylko resolver rozkładu produkuje `dutyCode`; sygnał to `rawBrigade`.
11. **`delay: 0` traktowane jako punktualność** — `hasUsableDelay`/`delayKnown`;
    `null` w bazie i UI.
12. **Jeden `batch()` na wszystko** → jeden odrzucony wiersz zabierał pozycje GPS i
    historia stawała na godziny. Osobne batche per tabela, 50 statementów, 3 próby.
13. **Cache geokodowania tylko w RAM** — 15 min TTL = każde odświeżenie płaci limitem
    Nominatim. `PersistentCache` w IDB (7/30 dni) od początku.
14. **Jeden globalny `fetch` patchowany regexem** (`embeddedGtfs.ts` w starych
    wersjach) — zakaz; rejestruj URL jawnie (`setBundledGtfsUrl`).
15. **`ARCHIVE_KV` bez wersji schematu** — przeglądarka trzyma stare dane 12 h po
    zmianie generatora; `DUTY_SCHEMA_VERSION` podbijany świadomie (test przypomina).
16. **`prettierignore` pomija `src/data/*.json`** — duże pliki generowane muszą mieć
    stabilny format (jedna linia/rekord, posortowane), żeby diff w PR był czytelny.
17. **`live-duty-snapshot.json` zawiera pełne `dutyOperators`** (duplikacja
    `live-duty-operators.json`) — [WERYFIKUJ] w obecnej wersji to 82 kB; przy
    odbudowie albo trzymaj roster tylko w jednym pliku i referencjonuj, albo jawnie
    uzasadnij duplikację (offline snapshot).
18. **Nieużywany font `src/assets/fonts/lato-latin-400.woff2` (23,5 kB) i
    `lato-latin-ext-400.woff2`** — `@font-face` w `globals.css` ich nie deklaruje
    (Lato służy tylko do PDF jako `lato-pl-subset.ttf`). Przy odbudowie trzymaj
    w `assets/fonts` wyłącznie plik faktycznie emitowany do bundla + licencję.
19. **Martwe reguły w konfiguracji:** `manualChunks` wymienia
    `src/lib/lotsForecast.ts`, którego nie ma; `vitest.config.ts` wyklucza
    `scripts/test-stops-build.ts`, którego nie ma. Każda reguła konfiguracji
    (chunk, exclude, workflow path) musi wskazywać istniejący plik — dodaj test
    spójności konfiguracji.
20. **`sourceDeparture.ts` importowany wyłącznie dynamicznie i tylko z
    `fleetForecast`** — OK, ale utrzymuj jedną ścieżkę (żadnych dwóch implementacji
    „pierwszego przystanku”).

### 9.2a Wyprowadzanie danych z surowego GPS

21. **`brigade` z feedu traktowany jak gotowy numer brygady** — to był źródłowy
    błąd całego projektu: sklejanie `routeName` + `brigade` dawało kody typu
    `"19/01"`, `"8/WY/04"`, których nie ma w rozkładzie, a opóźnienia z nich
    liczone sięgały ±50 min. W nowej wersji: sygnał jest tylko **jednym z ośmiu
    dowodów**, a kod powstaje wyłącznie w resolverze (sekcja 5.3).
22. **Brak rozdzielenia „pobranie” i „interpretacja”** — parsowanie JSON-a,
    walidacja, wzbogacenie i dopasowanie brygad były w jednej funkcji `getLive…`.
    Skutek: nie dało się przetestować dopasowania bez HTTP i nie dało się
    przeliczyć historii po zmianie logiki. Rozbij na etapy ①–⑥ z czystymi
    funkcjami; surowy rekord zapisuj w `raw_json`, żeby móc przeliczyć wstecz.
23. **Prędkość brana z feedu** — feed jej nie podaje (albo podaje niepoprawną).
    Zawsze licz z dwóch fixów; `d < 6 m` = 0, reset po 180 s, maks. 90 km/h.
24. **`delay: 0` jako „punktualnie”** — linia 30 wysyła zero bez rozkładu; to
    brak pomiaru, nie punktualność. `hasUsableDelay` + `null` w bazie.
25. **Dopasowanie po `vehicle.id` zamiast po etykiecie GTFS-RT** — bez tego część
    wozów nigdy nie dostaje `tripId`, a brygada spada do „nieustalona”.
26. **Rezygnacja z wyprowadzania brygad na rzecz „brak brygady”** — pokazywanie
    samego „brak” przy trzech fixach wozu na trasie kursu jest gorsze niż
    hipoteza `inferred`. Wyprowadzaj, ale oznaczaj stopień pewności.
27. **Przeliczanie dopasowania przy każdej zmianie pozycji** — 2,5 s polling
    × pełny resolver = mielenie CPU. Memoizuj po sygnaturze kursu (bez
    współrzędnych), a unieważniaj przy zmianie kursu, daty lub rostera.

### 9.3 Bezpieczeństwo
28. **Hasła planisty/dyspozytora zapisane na sztywno w kodzie frontendu** (kilka
    par login/hasło w `Modals.tsx`, sprawdzane po stronie przeglądarki). To teatr
    bezpieczeństwa w aplikacji publicznej: każdy może ustawić rolę w konsoli, a
    hasła są w bundlu. Przy odbudowie: albo jawny tryb „demo” z ostrzeżeniem
    (i bez prawdziwych danych), albo prawdziwa autoryzacja (sesja podpisana przez
    Worker, rola z API, wrażliwe endpointy za tokenem). Nigdy nie udawaj, że to
    ochrona; nie umieszczaj żadnych realnych haseł w repozytorium.
29. **PAT GitHub w `localStorage`** — trzymaj w `sessionStorage`, nie loguj, nie
    wysyłaj nigdzie poza `api.github.com`; rozważ publikację przez PR (review).
30. **`connect-src` z trzema publicznymi proxy tekstowymi** (jina/allorigins/codetabs)
    — one widzą ruch i mogą modyfikować odpowiedź. Jeśli to możliwe, skieruj
    proxy przez własny Worker (ten sam origin) i usuń z CSP.
31. **Klucze API po stronie Workera porównuj stałoczasowo** (`safeEqual`), oddziel
    `PLANNER_WRITE_KEY` od `HISTORY_REBUILD_KEY`.
32. **Nie loguj tokenów i pełnych URL-i z parametrami** w `console.error`
    (diagnostyka ma redagować).

### 9.4 Wydajność
33. **`preferCanvas: false` + ~520 przystanków w SVG** — przystanki też na
    `L.canvas` (drugi renderer; klikalność i tooltipy trzeba zachować), albo
    klastrowanie. Pojazdy już są na canvasie — to dobry wzorzec.
34. **~80 permanentnych tooltipów przystanków** w DOM — ograniczaj do viewportu i
    zoomu (`stopsVisibleAtZoom`, pad 0.12), nie twórz wszystkich.
35. **`vendor-luxon` 71 kB w initial load** mimo `Intl` w hot path — importuj luxon
    dynamicznie w parserze i PDF; w UI tylko `core/time.ts`.
36. **1018 arbitralnych `text-[Npx]`** → skala `@theme` od początku; test pilnuje.
37. **`transit-data` 165 kB dla każdego** — prefetch per rola (5.1) i leniwy chunk.
38. **Sklejanie stringów do porównania floty** — `isSameFleetVehicles` pole-po-polu.
39. **Polling bez pauzy w tle** — `visibilitychange` + backoff (dzisiaj zrobione —
    nie regresuj).
40. **Monkey-patch `window.fetch`** — patrz 9.2.14.

### 9.5 Testy i proces
41. **Vitest nie jest bramką** — `npm run test:coverage` ma 1 czerwony plik
    (`test-analytics-history.ts` oczekuje `remoteAvailable === true` przy stubie,
    który tego nie spełnia) i próg 50%/45%/40%/50%. Przy odbudowie: testy muszą być
    zielone w **obu** runnerach, albo usuń drugi runner; nie zostawiaj „prawie
    zielonego” CI. (`test:unit` przez `tsx` jest zielony — to bramka.)
42. **105 skryptów testowych poza Vitest** (asercje `node:assert/strict`, konwencja
    „skrypt przechodzi = test zaliczony”) — to działa, ale utrudnia filtrowanie.
    Wybierz **jeden** styl: `vitest` z `describe/it` albo skrypty; nie utrzymuj
    setupu, który rejestruje pusty test dla każdego pliku.
43. **`eslint --max-warnings 35` z 32 istniejącymi ostrzeżeniami** — zero zapasu,
    każdy nowy warning wywala CI. Ustaw budżet z zapasem albo wyzeruj ostrzeżenia.
44. **Lint ostrzega, że pliki `.tsx` eksportują nie-komponenty** (`react-refresh`) —
    trzymaj stałe/typy w `.ts`, komponenty w `.tsx`.
45. **E2E poza CI** (`test:*:e2e`, Playwright) — jeśli ich nie utrzymujesz, usuń je
    zamiast zostawiać martwe.
46. **Dokumentacja-audyt (`AUDYT.md`, `AUDYT-2.md`, `ZMIANY.md` 131 kB) cytuje klasy
    CSS** — Tailwind 4 skanuje `.md` i generował `text-[7px]`; `@source not "**/*.md"`
    jest konieczny. Przy odbudowie nie duplikuj historii w README — jedno źródło zmian.

### 9.6 UX
47. **Panel „Ustawienia” dostępny tylko po zalogowaniu** — informacje o aplikacji i
    przełączniki powinny być dostępne dla wszystkich, logowanie osobno.
48. **Dwa różne UI tego samego planowania** (dawniej planer w dolnej szufladzie i w
    panelu) — jeden panel boczny na każdej szerokości (dzisiaj tak jest; utrzymaj).
49. **Toast zastępujący komunikaty błędów** — błąd sieci musi być trwały z akcją
    ponowienia, toast tylko potwierdza sukces.
50. **Brak jawnego „dane nieaktualne”** — każdy panel z cache musi pokazywać wiek
    danych („ostatnia kopia: 14:32, nieaktualne”).
51. **Tekst bez polskich znaków w komunikatach** („Zalogowano jako Planista” — OK;
    ale „wylogowano” pisane bez ogonków w kodzie) — pilnuj diakrytyków w UI.

---

## 10. Plan budowy krok po kroku (milestones)

Każdy kamień kończy się **zielonym** `npm run typecheck && npm run lint && npm test`
i działającą aplikacją. Nie przechodź dalej z czerwonym CI.

### M0 — Szkielet (0,5 dnia)
- `npm create vite@latest` (react-ts) → uporządkuj strukturę (3.1), `tsconfig`
  strict, `eslint.config.js`, `.prettierrc.json`, `.prettierignore`.
- `index.html` z CSP z sekcji 8.3 (hosty na razie tylko OSM), `lang="pl"`,
  `class="dark"`, `<div id="root">`.
- `main.tsx` + `App.tsx` + `ErrorBoundary` + `PerfHud` + `globals.css` z `@theme`
  (skala typograficzna, paleta, `ctl-h-*`, `@source not "**/*.md"`).
- `config/env.ts`, `config/ui.ts` (LAYERS), `config/classMerge.ts`, `utils/cn.ts`,
  `config/branding.ts`; `check:env`; testy: `test-utils-class-merge`,
  `test-type-scale`, `test-text-scale`, `test-text-controls`, `test-accessibility`.
- **Demo:** pusta strona z logo i przełącznikiem motywu.

### M1 — Mapa i przystanki (1–2 dni)
- `MapView` (Leaflet, kafle OSM/ciemne/satelita, `MapHandle`, `MapControls`,
  `useUserLocation`), `mapTiles` (tint w canvasie).
- Migawka przystanków (`officialStops`, `busStops`), warstwa przystanków z cullingiem
  po viewportcie/zoom, tooltipy ≤ 80, panel „Przystanek” (lista linii).
- Sidebar shell (`MapInfoSidebar` z rail + resizable), store `sidebarNavigation`,
  routing `sidebarRoutes` + deep linki + back/forward.
- Testy: `test-sidebar-hud`, `test-sidebar-mobile`, `test-stop-visibility`,
  `test-stop-legend`, `test-stop-canvas-layer`, `test-map-perf`, `test-pwa` (manifest).

### M2 — GTFS offline (2–3 dni)
- `gtfsArchiveParser` + fixtures syntetyczne (`scripts/lib/syntheticGtfs.ts`),
  `gtfsWorker`/`gtfsWorkerClient`, `storage` (IDB), `gtfsStore` (seed z paczki,
  cache 12 h, `DUTY_SCHEMA_VERSION`), `ensureGtfsSeeded`, `getGtfsLines`,
  `getStopDepartures` (z kursami po północy), `lineLegend` (oficjalne litery).
- Skrypty `fetch-gtfs.sh`, `refresh-gtfs-data.ts` + migawka przystanków.
- Testy: `test-gtfs-load`, `test-gtfs-data`, `test-stop-board`, `test-line-legend`,
  `test-stop-passages` (parser).

### M3 — Flota live (2–3 dni)
- `runtimeHub` (cache, dedupe, event bus, demand, shared clock, visibility),
  `fetchRetry`, `gtfsRt` (dekoder protobuf + polling + `LiveBusVehicle` +
  `LiveTrafficSummary`), `vehicleSpeed`, `fleetOperators`, `mapTiles` markery,
  `useLiveFleetState`, karta autobusu, `LiveBusRunPanel`/`TripStopTimeline`.
- **Etapy ①–③ z sekcji 5.3** (pobranie, walidacja, wzbogacenie) — na tym etapie
  `dutyCode` zawsze `null`; mapa i karta wozu pokazują „brygada nieustalona”.
- Testy: `test-fetch-retry`, `test-live-bus-*`, `test-vehicle-model`,
  `test-live-delay`, `test-render-loop`, `test-speed-from-gps` (2 fixy, reset 180 s).

### M4 — Kursówki i brygady (3–4 dni)
- **Etapy ④–⑥ z sekcji 5.3** (dowody, rozstrzygnięcie 1:1, persystencja) — to
  najtrudniejszy i najbardziej ryzykowny fragment całej aplikacji; nie skracaj go.
- `brigades`, `brigadeVerification` (resolver + roster + snapshot),
  `liveBrigades` (proxy, cache), `brigadeBuilder`, `dutyAssignment`, `brigadeInference`,
  `manualDutyAssignments`, `gpsDutyMatching`/`gpsDutyEstimates`; pan „Kursówki”,
  „Kalkulator km”, eksport CSV, `dutyTimetablePdf` (Lato subset).
- Workflow `duty-operators.yml` + `build-duty-operators.ts`.
- Testy: `test-brigade-*`, `test-duty-*`, `test-dispatch*`.

### M5 — Historia lokalna i analityka (2–3 dni)
- `analyticsHistoryStore` (IDB, klucz 4.3, scalanie), panel „Historia kursów”
  (`TripsHistoryPanel`, `HistoricalTripDetail`, `VehicleHistory`,
  `VehiclePositionReplay`, `TripStopTimeline`), panel „Analityka”
  (`AnalyticsPanel`, `HistoryCharts`, `HistoryHeatmap`, `HistoryHourRange`,
  `StopHistoryPanel`), `historyInsights`, `historyRange`, `stopScheduleMatch`.
- Testy: `test-analytics-history`, `test-history-*`, `test-stop-visits-ui`.

### M6 — Planer podróży (3–4 dni) — najbardziej złożona logika
- `journeyPlannerCore` (RAPTOR, budżety 5.6), `walkingRouter` (FOSSGIS + cache),
  `journeyPlanner` (fasada + Worker), `TripPlannerPanel` (pola, wybór na mapie,
  zapisane miejsca), `travelerPlaces` (IDB + fallback), warianty mapowe
  (`journeyToMapGeometry`, `repairShapeGaps`), `useTravelerJourneyState`.
- Testy: `test-journey-planner` (GTFS syntetyczny: po północy, przesiadka ≥ 0,
  dojście do 1,6 km, limit 2 przesiadek, brak skrótu bez potwierdzenia).

### M7 — Planer tras i narzędzia planisty (3–5 dni)
- `geo` (OSRM, batching, `polishInstruction`, myto, profile), `schedule`
  (rozjazd/sygnalizacja/bufor), `usePlannerRouting`, `PlanningPanel`, `RouteForm`,
  `TripSummary`, `SchedulePanel`, `FleetSpeedPanel`, `PdfExportDialog`/`pdf.ts`
  (mapa na canvasie), `Modals` (Dialog/Drawer + focus trap), nawigacja symulowana.
- Detekcja sygnalizacji/zawracania + `visibility` + panel „Widoczność”.
- Testy: `test-route-geometry`, `test-route-progress`, `test-optimizations`,
  `test-dialog-focus`, `test-error-boundary`.

### M8 — Edycja tras, audyt, diff, builder (4–6 dni)
- `lineRouteOverrides` (diff, overlay, GitHub publish, import/eksport),
  `LineRouteEditorPanel` + tryby edytora, `lineRoutes`, `routeQualityAudit` +
  `RouteAuditDialog`, `scheduleDiff` + `ScheduleDiffDialog`, `customGtfsLines` +
  `CustomGtfsBuilderDialog`/`CustomGtfsMapDrawToolbar`, `bridgeRestrictions`,
  `transitExemption`, QR (`qrCode.ts` + `jsqr` w testach).
- Testy: `test-line-route-editor*`, `test-route-audit*`, `test-schedule-diff*`,
  `test-gtfs-export-builder*`, `test-qr-code`.

### M9 — Backend wspólnej historii (3–4 dni)
- `worker/index.ts` (cron, API, assets), `worker/schema.sql` + migracja,
  `stopPassages` (detektor), `stopObservations`, `stopProximity`, `migrations.ts`,
  `new_routes`, `wrangler.toml`, `worker/tsconfig.json` (bez typów Node, DOM).
- Frontend: `HISTORY_API_URL` + scalanie + `getHistoryApiBase`, wtyczka CSP,
  badge „wspólna historia” w UI.
- CI: `deploy-cloudflare.yml`, `test:worker` (spójność kluczy/kolumn/crona,
  `check-worker-history-build.mjs`), `verify-deployed-history.mjs`.
- **Smoke:** `/api/history/health` → `dbConfigured:true`, rosnący `count`,
  `lastWriteAgeMs` < 120 000.

### M10 — PWA, offline, dostępność, wydajność (2–3 dni)
- `sw.template.js` + `serviceWorkerPlugin` + `serviceWorker.ts`, manifest, ikony,
  `themeBoot.ts` (osobny entry), `textSize` w całym UI, `prefers-reduced-motion`,
  budżety 3.7 (test `test:lazy-overlays`, `test:startup-prefetch`), `test:assets-policy`
  (brak Google Fonts), `test:csp`, `test:mobile-legibility`.

### M11 — Dokumentacja i utrzymanie (1 dzień)
- README: szybki start, architektura, zasady (jeden sidebar, warstwy, skala
  typograficzna, `cn()`, budżety, testy), sekcja backendu i wdrożeń.
- `ZMIANY.md` tylko jako changelog produktowy (bez duplikowania kodu).
- `test:ci-coverage` (każdy `test:*` w CI), `check:env`, `format`,
  `d1-budget-probe.sh` (prognoza miejsca D1: `AVG(LENGTH(raw_json))` ≈ 1,17 kB,
  ~65 MB/dobę przy 50 tys. pozycji → 5 GB / 30 dni to realny limit).

### Definicja ukończenia (Definition of Done)
- ✅ `npm run typecheck`, `npm run lint` (0 errors), `npm run format`,
  `npm test` zielone; `npm run test:vitest` zielone.
- ✅ Aplikacja działa offline po pierwszej wizycie (powłoka + assety; dane live
  poprawnie oznaczone jako nieaktualne).
- ✅ Każdy scenariusz F1–F7 przechodzi ręcznie na desktopie i mobile (≤ 768 px),
  z klawiaturą i przy 5 stopniach rozmiaru tekstu.
- ✅ Worker: health zwraca rosnące `count`, retencja 30 dni, PR-y nie piszą do
  produkcyjnej D1; bez D1 aplikacja działa tylko na historii lokalnej.
- ✅ Zero sekretów w repo i w bundlu; CSP bez `unsafe-inline` dla skryptów;
  token GitHub tylko w `sessionStorage`.
- ✅ Brak martwych modułów: każdy plik `src/**` importowany (lub jawnie wpisany
  w `entry`/`public`), każdy klucz `localStorage` używany, każda reguła
  `manualChunks` wskazuje istniejący moduł.

---

## Załącznik A — szybka ściąga wartości stałych (nie zmieniaj bez testu)

| Stała | Wartość |
|---|---|
| Strefa | `Europe/Warsaw` (wszędzie) |
| BBox floty | `16.00,50.55,16.60,50.95` |
| Centrum mapy | `[50.7714, 16.2843]`, zoom startowy 14, bounds `50.6/16.07/50.88/16.44` |
| Retencja historii | 30 dni (frontend i Worker) |
| `MAX_WAYPOINTS` | 50 |
| Szukanie podróży | walk 1,3 m/s, dojście ≤ 1 600 m, przesiadka ≤ 320 m, ≥ 90 s, bufor wejścia 30 s, ≤ 2 przesiadki, 4 warianty, okno 4 h |
| Przystanek „near” | 25 m (wejście), 40 m (wyjście), przerwa > 3 min = tylko przedział |
| Prędkość z GPS | ≥ 2 fixy, reset po 180 s, `d < 6 m` → 0, maks. 90 km/h, wygładzanie 0,35/0,65 |
| Świeżość pozycji | `now − 120 s … now + 30 s`; brak = „brak łączności” (nie starsze opóźnienie) |
| Polling floty | 2,5 s (karta wozu) / 4 s (warstwa) / 20 s (heartbeat) / pauza w tle; cache 3 s; GTFS-RT cache 8 s |
| Dowód brygady: kurs | `|rozkładowy start − tripStartMs| ≤ 90 s` = dokładny; ≤ 15 min = przybliżony |
| Dowód brygady: sygnał | tylko gdy `line|suffix` unikalne w ticku; zgodność z sufiksem brygady |
| Dowód brygady: przebieg | ≥ 3 punkty, ≥ 3 przystanki, ≤ 160 m, ± 8 min, przewaga ≥ 2 przystanki |
| Pamięć brygady wozu | 12 h, wersjonowany klucz `localStorage` |
| Margines jednoznaczności | ≥ 15 pkt; `MAX_GAP_MINUTES` = 45; tolerancja okna 20 min |
| Opóźnienia | > 3 min = późno, 0–3 min = lekko późno, ≤ 0 = na czas/wcześniej |
| Tekst | 5 stopni 0,9–1,5; skala 8–32 px; `ctl-h-*` skalowane |
| Z-index | 500 … 4000 wg `LAYERS` |
| Fonty | Manrope Variable + JetBrains Mono Variable, latin + latin-ext |
| Nazwa produktu | `MapPlaner` (env `VITE_APP_NAME`), tagline „Wałbrzych · kursówki & GPS” |

## Załącznik B — słownik pojęć domenowych

- **Kursówka / brygada** — służbowy przydział wozu na dzień (np. `15/02` = linia 15, brygada 02). Wozy realizują kursy jednej brygady, czasem kilku linii.
- **Service day** — dzień rozkładowy, może różnić się od kalendarzowego (kursy 24:xx).
- **Wariant linii** — przebieg kursu (np. skrócony, przez osiedle) z literą w oficjalnej legendzie.
- **Przejazd przystanku** — dowód, że autobus minął przystanek (`next_advanced`/`dwell`/`jumped`), w przeciwieństwie do **prognozy** (`stop_observations`).
- **Overlay kursówki** — polilinie całego kursu/brygady rysowane na mapie po kliknięciu, z opcjonalnym przycięciem do przystanku.
- **MZUK / ŚKA** — przewoźnicy w Wałbrzychu (miejscy i podmiejski).
- **PRZ / WY / ZJ** — przejazdy techniczne (przejazd, wyjazd, zjazd), poza historią i analityką.
- **S1–S4** — linie planistyczne (widoczne wyłącznie dla planisty).
- **Sygnał brygady** (`rawBrigade`) — liczba podana przez wóz (np. `"02"`); to nie jest kod brygady, a jedynie dowód pomocniczy.
- **Dowód brygady** — jedno z ośmiu źródeł (`trip`/`schedule`/`signal`/`memory`/`history`/`fallback`/`none`), z których resolver wyprowadza `dutyCode`.
- **Rozstrzygnięcie jednoznaczne** — przypisanie wóz↔brygada wygrywające po obu stronach z marginesem ≥ 15 pkt; remis oznacza brak przypisania.
- **Hipoteza z przebiegu** — brygada wyprowadzona z pokrycia punktów GPS z rozkładem kursu; zawsze `inferred`, nigdy `confirmed`.

```
