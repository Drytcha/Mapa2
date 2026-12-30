# Mapa2 — autobusy Wałbrzycha na żywo

Interaktywna mapa komunikacji miejskiej Wałbrzycha: pozycje GPS wozów MZUK i ŚKA,
przystanki, odjazdy, planer podróży, kursówki, rozkłady i narzędzia planisty.
Aplikacja jest **w pełni statyczna** (GitHub Pages) — cała logika, parsowanie GTFS
i baza działają w przeglądarce, bez własnego backendu.

---

## Szybki start

```bash
npm install
npm run dev        # http://localhost:5173
```

Wymagania: **Node 22+** (projekt używa `AbortSignal.any`, `AbortSignal.timeout`
i `import.meta.glob` w wersjach dostępnych od Node 20.3+/22).

### Skrypty

| Komenda                 | Co robi                                                                |
| ----------------------- | ---------------------------------------------------------------------- |
| `npm run dev`           | Serwer developerski Vite z HMR                                         |
| `npm run dev:gtfs`      | Pobiera paczkę GTFS do `src/assets/` (bez niej dev pokaże pustą mapę)  |
| `npm run build`         | Build produkcyjny do `dist/`                                           |
| `npm run preview`       | Podgląd builda lokalnie                                                |
| `npm run typecheck`     | `tsc --noEmit` (strict + `noUnusedLocals`)                             |
| `npm run lint`          | ESLint (0 błędów; budżet 35 ostrzeżeń)                                 |
| `npm run lint:fix`      | ESLint z autopoprawkami                                                |
| `npm run format`        | Prettier `--check`                                                     |
| `npm run format:fix`    | Prettier `--write`                                                     |
| `npm run check:env`     | Sprawdzenie, że kod czyta tylko zadeklarowane zmienne env              |
| `npm test`              | `typecheck` + `check:env` + `test:unit`                                |
| `npm run test:unit`     | 54 zestawy testów jednostkowych (bez przeglądarki i sieci) — bramka CI |
| `npm run test:vitest`   | Vitest: te same testy, ~4× szybciej, z filtrowaniem                    |
| `npm run test:watch`    | Vitest w trybie watch (zmiana w `src/` odpala powiązane testy)         |
| `npm run test:coverage` | Pokrycie V8 (progi: 50% linii, 40% gałęzi)                             |
| `npm run test:worker`   | Spójność Workera Cloudflare z frontendem (endpoint, jednostki, D1)     |
| `npm run build:worker`  | Build pod Workera: base `/`, API historii na własnym originie          |
| `npm run worker:dev`    | `wrangler dev` — Worker + aplikacja lokalnie                           |
| `npm run d1:create`     | Tworzy bazę D1 `mapa2-history` (zwraca `database_id`)                  |
| `npm run d1:migrate`    | Zakłada schemat D1 z `worker/schema.sql`                               |
| `npm run deploy:worker` | `build:worker` + `wrangler deploy` (aplikacja + API + cron)            |
| `npm run worker:logs`   | `wrangler tail` — logi crona i API na żywo                             |
| `npm run bench:load`    | Benchmark wczytywania GTFS (wymaga Playwright)                         |
| `npm run db:refresh`    | Przystanki + roster z aktualnej paczki GTFS (`--dry-run`, `--zip`)     |
| `npm run db:check`      | Exit 1, gdy `src/data/*.json` są starsze niż paczka GTFS               |

Pojedyncze zestawy uruchamia się przez `npm run test:<nazwa>`, np.
`npm run test:journey-planner`, `npm run test:bus`, `npm run test:route-editor`.

---

## GTFS w trybie dev

`src/assets/walbrzych-gtfs.zip` jest w `.gitignore` — paczkę rozkładu dowozi CI
(`scripts/fetch-gtfs.sh` w `.github/workflows/deploy*.yml`), więc w świeżym
klonie **jej nie ma**. Dev-serwer nie ma też proxy `/api/transit/gtfs`
(zapytanie wraca jako `index.html`, nie jako zip), a zapasowy feed
`api.zbiorkom.live` wymaga dostępu do internetu z przeglądarki. Skutek: bez
paczki aplikacja nie zna przystanków ani tras i mapa zostaje pusta — bez
przystanków i bez autobusów. To nie awaria kodu, tylko brak danych.

```bash
npm run dev:gtfs     # to samo, co robi CI: pełna paczka + walidacja linii 30
npm run dev          # restart po pobraniu — glob wczytuje paczkę przy starcie
```

Skrypt korzysta z `scripts/fetch-gtfs.sh --local`: pobiera `GTFS (full).zip`
z gtfs.walbrzych.eu (z `-k`, bo certyfikat tej domeny nie pasuje do nazwy),
sprawdza archiwum (`stops.txt`, `routes.txt`), kontroluje, czy paczka
obejmująca grudzień ma brygady 30/01 i 30/02, i przepuszcza ją przez
`scripts/validate-deployed-gtfs.ts`. Gdy sieci nie ma, próbuje jeszcze
snapshotu z `data/fallback/walbrzych-gtfs.zip`. Po pobraniu zrestartuj
`npm run dev` — `import.meta.glob` czyta listę plików przy starcie, więc
podgrzany serwer nowej paczki nie zauważy.

Jeśli mapa jest pusta, a paczka na miejscu, sprawdź w DevTools → Network
`api.zbiorkom.live/.../positions/...`: pozycje autobusów pobiera przeglądarka,
więc blokada CORS albo brak internetu wygląda dokładnie jak „brak autobusów”.

## Architektura

```
src/
├── main.tsx              # wejście: montuje <App /> w ErrorBoundary, prefetch w tle
├── App.tsx               # wybór ról i powłoka aplikacji
├── components/           # 38 komponentów (mapa, panele, sidebar, dialogi)
│   ├── MapPlanerApp.tsx  # orkiestrator stanu (~3,4 k l.) — patrz „Dług techniczny”
│   ├── MapView.tsx       # Leaflet: kafle, przystanki, pojazdy, kursy, edytor tras
│   ├── MapOverlays.tsx   # cienka warstwa: karty nad mapą (leniwe) + MapControls
│   ├── MapControls.tsx   # zoom/dopasowanie/styl/lokalizacja — jedyny eager fragment
│   └── MapOverlaysLazy.tsx # karty i panele pobierane po pierwszym kliknięciu
│   ├── MapInfoSidebar.tsx# jedyny panel boczny (wszystkie widoki, każda szerokość)
│   └── PlanningPanel.tsx # planer tras w sidebarze
├── lib/
│   ├── engine/           # GTFS: parser, worker, magazyn, brygady, PDF-y, overrides
│   ├── stores/           # Zustand: preferencje per rola, nawigacja panelu bocznego
│   ├── core/             # fundamenty: cache, retry, diagnostyka, czas, tekst
│   ├── hooks/            # hooki Reacta (routing, geolokalizacja, …)
│   └── *.ts              # logika domenowa (geo, trasy, opóźnienia, eksport)
├── config/               # env, warstwy z-index, stałe UI
├── data/                 # migawki JSON (przystanki, sygnalizacja, brygady)
└── app/globals.css       # Tailwind 4 + skala typograficzna + warstwy mapy
scripts/                  # testy i narzędzia (uruchamiane przez tsx)
```

### Przepływ danych

1. **`main.tsx`** montuje aplikację i po pierwszej klatce pobiera migawki
   (`requestIdleCallback`) — nie konkurują z krytycznym chunkiem GTFS.
2. **GTFS** (zip ~1 MB) trafia do **Web Workera** (`lib/engine/gtfsWorker.ts`):
   parsowanie, budowa rozkładu i planowanie podróży dzieją się poza wątkiem UI.
   Wynik jest trzymany w IndexedDB, więc drugie wejście startuje z cache.
3. **Dane na żywo** (`lib/engine/gtfsRt.ts`) są odpytywane
   cyklicznie. Każde żądanie ma limit czasu i ponawianie z backoffem
   (`lib/core/fetchRetry.ts`); pollowanie floty zwalnia przy niepowodzeniach
   i zatrzymuje się, gdy karta jest w tle. **Rytm pozycji autobusów jest jeden:
   10 s** (`FLEET_POLL_INTERVAL_MS` w `lib/core/runtimeHub.ts`) — otwarta karta
   jednego wozu, widoczne warstwy „na żywo” i tryb tła nie zmieniają interwału,
   a cache w źródle (`LIVE_CACHE_TTL_MS`, `RT_CACHE_TTL_MS`) nie pozwala pobrać
   tych samych danych dwa razy w jednym oknie.
4. **Geokodowanie i marszruty piesze** (Nominatim, OSRM) mają dwupoziomowy
   cache: pamięć + IndexedDB (`lib/core/persistentCache.ts`), żeby po
   odświeżeniu strony nie płacić limitów publicznych API.

---

## Zasady, których warto się trzymać

### Jeden sidebar

Cała obsługa użytkownika (planer, trasa, kurs, przystanek, brygady, dyspozytor)
dzieje się w **jednym panelu bocznym** (`MapInfoSidebar`) — na telefonie i na
desktopie. Nie dodawaj drugiej szuflady ani osobnego ekranu na te same dane.

### Warstwy `z-index` tylko z `config/ui.ts`

Wszystkie panele nad mapą biorą numer z `LAYERS`. Wartości są rozdzielone o 10,
żeby kolejność była jednoznaczna. Test pilnuje, że między warstwami jest zapas.

### Stan: lokalny vs. Zustand

Stan, który jest **preferencją użytkownika** (motyw, styl mapy, widoczność
warstw, rozmiar tekstu) albo steruje **jednym panelem** (otwarcie, aktywny
widok), żyje w Zustandzie (`src/lib/stores/`). Rola służbowa jest stanem
uwierzytelnionej sesji D1 i nie jest zapisywana jako lokalna preferencja.
Reszta — mapa, trasa, kursówki — zostaje
w `MapPlanerApp`: jest zbyt sprzężona z efektami Leafleta, żeby przenosić ją
hurtem. Akcje store są stałymi referencjami (`rolePreferenceActions`,
`sidebarActions`), więc można ich używać w `useEffect` bez wpisywania do
tablic zależności i bez re-subskrypcji.

### Skala typograficzna

Rozmiary tekstu pochodzą wyłącznie ze skali `@theme` w `globals.css`
(`text-mini`, `text-body`, `text-md`…). Nie używaj `text-[13px]` — test
`test:type-scale` tego pilnuje. Stopnie `lg`/`xl`/`2xl`/`3xl`/`4xl` są
domyślnymi Tailwinda i **nie są nadpisywane**; własne mają sufiks `2`.

### Rozmiar tekstu „A−” / „A+” (osoby starsze, słabowidzący)

Każdy stopień skali to `calc(Npx * var(--text-scale))`, a `--text-scale` jest
ustalana przez atrybut `data-text-scale` na `<html>` (pięć stopni: Mniejszy,
Standardowy, Duży, Bardzo duży, Największy; domyślny = „Standardowy”, czyli
środek zakresu). To samo dotyczy czcionek markerów na mapie (pigułki
autobusów, etykiety przystanków) — ich `font-size` też idzie przez
`calc(... * var(--text-scale))`, nie przez gołe `px`. Odstępy (rem) nie rosną,
więc układ się nie rozsypuje.

- lista stopni i mnożniki: `src/lib/textScale.ts` (TS) + `:root[data-text-scale]`
  w `globals.css` (CSS) — obie listy muszą być identyczne,
- zapis: `mapplaner.textScale` w `localStorage`, akcje `setTextScale` /
  `stepTextScale` w `useRolePreferences`,
- start bez mignięcia: `src/app/themeBoot.ts` ustawia atrybut przed pierwszym
  renderem (plik jest klasycznym `<script>`, więc **nie może importować**
  niczego z `src/`),
- UI: `TextSizeControls.tsx` — przyciski w szynie (`rail-text-size-*`), w pasku
  telefonu (`sidebar-text-size-*`) i wiersz „Rozmiar tekstu” w panelu głównym
  (`text-size-control`).

Test `test:text-size` pilnuje zgodności list stopni między plikami, clampu
na końcach zakresu, zapisu oraz tego, że przyciski wyłączają się na maksa.

**Kontrolki też rosną ze skalą.** Samo `font-size` nie wystarcza: przy „A+”
tekst bywa wyższy niż stałe `h-7` (28 px), więc przeglądarka obcina dół linii,
a przy `leading-none` glify osuwają się do dolnej krawędzi. Dlatego każda
kontrolka **z własnym rozmiarem tekstu** ma `ctl-h-*` zamiast `h-*`:

- `ctl-h-7` = `min-height: 28px × --text-scale` (dolna granica 16 px), czyli
  28 px przy „Standardowy” i 42 px przy „Największy”;
- `h-*` zostaje tam, gdzie chodzi o kwadrat z ikoną (`h-8 w-8`), bo tam
  rozmiar ma pasować do ikony, nie do liter;
- wyśrodkowanie w pionie daje jedna reguła w `@layer components` (selektor po
  `class*="ctl-h-"`), więc nie trzeba dopisywać `items-center` w 200 miejscach —
  własne `justify-between`/`justify-end` w kontrolce nadal wygrywa;
- pola formularzy (`input`/`select`) centrują tekst same, więc wystarcza im
  skalowana wysokość;
- `ctl-h-*` to jedyna droga także dla **`min-h-*`**: stałe `min-h-7` nie rośnie
  z literą i nie maleje przy „A−” (test pilnuje obu wariantów).

Kolumny tabel z tekstem trzymaj w `em`, nie w `px` (`grid-cols-[6em_4.5em…]`,
`w-[8.7em]`): przy „A+” piksele nie rosną i nagłówki zaczynają na siebie
nachodzić. Test `test:text-controls` wyłapuje powrót `h-*`/`min-h-*` na kontrolce
z tekstem, brak `items-center` oraz utratę `flex` w `cn()`.

### Dostępność: nazwa, kontrast, fokus

Trzy rzeczy psują się „po cichu”, bo wygląd zostaje poprawny — dlatego mają
testy (`test:a11y`, `test:dialog-focus`):

- **Nazwa zawiera widoczny tekst** (WCAG 2.5.3). Przycisk „A+” ma
  `aria-label` „Powiększ rozmiar tekstu, A+ (teraz: Duży)” — bez glifu
  sterowanie głosem nie trafiałoby w przycisk. Ten sam wzorzec dla każdej
  kontrolki, której widoczny tekst różni się od nazwy akcji.
- **Kontrast liczony z warstw**, nie z palety: `text-mute` + `opacity-80`
  dawało 4,37:1 (za mało). Małe teksty (10–11 px) trzymaj na `text-ink-soft`
  albo bez `opacity-*`.
- **Fokus w oknach**: `Dialog`/`Drawer` przenoszą fokus do środka (pole
  formularza przed „Zamknij”), zawijają `Tab`/`Shift+Tab` i przywracają fokus
  po zamknięciu — na przycisk, który okno otworzył, a gdy ten zdążył zniknąć
  (panel zamyka się razem z oknem), na `[data-testid="map-sidebar-toggle"]`.
  Logika w `src/lib/dialogFocus.ts`, bez Reacta, więc testowalna w `jsdom`.
  Nowe okno modalne buduj na `Dialog`/`Drawer`, a nie na własnym `div`
  z `role="dialog"`.

### `cn()` i scalanie klas (dlaczego bez `tailwind-merge`)

Klasy składamy przez `cn()` (`src/utils/cn.ts`): `clsx` + merge własności z
`src/config/classMerge.ts`. **Nie** używamy `tailwind-merge` — ważył 94 kB kodu
(8,6% wejściowego chunku) i nie znał naszej skali: `text-*` jest w Tailwindzie
przeciążone (rozmiar i kolor), więc dla nazw spoza swojej listy usuwał rozmiar
przy zderzeniu z kolorem (`cn("text-lg2 text-mute")` → `text-mute`). Trafiało to
63 miejsca w projekcie.

Zasada jest jedna: **późniejsza klasa tej samej własności wygrywa**
(`text-tiny text-body` → `text-body`, `bg-brand bg-raised` → `bg-raised`), a
`text-*` rozstrzyga lista stopni skali. Wyjątki: `border` (skrót, żyje razem
z `border-line`) i `rounded` są cząstkami łańcucha i zostają w DOM.
Nową własność/stopień skali dopisuj w `classMerge.ts` — pilnuje tego
`test:utils-config`.

### Budżet pierwszego ładowania

| Co                                                 | gzip    |
| -------------------------------------------------- | ------- |
| `index.js` (aplikacja)                             | ~124 kB |
| `vendor-react`                                     | 59 kB   |
| `vendor-luxon`                                     | 22 kB   |
| `vendor-icons`                                     | 11 kB   |
| `cards-support` (zależności kart, `modulepreload`) | 15 kB   |
| CSS                                                | ~28 kB  |

Karty nad mapą (`LiveBusCard`, `BusStopCard`, `NavigationHud`…) jadą osobnym
chunkiem i dochodzą **po pierwszym kliknięciu** — `test:lazy-overlays` pilnuje,
że nie wrócą do chunku startowego. Prefetch migawek zależy od roli
(`lib/startupPrefetch.ts`): pasażer nie pobiera sygnalizacji, zawracania ani
migawki brygad (~22 kB gzip mniej).

### Fonty bez third-party CDN

Manrope i JetBrains Mono są hostowane razem z aplikacją (paczki
`@fontsource-variable`), tylko podzbiory `latin` + `latin-ext`. Wysyłanie
adresu IP użytkownika do Google przy samym renderowaniu byłoby niezgodne
z RODO — pilnuje tego `test:assets-policy`.

### PWA: powłoka offline, ale świeże dane

`sw.js` (generowany z `src/app/sw.template.js`) trzyma w cache powłokę i assety
z hashem; nawigacja idzie najpierw do sieci, więc po wdrożeniu nie trzeba
„czyścić cache”. **API i kafle mapy celowo omijają** Service Workera — rozkłady
i pozycje muszą być świeże, a własną obsługę błędów już mają.
Worker w tle pobiera moduły JS/CSS bieżącego wydania i zachowuje trzy ostatnie
wersje cache, aby otwarte karty mogły nadal wczytać swoje moduły po wdrożeniu.
Wymaga to dodatkowego transferu i miejsca; offline lub przy braku miejsca
pobieranie jest pomijane. HTML zwrócony zamiast brakującego pliku JS nie trafia
do cache. Rejestracja jest wyłączona w dev-serwerze (`src/app/serviceWorker.ts`).
Na iPhonie aplikację instaluje się w Safari przez Udostępnij → „Dodaj do ekranu
początkowego” (ikona `apple-touch-icon.png`, ekrany startowe w `public/splash/`);
w Ustawieniach aplikacji sekcja „Aplikacja na telefonie” pokazuje tę instrukcję
iOS oraz przycisk natywnej instalacji na Androidzie (`beforeinstallprompt`).

### Awaria nie może dać białego ekranu

`<App />` jest w `ErrorBoundary`: błąd renderowania pokazuje ekran z akcjami
(ponów, wczytaj od nowa, wyczyść dane lokalne) i trafia do diagnostyki.
Błąd podwidoku sidebara jest dodatkowo izolowany: mapa pozostaje otwarta,
a użytkownik decyduje o odświeżeniu strony (może ono utracić niezapisane zmiany).

### Sieć: limit czasu i retry

Nowe żądania sieciowe przepuszczaj przez `fetchWithRetry` (`lib/core/fetchRetry.ts`):

- ponawiamy `408/429/5xx` i błędy sieci, **nie** ponawiamy `4xx`,
- każda próba ma `AbortSignal.timeout`,
- anulowanie użytkownika ma pierwszeństwo (żadnych ponowień po `abort`).

---

## Testy i CI

`npm run test:unit` uruchamia **54 zestawy** bez sieci i bez przeglądarki (`test:dialog-focus` renderuje okna w `jsdom`) —
GTFS budujemy syntetycznie w pamięci (`scripts/test-journey-planner.ts`),
a `fetch` jest stubowany. Testy są dopasowane do zachowania, nie do implementacji:
sprawdzają np., że kurs po północy (24:10) jest widoczny przed północą, że
przesiadka ma nieujemny czas, albo że po timeoucie publikacji użytkownik
dostaje komunikat, że lokalne zmiany są zapisane.

### Dwa tryby uruchamiania testów

Ten sam zestaw plików można uruchomić dwojako:

| Tryb              | Komenda                                      | Kiedy                                 |
| ----------------- | -------------------------------------------- | ------------------------------------- |
| `tsx` (bramka CI) | `npm run test:unit`                          | CI i pełna weryfikacja przed commitem |
| Vitest            | `npm run test:vitest` / `npm run test:watch` | praca lokalna, filtrowanie, pokrycie  |

Testy są **skryptami** (`scripts/test-*.ts`) używającymi `assert`, nie `describe/it`.
`scripts/vitest/setup.ts` rejestruje dla każdego pusty test, więc Vitest ich nie
odrzuca — a błąd asercji nadal wywala plik. Dzięki temu nie trzeba było
przepisywać 39 plików, żeby zyskać watch mode i pokrycie.

Vitest celowo **pomija** testy niemieszczące się w definicji „szybki i
hermetyczny” (wymagają sieci, `dist/` albo pliku z `REAL_GTFS_ZIP`) — każdy
wykluczony plik ma uzasadnienie w `vitest.config.ts`, a `test:vitest-config`
pilnuje, żeby tak zostało.

Zestawy wymagające Playwrighta (`test:*:e2e`, `test:stops:build`) nie wchodzą
do CI — potrzebują prawdziwej przeglądarki. Test `test:ci-coverage` pilnuje,
żeby żaden nowy test jednostkowy nie wypadł po cichu z `test:unit`.

CI (`.github/workflows/deploy.yml`) w kolejności: `typecheck` → `lint` +
`format` → `check:env` + `test:unit` → `build` → deploy na GitHub Pages.
Drugi pipeline (`.github/workflows/deploy-cloudflare.yml`) pilnuje Workera:
`typecheck` (także `worker/`) → `lint` + `format` → `test:worker`, a przy
sekretach `CLOUDFLARE_API_TOKEN` i `CLOUDFLARE_ACCOUNT_ID` dodatkowo builduje
i wystawia Workera. Bez sekretów kroki wdrożeniowe są pomijane — testy biegną.

---

## Cloudflare Worker — wspólna historia kursów

Aplikacja jest statyczna, więc historia kursów i opóźnień żyje domyślnie tylko
w `IndexedDB` przeglądarki (każdy użytkownik ma swoją). Opcjonalny Worker
(`worker/index.ts`) dokłada **wspólną** historię dla wszystkich:

- **cron co minutę** pobiera pozycje GPS z `api.zbiorkom.live` (ten sam bbox i ten
  sam format co `src/lib/engine/gtfsRt.ts`) oraz `tripId` z GTFS-RT i zapisuje
  obserwacje kursów w **D1** z retencją 30 dni,
- **`/api/history/trips`**, **`/api/history/visits`**, `/api/history/stops`,
  `/api/history/positions`, `/api/history/hours` i **`/api/history/health`**
  udostępniają te dane (CORS `*`, dane publiczne),

### Przejazdy przystanków (`stop_visits`)

`stop_observations` to **prognoza**: próbka GPS, gdy źródło wskazywało przystanek
jako następny. Osobna kolekcja `stop_visits` zapisuje **faktyczny przejazd**, bo
`upcomingStops[0].sequence` jest licznikiem w kursie: jeśli w ticku _t_ był
przystanek _k_, a w ticku _t+1_ jest już _k+1_, to wóz minął _k_ w przedziale
_(t, t+1]_. Logika jest w `worker/stopPassages.ts` (czysta funkcja, test bez D1):

| `method`        | Znaczenie                                                                       |
| --------------- | ------------------------------------------------------------------------------- |
| `next_advanced` | kolejność wzrosła o 1 → przejazd; czas interpolowany z odległości do przystanku |
| `dwell`         | dwa kolejne fixy w promieniu 25 m → znany **przyjazd i odjazd** oraz `dwell_s`  |
| `jumped`        | skok o więcej niż 1 przystanek (pominięty lub zgubiona próbka)                  |
| `coarse`        | przerwa > 3 min → znany tylko przedział, `arrived_ms` = NULL                    |

Stan wozu trzyma `vehicle_progress` (jeden wiersz na pojazd, zapisywany tylko przy
zmianie przystanku/kursu/postoju albo po 2 min). W UI oś kursu
(`TripStopTimeline`) pokazuje przejazd zamiast szacunku, gdy dowód istnieje.

### Baza przystanków a paczka GTFS (`npm run db:refresh`)

`src/data/walbrzych-official-stops.json` (555 przystanków) powstał z GTFS i od
jego `lines` zależy przypisanie przejazdu do linii — snapshot z 19.11.2026 nie
miał linii 30 (uruchomionej 1.12.2026), więc przejazdy tej linii trafiały do
`stop_visits` bez czasu. Dziś plik odświeża jedna komenda:

```bash
npm run db:refresh             # pobiera GTFS (full) i zapisuje przystanki + roster
npm run db:refresh -- --zip src/assets/walbrzych-gtfs.zip
npm run db:refresh -- --dry-run   # raport: co by się zmieniło
npm run db:check                  # bramka CI: exit 1 przy nieaktualnych danych
```

- `lines` są liczone z `stop_times` → `trips` → `routes` (nie z listy w źródle),
  więc nowa linia pojawia się w przystankach sama; pusty `lines` zostaje dla
  peronów bez kursów — `findStopPoint()` czyta go jako „każda linia”.
- `id` i `zone` przystanku są dziedziczone ze snapshotu (nawet po zmianie nazwy
  w GTFS), bo `stop_visits` w D1 wskazują przystanek po `id`.
- roster (`live-duty-operators.json`, `live-duty-snapshot.json`) powstaje z tej
  samej paczki (`build-duty-operators.ts --full`), żeby przystanki i brygady nie
  rozjechały się na dwóch źródłach.
- Strażnicy: < 300 przystanków, brak `trips.txt`/`stop_times.txt` albo brak linii
  30 w paczce obejmującej grudzień → przerwanie bez zapisu (wariant publiczny
  `GTFS.zip` nie ma linii 30).
- Gdy generator zmieni przewoźnika kursówki, podbij `DUTY_SCHEMA_VERSION`
  (`src/lib/engine/gtfsStore.ts`), inaczej przeglądarki z gotową bazą pokażą
  stare wartości do 12 h.

Frontend scala rekordy zdalne z lokalnymi po `id` (`loadAllHistoryRecords()`),
dlatego klucz kursu, jednostki i `tripId` muszą być liczone **identycznie** po
obu stronach — pilnuje tego `npm run test:worker`.

### Wdrożenie (jednorazowo)

Istniejąca baza `mapa2-history` jest podpięta jako `DB` w `wrangler.toml`.
Nie twórz nowej bazy, jeżeli chcesz zachować historię. Przy wdrożeniu na inne
konto wpisz odpowiedni identyfikator D1. Schemat tworzy się automatycznie.

```bash
npm ci
bash scripts/fetch-gtfs.sh src/assets/walbrzych-gtfs.zip data/fallback/walbrzych-gtfs.zip
npx wrangler login
npm run deploy:worker
```

Albo w CI: dodaj sekrety repozytorium `CLOUDFLARE_API_TOKEN` i
`CLOUDFLARE_ACCOUNT_ID`, a `.github/workflows/deploy-cloudflare.yml` wystawi
Workera przy każdym pushu na `main`. Bez sekretów pipeline tylko testuje.
Sprawdź, czy krok Deploy faktycznie się wykonał, a następnie sprawdź
`/api/history/health`: `dbConfigured: true` i rosnący `count`.

### Własna domena

Worker serwuje aplikację i API z jednego originu, więc własna domena to
dopisanie jej jako custom domain w `wrangler.toml` (zakomentowany szablon
jest u góry pliku):

```toml
routes = [
  { pattern = "twojadomena.pl", custom_domain = true },
  { pattern = "www.twojadomena.pl", custom_domain = true },
]
```

Warunek: strefa DNS domeny musi być w tym samym koncie Cloudflare co Worker.
Najprościej kupić domenę przez Cloudflare Registrar (strefa powstaje sama);
przy rejestratorze zewnętrznym dodaj strefę w panelu Cloudflare i przepisz
jej nameserwery u rejestratora. Po `wrangler deploy` (CI po pushu na `main`)
Cloudflare sam tworzy rekordy DNS i certyfikat SSL dla obu hostów — nie ma
serwera do stawiania. Adres `*.workers.dev` działa nadal równolegle.

Build Workera ustawia API na `self` (`VITE_HISTORY_API_URL=self`), więc
logowanie, historia, oznaczenia brygad i korekty numerów działają pod
własną domeną bez zmian w kodzie (ten sam origin). Frontend na GitHub Pages
może potem wskazywać własną domenę zmienną `WORKERS_ORIGIN` (sekcja niżej).

### Konta służbowe i cotygodniowe wylogowanie

Worker nie tworzy wbudowanych kont startowych ani nie ma lokalnego fallbacku
logowania. Konta tworzy się przez `scripts/create-staff-user.ts` albo panel
zarządzania kontami; logowanie i wylogowanie są w **Ustawieniach**. Po odświeżeniu
rola jest pobierana z `/api/auth/verify` na podstawie aktualnego rekordu
`staff_users` i sesji D1 — stary lokalny klucz `mapplaner.role` jest usuwany i nie
nadaje uprawnień.

Dodatkowy cron `0 3 * * 1` (poniedziałek, 03:00 UTC) unieważnia sesje istniejące
na ten moment. Nie zmienia on kont w `staff_users`; `active = 0` nadal blokuje
logowanie i używanie tokenu. Sesje utworzone po cutoffie pozostają ważne, także
przy powtórzeniu tego samego zdarzenia crona.

### Frontend na GitHub Pages

Pages nie ma własnego backendu. Pipeline domyślnie korzysta ze wspólnej historii
na `https://mapa2.xdrytcha.workers.dev`. Zmienna repozytorium `WORKERS_ORIGIN`
może wskazać inny host albo `off` wyłączające wspólną historię. Wtyczka
`scripts/vite-plugin-history-csp.ts` dopisuje wybrany host do `connect-src` w CSP.

Budżet zapisów D1 (plan płatny: 50 mln wierszy/miesiąc) to przy ~50 tys. pozycji
na dobę ~7,6 mln/miesiąc, czyli ~15%. **Prawdziwym limitem jest miejsce: 5 GB na
bazę** — dlatego retencja to 30 dni (90 dni pozycji GPS dawało ~5,8 GB). Zmierzone
2026-12-07: `AVG(LENGTH(raw_json))` = 1 169 B, ~65 MB/dobę. Pomiar: `bash
scripts/d1-budget-probe.sh` (tylko `SELECT`).

---

## Zmienne środowiskowe

Aplikacja czyta **tylko** zmienne zadeklarowane w `src/config/env.ts`
(pilnuje tego `npm run check:env`). Wszystkie mają sensowne wartości domyślne —
build działa bez pliku `.env`. Do GitHub Pages build używa `VITE_STATIC_PAGES=1`
i `NEXT_PUBLIC_BASE_PATH=/Mapa2` (prefiks assetów).

`VITE_HISTORY_API_URL` (opcjonalna) wskazuje API wspólnej historii kursów:
`self` = ten sam origin (wdrożenie na Workers), `off` = tylko `IndexedDB`,
`https://…` = Worker na innej domenie (frontend na GitHub Pages). Pusta
wartość oznacza `self` dla buildów z backendem i `off` dla statycznych.
Build Workera (`npm run build:worker`) ustawia `self` domyślnie.

---

## Dokumentacja i dług techniczny

- **[AUDYT.md](AUDYT.md)** — pierwszy przegląd (wydajność, XSS, struktura).
- **[AUDYT-2.md](AUDYT-2.md)** — drugi audyt z planem 15 punktów (§8); większość
  pozycji z sekcji „teraz” jest już wdrożona.
- **[ZMIANY.md](ZMIANY.md)** — historia zmian w ujęciu produktowym.

Znane ograniczenia:

- `MapPlanerApp.tsx` ma ~3,5 k linii. Stan preferencji (rola, motyw, styl mapy,
  widoczność warstw, panel boczny) jest już w Zustandzie
  (`src/lib/stores/`); pozostałe ~65 `useState` to stan mapy, trasy i kursówek —
  jego rozbicie wymaga testów wizualnych i jest osobnym krokiem.
  Karty nad mapą są już wydzielone i leniwe (`MapOverlaysLazy.tsx`).
- CSP działa przez `<meta>` (GitHub Pages nie pozwala na nagłówki HTTP):
  `script-src 'self'` bez `unsafe-inline`, bo skrypt motywu jest osobnym
  plikiem (`vite.config.ts` → `themeBootPlugin`).

---

## Licencja danych

Dane rozkładowe pochodzą z GTFS ZDKiUM Wałbrzych; trasy piesze z OSRM/FOSSGIS;
geokodowanie z OpenStreetMap/Nominatim. Szanuj limity publicznych API — dlatego
w aplikacji działa trwały cache.
