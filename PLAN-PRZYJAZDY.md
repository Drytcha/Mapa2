# Plan: zapis przyjazdu na przystanek + zmieszczenie się w 5 GB

Wersja 4 (wdrożone: retencja 30 dni + Etap 3 i 4). Limit bazy: **5 GB**. Podstawa liczbowa: dwa pomiary z konsoli D1 (2026-12-07)
+ model kosztu, który odtwarza zmierzone 253 600 zapisów/dobę z błędem 0,2%.

## 0a. Zmierzone rozmiary (korekta wersji 2 — byłem 5× za wysoko)

```
SELECT COUNT(*), AVG(LENGTH(raw_json)), MAX(LENGTH(raw_json))
FROM vehicle_position_observations WHERE date_id='2026-12-07';
-- n=44 917 | sr=1 169 B | max=1 504 B
```

| Co zakładałem w wersji 2 | Faktycznie |
|---|---|
| ~5 840 B/wiersz | **1 169 B** (5× mniej) |
| `tripUpdateBase64` zajmuje 50% wiersza | **nie jest zapisywane wcale** (max 1 504 B < 3 kB) |
| 5 GB dobijesz w ~12 dni | **~77 dni** (ok. 22 lutego) |

Profilaktyka: `tripUpdateBase64` jest `null` przy każdym wierszu, bo `isCurrentRtEvidence()`
wymaga świeżego, jednoznacznego dowodu — a taki zdarza się rzadko. Czyli problem, który
uważałem za największy, **nie istnieje**. Zostaje realny, ale mniejszy: 1 169 B/wiersz.

### Stan miejsca po 90 dniach (limit 5 GB)

| Scenariusz | MB/dobę | 90 dni | Ocena |
|---|---|---|---|
| **A. dziś, bez zmian** | 64,9 | **5,84 GB** | przekroczony o 17% |
| **B. + funkcja przyjazdów** | 71,8 | **6,46 GB** | przekroczony o 29% |
| **C. + normalizacja kolumn** | 35,3 | **3,17 GB** | OK, zapas 1,8 GB |

Dziś zajęte jest ~180 MB z 5 GB (3,6%), więc mamy ~2 miesiące — nie dni.

## 0. Wniosek na wejściu: priorytetem jest MIEJSCE, nie zapisy

| | Limit | Dziś | Zapas |
|---|---|---|---|
| Wiersze zapisane | 50 mln / mies. | ~7,6 mln/mies. | **×6,5 — spokojnie** |
| Miejsce w bazie | **5 GB** | ~1,3–2,5 GB (szacunek) | **×2–4 — ciasno** |
| Nowe wiersze | — | 92 tys./dobę | — |

Rachunek: 90 dni retencji × 50 300 pozycji/dobę = **4,53 mln wierszy pozycji**, więc limit 5 GB
dopuszcza średnio **1,10 kB na wiersz**. Dziś w `raw_json` siedzi 6–11 kB. Czyli architektura
`raw_json` **nie może zmieścić się w 5 GB przy retencji 90 dni, niezależnie od optymalizacji zapisów**.

**Najbardziej prawdopodobny scenariusz bez zmian:** przy ~5,8 kB/wiersz zużywasz ~294 MB/dobę
i dobijasz 5 GB po **~12 dniach** (czyli ok. 19 grudnia). Przy 8 kB — po 7 dniach. To trzeba
potwierdzić jedną liczbą (sekcja 2 skryptu `scripts/d1-budget-probe.sh`), ale kierunek jest jasny.

## 1. Skąd bierze się rozmiar wiersza

Symulacja na realistycznej odpowiedzi (25 nadchodzących przystanków):

| Składnik `raw_json` | Bajty | Udział |
|---|---|---|
| `_gtfsRtEvidence.tripUpdateBase64` (protobuf w base64) | ~2 930 | **50%** |
| `upcomingStops` — pełna lista 25 przystanków | ~1 650 | 28% |
| `_gtfsRtEvidence.stopUpdates` — 25×6 pól | ~900 | 15% |
| `_gtfsRtEvidence` pozostałe (`tripId`, `sourceMs`, `capturedMs`, `routeId`…) | ~180 | 3% |
| pozycja źródłowa (`vehicle`, `routeName`, `brigade`, `timestamp`, `delay`, `location`) | ~180 | 3% |
| **Razem** | **~5 840** | |

Czyli 97% wiersza to dane, których albo nikt nie czyta, albo da się je policzyć raz w Workerze
i zapisać jako wynik, a nie jako surowy wejściowy JSON.

## 2. Co dziś czyta `raw_json` (sprawdzone, żeby nic nie zepsuć)

| Miejsce | Co czyta | Co z tym robimy |
|---|---|---|
| `src/lib/stopProximity.ts:42` | `_gtfsRtEvidence.tripId/sourceMs/capturedMs` | przenosimy do kolumn `evidence_*` |
| `src/lib/stopProximity.ts` (reszta) | `latitude/longitude/observedMs` | **już są kolumnami** — niepotrzebnie duplikowane |
| `src/components/VehiclePositionReplay.tsx:92` | `hasUsableDelay(JSON.parse(rawJson))` | wystarczą `delay_ms` + `headsign` + `planned_next_ms` w kolumnach |
| `src/components/VehiclePositionReplay.tsx:182` | wyświetla `rawJson` w `<details>` | pokazujemy zrekonstruowany JSON z kolumn (albo usuwamy podgląd) |
| `_stopProximity` w `raw_json` | **nikt** (tylko asercja w teście) | przenosimy do tabeli `stop_passages` |
| `tripUpdateBase64` | **nikt** (tylko asercja dekodera, nie bazy) | **usuwamy** |

Wniosek: `raw_json` jest dziś **zapisywany trzy razy drożej niż potrzebny**, a jedyne trzy rzeczy,
które realnie z niego wychodzą, mieszczą się w pięciu kolumnach.

## 3. Etapy

### Etap 1. `hourly_observations` — UPSERT tylko przy zmianie (bez ryzyka, ~22 tys. zapisów/dobę)

**Plik:** `worker/index.ts:319-323` i `:411-413`. Dziś UPSERT nadpisuje ten sam wiersz tą samą
wartością przez 59 minut na godzinę. Warunek w SQL:

```sql
ON CONFLICT(date_id, hour, line, vehicle_id) DO UPDATE SET
  delay_min = excluded.delay_min, observed_ms = excluded.observed_ms
WHERE excluded.observed_ms > hourly_observations.observed_ms + 600000
```

`rows written` liczy się tylko wtedy, gdy warunek przejdzie. Semantyka bez zmian.

### Etap 2. Normalizacja pozycji — **to jest etap krytyczny dla 5 GB**

**Plik:** `worker/index.ts:325-390` (INSERT pozycji), `worker/schema.sql`,
`src/lib/stopProximity.ts`, `src/components/VehiclePositionReplay.tsx`, `worker/index.ts:609` (API).

Nowy kształt `vehicle_position_observations` — bez `raw_json`:

```sql
vehicle_position_observations (
  vehicle_id TEXT, observed_ms INTEGER, date_id TEXT, line TEXT,
  latitude REAL, longitude REAL, trip_id TEXT, brigade TEXT, delay_ms REAL,
  headsign TEXT,                                   -- było w raw_json
  planned_next_ms INTEGER,                         -- scheduledDeparture upcomingStops[0]
  next_sequence INTEGER, next_stop_name TEXT,      -- dla stop_passages
  evidence_captured_ms INTEGER,                    -- _gtfsRtEvidence.capturedMs
  evidence_source_ms INTEGER,                      -- _gtfsRtEvidence.sourceMs
  PRIMARY KEY (vehicle_id, observed_ms)
)
```

Wpada w **~450 B/wiersz** (22,6 MB/dobę) zamiast 5 840 B (294 MB/dobę) — **13× mniej**.

Zmiany w kodzie:
- `stopProximity.ts` czyta `evidenceSourceMs`/`evidenceCapturedMs`/`tripId` z kolumn zamiast `JSON.parse` (logika bez zmian, tylko źródło).
- `VehiclePositionReplay` liczy „czy opóźnienie jest wiarygodne” z `delayMs`/`headsign`/`plannedNextMs` — dokładnie te trzy pola, których wymaga `hasUsableDelay`.
- Endpoint `/api/history/positions` zwraca `rawJson` **zrekonstruowany** z kolumn (kompatybilność wsteczna dla starych wierszy, które nadal mają prawdziwy `raw_json`) albo pole `rawJson` zostaje `NULL`.
- Kolumna `raw_json` **zostaje w schemacie** (SQLite nie lubi `DROP COLUMN` na żywej bazie) i po prostu przestaje być zapisywana. Stare dni czytają się bez zmian.

**Uwaga:** historyczne wiersze mają `raw_json` i zostaną do końca retencji — to nie problem,
bo nowe wiersze są 13× mniejsze, a stare i tak się wykruszą w ciągu 90 dni.

### Etap 3. `stop_passages` + `vehicle_progress` (funkcja przyjazdu)

**Nowy plik:** `worker/stopPassages.ts` (czysta logika, test bez D1).

```sql
CREATE TABLE IF NOT EXISTS vehicle_progress (
  vehicle_id TEXT PRIMARY KEY, date_id TEXT NOT NULL, trip_id TEXT,
  next_sequence INTEGER NOT NULL, prev_observed_ms INTEGER NOT NULL,
  lat REAL, lon REAL
);

CREATE TABLE IF NOT EXISTS stop_passages (
  date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL,
  vehicle_id TEXT NOT NULL, trip_id TEXT NOT NULL, stop_sequence INTEGER NOT NULL,
  stop_name TEXT, scheduled_ms INTEGER,
  arrived_ms INTEGER, window_from_ms INTEGER, window_to_ms INTEGER,
  delay_min INTEGER, dwell_s INTEGER,
  method TEXT NOT NULL,   -- 'next_advanced' | 'gps_near_stop' | 'jumped' | 'coarse'
  PRIMARY KEY (date_id, line, vehicle_id, trip_id, stop_sequence, scheduled_ms)
);
```

**`date_id` na pierwszym miejscu klucza** → indeks daty jest darmowy, bo PK zaczyna się od daty.
Dziś `stop_observations` ma PK od `line`, więc musi mieć osobny indeks na `date_id` — i płacisz
za niego 20 tys. zapisów dziennie (24% budżetu).

**Algorytm** (jeden przebieg po `list` w `pollAndStore`):

```
prev = vehicle_progress dla wszystkich wozów (1 SELECT po kluczu głównym)
brak prev / trip_id inny     -> tylko zapisz stan
prev.next_sequence < obecne  -> PRZEJAZD: ułamek = d_prev/(d_prev+d_now),
                                arrived = prev_ms + ułamek*(now_ms-prev_ms)
                                >1 przystanek -> 'jumped'
                                >180 s przerwy -> 'coarse', arrived = NULL
prev.next_sequence == obecne -> postój: oba fixy ≤25 m -> początek,
                                wyjście >40 m -> dwell_s
stan zapisujemy tylko przy zmianie next_sequence lub po 2 min
```

Odległości z `src/data/walbrzych-official-stops.json` (ten sam plik co `worker/stopProximity.ts`).

### Etap 4. Endpoint `/api/history/passages` — addytywny

Ten sam kształt co `/api/history/stops` (`worker/index.ts:625`), żeby UI podłączyć później, bez ryzyka.

### Etap 5. Konsolidacja tabel przystankowych (−55 tys. zapisów/dobę)

`stop_observations` + `stop_observation_details` = 120 600 zapisów/dobę (48% budżetu), z czego
80 400 (32%) to same indeksy. Scalamy w jedną tabelę, zostawiamy **1 indeks** (`date_id`),
wyłączamy zapis „prognoz” z `stopObservationCandidate` po 2 tygodniach obserwacji.

## 4. Bilans po wszystkich etapach

| | Dziś | Po zmianach |
|---|---|---|
| zapisy/dobę | 254 170 | **181 160 (−29%)** |
| wiersze/miesiąc | 7,6 mln (z 50 mln) | **5,4 mln** |
| **MB/dobę** | **64,9** | **35,3 (−46%)** |
| **po 90 dniach** | **5,84 GB (✘ +17%)** | **3,17 GB (✔ zapas 1,8 GB)** |
| ile dni do 5 GB | 77 | **142** |
| pokrycie przystanków | ~15%, losowe | **60–90%, udowodnione** |

Uwaga: normalizacja nie jest już „ratunkiem przed katastrofą”, a rozsądnym marginesem.
Bez niej i tak masz 77 dni, a samą retencją (90 → 60 dni, jedna stała `MAX_HISTORY_DAYS`)
mieścisz się w limicie natychmiast: 64,9 × 60 = 3,89 GB.

## 5. Kolejność (zmieniona względem wersji 1)

| # | Etap | Efekt | Ryzyko | Czas |
|---|---|---|---|---|
| 1 | Pomiar prawdziwego rozmiaru (`d1-budget-probe.sh`, sekcja 2) | wiemy, czy mamy 12 dni czy 40 | zero (SELECT) | 10 min |
| 2 | Etap 1 (hourly) | −22 tys. zapisów/dobę | zerowe | 30 min |
| 3 | Etap 3 + 4 (przyjazdy + endpoint) | nowa funkcja, +6,9 MB/dobę | średnie | 1 dzień + testy |
| 4 | Etap 2 (normalizacja) | 1 169 → 450 B/wiersz | średnie — dotyka API i 2 komponentów | 1 dzień |
| 5 | Etap 5 (scalenie tabel) | −55 tys. zapisów/dobę | wysokie (migracja) | po 2 tyg. obserwacji |

**Funkcja przyjazdów wraca na pozycję 3** — pomiar pokazał, że miejsce nie jest krytyczne,
więc nie ma powodu blokować nowej funkcji normalizacją. Normalizacja zostaje w planie jako
margines bezpieczeństwa (i dlatego, że dziś 60% wiersza to dane, których nikt nie czyta).

## 6. Kryteria akceptacji

Po wdrożeniu Etapu 2 (24 h):
1. `AVG(LENGTH(raw_json))` w nowych wierszach = 0 (albo kolumna `NULL`).
2. Rozmiar bazy rośnie ≤ 40 MB/dobę (panel D1 → `size_after`); dziś rośnie 65 MB/dobę.
3. `/api/history/positions` zwraca identyczne pola jak wcześniej (test w `scripts/test-cloudflare-worker.ts`).
4. `VehiclePositionReplay` pokazuje ten sam werdykt „opóźnienie wiarygodne/nie” dla tych samych próbek
   (test jednostkowy na `hasUsableDelay` z kolumn).
5. `matchStopProximity` zwraca identyczny `Map` dla próbki z `rawJson` i z kolumn (test porównawczy
   na fixture — to jest jedyny prawdziwy test regresji tej zmiany).

Po wdrożeniu Etapu 3 (7 dni):
6. `stop_passages` ≥ 15 000/dobę.
7. Mediana |`delay_min` z `stop_passages` − `delay_min` z `hourly`| ≤ 2 min.
8. `seed` w `/api/history/health` — `dbConfigured: true`, `count` rośnie.

## 7. Ryzyka

| Ryzyko | Waga | Mitygacja |
|---|---|---|
| 5 GB przekroczone przed wdrożeniem | **niska** (pomiar: 65 MB/dobę, 77 dni zapasu) | działanie awaryjne, gdyby wzrosło: `MAX_HISTORY_DAYS` 90 → 60 (jedna stała, w trzech miejscach) |
| `upcomingStops[0].sequence` nie monotoniczny | krytyczne dla Etapu 3 | diagnostyka na danych **przed** kodowaniem |
| Utrata `raw_json` = utrata możliwości ponownego przeliczenia historii | średnie | kolejnictwo: najpierw mierzymy i wypisujemy przykładowe `raw_json` do fixture, potem tniemy |
| SQLite: `raw_json NOT NULL` | niskie | kolumna zostaje, piszemy `''` albo luzujemy przez `ALTER`/nową tabelę |
| Historyczne dni mają inny kształt niż nowe | niskie | frontend obsługuje oba (`rawJson ?? reconstructed`) |

## 8. Decyzje, których potrzebuję

1. ~~Gdzie jesteś z miejscem?~~ **Zmierzone: 1 169 B/wiersz, 65 MB/dobę, 77 dni zapasu.**
   Zostaje decyzja: retencja 90 dni (5,84 GB, przekroczysz) czy 60 dni (3,89 GB, mieścisz się) —
   do rozstrzygnięcia razem z normalizacją.
2. **Retencja `stop_passages`:** 90 dni (spójnie, ~0,6 GB) czy 30 dni (~0,2 GB)?
3. **Podgląd „Szczegóły próbki źródłowej”** w `VehiclePositionReplay` — zostawiamy zrekonstruowany
   JSON czy usuwamy? (wpływa na to, ile kolumn musimy trzymać)
4. **Etap 5 (scalenie tabel) teraz czy po weryfikacji przyjazdów?** — oszczędza 55 tys. zapisów,
   ale zapisy i tak nie są problemem, więc domyślnie: później.
