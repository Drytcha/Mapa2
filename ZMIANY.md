# Zmiany względem `Drytcha/Mapa2` (v0.32)

## 0as. Klik w przystanek w przebiegu kursu: rozkład przystanku + przybliżenie mapy (12/31)

**Potrzeba.** W podglądzie przebiegu kursu klik w wiersz przystanku wybierał **przystanek docelowy** trasy (`toggleCourseTarget`), a żeby zobaczyć rozkład tego przystanku, trzeba było zamykać panel kursu i szukać przystanku w wyszukiwarce. Użytkownik chce odwrotnie: klik w przystanek = **rozkład przystanku**, a mapa ma się **przybliżyć i wycentrować** na tym przystanku.

**Zmiany:**

- **`src/components/CoursePreviewCard.tsx`:** nowy prop `onOpenStop(stop)` — gdy rodzic go poda, klik wiersza `course-preview-stop` otwiera rozkład przystanku (tytuł wiersza mówi wprost „Otwórz rozkład przystanku: …”, a nagłówek listy „Kliknij przystanek: rozkład i mapa.”). Wybór przystanku docelowego dla podróżnego (wysiadasz wcześniej) zostaje jako **osobny guzik** przy wierszu (`course-preview-stop-target`, ikona flagi, `aria-pressed`). Bez `onOpenStop` zachowanie jest po staremu: klik = trasa do przystanku, a samodzielny guzik `course-preview-stop-center` („Pokaż na mapie”) zostaje tylko wtedy, gdy wiersz nie centruje mapy.
- **`src/components/MapPlanerApp.tsx`:** `openStopFromCourse(stop)` — składa `BusStop` z przystanku kursu (nazwa, współrzędne, firma kursu jako linia, `gtfsId` = identyfikator GTFS przystanku, `source: "timetable"`) i woła `selectStopFromFinder`: widok `stop` w sidebarze, karta przystanku z rozkładem (`GtfsSchedule`) i `centerOn(lat, lon, 16)`. Handler trafia do **obu** wariantów panelu (rail i telefon). Przebieg kursu **zostaje na mapie** — handler nie czyści overlaya kursu.
- **`src/components/MapView.tsx`:** kontener mapy publikuje `data-zoom` i `data-center` (obok istniejącego `data-zoom-tier`), odświeżane na `moveend zoomend` — E2E może sprawdzić, że mapa naprawdę przybliżyła się i wycentrowała na przystanku, bez sięgania do API Leafleta.
- **`src/config/majorUpdate.ts`:** trzecia pozycja w bieżącym wydaniu „Co nowego”: „Przystanek w przebiegu kursu otwiera swój rozkład”.

**Testy:** nowy `scripts/test-course-stops.tsx` (w `test:unit`, więc w CI): SSR panelu — z `onOpenStop` wiersz zapowiada rozkład, jest guzik `course-preview-stop-target`, nie ma `course-preview-stop-center`; bez `onOpenStop` działa dawne zachowanie; asercje źródłowe, że aplikacja podaje `onOpenStop` w obu wariantach, używa `gtfsId`/`source: "timetable"`, centruje na zoomie 16, nie kasuje overlaya kursu, publikuje `data-zoom`/`data-center` i zapowiada funkcję w „Co nowego”. `scripts/test-course-route-e2e.mjs` zaktualizowany: przystanek docelowy wybiera `course-preview-stop-target`, a nowy krok sprawdza, że klik w wiersz otwiera `gtfs-schedule`, zoom ≥ 15, środek mapy się zmienia, a przebieg kursu zostaje. Dodatkowo naprawiona nieaktualna asercja podpowiedzi w `scripts/test-user-view.tsx` (lista mówi teraz „Kliknij przystanek, aby zobaczyć trasę do niego”). Reszta bez zmian: `npm test`, `lint`, `format`, `build`, `check:bundle`.

## 0ar. Edycja firmy brygad znowu tylko dla służby; „Co nowego" bez obietnicy edycji (12/31)

**Potrzeba.** Po 0aq zwykły użytkownik mógł w Kursówkach zmieniać, która brygada od jakiego dnia należy do jakiej firmy. To rodzi **konflikt z administratorem**: użytkownik ustawiał sobie własne oznaczenia (localStorage), które przykrywały wspólne oznaczenia planisty z serwera, a rozliczenie brygad przestawało się zgadzać między urządzeniami. Edycja ma wrócić do służby, a publikacja w „Co nowego w Mapa2?" ma zostać — ale jako informacja, nie zaproszenie do zmiany.

**Zmiany:**

- **`src/components/BrigadesPanel.tsx`:** wraca bramka sesji służbowej (`getStoredStaffSession()`) i panel „Firma brygady od dnia" oraz trzy kontrolki w nagłówku kursówki — guzik **„→ ŚKA / → MZUK"**, select **„Firma"** i select **„Zakres"** — renderują się tylko dla planisty/dyspozytora. Zwykły użytkownik widzi dalej **skutek**: plakietkę firmy przy brygadzie i kursach, filtry MZUK/ŚKA, liczniki, metryki, PDF/CSV oraz pigułkę **„Reszta brygad: ŚKA od 2027-01-01"** (`data-testid="duty-default-rule"`), więc wie, skąd bierze się firma.
- **`src/components/BrigadeOperatorOverrideEditor.tsx`:** usunięta informacja „zapis tylko w tej przeglądarce" (panel nie jest już pokazywany bez sesji służbowej) i sprawdzanie sesji w tym module; dokumentacja modułu mówi wprost, że panel renderuje `BrigadesPanel` pod `isStaff`.
- **`src/config/majorUpdate.ts`:** ten sam identyfikator wydania (`firma-kursowki-2027-01`), ale treść przepisana pod zwykłego użytkownika: plakietka firmy przy brygadzie, filtry MZUK/ŚKA i reguła „od 1.01.2027 reszta brygad to ŚKA" — z zaznaczeniem, że **firmę ustala planista**, i bez wzmianki o własnych zmianach czy logowaniu.

**Testy:** `scripts/test-brigade-operator-overrides.ts` — asercje odwrócone względem 0aq: panel brygad sprawdza sesję służbową, edytor „brygada + data" jest pod `isStaff`, a guzik i oba selecty (3 kontrolki) są pod `isStaff && !selected.unassigned`; komunikat `majorUpdate` zawiera „ŚKA", datę 1.01.2027 i słowo „planista" oraz **nie** obiecuje użytkownikowi własnych zmian (brak „zaloguj"/„bez logowania"). Reszta bez zmian: `npm test`, `lint`, `format`, `build`, `check:bundle`.

## 0aq. Firma kursówki dla każdego użytkownika i publikacja w „Co nowego?" (12/31)

> **Częściowo wycofane w 0ar:** edycja firmy brygad wróciła do służby (konflikt z ustawieniami planisty). Publikacja w „Co nowego?" zostaje, z przepisaną treścią dla zwykłego użytkownika.

**Potrzeba.** Zmiana firmy kursówki i reguła „reszta brygad od dnia" (0ap) były schowane za sesją służbową: select „Firma"/„Zakres" i panel „Firma brygady od dnia" renderowały się tylko przy `isStaff`, więc zwykły użytkownik nie mógł nic zmienić. Dodatkowo zmiana nie pojawiała się w komunikacie „Co nowego w Mapa2?" (`majorUpdate`), bo jego `id` nie został podbity — nikt spoza służby się o niej nie dowiedział.

**Zmiany:**

- **`src/components/BrigadesPanel.tsx`:** panel oznaczeń firmy (`BrigadeOperatorOverrideEditor`) oraz selecty „Firma" i „Zakres" w nagłówku kursówki renderują się **dla każdego użytkownika** — zniknęła bramka `isStaff` i sprawdzanie `getStoredStaffSession()` w tym panelu. Sam zasięg zapisu bez zmian: bez logowania zmiana obowiązuje w tej przeglądarce, po zalogowaniu jako planista/dyspozytor trafia na serwer i widzą ją wszyscy.
- **`src/components/BrigadeOperatorOverrideEditor.tsx`:** bez sesji służbowej panel pokazuje na górze jawną informację (`data-testid="brigade-operator-local-only"`), że ustawienia zapisują się tylko w tej przeglądarce i że zalogowany planista udostępnia je wszystkim.
- **`src/config/majorUpdate.ts`:** nowe wydanie `firma-kursowki-2027-01` w „Co nowego w Mapa2?" — dwa wpisy: guzik „→ ŚKA / → MZUK" przy kursówce (z informacją, że działa bez logowania) oraz reguła „Reszta brygad na ŚKA od 1.01.2027" z presetem. Nowy `id` sprawia, że komunikat (jednorazowy, po jednym na IP) pokaże się wszystkim użytkownikom końcowym; obsługa serwerowa (`POST /api/history/release/<id>`) nie wymaga zmian, bo zawsze porównuje się z `majorUpdate.id`.

**Testy:** `scripts/test-brigade-operator-overrides.ts` — asercje, że panel brygad nie ma już bramki `isStaff`/`getStoredStaffSession`, że edytor renderuje się bez bramki roli, że bez logowania widnieje informacja o zapisie lokalnym oraz że `majorUpdate` ma nowy `id` i opisuje guzik, regułę i działanie bez logowania. Reszta bez zmian: `npm test`, `lint`, `format`, `build`, `check:bundle`.

## 0ap. Zmiana firmy kursówki guzikiem i reguła „reszta brygad na ŚKA od 1.01.2027" (12/31)

**Potrzeba.** Od 1.01.2027 zmienia się podział kursówek między MZUK i ŚKA: dyspozytor poustawiał już ręcznie wszystkie brygady MZUK, a **wszystko, czego nie oznaczył jako MZUK, ma liczyć się jako ŚKA** — niezależnie od tego, co mówią paczki GTFS. Dodatkowo przy otwartej kursówce brakowało jednego kliknięcia „zmień firmę": dotąd trzeba było użyć selecta „Firma" w nagłówku szczegółów (tylko dla zalogowanej służby) albo wpisać brygadę w panelu oznaczeń.

**Zmiany:**

- **`src/lib/engine/brigadeOperatorOverrides.ts`:** nowa **reguła domyślna** „reszta brygad od dnia" (`BRIGADE_DEFAULT_RULE_KEY = "*"`, `setBrigadeOperatorDefault` / `removeBrigadeOperatorDefault` / `listBrigadeOperatorDefaults` / `resolveBrigadeOperatorDefault`) oraz jedno miejsce pierwszeństwa `resolveBrigadeOperatorRule`: **oznaczenie brygady → reguła domyślna → automat GTFS**. Reguła żyje w tym samym modelu danych co oznaczenia brygad (rezerwowany klucz `"*"` w localStorage i wiersz `brigade_code = "*"` w D1), więc jest współdzielona przez API bez zmian w schemacie. `listBrigadeOperatorOverrides()` nie pokazuje już rezerwowanego klucza na liście brygad.
- **`src/lib/engine/brigadeVerification.ts`:** `resolveDutyOperator` i `resolveDutyOperatorForDate` pytają `resolveBrigadeOperatorRule` zamiast samego oznaczenia brygady — brygada z GTFS-owym MZUK, której nikt nie oznaczył, od daty reguły liczy się jako ŚKA.
- **`src/lib/engine/brigades.ts`:** to samo w dwóch miejscach liczenia brygad i kursów (`loadBrigades`, `loadBrigadeTrips`), więc reguła wchodzi do badge'ów, liczników MZUK/ŚKA, metryk i eksportu CSV.
- **`src/components/BrigadeOperatorOverrideEditor.tsx`:** druga sekcja „Reszta brygad od dnia" (firma + data + zakres dni + „Ustaw dla reszty"), gotowy preset **„ŚKA od 1.01.2027"** oraz lista obowiązujących reguł z usuwaniem — wszystko zapisywane tą samą ścieżką co oznaczenia brygad (lokalnie od razu, na serwer po zalogowaniu jako planista).
- **`src/components/BrigadesPanel.tsx`:** guzik **„→ ŚKA" / „→ MZUK"** przy badge'u firmy w nagłówku otwartej kursówki (`data-testid="duty-operator-toggle"`) — jedno kliknięcie przełącza firmę od dnia panelu i zakresu dni z sąsiedniego selecta, korzystając z tej samej funkcji zapisu co select „Firma". Panel słucha teraz `brigades:operator-overrides-updated`, więc po każdym zapisie (także z sekcji reguły nad listą) badge, liczniki i CSV przeliczają się same; przy filtrach pojawia się pigułka **„Reszta brygad: ŚKA od 2027-01-01"** (`data-testid="duty-default-rule"`), żeby było widać, skąd bierze się firma brygad bez własnego oznaczenia.
- **`worker/brigadeOverrides.ts` / `worker/schema.sql`:** dokumentacja rezerwowanego kodu `"*"` (walidacja Workera przepuszcza go bez zmian, więc zapis/odczyt/usunięcie reguły działa tym samym endpointem).

**Testy:** rozszerzony `scripts/test-brigade-operator-overrides.ts` (`npm run test:brigade-operator-overrides`) — reguła domyślna: brak wpływu przed datą, ŚKA od 1.01.2027 dla brygady z GTFS-owym MZUK, pierwszeństwo oznaczenia brygady, zakresy dni (SO vs „wszystkie dni"), walidacja daty, warstwa serwerowa przez kod `"*"`, brak reguły na liście brygad, `describeBrigadeOperatorDefault` dla pigułki, render panelu (SSR) z sekcją „Reszta brygad" i presetem oraz asercje źródłowe guzika i pigułki. Dodatkowo zielone: `typecheck`, `lint`, `format`, `test:duty-operators`, `test:duty-operator-split`, `test:brigade-merge`, `test:brigades-date`, `test:brigade-inference`, `test:a11y`, `test:render-loop`, `test:depot-legs`, `test:duty-pdf`, `test:worker`.

## 0ao. Rozkłady brygad wyłącznie z GTFS: usunięcie zewnętrznego źródła brygad (12/28)

**Potrzeba.** Rozkłady brygad dla dni spoza wzorców oraz kursy brygady o pustej liście były pobierane z zewnętrznego API (na GitHub Pages przez publiczne proxye tekstowe), a jego host widniał w `connect-src` CSP. Aplikacja ma te dane w GTFS, więc ostatnia zależność od zewnętrznego źródła została usunięta.

**Zmiany:**

- **Usunięto moduł klienta zewnętrznych brygad** (188 linii): znika sztywny adres API, trzy publiczne proxye tekstowe, cache IndexedDB wpisów brygad oraz nieużywany eksport czyszczący cache.
- **`brigadeVerification.ts`:** rozkład dla dni spoza (lub z podejrzanych) wzorców jest budowany z GTFS (`loadGtfsRoster`) — kursy grupowane po kodzie brygady, linie z tras kursów, więc brygady międzyliniowe wynikają z samego grupowania. Import `gtfsStore`/`brigadeBuilder` jest dynamiczny, bo statyczny utworzyłby cykl (rejestracja linii 7). Usunięto cache IndexedDB poprzedniego źródła oraz etykietę „Rozkład brygad operatora” (teraz „Rozkład z GTFS”).
- **`brigades.ts`:** `loadBrigadeTrips` dokłada kursy brygady z GTFS (aktywne usługi daty z `blockId`, ten sam podział co `loadBrigades`) zamiast zewnętrznego API; `brigadeNumber` liczy numer lokalnie; usunięto martwą wartość `"live"` z unii źródeł brygad.
- **`index.html`:** z `connect-src` usunięto host zewnętrznego źródła brygad oraz `r.jina.ai`, `api.allorigins.win` i `api.codetabs.com` (ich jedynym klientem był usunięty moduł).
- **Dokumentacja i testy:** wzmianki o usuniętym module wyczyszczono w `README.md` i audytach (`AUDYT.md`, `AUDYT-2.md`, `AUDYT-OPTYMALIZACJA.md`); zdjęto asercje o kliencie brygad z `test-fetch-retry.ts` i `test-persistent-cache.ts` oraz warunek mocka w `test-line-route-editor-e2e.mjs`.

**Testy:** `typecheck`, `lint`, `format`, build oraz `test:csp`, `test:fetch-retry`, `test:persistent-cache`, `test:odt`, `test:duty-operator-split`, `test:duty-operators`, `test:brigade-signal`, `test:brigade-inference`, `test:brigades-date`, `test:brigade-merge`, `test:duty-pdf`, `test:worker` i pełne `npm test` — wszystko zielone.

## 0am. Zajezdnia w kursówkach: czas i km dojazdu/zjazdu tylko dla planisty (12/28)

**Potrzeba.** W kursówce planista widział km liniowe i przejazdy krańcowe, ale nie dojazd z zajezdni na pierwszy kraniec brygady ani zjazd z ostatniego krańca do zajezdni — ani w kilometrach, ani w czasie (godzina wyjazdu spod zajezdni / przyjazdu do niej). Wymaganie: wybór zajezdni w trybie planisty; zwykły użytkownik nie widzi tych danych w ogóle.

**Zmiany:**

- **`src/lib/depotLegs.ts` (nowy):** katalog zajezdni z punktami z oficjalnej bazy przystanków — MZUK „Beethovena - MZUK” (50.75674, 16.26026) oraz ŚKA „Zajezdnia” przy Ludowej (50.78475, 16.26085) — oraz `estimateDepotLegs()`: dojazd (WY) zajezdnia → pierwszy kraniec i zjazd (ZJ) ostatni kraniec → zajezdnia. Szacunek tym samym modelem co przejazdy krańcowe w `brigadeMetrics`: km = odległość prosta × 1,28, czas przy 25 km/h; wynik dokłada godzinę wyjazdu spod zajezdni (start pierwszego kursu − dojazd) i przyjazdu do niej (koniec ostatniego kursu + zjazd). Jawne kursy WY/ZJ z GTFS na krawędziach brygady są brane z rozkładu (bez podwójnego liczenia), a brak współrzędnych krańca daje nogę „niepoliczoną” zamiast zera.
- **`src/components/BrigadesPanel.tsx`:** w panelu metryk planisty blok „Zajezdnia (dojazd / zjazd)” z selectem zajezdni (domyślnie dobierana wg przewoźnika brygady, wybór zapisywany w `mapa2.dutyDepot`), wierszami WY i ZJ (km, czas, godzina wyjazdu/przyjazdu) oraz sumą dojazd + zjazd. Blok powstaje tylko przy `showTechnicalNotes && showDepotLegs` i nie dla brygady „bez przypisania”.
- **`src/components/KursowkiDialog.tsx` / `MapPlanerApp.tsx`:** osobna bramka `showDepotLegs` przepinana z prawdziwej roli planisty (`isPlanner`), niezależnie od `isPlanner={isStaff}` przy notatkach technicznych — dyspozytor, kierowca i zwykły użytkownik wyboru ani wyników nie widzą.

**Testy:** `scripts/test-depot-legs.ts` (`npm run test:depot-legs`, dopięty do `test:unit`) — katalog i mapowanie na przewoźnika, szacunek km/czasu i godziny wyjazdu/przyjazdu, kursy WY/ZJ z rozkładu bez podwójnego liczenia, brak współrzędnych, pusta brygada oraz asercje źródłowe bramki tylko-dla-planisty w panelu, dialogu i aplikacji.

## 0al. Pozycje autobusów pobierane raz na 10 s w każdym trybie (12/25)

**Potrzeba.** Odbiorcy zewnętrznych API (zbiorkom, ODT, GTFS-RT) mieli zmienny rytm zapytań: 2,5 s przy otwartej karcie jednego wozu, 4 s przy widocznych warstwach „na żywo”, 20 s w tle. Ten sam użytkownik generował różne obciążenie w zależności od tego, co miał otwarte, a po stronie źródła danych trudno było wytłumaczyć serię zapytań. Wymaganie: **pobieranie lokalizacji autobusów raz na 10 s w każdym wariancie**.

**Zmiany:**

- **`src/lib/core/runtimeHub.ts`:** jedna stała `FLEET_POLL_INTERVAL_MS = 10_000` i jedna funkcja `desiredPollIntervalMs()`. Zniknęły rozgałęzienia `anyFast`/`anyActive` i rytmy 2,5 s / 4 s / 20 s. `null` (brak pollingu) zostaje tylko dla ukrytej karty i braku jakiegokolwiek konsumenta — to nie jest „wolny tryb”, to brak harmonogramu. Backoff awarii (`computeFleetPollDelay`, ×2 do 60 s) bez zmian: bezpiecznik przy błędach, nie wariant rytmu.
- **`setFleetDemand`:** bez „skracania interwału” (nie ma czego skracać). Nowa warstwa może poprosić o jedno pobranie od razu, gdy nie ma jeszcze snapshotu albo gdy timer nie jest uzbrojony; powtórki w tym samym oknie odbija TTL źródła. Flaga `FleetDemand.fast` zostaje dla UI („śledzę ten wóz”), ale nie przyspiesza już harmonogramu.
- **`src/lib/engine/gtfsRt.ts`:** `LIVE_CACHE_TTL_MS` i `RT_CACHE_TTL_MS` to teraz `FLEET_POLL_INTERVAL_MS` (było 3 s i 8 s). Twarda podłoga 10 s obowiązuje **wszystkie** miejsca wołające `getLiveWalbrzychBuses()` bez `force` (m.in. `brigades.ts`, `gtfsStore.ts`), więc nawet dwa niezależne komponenty nie wyślą dwóch zapytań w jednym cyklu. Ręczne odświeżenie i zmiana przewoźnika nadal omijają cache (`force`).
- **`getLatestFleetSnapshot`:** domyślne okno świeżości to `FLEET_POLL_INTERVAL_MS + 2_000` (było 12 s), czyli jeden cykl plus zapas.
- **`src/lib/busInterpolation.ts`:** cap płynnego przejścia markera rósł z 4,9 s do 9,5 s (stała `MAX_GLIDE_DURATION_MS`), a „normalny krok jazdy” przyjmujemy dla odstępów GPS do 12 s. Bez tego po spowolnieniu pollingu autobus jechałby 3 s i stał 7 s — czyli skakałby co cykl.

**Czego nie zmieniono:** harmonogramy innych zapytań (rozkłady przystanków, kursówki, historia, geokodowanie) mają własne interwały i nie są „lokalizacjami autobusów”; przy ukrytej karcie polling nadal stoi.

**Testy:** `scripts/test-optimizations.ts` — nowy blok pilnuje stałej 10 s, braku rozgałęzień po trybie (asercja na źródle `runtimeHub`), braku powrotu 2,5/4/20 s, TTL-i równych cyklowi w `gtfsRt.ts`, połączenia rytmu z backoffem i tego, że płynne przejście markera pokrywa cały cykl.

## 0ak. Wygląd paneli statystyk: Analityka i Historia w jednym języku wizualnym (12/25)

**Potrzeba.** Panel „Analityka” (zakładki Na żywo / Historia) oraz panel „Historia” (kursy i pojazdy) miały kilkanaście własnych wariantów kart: `rounded-xl` obok `rounded-lg`, nagłówki 12 px obok 16 px, wykresy w kolorach (niebieski, żółty) niepowiązanych z firmowym akcentem, a mierniki wciśnięte w jedną ramkę `dl`. Efekt: ekran wyglądał jak zlepka trzech aplikacji, a na telefonie nie było widać, co jest najważniejsze. Cel: układ jak w mobilnych statystykach komunikacji miejskiej (karta-bohater z dużym procentem, siatka kafelków, pasek rozkładu opóźnień z legendą), ale w firmowej, limonkowo-zielonej kolorystyce Mapa2.

**Zmiany:**

- **`src/components/StatsKit.tsx` (nowy):** wspólne klocki wyglądu — `StatCard` (karta 2xl z nagłówkiem i podtytułem), `StatTile` + `StatTiles` (kafelki liczb w dwóch kolumnach), `StatsLegend` + `LegendDot` (legenda wykresów z kropkami kolorów). Jedno miejsce na promień, obramowanie, padding i typografię nagłówka.
- **`AnalyticsPanel`:**
  - przełącznik Na żywo / Historia to teraz zakładki z firmowym podkreśleniem (nie pigułki w ramce), wyższe (`ctl-h-11`) i czytelniejsze na telefonie,
  - karta punktualności w Historii to karta-bohater: duży procent (`text-4xl2`), zdanie podsumowania i ciemniejsza wnęka z „Najgorszą godziną” i „Najgorszym dniem”,
  - cztery mierniki (średnia, mediana, 90%, zmiana w obserwacji) plus „Kursy” i „Punktualnie” zeszły do siatki kafelków z podpisami,
  - karta „Zakres i filtry” dostała nagłówek 16 px, pigułki zakresu dni i select linii w jednym języku; „Na żywo” używa tej samej karty i kafelków co Historia.
- **`PunctualityBreakdown`:** pasek rozkładu opóźnień jest cieńszy i zaokrąglony, pod nim legenda z udziałami procentowymi (jak w aplikacjach komunikacji), a tabela progów 1/3/5/10/15/20 min została pod spodem jako dokładne źródło liczb (bez zmian w logice progów kumulatywnych).
- **`HistoryCharts`:** wykres godzinowy rysuje średnią firmowym akcentem (`--color-brand`) z delikatnym wypełnieniem pola, 90 percentyl bursztynem; legendy pasm opóźnień są w dwóch kolumnach, tabela linii ma nagłówki uppercase i wyrównane liczby. Identyfikatory testów i teksty dostępności bez zmian.
- **`HistoryHeatmap`:** siatka dnia i godziny z przyklejoną kolumną dat, zaokrąglonymi komórkami i legendą pasm; komunikat „Dotknij pola.” i opisy `aria-label` bez zmian.
- **`HistoryHourRange`:** „Pora dnia” to wyższy histogram z aktywnym zakresem w akcencie i dwoma białymi uchwytami; presety („Cały dzień”, „Szczyt poranny”…) są przewijalnymi pigułkami.
- **`TripsHistoryPanel`, `VehicleHistory`, `StopHistoryPanel`:** karty `rounded-2xl` z delikatniejszym obramowaniem, nagłówki 16 px, przełącznik „Wg linii / Wg pojazdu” na tle podniesionym, kafelki dni z akcentem dla wybranego dnia.

**Dev (osobno od wyglądu):** w świeżym klonie brakuje `src/assets/walbrzych-gtfs.zip` (plik jest w `.gitignore`, dowozi go CI), a dev-serwer nie ma proxy `/api/transit/gtfs` — bez paczki mapa jest pusta, bez przystanków i bez autobusów. Doszły: skrypt `npm run dev:gtfs` (opakowanie `scripts/fetch-gtfs.sh --local` z tym samym pobieraniem, walidacją ZIP-a i kontrolą brygad 30/01–30/02 co w CI, ale bez adnotacji GitHuba i z podpowiedzią o restarcie dev-serwera) oraz sekcja README „GTFS w trybie dev”, która mówi wprost, że pusta mapa to brak danych, a nie awaria kodu.

**Zakres:** wyłącznie wygląd — żadne dane, filtry ani zapisane preferencje się nie zmieniły; testy `test:history-insights`, `test:analytics-punctuality`, `test:analytics-navigation`, `test:a11y`, `test:mobile-legibility`, `test:type-scale` i `test:text-controls` przechodzą bez modyfikacji.

## 0aj. Pełna hierarchia 5 ról: administrator, planista, dyspozytor, kierowca, użytkownik (12/24)

**Potrzeba.** Precyzyjne rozdzielenie uprawnień i widoków w aplikacji pomiędzy 5 ról: Administrator, Planista, Dyspozytor, Kierowca i Użytkownik (pasażer).

**Struktura ról i uprawnień:**

- **`administrator` (Administrator):**
  - Pełny dostęp do wszystkich funkcji systemu.
  - Wyłączne uprawnienie do zarządzania kontami użytkowników w Cloudflare D1 (`UserAccountsDialog`, API `/api/auth/users`).
  - Dostęp do edytora tras, kreatora GTFS, audytów tras, raportów, analityki, floty, kursówek, brygad i nawigacji.
- **`planista` (Planista):**
  - Narzędzia planistyczne: edytor tras i wariantów (`planner`, `newRoutes`), porównywarka rozkładów (Schedule Diff, NS vs NH), audyt jakości geometrii GTFS, kreator Custom GTFS, eksport PDF, raporty wzkm, analityka punktualności (`analytics`).
- **`dyspozytor` (Dyspozytor):**
  - Narzędzia operacyjne i nadzór ruchu: kursówki i brygady na żywo (`kursowki`), podgląd floty GPS, prędkości i opóźnień, dopasowanie GPS-brygada, licznik kilometrów (`mileage`), historia kursów (`history`).
- **`kierowca` (Kierowca):**
  - Dedykowany tryb pracy kierowcy: asystent aktywnego kursu (nawigacja HUD / krok po kroku), podgląd rozkładu jazdy własnej brygady, informacja o punktualności na żywo (opóźnienie/przyspieszenie względem rozkładu w czasie rzeczywistym), kalkulator km.
- **`uzytkownik` (Użytkownik / Pasażer):**
  - Widok publiczny: mapa, śledzenie autobusów na żywo, wyszukiwarka przystanków i tablice odjazdów w czasie rzeczywistym, ulubione linie i przystanki, planer podróży, logowanie do kont służbowych.

**Zmiany w kodzie:**

- Aktualizacja typów `StaffRole` oraz `AppRole` w `src/lib/types.ts`.
- Dodanie dedykowanych selektorów i hooków uprawnień w `src/lib/stores/rolePreferences.ts`: `useIsAdministrator()`, `useIsPlanner()`, `useIsDispatcher()`, `useIsDriver()`, `useIsStaff()`, `getRoleDisplayName()`.
- Wzbogacenie okna `UserAccountsDialog` o wybór wszystkich 4 ról służbowych z dedykowanymi ikonami i kolorami odznak.
- Obsługa wszystkich ról w backendzie Workera (`worker/auth.ts`, `worker/index.ts`, `src/lib/auth.ts`, `scripts/create-staff-user.ts`).

## 0ai. Bezpieczne konta służbowe (D1): e-mail, binding AUTH_DB, panel zarządzania użytkownikami (12/24)

**Potrzeba.** Uwierzytelnianie planistów i dyspozytorów wymagało możliwości powiązania kont z adresem e-mail, opcji wydzielenia bazy autoryzacji do osobnego bindingu D1 oraz wygodnego interfejsu w aplikacji do zarządzania kontami, resetowania haseł i blokowania dostępu przez administratora.

**Poprawka.**

- **Osobna baza lub wspólna (Cloudflare D1):** Dodano obsługę opcjonalnego bindingu `AUTH_DB` z automatycznym fallbackiem do `DB` (`getAuthDb(env)`), co pozwala użytkownikowi podpiąć dedykowaną bazę autoryzacji lub współdzielić bazę z historią kursów.
- **Model użytkownika z e-mailem:** Tabela `staff_users` wzbogacona o kolumnę `email TEXT` oraz indeks `idx_staff_users_email` w schemacie `worker/schema.sql`, migracji `worker/migrations/002-staff-users.sql` i dynamicznym `ensureStaffTables`.
- **API zarządzania kontami:** Endpoints `/api/auth/users` w Cloudflare Worker (`GET`, `POST`, `PATCH`, `DELETE`) zabezpieczone weryfikacją roli planisty/administratora.
- **Interfejs zarządzania kontami (`UserAccountsDialog`):**
  - Dostępny w menu bocznym i na pasku szyny nawigacyjnej dla planisty (`Konta służbowe`).
  - Podgląd zarejestrowanych kont z ich rolami, powiązanym e-mailem i czasem ostatniego logowania.
  - Formularz tworzenia nowego konta (login, e-mail, rola: Planista / Dyspozytor, generator bezpiecznych losowych haseł).
  - Narzędzia administratora: reset hasła użytkownika, blokowanie/odblokowywanie konta, usuwanie konta.
- **Narzędzie CLI i instrukcja D1 Console:** Skrypt `scripts/create-staff-user.ts` generujący gotowe zapytania SQL `INSERT INTO staff_users` z bezpiecznym hashem PBKDF2-SHA256 (100k iteracji) do bezpośredniego wklejenia w konsoli Cloudflare D1.

**Testy.** `scripts/test-worker-auth.ts` testuje hashing haseł, sesje z tokenem, endpointy logowania, sesji, tworzenia, edycji, zmiany hasła i usuwania kont, a także fallback bazy `AUTH_DB` / `DB`.

## 0ah. Sidebar: wyrównanie paska do lewej; Historia: wyszukiwarka pojazdu i pełne kursy (12/24)

**Potrzeba.** Rozszerzony pasek menu na komputerze centrował wiersze, a moduł
„Historia kursów” nie pozwalał na wyszukanie konkretnego pojazdu i obejrzenie
wszystkich wykonanych przez niego kursów w historii.

**Poprawka.**

- Rozwinięty pasek ikon (`showRail`) ma wyrównanie elementów do lewej krawędzi
  (`items-start`, `justify-start`, `text-left`), a dolny wskaźnik prędkości GPS
  również zaczyna się od lewej krawędzi.
- Moduł przemianowany na **Historia** (w menu, szynie nawigacji i nagłówkach).
- Tryb „Wg pojazdu” zyskał **wyszukiwarkę numeru taborowego** z dynamicznym
  filtrowaniem siatki wozów i czyszczeniem zapytania.
- Po wybraniu pojazdu panel pokazuje **wszystkie kursy wykonane przez ten pojazd
  w całej 30-dniowej historii**, pogrupowane dniami od najnowszych dat.
- Dodano podsumowanie aktywności pojazdu (łączna liczba kursów, dni z kursami,
  lista obsłużonych linii) oraz filtr linii dla wybranego wozu.
- Zachowano pełną zgodność z dotychczasową historią linii (wybór dnia, filtr
  brygad, zestawienie brygada → wozy, podgląd szczegółów i nawigacja między kursami).

**Testy.** `scripts/test-history-navigation.tsx` sprawdza przełączenie na tryb pojazdu,
dostępność wyszukiwarki, wybór wozu, widok grup dat i parametry URL;
`scripts/test-sidebar-mobile.tsx` oraz `scripts/test-accessibility.ts` sprawdzają
dostępność i formatowanie paska.

## 0ag. Kierunek opcją widoczności (domyślnie wyłączony), etykieta zwija się po wyłączeniu funkcji (12/24)

**Potrzeba.** Kierunek był zawsze doklejany jako trzeci rząd pigułki, a
opóźnienie wisiało w osobnym drugim rzędzie nawet, gdy prędkość była
wyłączona — etykieta marnowała miejsce przy częściowo włączonych opcjach.

**Poprawka.**

- Nowe ustawienie widoczności `busDirection` („Kierunek” w panelu
  „Oznaczenia autobusów na mapie”), **domyślnie wyłączone**; starsze zapisy
  `v3` bez tego pola dostają `false`. Znany kierunek zostaje w dymku
  markera niezależnie od przełącznika.
- Adaptacyjny układ: przy wyłączonej prędkości opóźnienie stoi w głównym
  rzędzie tuż za linią — „Linia | Opóźnienie” (z brygadą i numerem wozu
  pomiędzy, gdy włączone), bez osobnego rzędu statusu. Rząd
  „Prędkość | Opóźnienie” pojawia się tylko przy włączonej prędkości,
  a mały rząd kierunku tylko przy włączonym kierunku. `labelRows` zwraca
  teraz 1–3, a MapView ustawia wysokość ikony 28/40/58 px odpowiednio.

**Testy.** Asercje jednolinijkowego „Linia | Opóźnienie”, braku rzędu
statusu bez prędkości, ukrytego kierunku (nadal w dymku) i liczby rzędów
w `test-live-bus-route.ts`; domyślny `busDirection: false`, migracja zapisu
v3 i zapis/wczyt `true` w `test-stop-visibility.ts`; liczba przełączników
w ustawieniach autobusu (5) i patch `{ busDirection: true }` po kliknięciu
w `test-sidebar-mobile.tsx`; strażnik wydajności markera w
`test-stop-canvas-layer.ts` dopuszcza już tylko animację marquee długiego
kierunku (wcześniej blanketowo odrzucał każde `animation:` i oblał CI).

## 0af. Kierunek w etykiecie autobusu cały widoczny, długie nazwy się przewijają (12/24)

**Objaw.** Trzeci rząd etykiety (kierunek) miał sztywne `max-width: 124px`
z przycięciem wielokropkiem, więc dłuższe nazwy przystanków końcowych nie
były widoczne w całości.

**Poprawka.**

- Kierunek ma wyraźnie mniejszą czcionkę niż reszta etykiety
  (`9px × skala tekstu` zamiast szerokości przycinanej do 124 px), dzięki
  czemu typowe nazwy mieszczą się w pigułce w całości.
- Dopiero bardzo długie kierunki (powyżej 25 znaków) przewijają się
  w poziomie: kontener `live-bus-row--marquee` (maks. 124 px, ukryte
  przepełnienie) pokazuje tor `live-bus-marquee-track` z dwóch kopii tekstu
  animowany liniowo o −50% bez szarpnięcia na pętli (7 s). Pełna nazwa
  zostaje w atrybucie `title` i w dymku markera; druga kopia jest ukryta
  przed czytnikami ekranu.
- Animacja pauzuje podczas ruchu mapy (jak reszta etykiet) i jest wyłączona
  przy `prefers-reduced-motion`.

**Testy.** Asercje markup marquee dla długiego kierunku, dwóch kopii tekstu,
małej czcionki kierunku oraz reguł CSS marquee (keyframes, −50%, start toru
od lewej) dopisane do `test-live-bus-route.ts` (`test:bus`); `typecheck`,
lint, `prettier` i build — zielone.

## 0ae. Osobne pola linii i brygady w etykiecie autobusu, rzędy wyśrodkowane (12/24)

**Objaw.** Gdy brygada należała do tej samej linii co autobus, etykieta
sklejała ją z numerem linii w jeden kod „15/01” (klasa `live-bus-primary`

- końcówka po ukośniku) — nie było rozdzielenia linii od brygady jak
  w schemacie „Linia | Brygada | Numer wozu”. Rzędy etykiety były też
  wyrównane do lewej.

**Poprawka.**

- `buildMarkerLabelHtml` zawsze stawia linię i pełną brygadę jako osobne
  pola rozdzielone „|” (`15 | 15/01 | #340`), bez względu na to, czy brygada
  należy do wyświetlanej linii. Usunięte scalanie w `live-bus-primary`
  i nieużywane już parsowanie pary brygady w markerze.
- Rzędy etykiety są wyśrodkowane względem siebie (`align-items: center`
  na kolumnie etykiety, `justify-content: center` na rzędach; pierwszy rząd
  ma nieco większy odstęp między polami).

**Testy.** Asercje osobnych pól linii/brygady, kolejności pól pierwszego
rzędu i centrowania w CSS dopisane do `test-live-bus-route.ts` (`test:bus`
zielony) oraz zaktualizowana stara asercja formatu brygady
w `test-user-view.tsx`; `typecheck` i lint — zielone.

## 0ad. Etykieta autobusu na mapie w trzech rzędach (12/24)

**Potrzeba.** Pigułka autobusu była jednolinijkowa (linia, brygada, numer
wozu, prędkość i opóźnienie w jednym ciągu), a kierunek jazdy był widoczny
tylko w dymku po najechaniu. Docelowy wygląd etykiety:

```
Linia | Brygada | Numer wozu
Prędkość | Opóźnienie
Kierunek
```

**Poprawka.**

- `buildBusMarker` składa etykietę z trzech rzędów: główny (linia, brygada,
  numer wozu), statusu (prędkość, opóźnienie — separator „|” tylko między
  nimi) i kierunku. Kierunek bierze najpierw rozkład (`destination`,
  w tym wariant „Plan: …”), a w braku — tablicę GPS; gdy nie jest znany,
  trzeci rząd nie istnieje. Zwraca też `labelRows` (2 albo 3).
- `MapView` ustawia wysokość ikony markera według liczby rzędów (40 px bez
  kierunku, 58 px z kierunkiem), a `templateKey` obejmuje kierunek, więc jego
  zmiana albo pojawienie się podmienia ikonę wraz z wysokością.
- CSS: `.live-bus-label` jest kolumną rzędów, długi kierunek przycina się
  wielokropkiem (pełna nazwa w `title` i w dymku).
- Bez zmian: przełączniki widoczności i ich domyślne wartości (brygada
  i prędkość domyślnie wyłączone, numer wozu włączony) — po ich włączeniu
  etykieta pokazuje dokładnie schemat powyżej. Zaktualizowane teksty pomocy
  w ustawieniach widoczności i w oknie „?”.

**Testy.** Asercje rzędów, kolejności pól, `labelRows`, odświeżania
`templateKey` przy zmianie kierunku i reguły CSS dopisane do
`test-live-bus-route.ts` (zestaw `test:bus`); `test:live-delay`,
`test:optimizations`, `typecheck`, lint i build — zielone.

## 0ac. Kursówki i brygady zawsze startują od dzisiejszej daty (12/24)

**Objaw.** Wybrana w panelu data (np. jutro przygotowywane dziś) zostawała
w adresie URL jako `?date=…`. Po odświeżeniu strony, przywróceniu sesji
przeglądarki albo następnego dnia panel otwierał się z tą starą datą zamiast
z dzisiejszą — przez co pokazywał brygady nie tego dnia.

**Poprawka.**

- `BrigadesPanel` przy każdym otwarciu startuje od dzisiejszego dnia
  rozkładowego (`getActiveDates()[1]`, granica 04:00) — niezależnie od daty
  w starym linku/zakładce i od daty kursu, z którego wraca się do listy.
  Wybrana w trakcie sesji data nadal działa strzałkami, przyciskami
  Wczoraj/Dziś/Jutro i kalendarzem, ale żyje tylko w stanie komponentu.
- Data nie jest już zapisywana w adresie URL (hash niesie tylko linię),
  ani w cookies/localStorage. Pierwszy zapis hasha przy otwarciu usuwa też
  ewentualne `?date=…` ze starego linku, a przycisk „Dziś” jest liczony
  ze współdzielonego zegara, więc nie starzeje się, gdy panel zostaje
  otwarty przez północną granicę dnia.
- Usunięty nieużywany już mechanizm daty powrotu: prop `initialDateId`
  (panel Kursówek, dialog i `MapPlanerApp` z polem `kursowkaReturnDateId`).
  Linki do brygad nadal otwierają właściwą linię i brygadę — tylko data
  początkowa jest zawsze dzisiejsza.

**Testy.** Nowy `test:brigades-date` (montaż panelu pokazuje dziś
i „Dziś” aktywne; źródła bez zapisu daty do URL/cookies/storage), podpięty
do `test:unit`.

## 0ab. Punktualność kursów liczbowo i procentowo w analityce (12/24)

**Potrzeba.** W module analityki brakowało odpowiedzi „ile kursów było
punktualnych, ile opóźnionych, a ile przyspieszonych” — zarówno liczbowo, jak
i procentowo. Dotychczasowy „Rozkład opóźnień” pokazywał tylko procenty
i pasma 4–9 / 10–14 / 15–24 / 25+ min, bez liczby kursów i bez progów powyżej
3, 5, 10, 15 i 20 minut.

**Poprawka.**

- `punctualityBreakdown()` w `analyticsHistoryStore.ts` liczy z ostatniego
  pomiaru każdego kursu: przyspieszenie powyżej 1 min (opóźnienie ≤ −2 min),
  punktualnie (−1…3 min), opóźnienie powyżej 3 min oraz kumulatywnie powyżej
  5, 10, 15 i 20 min. Te trzy pierwsze kategorie są rozłączne; progi powyżej
  5/10/15/20 min zawierają się w „powyżej 3 min”, co panel wyjaśnia wprost,
  żeby ich procentów nie sumować.
- Nowy komponent `PunctualityBreakdown` zastępuje sekcję „Rozkład opóźnień”:
  tabela „Kursy / Udział” przy każdym progu, pasek rozłącznych pasm
  (4–5, 6–10, 11–15, 16–20 i powyżej 20 min) oraz jawny mianownik procentów.
  Główna karta punktualności pokazuje dodatkowo liczby kursów przyspieszonych
  powyżej 1 min i opóźnionych powyżej 3 min.
- Mianownikiem procentów są wyłącznie kursy z pomiarem opóźnienia; kursy bez
  pomiaru (np. linia 30) są pomijane i nazwane liczbowo. Przy okazji
  `computeHistoryAnalytics` liczy `onTimePct`/`latePct`/`earlyPct` oraz średnie
  z `measuredTrips`, a nie ze wszystkich zapisów (jak już robiły statystyki
  według dnia i godziny) — wcześniej kursy bez pomiaru rozwalały sumę udziałów
  poniżej 100% i zaniżały średnie. Gdy żaden kurs nie ma pomiaru, tabela nie
  pokazuje zer, tylko komunikat o braku danych.

**Testy.** Nowy `test:analytics-punctuality` (granice progów co do minuty,
kumulatywność, mianownik tylko z kursów z pomiarem, render tabeli z parami
liczba+procent) podpięty do `test:unit`; `test:history-insights`, `typecheck`,
`lint` i `prettier` — zielone.

## 0aa. Test wdrożenia nie gaśnie na „element is inert” (12/21)

**Objaw.** Czerwony run na `main` po scaleniu #319: krok „Test analityki”
w `deploy-cloudflare.yml` — `verify-deployed-history.mjs` nie mógł kliknąć
zakładki „Historia (do 30 dni)” na desktopie; przycisk się trafiał, ale przez
30 s każde kliknięcie kończyło się „element is inert”.

**Przyczyna.** Klik w aktywną pozycję raila (`handleRailSelect`) **przełącza**
panel na zamknięty, a zamknięty aside dalej renderuje panel: dla Playwright
jest „widoczny” (inert ≠ niewidoczny), tylko wszystkie kliknięcia są
blokowane. Przy ponowieniu wejścia w panel skrypt odświeża stronę na
adresie `/analitycs` — `restore()` przywraca już otwarty panel, więc kolejny
klik w rail tylko go zamykał, `waitFor visible` przechodził, a dalej każdy
klik (zakładka Historia) dostawał „inert”. Wcześniejsze utwardzenia skryptu
obsługiwały pusty SPA-fallback, ale nie ten przełącznik.

**Poprawka** (`scripts/verify-deployed-history.mjs`):

- `analyticsSidebarOpened()` czyta `data-open` na `map-info-sidebar`;
- `ensureAnalyticsSidebarOpen()` otwiera panel z powrotem, gdy jest zamknięty
  (ponowny klik przy `data-open=false` trafia w gałąź otwierającą);
- `openDesktopAnalytics` nie klika raila, gdy panel już jest otwarty, i po
  otwarciu sprawdza `data-open`;
- klik zakładki „Historia” ma ponowienie: przy „inert” panel jest otwierany
  z powrotem i klik powtarzany.

Kontrakt doklejony w `test-analytics-navigation.ts`.

**Testy.** `node --check` skryptu, `test-analytics-navigation`, `typecheck`,
`lint`, `prettier` — zielone. Pełny przebieg na wdrożeniu potwierdzi dopiero
następny run workflowu (krok działa wyłącznie na `main` z sekretami).

## 0z. Edytor punktów geometrii nowych tras startuje w trybie „Przeciągnij" (12/21)

**Objaw.** Klik „Edytuj punkty geometrii (zakręty)" w Planerze nowych tras
otwierał edytor w trybie **„Ramka"** — przeciąganie punktu nie reagowało, a klik
w linię nie dodawał wierzchołka (hit-line jest aktywny tylko w trybie
„Przeciągnij"). W poprawianiu linii edytor startował od razu w trybie
„Przeciągnij", więc oba edytory zachowywały się inaczej.

**Poprawka.** `useNewRouteGeometryEditor.start()` ustawia teraz tryb `vertices`
— tak jak `LineRouteEditorPanel` (jego stan startowy to `vertices`). Tryb
„Ramka" pozostaje dostępny przyciskiem obok. Asercje trybu startowego
zaktualizowane w `test-new-route-editor` i `test-new-route-geometry-ui`.

**Testy.** `npm run test:new-routes` (40 testów vitest + łańcuch tsx),
`typecheck`, `lint`, `prettier` — zielone.

## 0y. Kursówki bez zamrażania interfejsu (12/21)

**Objaw.** „Przy odpaleniu strony od razu się ścina, bo musi załadować kursówki" —
mapa i dotyk zamierały na sekundy przy starcie i przy pierwszym otwarciu panelu
Kursówek.

**Problem.** Rozpakowanie CSV było już kooperatywne (a paczka w Web Workerze),
ale na wątku głównym zostawały trzy synchroniczne bloki:

1. `buildDutyIndex` — indeks brygad (`gtfs:index`) liczony w jednym nieprzerwanym
   kawałku; przy pełnym rozkładzie i wielu typach dnia to setki ms, i to **przy
   każdym** wejściu po zmianie obserwacji GPS (`observationsDirty` przebudowuje
   indeks od nowa);
2. `getTripLengthMap` — projekcja przystanków na kształty dla każdego kursu
   (`pointToSegmentMeters`, `findProjectionCandidates`, skany odległości):
   **491 ms ciągłej blokady** przy pierwszym otwarciu Kursówek (`loadBrigades`
   wzywa tę funkcję) — na telefonie kilka sekund;
3. `getTimetableStops` — pętla po przystankach plus druga pętla wyznaczająca
   kierunki dojazdu po wszystkich kursach (skany wstecz/przód): ~39 ms.

**Poprawka.**

- `buildDutyIndex` i `getTripLengthMap` są async i oddają sterowanie co ~8 ms —
  budżet **czasowy**, nie licznik wierszy, więc blok jest krótki niezależnie od
  wielkości paczki i liczby typów dnia; `getTripLengthMap` ma dodatkowo
  deduplikację równoległych wołań (`tripLengthInflight`), żeby dwa panele nie
  liczyły tego samego naraz;
- `getTimetableStops` (pętla przystanków i wektory dojazdu) też oddaje co ~8 ms;
- `getGtfsLines` jest memoizowane per tożsamość store + data — ponowne otwarcie
  panelu Kursówek jest natychmiastowe;
- po starcie, na bezczynności, obok `shapes.txt` docieplane są też długości
  kursów (`scheduleIdleShapes` → `getTripLengthMap`), więc pierwsze otwarcie
  Kursówek zwykle trafia w cache.

**Pomiar** (`npx tsx scripts/.bench-kursowki.ts` — scratch poza gitem,
syntetyczna paczka 1,1 MB: 2100 kursów, 63 tys. `stop_times`; najdłuższa przerwa
w tykaniu timera 1 ms = długość najdłuższej blokady wątku głównego):

| Faza                            | Przed             | Po                                                 |
| ------------------------------- | ----------------- | -------------------------------------------------- |
| `getTripLengthMap` (1. raz)     | 491 ms            | **59 ms** (w przeglądarce shapes.txt liczy Worker) |
| `getTimetableStops`             | 39 ms             | **16 ms**                                          |
| `buildDutyIndex` (`gtfs:index`) | 45–51 ms ciągłego | **≤ 8 ms na porcję**                               |
| `getGtfsLines` (2. otwarcie)    | 1–2 ms            | **0 ms (cache)**                                   |

**Testy.** `test:load`, `test:stops`, `test:duty-pdf`, `test:route-editor`,
`test:bus`, `test:render-loop`, `test:optimizations`, `test:gtfs-data`,
`test:gtfs-builder`, `test:schedule-diff`, `test:persistent-cache`,
`test:startup-prefetch` — zielone; `typecheck`, `lint`, `prettier` czyste.
`test:course` (`test-user-view`) nie przechodzi także na samym `main`
(brak `map-sidebar-toggle` — usterka niezwiązana z tą zmianą).

## 0x. Plan kursu pod właściwym identyfikatorem i czyszczenie okna (12/12)

**Objaw.** Panel pokazywał 6 przejazdów tego samego przystanku w 15 minut oraz
opóźnienia skaczące `-31…+50 min`, choć pojedynczy przebieg liczył się dobrze.

**Problem.** Plan kursu zapisywałem pod identyfikatorem złożonym z **poprzedniego**
startu kursu, a nie z bieżącego. W D1 lądowało `estimated:30:<woz>:NaN`, więc każdy
tick dostawał świeży plan liczony od bieżącej pozycji — numer „następnego przystanku”
przesuwał się razem z planem i ten sam przystanek wracał jako nowy przejazd.

**Poprawka.**

- identyfikator kursu i klucz planu liczą się z tego samego `startMs` — plan jest
  stały przez cały kurs;
- odtworzenie **czyści przeliczane okno** przed zapisem (jest deterministyczne:
  te same pozycje dają te same przejazdy), więc kursy widmo i wiersze policzone
  starym kodem znikają; poza oknem nic nie ruszamy;
- wykrywanie zawrócenia przeniesione tam, gdzie liczy się plan (wcześniej robiłem
  to w pętli próbek, więc nowy kurs dostawał **stary** plan).

**Drugi przebieg (po wdrożeniu, na produkcji).** W D1 zostały jeszcze wiersze
kursów, które **zaczęły się przed przeliczanym oknem** (start starszy niż 90 min,
czyli kurs dawno skończony). Ich plan jest nieaktualny — to one dawały `+58 min`.
Dlatego odtworzenie usuwa też wiersze z `trip_id` starszym niż `sinceMs`
(`CAST(substr(trip_id, -13) AS INTEGER) < sinceMs`). Nowe przeliczenie i tak
zaczyna kurs od początku okna, więc nic wartościowego nie ginie.

**Wersjonowanie.** Fallback dławi się na „ta sama najnowsza pozycja = nic do
roboty”, a przy martwym feedzie D1 się nie zmienia — więc po deployu poprawki
odtwarzanie **nie** ruszało i w bazie zostawały wiersze policzone błędnym kodem.
`FALLBACK_LOGIC_VERSION` unieważnia ten warunek przy każdej zmianie logiki:
nowy deploy = jedno przeliczenie okna na nowo.

**Pomiar** (48 prawdziwych pozycji wozu #24, ten sam przebieg co w 0w):

|       | Przejazdy | Ten sam przystanek ×N    | Opóźnienia |
| ----- | --------- | ------------------------ | ---------- |
| przed | 27        | 4 przystanki po 2–3 razy | −6…+6 min  |
| po    | 20        | 0                        | 1…6 min    |

## 0w. Opóźnienia na pętli: kurs kończy się po zawróceniu (12/12)

**Objaw.** Linia 30 zaczęła wreszcie zapisywać przejazdy, ale w panelu widniały
„opóźnienia” rzędu **+48 min**, `dwell` 3540 s i kursy jadące godzinę.

**Problem.** Linia 30 to pętla: wóz dojeżdża do Świebodzic, stoi tam 40 minut
i wraca. Plan szacowany jest **monotoniczny wzdłuż trasy**, więc po zawróceniu
detektor dalej „jechał” w tę samą stronę — plan uciekał do przodu, a każdy
przejazd po powrocie dostawał opóźnienie równe postojowi na pętli.

**Poprawka.** Kurs szacowany kończy się w dwóch nowych przypadkach:

- **zawrócenie** — najbliższy przystanek planu leży teraz wyraźnie _przed_ tym,
  do którego wóz ostatnio się zbliżał (w promieniu 100 m). Nowy kurs liczy się od
  bieżącej pozycji i dostaje własny `trip_id`, więc jego opóźnienia startują od zera;
- **nowy identyfikator zawiera wóz** (`estimated:<linia>:<woz>:<start>`) — dwa wozy
  tej samej linii ruszające w tej samej minucie w przeciwne strony dzieliły jeden
  plan, więc plan kierunku A trafiał do wozu jadącego w kierunku B (±30–50 min).

Dodatkowo postój dłuższy niż 15 min nie jest już „obsługą przystanku”
(`MAX_DWELL_MS`): to przerwa na pętli, więc moment przyjazdu jest nieznany,
a nie „wczoraj”.

**Pomiar** (`scripts/test-cloudflare-worker.ts`, 48 prawdziwych pozycji wozu #24):

| Wariant        | Przejazdy          | Opóźnienia                                 |
| -------------- | ------------------ | ------------------------------------------ |
| przed poprawką | 20                 | 1–6 min, po powrocie **+23 min** i rosnące |
| po poprawce    | 20 + kurs powrotny | 1–6 min na obu nogach, drugi kurs osobny   |

**Sprzątanie.** Odtworzenie usuwa z przeliczanego okna wiersze **starego**
formatu kursu (`estimated:<linia>:<start>` bez wozu) — tylko one powstały przy
dzielonym planie i tylko one niosą opóźnienia ±50 min. Wiersze poza oknem
zostają: to jedyny ślad jazdy, więc kasowanie ich byłoby utratą historii.

Test regresyjny dokłada nogę powrotną (ten sam przebieg w drugą stronę, 40 min
później) i pilnuje, że opóźnienia zostają w granicach ±15 min oraz że powstaje
**nowy** kurs. Weryfikacja wstecz: po wyłączeniu wykrywania zawrócenia test
czerwienieje (`+16…+23 min`), więc strażnik naprawdę pilnuje tej poprawki.

## 0v. Cron sam odtwarza historię, gdy feed milczy (12/12)

**Objaw.** Po wdrożeniu 0u linia 30 nadal nie miała ani jednego zdarzenia
przystankowego. Endpoint działał, ale wymagał ręcznego uruchomienia workflow
z kluczem — a źródło pozycji było martwe już piątą godzinę.

**Problem.** Cron kończył pracę komunikatem „pozycji 0, zapisanych kursów 0”.
Puste `positions` traktował jak brak danych, choć dowód jazdy (pozycje GPS)
leżał w D1. Historia zależała więc od tego, czy ktoś kliknie workflow.

**Poprawka.** `pollAndStore()` przy pustym feedzie woła `rebuildRecentStopVisits()`:

- zakres liczy z **danych**, nie z zegara: `MAX(observed_ms)` z D1 wyznacza
  koniec okna, więc odtwarzamy ostatnie 90 minut **zapisanego** ruchu, nawet gdy
  awaria trwa od rana (`nowMs - 90 min` trafiałby w pustkę);
- ten sam `storeStopVisits()`, co przy zapisie na żywo — identyczny wynik, ta sama
  idempotencja (`stop_visits` z kluczem głównym);
- dławik 5 minut plus pamięć ostatniej przetworzonej pozycji: dopóki D1 nie rośnie,
  martwy feed nie generuje pracy co minutę;
- `rebuildStopVisits()` przyjmuje `sinceMs`, żeby odtworzenie dotykało tylko
  świeżego okna, a nie całego dnia;
- błąd fallbacku jest łapany osobno — awaria odtworzenia nie może wywalić crona
  odpowiedzialnego za bieżący zapis.

**Test** (`scripts/test-cloudflare-worker.ts`): feed zwraca `{"positions":[]}`,
stub D1 ma 48 prawdziwych pozycji wozu #24 — cron zapisuje przejazdy bez klucza
i bez workflow; drugi tick bez nowych pozycji nie dubluje wierszy.

## 0u. Odtworzenie przejazdów z pozycji, które już są w D1 (12/12)

**Objaw.** Linia 30 nie miała w historii ani jednego zdarzenia przystankowego,
a po poprawce z 0t nadal nie mogła ich mieć „na żywo”, bo 11.12.2026 około
08:02 UTC **źródło pozycji padło** (`api.zbiorkom.live` → `{"positions":[]}`).
Wszystkie linie stanęły: `/api/history/health` pokazywał rosnący
`lastWriteAgeMs` (po 4 h: 14,5 mln ms), a cron nie miał czego czytać.

**Problem.** Poprawka detektora działa, ale historia zostaje pusta, dopóki feed
nie wróci — mimo że w D1 leżą tysiące pozycji GPS z całego dnia.

**Poprawka.** Endpoint `GET /api/history/rebuild?from=&to=&line=&commit=1`
przepuszcza **zapisane** pozycje przez ten sam `storeStopVisits()`, co cron,
więc wynik jest identyczny z zapisem na żywo:

- `commit` domyślnie `0` — endpoint tylko liczy („ile przejazdów by powstało”),
  zapis do D1 wyłącznie po jawnym `commit=1`;
- idempotentny: `stop_visits` ma klucz główny, więc powtórzenie nie dubluje wierszy;
- stan detektora (`vehicle_progress`) jest czyszczony per wóz, bo inaczej pierwszy
  wiersz „dziedziczy” kurs dnia dzisiejszego i powstaje fałszywy przejazd na styku;
- osobny sekret `HISTORY_REBUILD_KEY` (nie `PLANNER_WRITE_KEY`) — odtworzenie
  historii nie może dawać prawa do zapisu tras; porównanie o stałym czasie.

**Uruchomienie.** `.github/workflows/history-rebuild.yml` (`workflow_dispatch`):
podgląd zawsze, zapis tylko po wpisaniu `commit`. Klucz siedzi w sekretach
repozytorium, nie w rozmowie ani w kodzie.

**Pomiar** (`scripts/test-cloudflare-worker.ts`, fałszywa D1 ze stanem):
48 prawdziwych pozycji wozu #24 (11.12.2026, cały przejazd Mieszka I → Konopicka)
→ podgląd widzi `positions: 48`, `visits: 0`; po `commit=1` **5 przejazdów**;
drugie uruchomienie nie zwiększa liczby wierszy; zły klucz → 401, brak sekretu
→ 503, odwrócony zakres dat → błąd, inna linia → 0 pozycji.

**Czego to nie robi.** Nie zmyśla przejazdów z samych punktów: bez ruchu wozu
(nowy warunek `MIN_MOVE_M` dla kursów szacowanych) i bez rozkładu nie powstaje
zdarzenie. Odtworzenie nie nadpisuje istniejących wierszy — dokłada brakujące.

## 0t. Linia 30: opóźnienia na przystankach i cały przebieg kursu (12/12)

**Objaw.** Dla linii 30 historia nie miała ani jednego zdarzenia przystankowego,
więc karta kursu pokazywała plan bez opóźnień i bez pełnego przebiegu. Reszta linii
miała ich setki.

**Pomiar przed (produkcja, `/api/history/health`, 11–12.12.2026).**

| linia | pozycje GPS / 24 h | zdarzenia przystankowe | `missingStopEvents` |
| ----- | ------------------ | ---------------------- | ------------------- |
| 30    | 728                | **0**                  | **true**            |
| S3    | 136                | 0                      | true                |
| S4    | 189                | 0                      | true                |
| 2/8/A | setki              | 80–2700                | false               |

`rawJson` woza #24 (linia 30) — przyczyna źródłowa:

```json
{"vehicle":{"id":"24"},"routeName":"30","brigade":"01","timestamp":…,
 "delay":0,"headsign":null,"upcomingStops":[],"tripId":null,
 "_stopProximity":null,"_gtfsRtEvidence":null}
```

Cały potok opierał się na `upcomingStops[0].sequence` i `tripId`, więc dla linii 30
**każde** ogniwo zwracało `null`: `stopObservationCandidate`, `captureStopProximity`,
`storeStopVisits`. To nie był błąd SQL ani brak przystanków (linia 30 jest w bazie,
49 przystanków) — po prostu żaden wóz tej linii nie wchodził do zbieracza.

**Poprawki (cztery niezależne dziury, każda zamyka inną drogę do braku danych)**

1. **Zbieracz przyjmuje wóz bez kursu i bez `upcomingStops`**
   (`worker/stopPassages.ts`, `estimateLineSchedule()`). Kolejność przystanków
   wynika z rzutowania ich na kierunek jazdy, plan — z podziału czasu kursu
   proporcjonalnie do drogi. Pas trasy 700 m i odrzucenie przystanków „za” wozem
   odcinają przystanki drugiego kierunku (bez tego plan wciągał Wałbrzych jadąc
   do Świebodzic); przystanki bliżej niż 60 m od siebie to jeden postój
   („Wałbrzyska - szpital” i „Wałbrzyska - końcowy” stoją w tym samym miejscu).
   Kurs dostaje `tripId = estimated:<linia>:<start>` i jest tak oznaczony w D1.
2. **Plan kursu jest stały, nie liczony od bieżącej pozycji**
   (tabela `estimated_trip_plans` w `worker/schema.sql`). Pierwsza wersja liczyła
   plan przy każdym ticku od aktualnego miejsca wozu — numer „następnego
   przystanku” przesuwał się razem z wozem, więc `detectStopVisit()` nigdy nie
   zobaczył wzrostu kolejności i zapisał **zero** przejazdów. Plan liczymy raz na
   kurs i trzymamy w D1 (retencja 7 dni).
3. **Karta kursu dopasowuje kurs z rozkładu po linii, kierunku i godzinie**
   (`matchHistoricalScheduledStopsByLine()` w `src/lib/historyTripStops.ts`).
   Klucz wiersza w D1 to `30_<kierunek>_<slot>`, więc dopasowanie po `tripId`
   nie mogło zadziałać. Fallback: ta sama linia + dzień obsługi, pierwszy
   przystanek kursu w promieniu 600 m od pierwszej pozycji wozu, start w ±25 min,
   przy remisie — brak dopasowania (lepiej nie pokazać planu niż obcy).
   Dopiero gdy i to zawiedzie, zostaje dawny szacunek (`matchObservedTrip`).
4. **Odczyt GPS przy przystanku pokazuje opóźnienie**
   (`src/components/TripStopTimeline.tsx`). Wcześniej `<stop-gps-proximity>`
   wyświetlał tylko „GPS w pobliżu o 08:21 · ~12 m” — bez planu i bez różnicy.
   Teraz liczy `roundedGpsMinutes(observed − plan)` i pokazuje
   „Punktualnie / Opóźnienie 3 min”; bez planu zostaje sam odczyt (bez zmyślania).
   `matchStopProximity()` dostał drugi tryb: pozycja bez `tripId` (linia 30) jest
   przypisywana po wozie, dniu, linii i oknie planu ±30 min, a nie odrzucana.

**Pomiar po (testy, `npm run test:unit`, `npm run test:worker`).**
`scripts/test-line30-stop-passages.ts` odtwarza produkcję: przystanki linii 30,
wóz #24 z `upcomingStops: []` i `tripId: null`, stan wozów w D1. Wynik: przejazd
trafia do `stop_visits` z `trip_id = estimated:30:…`, `stop_name` z planu,
`scheduled_ms` ≠ NULL, a przy postoju `delay_min` = różnica planu i przyjazdu
(1 minuta postoju → 1, nie `NULL` i nie 0). `test-history-trip-stops.ts` dokłada:
kurs bez numeru dopasowany z rozkładu (3/3 przystanki), odrzucenie kierunku
przeciwnego, odległej godziny i innej linii. Reszta zestawu bez zmian — zielona.

**Czego to nie robi.** Plan kursów bez rozkładu jest **szacunkiem** (45 min na
przejazd, proporcjonalnie do drogi) i tak jest oznaczony (`tripId: estimated:…`,
`method` z detektora). Nie podstawia się pod rozkład w karcie kursu: tam pierwszeństwo
ma prawdziwy GTFS, a szacunek pojawia się tylko jako ostatnia deska ratunku.
Poprawka działa od pierwszego cyklu crona po wdrożeniu Workera; wpisy sprzed
wdrożenia zostają bez zdarzeń przystankowych.

## 0s. Numery 21+ to Mercedesy eCitaro fuel cell, nie Solarisy (12/11)

**Objaw.** Karta autobusu pokazywała „Solaris Urbino 12 Hydrogen” dla wozów
o numerach 21 i wyższych.

**Przyczyna.** Tabela floty w `src/lib/engine/fleetOperators.ts` obejmowała
całą pulę `01–45` modelem Solaris wodorowy, bo tak wyglądała pierwotna lista
zakupowa (01–20 dostarczone, 21–45 opcja). Potem plany się skonkretyzowały:
14 kolejnych wozów wodorowych to **Mercedes-Benz eCitaro fuel cell** (umowa
z Daimler Buses z 16.12.2025, dostawy od października 2026), a 1.12.2026 dwa
pierwsze — „Jan Matejko” i „Ignacy Paderewski” — wyjechały na linię 30.

**Poprawka**

- `[1, 20]` → „Solaris Urbino 12 Hydrogen” (20 wodorowych Solarisów z NFOŚiGW),
- `[21, 45]` → „Mercedes-Benz eCitaro Fuel Cell” (realnie flota kończy się na 34,
  górna granica zostaje na wypadek dalszych dostaw),
- etykieta „(wodorowy)” przy przewoźniku obejmuje teraz oba napędy wodorowe,
  a klasyfikacja MZUK rozpoznaje model także wtedy, gdy feed pisze samo
  „fuel cell” bez słowa „hydrogen”.

**Pomiar** (`scripts/test-vehicle-model.ts`):

| numer              | przed                      | po                                  |
| ------------------ | -------------------------- | ----------------------------------- |
| 07, 20             | Solaris Urbino 12 Hydrogen | Solaris Urbino 12 Hydrogen          |
| 21, 24, 30, 34, 45 | Solaris Urbino 12 Hydrogen | **Mercedes-Benz eCitaro Fuel Cell** |
| 46                 | `null`                     | `null` (bez zmian)                  |

Test przechodzi pętlę po 21–45 i nie pozwala wrócić żadnemu „Solarisowi”; mutacja
(stara tabela `01–45`) wywala test. Model z feedu nadal ma pierwszeństwo.

## 0r. Planer nowych tras: grupa „nieautoryzowane”, link i kod QR (12/11)

**Cel.** Planista rysuje trasę po przystankach, zapisuje ją, a chętny dostaje
link (albo kod QR), wchodzi i widzi komunikat **„NOWE TRASY, NIEAUTORYZOWANE”**,
wybiera trasę z listy i ogląda jej przebieg na mapie.

**Przebieg dla użytkownika**

1. Menu → „Nowe trasy (nieautoryzowane)” (widok `/nowe-trasy`, także na telefonie).
2. Planista: „Narysuj nową trasę”, wpisuje linię, włącza „Zaznacz przystanki na
   mapie” i klika przystanki w kolejności przejazdu. Punkt zawsze jest
   przystankiem z bazy, więc trasa ma nazwy i da się ją później rozpisać.
3. „Zapisz i utwórz link” → od razu widać trasę, gotowy link i kod QR („Pobierz QR”
   daje SVG do wydruku).
4. Każdy z linkiem (`/nowe-trasy/?slug=<kod>`) widzi tę samą trasę, ostrzeżenie
   o braku autoryzacji, listę przystanków i linię na mapie. Query string wskazuje
   istniejący plik statyczny, bo GitHub Pages nie obsługuje dynamicznych ścieżek;
   starsze linki `/nowe-trasy/<kod>` zachowują fallback.

**Decyzje, które mają znaczenie**

- **Status jest stałą serwera, nie polem żądania.** Klient może przysłać
  `status: "autoryzowana"` — do bazy i tak trafia `nieautoryzowana`. Inaczej
  „nowa trasa” mogłaby udawać zatwierdzony rozkład.
- **Zapis wymaga klucza planisty** (`PLANNER_WRITE_KEY`, sekret Workera).
  Bez sekretu API zwraca 503 (zapis wyłączony), z obcym kluczem 401.
  Przeglądarka nie wysyła nawet żądania, gdy klucza nie ma.
- **Podgląd jest publiczny, ale nieoznaczony jako oficjalny** — lista i link
  niosą status i grupę w każdym miejscu, gdzie pojawia się trasa.
- **Kod QR bez nowej zależności w bundle** — `src/lib/qrCode.ts` (wersje 1–10,
  poziom L, ~274 B). Link do trasy ma ~60 znaków, więc kod jest rzadki i czytelny.
- **Rysowanie po ulicach przez OSRM z bezpiecznym fallbackiem**: gdy OSRM nie
  odpowie, trasa jest rysowana odcinkami prostymi, a panel mówi o tym wprost.

**API (Cloudflare Worker + D1)**

`GET  /api/new-routes` — lista tras (publiczna).
`GET  /api/new-routes?slug=<kod>` — jedna trasa (publiczna; 404 gdy nie ma).
`POST /api/new-routes` — zapis/edycja, nagłówek `x-planner-key`.
`DELETE /api/new-routes?slug=<kod>` — usunięcie, nagłówek `x-planner-key`.

Odpowiedź zawsze niesie `status: "nieautoryzowana"`; tabela `new_routes`
tworzy się sama przy pierwszym żądaniu (jak pozostałe tabele historii).

**Uruchomienie wdrożenia.** `gh secret set PLANNER_WRITE_KEY` (dowolny długi
losowy ciąg). Workflow `deploy-cloudflare.yml` wgrywa go do Workera. Bez sekretu
wszystko poza zapisem działa — listy, linki i kody QR.

**Pomiar** (build `VITE_HISTORY_API_URL=self`, trasa Wałbrzych → Świebodzice):

| scenariusz                                       | wynik                                                                                   |
| ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| wejście z linku `/nowe-trasy/?slug=7K3M9QXB2T4A` | baner „NOWE TRASY, NIEAUTORYZOWANE”, trasa, link, kod QR                                |
| lista tras                                       | 1 karta, grupa „Nowe trasy (nieautoryzowane)”                                           |
| klik w trasę                                     | linia na mapie + 5 numerowanych przystanków, długość 11,1 km                            |
| rysowanie (planista) + zapis                     | 3 przystanki → `POST` z `x-planner-key`, status `nieautoryzowana`, link i QR po zapisie |
| ponowne kliknięcie tego samego przystanku        | punkt nie dubluje się                                                                   |
| zapis bez klucza                                 | 0 żądań do serwera (blokada w przeglądarce); API: 401                                   |
| brak sekretu w Workerze                          | 503, trasa nie powstaje                                                                 |

Testy: `test:new-routes` (API na fałszywej D1: klucz, status, edycja pod tym
samym linkiem, 400/401/404/503, link z QR po odświeżeniu) i `test:qr-code`
(bity formatu i wersji wg normy, odczyt zwrotny oraz odczyt niezależnym
dekoderem `jsqr`). Oba sprawdzone mutacją: powrót do statusu z żądania, brak
sprawdzenia klucza i zamiana osi informacji formatu powodują błąd testu.

## 0q. Linia 30: przejazdy są w D1, ale panel ich nie pokazywał (12/11)

**Objaw.** „Nadal nie ma zapisu z linii numer 30” — panel „Historia kursów”
pokazywał pusto, choć autobusy jeżdżą.

**Co pokazały dane produkcyjne (odczyt `GET /api/history/trips`).** Zapis
**działa**: w D1 są kursy linii 30, np. `2026-12-11|24|30_Konopnickej, końcowy_665541`
(05:02 → 05:10) i `2026-12-10|4|30_Konopnickej, końcowy_665533` (22:45 → 22:58),
a `/api/history/visits?line=30` ma przejazdy przez przystanki. Problem leżał
w tym, co panel z tych danych robi — w dwóch miejscach po cichu je gubił:

1. **Filtr „tylko rekordy z nazwami”** — `hasHistoryTripDetails()` odrzucał kurs,
   którego `destination`/`firstStop`/`lastStop` to „—”. Linia 30 nie ma rozkładu
   w paczce GTFS, więc gdy nie da się wyliczyć kierunku z pozycji, rekord ma
   same „—”. Taki kurs jest jednak zapisanym przejazdem (konkretny wóz, dzień,
   godzina) i musi zostać na liście.
2. **Brak informacji o nieudanym pobraniu** — `loadAllHistoryRecords()` zwraca
   tylko listę rekordów. Gdy wspólna historia z serwera nie odpowiada, panel
   widzi wyłącznie lokalne IndexedDB tej przeglądarki, czyli zwykle nic —
   i pokazuje „Brak kursów z danymi o trasie”, identycznie jak przy braku kursów.
   Ten stan odtworzyłem w przeglądarce (serwer 503): lista linii pusta, zero
   ostrzeżenia.

**Poprawki**

- `src/components/TripsHistoryPanel.tsx` — lista pokazuje rekord także wtedy, gdy
  trasa jest nieznana, ale znany jest pojazd (`hasHistoryTripDetails(r) ||
hasHistoryTripText(r.vehicleId)`); odsiewane zostają tylko puste próbki GPS.
- `src/components/TripsHistoryPanel.tsx` — panel czyta `loadHistoryWithStatus()`
  i przy `remoteAvailable === false` pokazuje ostrzeżenie („Widzisz tylko zapisy
  z tej przeglądarki…”) z przyciskiem „Spróbuj ponownie”; komunikat pustej listy
  mówi wprost, że serwer nie odpowiedział.
- `worker/index.ts` — `GET /api/history/trips` i `/hours` honorują `cursor`
  (kolejny `offset`) i zwracają `nextCursor`, kończąc zbiór dopiero stroną bez
  kursora. Frontend od zawsze wysyłał `offset`, więc to nie było przyczyną tego
  zgłoszenia, ale brak kursora łamał udokumentowany kontrakt paginacji.

**Pomiar** (build z `VITE_HISTORY_API_URL=self`, rekordy w kształcie produkcyjnym):

| scenariusz                                   | przed                       | po                                            |
| -------------------------------------------- | --------------------------- | --------------------------------------------- |
| kurs 30 z `destination` = „—”                | niewidoczny (0 kart)        | **1 karta**, pozycja „#24”                    |
| 2 kursy 30 (kierunek + bez kierunku), „Dziś” | 1 karta                     | **2 karty**                                   |
| kurs 30 z wczoraj                            | 1 karta                     | **1 karta** (05:30 → 05:46)                   |
| serwer historii 503                          | 0 kart, **bez ostrzeżenia** | 0 kart + **ostrzeżenie z „Spróbuj ponownie”** |

Testy: `test:history-ui` pilnuje nowego filtra i ostrzeżenia (mutacja: powrót do
starej reguły → test pada), `test:trip-direction` — że kurs bez kierunku zostaje
w historii, `test:worker` — że każda strona API niesie `nextCursor`, a ostatnia
`null` (mutacja: brak kursora → test pada).

## 0o. Szyna menu znów wyrównana do lewej (poprawka, 12/09)

**Objaw.** Na komputerze po rozwinięciu menu ikony i podpisy w szynie były
wyśrodkowane, a przy „A+” podpisy łamały się na 2–3 linie („Wyznacz dojazd” /
„(A → B)”), więc wiersze skakały z 36 px na 88 px i całość wyglądała na
rozsypaną.

**Przyczyna.** Reguła z 0m/0n (`button[class*="ctl-h-"]:not([class*="justify-"])`)
dodawała `justify-content: center` **wszystkim** kontrolkom bez własnej klasy
`justify-*`. Wiersz szyny ma tylko `items-center`, więc wpadał w tę regułę:
ikona odklejała się od lewej krawędzi (odsunięcie 0–72 px, losowo zależnie od
szerokości tekstu), a podpis dostawał węższą linię i się zawijał.

**Co zmienione.**

1. **Bez globalnego centrowania w poziomie** — w `src/app/globals.css` reguła
   ustawia już tylko `display: inline-flex` i `align-items: center`. W poziomie
   decyduje klasa kontrolki. Test `test:text-controls` pilnuje, że reguła
   **nie** zawiera `justify-content` (mutacja: dodanie tej linii → test pada).
2. **Podpis wiersza szyny w jednej linii** — `min-w-0 flex-1 truncate`:
   przy „A+” wiersz ma stałe 54 px zamiast 54/59/88 px, pełna treść zostaje
   w `title` i `aria-label` (nazwa dostępna bez zależności od uciętego tekstu).

**Pomiar** (1440×900, 10 wierszy szyny, przed → po):

| skala       | `justify-content`   | odsunięcie ikony   | wiersze > 1 linii      | wysokości         |
| ----------- | ------------------- | ------------------ | ---------------------- | ----------------- |
| Standardowy | `center` → `normal` | 0–72 px → **0 px** | 1 → **0**              | 36/39 → **36**    |
| Duży        | `center` → `normal` | 0–63 px → **0 px** | 2 → **0**              | 47/51 → **47**    |
| Bardzo duży | `center` → `normal` | 0–58 px → **0 px** | 4 (do 3 linii) → **0** | 54/59/88 → **54** |

Telefon (390×844, drawer) bez zmian: 5 przycisków, 0 przyciętych, 0 zawiniętych;
`test:a11y` i `test:dialog-focus` nadal zielone.

## 0n. Szybszy start i naprawiony rozmiar tekstu (optymalizacja, 12/09)

**Objaw.** Część tekstu w kartach (m.in. w oknie różnic rozkładu i w analityce)
nie reagowała na „A−” / „A+”, a pierwsze wejście pobierało ~255 kB gzip, z czego
sporo kodu, który przydaje się dopiero po kliknięciu.

**Przyczyna (rozmiar tekstu).** Klasy składamy przez `cn()` (`clsx` +
`tailwind-merge`), a `tailwind-merge` znał tylko domyślne klasy Tailwinda.
`text-*` jest przeciążone (rozmiar i kolor), więc dla naszych stopni
(`text-tiny`, `text-body`, `text-lg2`…) uznawał klasę za kolor i **usuwał** ją
przy zderzeniu z prawdziwym kolorem: `cn("text-lg2 text-mute")` → `"text-mute"`.
Tekst dziedziczył rozmiar z rodzica — 63 miejsca w 44 komponentach.

**Co zmienione.**

1. **`cn()` zna skalę** — `src/config/classMerge.ts` dopisuje stopnie do grupy
   `font-size`; grupy kolorów zostają domyślne (`bg-red-500`, `bg-[#123]`,
   `bg-surface/60` działają bez zmian). Test `test:utils-config` sprawdza każdy
   stopień skali obok każdego koloru, w obu kolejnościach.
2. **Bez `tailwind-merge`** — 94 kB kodu (8,6% wejściowego chunku) w zamian za
   jawną regułę „późniejsza klasa tej samej własności wygrywa”. Entry: 521 kB →
   374 kB (166,6 → 124,2 kB gzip).
3. **Karty nad mapą są leniwe** — `MapOverlays` (2,5 k linii, 113 kB) rozbite na
   `MapOverlaysLazy` + cienką warstwę `MapOverlays`; `MapControls` został eager,
   bo wisi na mapie zawsze. Ciężkie zależności tylko-kart (`delay`, `lineLegend`,
   postęp/forecast trasy…) idą do `cards-support`. 113 kB → 17 kB w starcie.
4. **Prefetch zależy od roli** (`lib/startupPrefetch.ts`) — pasażer nie pobiera
   sygnalizacji, zawracania ani migawki brygad: ~22 kB gzip mniej w tle.
5. **Higiena hooków** — mniej fałszywych przeładowań: katalog brygad zależy od
   zawartości tras (`routesKey`), `pendingBrigade` przez ref, `dates` bez
   `reload`, `journeys` w planerze podróży ze stabilną pustą tablicą,
   usunięta zbędna zależność `fleet` w porównaniach tras. Warnings ESLint:
   30 → 26. Usunięty nieużywany `UserLocationHud`.
6. **Mapa dojeżdża leniwie** — akcje mapy (centrowanie na przystanku, wyszukiwarka)
   czekają na zamontowanie mapy (`mapReady` + `runOnMap`) zamiast po cichu nic
   nie robić.

**Efekt (zmierzony na buildzie).** Zasoby blokujące pierwsze wejście:
**290 → 260 kB gzip (−10%)** — entry 166,2 → 124,2 kB, reszta (react, luxon,
ikony, `cards-support`, CSS) prawie bez zmian. Karty nad mapą dochodzą po
pierwszym kliknięciu, a pasażer nie pobiera w tle ~22 kB gzip migawek planisty,
więc łącznie pierwsza wizyta jest o ~52 kB gzip lżejsza. `npm test` zielony
(51 skryptów), w tym nowe: `test:utils-config`, `test:startup-prefetch`,
`test:lazy-overlays`.

## 0p. Dostępność: nazwa = widoczny tekst, kontrast, fokus w oknach (12/10)

**Jak znalezione.** Pomiar `axe-core` (WCAG 2.1 AA) na zbudowanej aplikacji —
6 paneli × {1600×1000 jasny, 1600×1000 ciemny, 390×844}. Trzy powtarzalne
naruszenia „serious”, wszystkie w kontrolkach, plus jedno, którego `axe` nie
sprawdza (fokus w oknach modalnych):

1. **`label-content-name-mismatch` (WCAG 2.5.3).** Przyciski „A−” / „A+” mają
   widoczny glif („A+”), a `aria-label` brzmiał „Powiększ rozmiar tekstu”.
   Sterowanie głosem („A plus”) nie trafiało w przycisk, a czytnik czytał nazwę,
   której na ekranie nie ma. To samo w „Odśwież przystanki w kadrze (N)” vs
   „Pobierz przystanki dla bieżącego widoku mapy”.
2. **`color-contrast`.** Liczniki `(N)` przy filtrach MZUK/ŚKA w ciemnym
   motywie: `text-mute` + `opacity-80` na `bg-raised` = **4,37:1** przy
   wymaganych 4,5:1 (tekst 10 px, więc marginesu nie ma).
3. **`target-size`.** Strzałki „Poprzedni/Następny dzień” w Brygadach miały
   **20 × 24 px** — `h-6 w-5`: wysokość rosła ze skalą, a szerokość została.
4. **Fokus w oknach modalnych** (poza zasięgiem `axe`): po otwarciu okna
   `document.activeElement` to `<body>`, więc do środka trzeba było dojść
   `Tab`-em; z ostatniej kontrolki fokus wychodził **w tło pod oknem**, mimo
   `aria-modal="true"`; po zamknięciu nie wracał na przycisk, który okno
   otworzył.

**Co zmienione.**

- `STEP_GLYPHS` + `textSizeStepLabel()` w `TextSizeControls.tsx`: nazwa dostępna
  to „Powiększ rozmiar tekstu, A+ (teraz: Duży)”. Jedno źródło dla szyny
  i paska telefonu, więc oba warianty nie mogą się rozjechać.
- „Odśwież przystanki w kadrze (N) — bieżący widok mapy” jako `aria-label` —
  widoczny tekst jest częścią nazwy.
- Liczniki operatorów: `opacity-80` → `text-ink-soft` (9,2:1 w ciemnym,
  7,65:1 w jasnym motywie); wygląd ten sam, kontrast z zapasem.
- Strzałki dni: `min-w-5` → `min-w-6`, czyli kwadrat 24 × 24 px (przy „A+”
  rośnie dalej razem z `ctl-h-6`).
- `src/lib/dialogFocus.ts` (nowy, bez Reacta): `focusableWithin()`,
  `trapTabKey()`, `initialFocusTarget()`. `useDialog` w `Modals.tsx` przenosi
  fokus do środka okna (pole formularza przed „Zamknij”), zawija `Tab`
  i `Shift+Tab`, zamyka `Escape`-em w fazie `capture` (przed skrótami mapy)
  i **przywraca** fokus na przycisk otwierający — a gdy ten zniknął w międzyczasie
  („Logowanie służbowe” siedzi w panelu, który przy otwieraniu okna się zamyka),
  na stały punkt zaczepienia: przełącznik panelu / „Otwórz menu”. Dzięki temu
  fokus nigdy nie spada na `<body>`, czyli na początek strony.

**Efekt (ten sam pomiar).** `axe` na 6 panelach × 3 konfiguracjach:
**9 → 0 naruszeń** (widok startowy i każdy panel, jasny i ciemny, desktop
i telefon). W przeglądarce: fokus po otwarciu okna logowania → `INPUT`
w środku okna, po 25×`Tab` i 5×`Shift+Tab` ani razu poza oknem, po `Escape`
okno zamknięte, a fokus na `BUTTON[Otwórz menu]` (wcześniej `<body>`).

**Strażnicy.** `test:a11y` (nowy) pilnuje nazw z widocznym tekstem, kontrastu
liczników, celów 24 px i nazw okien; `test:dialog-focus` (nowy, `jsdom`)
sprawdza zawijanie `Tab`, pierwszy fokus w polu i powrót fokusu na przycisk po
zamknięciu. Oba w `npm test`; sprawdzone przez cofnięcie każdej poprawki —
każde cofnięcie wywala test.

## 0o. Kontrolki rosną i maleją razem z „A−” / „A+” (12/09)

**Objaw.** „Nie wszystkie guziki są dopasowane do wielkości A+ / A− — w niektórych
guzikach zostaje ten sam height, mimo że litery są małe i przesunięte do dolnej
krawędzi, zamiast do środka.”

**Przyczyna (zmierzona w przeglądarce, 92 kontrolki × 5 stopni skali).** Skala
`--text-scale` zmieniała tylko `font-size`; wysokość została na sztywnych
`h-5…h-12` (20–48 px). Przy 1,5× `text-2sm` ma 18 px i `line-height` 27 px,
czyli **więcej niż 28-pikselowe pudełko** `h-7`:

- 39 kontrolek miało tekst wyższy niż pudełko — przeglądarka malowała linię od
  góry i obcinała dół,
- 34 kontrolki miały tekst osunięty w dół o 1,5–6,5 px (brak centrowania
  w pionie, a w plakietkach dodatkowo `leading-none`),
- kolumny tabel były w `px` (`grid-cols-[48px_36px_26px…]`), więc przy „A+”
  nagłówki nachodziły na siebie („FIRMAKURS”), a pole daty `w-[104px]` ucinało
  ostatnią cyfrę.

**Co zmienione.**

1. **`ctl-h-*` zamiast `h-*` na kontrolkach z tekstem** — nowa utilita
   w `globals.css`: `min-height: 28px × --text-scale` (dolny limit 16 px).
   Objęła 205 kontrolek w 27 plikach — dokładnie te, które mają własny rozmiar
   tekstu. `h-*` zostaje na kwadratowych przyciskach z ikoną, gdzie rozmiar ma
   pasować do ikony, nie do liter.
2. **Wyśrodkowanie w pionie** — jedna reguła w `@layer components` dla
   `button/a/summary/label[class*="ctl-h-"]`: `display: inline-flex;
align-items: center`, a `justify-content: center` tylko tam, gdzie kontrolka
   nie ma własnego `justify-*`. Dzięki temu `justify-between` w wierszach
   ustawień działa dalej, a `grid place-items-center` w kwadratach wygrywa
   (warstwa components jest przed utilities).
3. **Kolumny i szerokości w `em`** — `BrigadesPanel` (tabela brygad i kursów),
   `TripSummary` (porównanie pojazdów), `CustomGtfsBuilderDialog` (tabela
   przystanków), `TripPlannerPanel` (oś czasu), pole daty `w-[8.7em]`.
   Przy stopniu standardowym wymiary są identyczne jak wcześniej.
4. **Przyciski „A−” / „A+”** — `TextSizeGlyph` nie używa już `leading-none`
   - `items-baseline` (linia była niższa niż największy glif), a sam przycisk ma
     `ctl-h-*` + `min-w-*`, bo „A” przy 1,5× ma 19,5 px i nie mieściło się w 32 px.
5. **Ukryty bug w `cn()`** — `flex` (`display`) i `flex-1` (`flex: 1 1 0%`)
   wpadały do jednej grupy, więc `cn("flex min-w-0 flex-1 …")` **gubiło
   `display: flex`**. Na liście linii karta przestawała być flexboxem (chip
   numeru rozciągał się na całą szerokość, tytuł łamał się na dwie linie).
   `flex` dołączył do `border` w `PARTIAL_UTILITIES`.
6. **Druga tura, po pomiarze scalonego drzewa** — pomiar pokazał 14 przycisków,
   które przy zmianie skali **nie zmieniły wysokości ani o piksel**: miały
   `min-h-*` (stałe) zamiast `h-*`. Stąd:
   - `min-h-5…min-h-14` na kontrolkach z tekstem → `ctl-h-*` (53 podmiany
     w 11 plikach); strażnik pilnuje teraz **obu** wariantów,
   - `--value(integer)` → `--value(number)`: przy `integer` Tailwind generuje
     tylko klasy całkowite, więc `ctl-h-3.5` (plakietki, kropki statusu)
     **wypadało z arkusza** i nie skalowało się wcale,
   - `ctl-h-*` trafił do grupy `h` w `classMerge.ts` — bez tego
     `cn("ctl-h-10 …", "h-9")` w `<Button className="h-9">` zostawiał obie
     klasy i stałe 36 px wygrywało przy „A−”,
   - pudełka-pola (`div` z `focus-within` wokół `input`) i paski narzędzi
     dostały `ctl-h-*`, bo ich stała wysokość obcinała rosnący tekst:
     wyszukiwarki (Brygady, różnice rozkładu, audyt tras, edytor trasy, linie,
     przystanki krańcowe, prędkość), przełącznik dni, filtr firm MZUK/ŚKA,
     pole zapasu czasu, pola floty (`ctl-h-9` × 7), kafel „Dodaj” we flocie,
     HUD mapy i pasek nagłówka menu,
   - szerokości zależne od tekstu w `em`: `w-24` → `w-[6.5em]` (pole zapasu),
     `min-w-[40px]` → `min-w-[2.6em]` (kafel „Dodaj”).

**Efekt (ten sam pomiar, po zmianie).** Tekst ucięty przy „A+”:
**39 → 0**; tekst poza pionem: **34 → 0**. Wysokości przy „A+”: `ctl-h-7`
28 → 42 px, `ctl-h-9` 36 → 54 px. Przy „A−” pudełka maleją razem z literami
(28 → 25,2 px), a kwadraty z ikoną zostają w starym rozmiarze.

Po drugiej turze, na scalonym drzewie (6 paneli, 92 kontrolki × 5 stopni):

| pomiar                                         | przed        | po               |
| ---------------------------------------------- | ------------ | ---------------- |
| przyciski, które nie rosną z „A−” do „A+”      | 14 z 62      | **0 z 62**       |
| mediana wysokości kontrolki (A− → A+)          | 21,6 → 36 px | 21,6 → **54 px** |
| „A−” / „A+” w panelu bocznym przy 1,5×         | 36 px        | **54 px**        |
| przełącznik „Wg linii / Wg pojazdu” przy 1,5×  | 32 px        | **48 px**        |
| kontrolek pod strażnikiem `test:text-controls` | 205          | **245**          |

Jedyny pozostały ubytek to 1 px na przycisku „Odśwież przystanki w kadrze”
(`min-h-9.5` + `py-1.5` + `leading-tight`) przy dwóch największych stopniach —
świadomie zostawiony, bo alternatywą jest zmiana proporcji tego przycisku.

Nowy test `test:text-controls` (w `npm test`) wyłapuje powrót `h-*`
i `min-h-*` na tekście, brak `items-center` i utratę `flex` w `cn()`.

## 0m. „Brak brygady” mimo działającego dopasowania GPS (#415, 12/02)

**Objaw.** #415 na linii 12 pokazywał **brak brygady**, a chwilę niżej, w tej
samej karcie, „Brygada 12/02 · dopasowanie GPS i rozkładu (17 punktów przy
przystankach)”. W rozkładzie przystanku ten sam kurs o 21:38 ma „Kursówka 12/02
(ŚKA)”. Trzy sprzeczne komunikaty o jednym wozie.

**Przyczyna.** Dopasowanie z historii pozycji (`gpsDutyEstimate`) było liczone
i pokazywane, ale **nigdy nie stawało się przydziałem brygady** — `dutyCode`
zostawało puste, a karta czyta brygadę wyłącznie z `dutyCode`. Cztery niezależne
powody, dla których tego dnia #415 nie dostał nic:

1. `ensureDutyRosters()` jest wołane dopiero **po** `resolveFleetDuties()`
   w tym samym ticku, więc pierwsze przypisanie liczyło się na pustym rozkładzie
   i trafiało do memo (sygnatura nie zawiera stanu rozkładu, tylko jego numer
   wersji) — wóz nie był liczony ponownie, dopóki nie zmienił kursu.
2. #415 nie ma kursu GTFS-RT i nie ma `upcomingStops`, więc jedyne dowody to
   „mieści się w oknie” — a tego dnia okno 12/02 było **spóźnione o 21 min**
   (kurs 21:20–21:40 przy pozycji 21:41), czyli poza tolerancją 20 min
   dla dowodu czasowego.
3. Numer z wozu („02”) powtarzał się u #313 na tej samej linii, więc został
   odrzucony jako licznik — poprawnie, ale wtedy jedynym dowodem było okno.
4. Krok „zostaje jedna wolna brygada” z 0l **nie mógł zadziałać**: na linii 12
   czekały dwa wozy (#313 i #415), więc reguła zgodnie z założeniem odmawiała.
   Na linii 2 wolne były jeszcze 15-03, 20-01 i 2-07, więc #307 też odpadał.

**Poprawka.** Brygada z **przebiegu GPS** staje się przydziałem ze statusem
`inferred` i źródłem `history` („z przebiegu GPS i rozkładu (dobrana)”).
`promotedAssignments()` w `gpsDutyEstimates.ts` przyznaje ją tylko wtedy, gdy:

- wóz nie ma żadnej brygady (nie nadpisujemy dowodu z rozkładu ani brygady
  dobranej w 0j/0l — mocniejszy dowód wygrywa),
- kod nie jest potwierdzony z rozkładu u innego wozu,
- **dokładnie jeden** wóz wskazuje dany kod (dwóch = sprzeczność, nikt nic nie
  dostaje).

Kursówka pozostaje pusta, więc historia i statystyki nadal liczą wyłącznie
brygady potwierdzone; karta pokazuje kod z „~” i tonem ostrzegawczym.

**Testy.** `scripts/test-gps-duty-matching.ts`: przebieg wskazuje 12/02 →
`inferred` + `dutySource: "history"` + pusta kursówka; ten sam kod zajęty
potwierdzony u innego wozu → brak przypisania; dwa wozy z tym samym przebiegiem
→ brak przypisania; brygada dobrana z rozkładu nie jest nadpisywana.

## 0l. „Brak brygady” tam, gdzie została już tylko jedna wolna brygada

**Objaw.** #415 na linii 12 i #307 na linii 2 nadal pokazywały **brak brygady**,
choć na ich liniach nie było już czego zgadywać — użytkownik przypisałby je sam.

**Przyczyna.** Dopasowanie z #215 (0j) wymaga jednoznaczności **po obu
stronach**: dwóch wozy walczące o jedną brygadę albo jedna brygada o dwa wozy
to remis. Na linii 12 #322 miał już potwierdzone 12/01, ale #313 i #415 oba
pasowały do wolnego 12/02 — więc obu odmawiano. W źródle oba wozy podawały
zresztą numer „02”, czyli numer brygady nie jest unikalny i sam nie rozstrzyga.

**Poprawka.** Nowy krok **po** `inferBrigades`: `soleRemainingDuty()` dopisuje
brygadę tylko wtedy, gdy po odjęciu brygad już zajętych i wozów już obsadzonych
zostaje **dokładnie jeden** czekający wóz na linii i **dokładnie jedna** wolna
brygada, która tę linię obsługuje, ma zgodnego przewoźnika i jeździ o tej
godzinie (≤ 45 min od okna). Każdy inny nierozstrzygnięty wóz tej linii blokuje
przypisanie — wolna brygada mogłaby być jego. Wóz ze wspólnym kursem GTFS-RT
też nie dostaje brygady „na resztę”.

Wynik ma ten sam status `inferred`/`fallback` co w 0j („~” w karcie, pusta
kursówka, brak wpływu na historię i statystyki), tylko z opisem wprost mówiącym,
że to jedyna brygada linii, która została wolna.

**Testy.** `scripts/test-brigade-inference.ts`: samotny wóz + jedna wolna
brygada → przypisanie (z premią za zgodny numer z wozu), dwóch czekających
wozów → odmowa, dwie wolne brygady → odmowa, brygada po godzinach / innej linii
/ innego przewoźnika → odmowa, powtórzony numer nie daje premii.

## 0k. Test wdrożenia na telefonie: ponowienie zamiast jednego kliknięcia

**Objaw.** Dwa razy z rzędu (8.12.2026, po #213 i po #215) run na `main` był
czerwony z tego samego powodu: `locator.waitFor: Timeout 30000ms` na
`getByTestId("map-sidebar-toggle")` w ścieżce **mobilnej**. Rerun za każdym razem
przechodził, a `wrangler` deployował poprawnie — aplikacja była zdrowa.

**Przyczyna.** Ścieżka desktopowa od dawna ma `waitForAnalyticsPanel()`
(2 × 60 s, jedno przeładowanie, diagnostyka). Mobile wołał przycisk menu raz,
bez czekania i bez ponowienia. Po `deploy` pierwsze żądanie trafia w
SPA-fallback Workera, zanim nowa wersja jest gotowa — dokładnie ta sama pułapka,
tylko bez zabezpieczenia.

**Poprawka.** `openMobileMenu()`: czeka na przycisk, w razie potrzeby dwa razy
przeładowuje stronę, a po trzeciej porażce zgłasza adres, tytuł, kawałek treści
i obecność `#root` — zamiast samego timeoutu. Strażnik w
`test-analytics-navigation.ts` pilnuje, że goły
`mobile.getByTestId("map-sidebar-toggle").click()` nie wróci.

## 0j. Wóz bez brygady: dopasowanie po linii, operatorze i godzinie

**Objaw.** Na żywej mapie zostawał czasem wóz z napisem **brak brygady** — nie
miał kursu z GTFS-RT, a jego okno czasowe pasowało do kilku brygad naraz, więc
rozkład nie rozstrzygał. Wozy z jedną wolną brygadą na linii też dostawały
„brak brygady”, choć dało się je dopasować.

**Poprawka.** Nowy `src/lib/engine/brigadeInference.ts` to system prób i błędów
uruchamiany po tym, jak rozkład nie dał odpowiedzi. Trzy twarde warunki
zawężają kandydatów, zanim cokolwiek zostanie przypisane:

1. **linia** — brygada musi obsługiwać linię wozu (brygady jeżdżą wieloliniowo:
   `18/01` może jeździć na linii 11, jeśli tak mówi rozkład),
2. **operator** — MZUK nie dostaje brygady ŚKA i odwrotnie,
3. **godzina** — brygada musi mieć kurs albo najwyżej 45 min przerwy; brygada,
   której okno skończyło się rano, nie przejmie wozu wieczorem.

Reszta to testowanie par wóz × wolna brygada i przyznanie pary **tylko wtedy,
gdy jest jednoznaczna po obu stronach** (ten sam warunek, którego używa rozkład).
Dwóch wozów i jedna brygada → nikt nic nie dostaje. Jedna brygada o dwóch
równie dobrych dowodach → też nic. Numer z wozu rozstrzyga remis tylko wtedy,
gdy się dziś nie powtarza (powtórzony to licznik wozu, nie brygada).

**Status `inferred`, nie `confirmed`.** Dobrana brygada ma własny status
i źródło dowodu (`fallback`), w karcie autobusu jest oznaczona „~” i tonem
ostrzegawczym, a licznik pokazuje `Brygady: 7/9 wozów (+1 dobranych)`.
Kursówka pozostaje **pusta**, więc dopasowanie nie trafia do historii ani do
statystyk — te nadal liczą wyłącznie brygady potwierdzone z rozkładu.
Wszystkie ścieżki „potwierdzone” (`gtfsStore`, `shapeTripMatching`, prognozy,
postoje) sprawdzają `dutyStatus === "confirmed"`, więc nic nie zaczęło nagle
ufać dopasowaniu.

**Znalezione przy okazji:** filtr „brygada zajęta” porównywał kody w dwóch
zapisach (`5-01` z rozkładu vs `5/01` w UI), więc zajęta brygada mogła przejść
i zostać dopisana drugi raz. Teraz kody są normalizowane przed porównaniem.
Drugi błąd: dwa wozy ze **wspólnym kursem GTFS-RT** dostawały brygadę z tego
kursu — to sprzeczność, więc obu odmawiamy dopasowania (zostaje „brak brygady”).

**Testy.** `scripts/test-brigade-inference.ts` (w `test:unit`) pokrywa filtry
linii/operatora/godziny, jednoznaczność w obie strony, remisy, powtórzony numer,
zajęte kody w obu zapisach oraz to, że `resolveFleetDuties` oznacza wynik jako
`inferred` i nie wypełnia kursówki.

## 0i. „Brak danych” zamiast opóźnienia, choć jest GPS i rozkład

**Objaw.** W „Analityka → Na żywo” wozy #202 (11/01), #9 (15/02), #409 (A/04)
i #415 (12) miały w kolumnie „Opóźn.” napis **brak danych**, mimo że mapa
pokazywała ich pozycje GPS, a źródło podawało pełny rozkład kolejnych
przystanków.

**Przyczyna.** `hasUsableDelay()` traktuje `delay: 0` bez świeżego planu odjazdu
jako zaślepkę źródła — i słusznie, bo zero bywa domyślne. Tyle że te cztery wozy
nie mają żadnego pomiaru: stoją na przystanku **początkowym**, a ich następny
przystanek ma planowy odjazd za 7–14 minut. Panel wiedział więc wszystko, co
trzeba (pozycja, rozkład, następny przystanek), ale pokazywał brak danych.

**Poprawka.** Nowy `src/lib/displayDelay.ts` liczy opóźnienie z rozkładu
**następnego** przystanku i to on jest teraz ostatnim źródłem w `busDisplayDelay`:

- wóz przed odjazdem z pętli → „Jeszcze nie odjechał — plan za N min”,
  a marker na mapie dostaje kolor „czeka na odjazd”,
- plan następnego przystanku już minął → „Z rozkładu (przystanek): +N min
  (co najmniej)”, bo prawdziwej godziny przyjazdu nie znamy,
- brak rozkładu i brak pomiaru (#415, linia 12 bez kierunku i przystanków)
  → nadal uczciwe „brak danych”.

W tabeli panelu zamiast „brak danych” pojawia się `plan za 15 min`, a nagłówek
karty dopisuje, ile wozów ma wartość z rozkładu (`N z pomiarem, M z rozkładu`).

**Czego to nie zmienia.** Wartości z rozkładu **nie są pomiarem**: `delayKnown`
zostaje `false`, więc nie wchodzą do średnich, percentyli ani do historii.
`scripts/test-live-delay-from-schedule.ts` (w `test:unit`) pilnuje obu rzeczy
naraz — że wozy z rozkładem nie pokazują „brak danych” i że statystyki liczą
wyłącznie pomiar. Dane wejściowe w teście są skopiowane z żywego źródła
(2026-12-08, 19:37), więc strażnik odtwarza dokładnie ten zrzut ekranu.

## 0h. Historia stanęła na pięć godzin — jedno `NOT NULL` blokowało cały zapis

**Objaw.** 8 grudnia 2026 historia miała dziurę od ~08:23 do 14:44 czasu
warszawskiego: godziny 10, 11, 12 i 13 były puste **dla wszystkich linii i
wszystkich wozów**, mimo że źródło (`api.zbiorkom.live`) cały czas odpowiadało.
Po 17:47 zapis znów się zatrzymał. Dane z tych godzin są bezpowrotnie utracone —
nie było czego odtworzyć.

**Przyczyna.** W `worker/index.ts` pozycje GPS, obserwacje godzinowe, kursy i
czyszczenie retencji lądowały w **jednej** tablicy `batch` i w jednym
`db.batch()`. D1 wykonuje taką partię jako jedną transakcję, więc odrzucenie
jednego wiersza kasowało cały zapis. Odrzucanym wierszem był kurs bez pomiaru
opóźnienia (linia 30: `delay: 0`, brak `headsign` i rozkładu → `delay_min =
NULL`), a produkcyjna tabela `trip_observations` miała jeszcze
`first_/last_/max_delay_min INTEGER NOT NULL`. `CREATE TABLE IF NOT EXISTS`
nie zmienia istniejącej tabeli, a `worker/migrations/001-nullable-delay.sql`
nie jest uruchamiane przez deploy (`d1:migrate` czyta tylko `worker/schema.sql`).
Odtworzone na prawdziwym SQLite: po nieudanej partii w tabeli zostaje **0
wierszy**, także dla kursów z poprawnym pomiarem — dokładnie to widziała strona.

**Poprawka.**

1. `worker/migrations.ts` + `ensureNullableDelayColumns()` — schema naprawia się
   sama przy pierwszym użyciu bazy w izolacie: czyta DDL z `sqlite_master`,
   a gdy któraś kolumna opóźnienia ma `NOT NULL`, w jednej transakcji tworzy
   nową tabelę, kopiuje dane, podmienia nazwę i odtwarza indeksy. Po migracji
   warunek nie jest już spełniony, więc operacja jest idempotentna i nie kosztuje
   zapisów przy kolejnych uruchomieniach. Błąd migracji trafia do logów, ale nie
   zatrzymuje kolektora.
2. `flushBatches()` — pozycje GPS, obserwacje godzinowe, kursy i retencja (oraz
   przejazdy przystanków i stan wozów) to **osobne** partie, każda z własnym
   `try/catch` i komunikatem `console.error` z nazwą partii. Jeden zły wiersz
   nie zabiera już danych z pozostałych tabel.
3. `/api/history/health` zwraca `lastPositionMs` i `lastWriteAgeMs` — po samym
   `ok: true` nie było widać, że kolektor milczy.

**Testy.** `scripts/test-cloudflare-worker.ts`: rozpoznawanie starego DDL,
treść migracji, brak wspólnej `batch` z `batch.slice()`, `try/catch` per partia
oraz `lastWriteAgeMs` w health. Migracja została dodatkowo sprawdzona na
prawdziwym SQLite (dane zachowane, indeks odtworzony, kurs z `NULL` wchodzi,
drugi przebieg nic nie zmienia). Migracja z `worker/migrations/` zostaje jako
droga dla `npm run d1:migrate:nullable-delay`, ale nie jest już wymagana.

### 0g.1. Poprawka: zakładki muszą stać w miejscu (test na wdrożeniu)

Pierwsza wersja układu miała pasek „Na żywo / Historia” jako `sticky top-0`
z ujemnymi marginesami (`-mx-3`) w kontenerze przewijanym i w pionie, i w poziomie.
Wtedy pasek drżał o szerokość paska przewijania, a Playwright na wdrożeniu
zatrzymywał się na `element is not stable` przy kliknięciu „Historia (do 30 dni)”.

Poprawka: panel to kolumna (`flex flex-col`) — pasek zakładek jest stały
(`shrink-0`), a przewija się tylko treść w osobnym pojemniku
(`data-testid="analytics-scroll"`). Panel dostaje wysokość wprost od sidebara
(`flex min-h-0 flex-1 flex-col`), **bez** dodatkowej owijki w `MapInfoSidebar`:
ta owijka zmieniała drzewo DOM i po odświeżeniu `/analitycs` na telefonie panel
bywał niewidoczny (`waiting for getByTestId('analytics-panel') to be visible`).
Strażnik w `scripts/test-analytics-navigation.ts` pilnuje, że drgający wariant
(`sticky top-0 z-10 -mx-3`) i owa owijka nie wrócą.

Sam test na wdrożeniu dostał ponowienie: świeży adres `/analitycs` trafia w
SPA-fallback Workera, więc pierwsze wejście potrafi wyprzedzić gotowość nowej
wersji. `waitForAnalyticsPanel()` czeka, w razie potrzeby raz przeładowuje
stronę i dopiero potem otwiera widok jak użytkownik (menu → „Analityka”).
Gdy nadal nic, komunikat zawiera wysokości panelu i sidebara, `data-open`,
`data-view` oraz błędy konsoli — zamiast samego timeoutu.

## 0g. Analityka: czytelniejszy układ (mniej ramek i ścian tekstu)

**Objaw.** Zakładka „Analityka → Historia” była stosem kilkunastu podobnych kart:
sześć kafelków KPI, osobna karta punktualności z dwiema pod-kartami, filtry
(6 przycisków + suwak godzin + 3 selecty) zajmujące pierwszy ekran, a pod każdą
sekcją akapit wyjaśnień w 10 px. Na telefonie pierwsze dane pojawiały się dopiero
po przewinięciu kilku ekranów.

**Poprawka (bez zmiany danych i API)**

- `src/components/AnalyticsPanel.tsx`
  - przełącznik „Na żywo / Historia” jako kontrolka segmentowa (jedno tło, aktywna
    zakładka jako karta) zamiast dwóch zakładek z linią pod spodem;
  - filtry historii w jednej karcie **„Zakres i filtry”** z podsumowaniem stanu
    (`2026-12-02 – 2026-12-08 · cały dzień · linia 30`) — zakres dni i linia są
    widoczne od razu, a dokładne daty, suwak godzin i presety siedzą w zwijanym
    „Dokładne daty i godziny”; przycisk „Wyczyść” i „Historia kursów linii”
    przeniesione na górę karty;
  - KPI na żywo: sześć ramek → jedna karta (dwie najważniejsze liczby + cztery
    mierniki w jednym rzędzie), informacja o pokryciu pomiarami przy nagłówku;
  - punktualność historii: główna liczba, cztery mierniki i „najgorsza godzina /
    dzień” w jednej karcie (`data-testid="analytics-history-kpi"`);
  - rozkład opóźnień: legenda jako siatka „kolor — etykieta — %” zamiast ciągu
    sześciu zdań (segmenty z jednej funkcji `delaySegments()`, wspólne z paskiem);
  - „Dostępność danych” zwijana (szczegóły na żądanie), opis tabeli pojazdów
    skrócony do jednego zdania.
- `src/components/HistoryCharts.tsx` – krótsze opisy kart, „Jak czytać ten wykres”
  i „Legenda kolorów” w zwijanych szczegółach, legendy w dwóch kolumnach, opis
  karty historii w `text-mini` (11 px) zamiast `text-tiny` (10 px).
- Wszystkie istniejące `data-testid` i etykiety (`Wybierz linię`, `Od daty`,
  `Filtr autobusu w analityce`, `history-hour-range`, `analytics-tabs`,
  `analytics-panel`, `history-data-quality`) zostały — testy na wdrożeniu
  (`verify-deployed-history.mjs`) działają bez zmian.

## 0f. Dwa wybory autobusu w jednej zakładce

**Objaw.** W „Analityka → Historia” wybór autobusu był **dwa razy**: filtr „Autobus”
nad wykresami i osobny select „Pojazd” w karcie „Historia pojazdu”.

**Przyczyna.** Oba pola sterowały tym samym stanem (`selectedHistoryVehicle`), ale
każde wyglądało jak niezależny filtr — użytkownik nie wiedział, który jest ważny,
a lista w „Historii pojazdu” była uboższa (zawierała tylko autobusy mające kursy
w bieżącym filtrze).

**Poprawka**

- `src/components/AnalyticsPanel.tsx` – usunięty zduplikowany select; w miejscu
  filtrów krótka informacja, że autobus wybiera się w „Historii pojazdu” i że ten
  wybór zawęża też statystyki i wykresy.
- `src/components/VehicleHistory.tsx` – jedno miejsce wyboru, z pełną listą
  autobusów z historii (`vehicles` z analityki) i opisem zakresu działania.
- `scripts/test-analytics-navigation.ts` – strażnik: dokładnie jeden select
  „Filtr autobusu w analityce”, brak starego selecta w `AnalyticsPanel`.
- `scripts/verify-deployed-history.mjs` – test na wdrożeniu sprawdza, że wybór
  autobusu jest dokładnie jeden.

## 0e. Wybór trasy w analizie opóźnień

**Objaw.** „Opóźnienie według przystanków” pokazywało przystanki **wszystkich
kierunków i wariantów** linii w jednej liście, więc opóźnienia trasy w jedną
stronę mieszały się z powrotną, a kolejność była tylko orientacyjna.

**Poprawka**

- `src/lib/historyStopRoutes.ts` – `buildStopRouteChoices()` — każdy wariant GTFS
  jako osobna trasa, etykieta z kierunku (`7 → Podzamcze przez Piaskową Górę`),
  a warianty o tym samym kierunku dostają dopisek `(przez <przystanek>)`, żeby
  dało się je rozróżnić; plus `filterStopRouteVariants()` (zawężenie do wybranej
  trasy; `all` i nieznany klucz nie ukrywają przystanków).
- `src/components/StopHistoryPanel.tsx` – nad tabelą chipy „Wszystkie trasy”
  - „7 → Podzamcze przez Piaskową Górę” itd. (`data-testid="history-route-picker"`,
    `aria-pressed`), lista przystanków i `StopDelayList` liczone tylko z wybranej
    trasy, a opis mówi wprost, która trasa jest pokazana i ile ma kursów.
    Wybór linii resetuje trasę do „wszystkich”.
- `src/components/StopDelayList.tsx` – opcjonalny `subtitle` z opisem wybranej trasy.
- Testy: `scripts/test-history-stop-routes.ts` (każdy wariant osobną trasą,
  etykieta z kierunku GTFS, warianty tego samego kierunku rozróżnione dopiskiem,
  wybór trasy zawęża do jednego wariantu, „wszystkie” i nieznany klucz nie gubią
  przystanków), `scripts/test-history-ui.tsx` (chipy w źródle panelu).

## 0d. Zamknięcie panelu nie wracało do mapy

**Objaw.** Po wejściu w „Historię kursów” adres zmieniał się na `/historia`.
Zamknięcie panelu (krzyżyk, Escape, ikona na desce) chowało panel, ale adres
zostawał — więc `F5`, nowa karta czy przycisk „wstecz” zawsze wracały do historii
i nie było sposobu zostać na czystej mapie.

**Przyczyna.** Widok panelu jest częścią adresu (`src/lib/sidebarRoutes.ts`), a
efekt synchronizacji w `MapPlanerApp.tsx` reagował tylko na zmianę `view`.
`setOpen(false)` nie zmieniał widoku, więc nic nie czyściło ścieżki, a `restore()`
po odświeżeniu widział `/historia` i otwierał historię ponownie.

**Poprawka**

- `src/lib/sidebarRoutes.ts` – nowy `mapPath()` (adres mapy z zachowanym
  `search`, bez ścieżki widoku) i `sidebarLocation()`, czysta funkcja mówiąca,
  co zrobić z adresem po zmianie stanu panelu (`{ path, mode }`):
  zamknięcie panelu i powrót do widoku domowego podmieniają adres na mapę
  (`replace`), wejście w routowalny widok dodaje wpis (`push`, żeby działał
  „wstecz”), a widoki bez adresu (autobus, przystanek, kurs) zdejmują go z adresu.
  `sidebarUrl(…, "home")` czyści też `hash`.
- `src/components/MapPlanerApp.tsx` – subskrypcja reaguje na `open` **i** `view`
  i używa `sidebarLocation()`; widok bez uprawnień nadal nie trafia do adresu.
- Testy: `scripts/test-analytics-navigation.ts` (przypadki `sidebarLocation`),
  `scripts/test-sidebar-mobile.tsx` (krzyżyk panelu faktycznie woła `onClose`).

## 0c. Linia 30: kursy są, ale historia ich nie pokazywała

**Objaw.** Linia 30 (od 1.12.2026, w GTFS od 1.12) nie ma **ani jednego** kursu
w „Historii kursów”, choć autobusy wyjeżdżają z zajezdni tuż po 5:00.

**Przyczyna (potwierdzona na produkcji, nie z kodu).** Źródło pozycji dla linii 30
podaje `headsign: null` i `upcomingStops: []` — kierunku ani rozkładu kursu nie ma:

```json
{"vehicle":{"id":"22"},"routeName":"30","brigade":"02","timestamp":…,"delay":0,
 "headsign":null,"upcomingStops":[]}
```

Skutki (wszystkie trzy naraz):

1. `Worker` pomijał kursy bez „wiarygodnego” opóźnienia (`hasUsableDelay()`).
   Zero bez kierunku i bez najbliższego przystanku to zaślepka źródła, więc
   **żaden** przejazd linii 30 nie trafiał do `trip_observations`. Pozycje GPS
   linii 30 w D1 są (setki wierszy), kursów nie było ani jednego.
2. Rekord kursu miał `destination`, `firstStop` i `lastStop` = „—”. Panel
   „Historia kursów” filtruje `hasHistoryTripDetails()`, więc nawet zapisany kurs
   byłby odrzucony jako „brak szczegółów”.
3. Bez `headsign` klucz kursu spadał do `30_dest_<slot>`: zmiana slotu (30 min)
   tworzyła nowy wpis, a dwa wozy w tym samym slocie sklejały się w jeden.

**Poprawki**

- `worker/index.ts` – kurs zapisujemy także bez pomiaru opóźnienia: `delay_min = NULL`
  (kolumny `first_/last_/max_delay_min` są NULL-owalne w `worker/schema.sql`;
  migracja `worker/migrations/001-nullable-delay.sql`, `npm run d1:migrate:nullable-delay`).
  `NULL` znaczy „kurs jest, pomiaru nie ma” — nie udaje punktualności.
  `MAX()` na NULL-ach w upsercie jest zabezpieczony `COALESCE`, żeby brak pomiaru
  nie zerował wcześniej zmierzonego opóźnienia.
- `src/lib/core/tripDirection.ts` (nowy) – kierunek kursu z pozycji wozu: krańcówki
  to skrajne przystanki wzdłuż głównej osi trasy (PCA), a `destination`/`firstStop`
  to koniec, w stronę którego wóz jedzie. Pozycja poza trasą (>1,5 km od przystanków
  linii) nie daje kierunku — żadnej zgadywanki. Linia 30 ma dwa skupiska przystanków
  (Wałbrzych i Świebodzice), więc „dwa najdalsze od średniej” myliło się o ~1 km.
- `worker/stopPassages.ts` – `lineStops(line)` zwraca przystanki linii (z nazwami),
  w tym dopisane ze źródła przez `mergeFeedStops()`.
- `worker/index.ts` – klucz kursu używa wyliczonego kierunku (`30_<kierunek>_<slot>`),
  więc oba kierunki i dwa wozy nie sklejają się w jeden wpis.
- `src/lib/analyticsHistoryStore.ts` – ten sam klucz i ten sam kierunek w przeglądarce
  (historia zdalna scala się z lokalną po `id`), a kurs z nieznanym opóźnieniem nie
  jest już połykany przez `delayKnown === false`; zapisujemy `delay: null`.
- Statystyki (`src/lib/historyInsights.ts`, `computeHistoryAnalytics`): kurs bez
  pomiaru liczy się jako przejazd, ale nie wchodzi do średnich, punktualności ani
  wykresów opóźnień. Panel pokazuje „brak danych o opóźnieniu” zamiast „0 min”.
- Testy: `scripts/test-trip-direction.ts` (nowy, w `test:unit`) — kierunek na prawdziwej
  bazie przystanków linii 30, brak kierunku poza trasą, perony; `test-cloudflare-worker.ts`
  i `test-rt-evidence.ts` pilnują, że kurs bez pomiaru trafia do historii z `NULL`.

„Historia kursów” pokaże kursy linii 30 po wdrożeniu Workera — wpisy sprzed zmiany
nie istnieją (nie było ich w D1), więc historia zaczyna się od pierwszego kursu po deployu.

## 0a. Brygada z licznika wozu, nie z brygady (5/02 zamiast 5/01)

**Objaw.** 7.12.2026, ~21:47, wóz #10 na linii 5: karta pokazywała „Brygada 5/02”,
a powinna „5/01”.

**Przyczyna.** Pole `brigade` w źródle pozycji (`api.zbiorkom.live`) to **licznik
wozu**, nie numer brygady. Sprawdzone na żywej paczce (`Inspect live duty evidence`):
na linii 5 „02” podawały dwa wozy (#10 i #349), na linii 12 — dwa razy „02” i raz
„01”. Do tego w tym dniu 5/02 jeździ dla ŚKA, a #10 to MZUK (Solaris hydrogen),
więc numer wskazywał kursówkę innej firmy. Dopasowanie po samym czasie akceptowało
5/02 (okno 21:35–22:05 = czas kursu), a remis rozstrzygał bonus +45 pkt za „zgodny
numer” — prawdziwa brygada 5/01 przegrywała przez licznik.

**Poprawka (`src/lib/engine/brigadeVerification.ts`)**

- `repeatedSignals(buses)`: numer, który na tej samej linii nosi więcej niż jeden wóz,
  nie jest dowodem brygady — nie wskazuje brygady i nie blokuje jej innym wozom.
- `operatorCompatible(bus, duty)`: brygada innego przewoźnika niż wóz jest odrzucana
  (wcześniej tylko −12 pkt kary, czyli dała się przegonić bonusowi za numer).
- `STRONG_BONUS = 120`: mocny dowód (dokładny kurs albo zgodny, unikalny numer) bije
  słaby („mieści się w oknie czasowym”), więc licznik nie wygrywa z kursem.
- Gdy sędzia „po wozie” i „po brygadzie” się nie zgadzają, rozstrzyga jakość dowodu.
- Brak kursu i brak najbliższego przystanku → brak dowodu z okna (samo „jest teraz”
  nie pasuje do żadnej godziny).
- Karta mówi wprost: „Numer 02 z wozu powtarza się dziś na linii 5 (to licznik wozu,
  nie brygada)”, zamiast twierdzić, że numer wskazuje brygadę.
- `MEMORY_STORAGE_KEY` → `v3`: unieważnia zapamiętane brygady zapisane przez wersję,
  która myliła licznik z brygadą (inaczej zły przydział trzymałby się do 12 h).
- Test: `scripts/test-brigade-signal.ts` (w `test:unit`) — scenariusz ze zrzutu
  ekranu, dwa wozy z tym samym licznikiem, brygada innego przewoźnika, remis
  dwóch wozów na jednym kursie, unikalny numer.

## 0. Klik w autobus: model każdego wozu, brygada z kursu, komunikaty bez „szacunku"

**Klik w autobus — model.** Niektóre wozy nie miały modelu, bo feed go nie podawał.

- `src/lib/engine/fleetOperators.ts` – `inferVehicleModel(vehicleId, feedModel)`: model z feedu
  ma pierwszeństwo; bez niego numer taborowy z tabeli floty (01–20 Solaris Urbino 12 Hydrogen,
  21–34 Mercedes-Benz eCitaro Fuel Cell — patrz wpis 0s,
  301–352 Urbino 12 z wyjątkami 344–348 Conecto / 346 eCitaro / 350–351 Güleryüz Ecoline 12LF,
  401–406 Urbino 18, 407–416 O530G C2, 501–503 Urbino 8.9 LE — stan floty zweryfikowany na
  fototrans). Numery spoza listy (np. nieopublikowane eCitaro Fuel Cell) → `null`, etykieta
  ukryta zamiast zgadywanki. `gtfsRt.ts` przekazuje wywnioskowany model do karty.

**Brygada i kurs.** Każdy wóz obsługuje ten sam kurs ciągle, więc kursówka dopasowanego
kursu rozstrzyga brygadę także wtedy, gdy rozkład operatora nie rozstrzyga (albo jeszcze
się wczytuje).

- `gtfsStore.ts` – `getVehicleTripDuty(bus)`: kurs wozu + kursówka + start z rozkładu;
  odrzuca kursy spoza aktywnego serwisu w dniu kursu.
- `brigadeVerification.ts` – `assignTripFallbackDuties(vehicles)`: przypisuje brygadę
  z kursówki tylko wozom niewykrytym; kod zajęty przez inny wóz lub wskazany przez więcej
  niż jeden wóz pomijamy (remis = nie wiemy). Potwierdzenie z kursu nie ustawia `tripId`
  ani nie promuje szacunku GPS. `resolveFleetDutiesMemo` wywołuje fallback po rozkładzie.
- `brigadeVerification.ts` – pamięć wozu trzyma 12 h (była 36 h) i zapisuje dopasowania
  rozkładowe (nie tylko potwierdzone kursem); bramka `scorePair` wymaga trafienia
  w okno rozkładowe przy braku zgodności numeru.

**Komunikaty bez „szacowania" i „prognozowania".** Opis źródła i pomiaru zamiast
szacunku: wspólny `busDelayCaption` („GPS przy przystanku: …", „Następny przystanek: …",
„GTFS-RT: …") w karcie, znaczniku i wyszukiwarce; legenda przebiegu kursu opisuje
faktyczne źródła czasu; „przypuszczalny kurs z rozkładu" → „kurs z rozkładu";
„Brak prognozy GPS" → „Brak danych GPS"; oś czasu historii bez ~ i „szacowanej godziny".
Kolejność źródeł opóźnienia bez zmian.

## 0b. Baza przystanków odświeżana z GTFS jedną komendą

**Problem.** `src/data/walbrzych-official-stops.json` powstał 19.11.2026 i nikt go
nie odświeżał: linia 30 (od 1.12.2026) nie miała ani przystanków, ani wpisów
w `lines`. Wdrożenia pobierały paczkę tylko na czas builda, więc do repo trafiał
wyłącznie stan z dnia commita.

- `scripts/refresh-gtfs-data.ts` (`npm run db:refresh`) — przystanki z paczki:
  `lines` liczone z `stop_times` → `trips` → `routes` (nowa linia pojawia się
  sama), `stop_code` jako `symbol`, `id` i `zone` dziedziczone ze snapshotu
  (nawet po zmianie nazwy w GTFS), bo `stop_visits` w D1 wskazują przystanek po
  `id`. Flagi: `--zip`, `--dry-run`, `--stops-only`, `--check` (`db:check`, exit 1
  przy nieaktualnych danych), `--json`.
- Strażnicy: < 300 przystanków, brak `trips.txt`/`stop_times.txt` albo brak linii
  30 w paczce obejmującej grudzień → przerwanie **bez zapisu** (publiczny
  `GTFS.zip` nie ma linii 30).
- `.github/workflows/stops-refresh.yml` — codziennie 04:07 UTC pobiera pełną
  paczkę, przelicza plik, commituje na tę samą gałąź i po `main` odpala
  `deploy.yml`. Roster zostaje przy `duty-operators.yml` (jeden właściciel na
  plik), dlatego workflow używa `--stops-only`.
- `scripts/test-gtfs-data.ts` (w `test:unit`) — parser CSV, liczenie linii,
  zachowanie `id`/strefy, diff, strażnicy, obecność workflow w CI.

## 1. Brygady 30/01 i 30/02 „uciekły" od 1 grudnia

**Przyczyna.** Workflow `deploy.yml` wdrażał `GTFS/ST/GTFS.zip`. To wariant publiczny,
który **nie zawiera linii 30** (ani linii planistycznych S1–S4). Aplikacja (i API w
`src/app/api/transit/gtfs/route.ts`) używa `GTFS (full).zip`. Do tego przeglądarka trzymała
starą paczkę w IndexedDB do 12 h.

Sprawdzone na prawdziwym silniku (`loadBrigades`, 1.12.2026, linia 30):

| Paczka             | Wynik                                     |
| ------------------ | ----------------------------------------- |
| `GTFS.zip` (stara) | **0 brygad**                              |
| `GTFS (full).zip`  | **30‑01, 30‑02** (+ A‑01 jadąca linią 30) |

**Poprawki**

- `.github/workflows/deploy.yml` – pierwszy na liście jest `GTFS%20(full).zip`; zwykły
  `GTFS.zip` to tylko awaryjny zapas (z ostrzeżeniem). Build **pada**, jeśli feed obejmuje
  grudzień, a w paczce nie ma brygad `30/0x`.
- `src/lib/engine/gtfsStore.ts` – `DUTY_SCHEMA_VERSION` → `…-v3-full` (unieważnia stare cache).
- `src/lib/engine/brigadeVerification.ts` + `brigades.ts` – gdy rozkład operatora zna
  brygady, których nie ma w paczce, panel brygad pokazuje komunikat (`notice`) zamiast
  cichego braku. Brak fałszywych alarmów dla dni roboczych, sobót, niedziel handlowych i świąt.

## 2. Przerywane linie przy pokazywaniu danych kursów

**Przyczyny**

1. `shapeRepair.ts` oznaczał jako „lukę" odcinek ≥ 120 m dłuższy 3× od sąsiadów:
   **2955 luk w 483 z 513 kształtów** (56% < 250 m), przy medianie odcinka 18 m.
   Budżet zapytań OSRM się wyczerpywał, a pozostałe luki zostawały **otwarte**.
   Pomiar OSRM: ok. 90% takich odcinków to zwykła prosta droga (stosunek 1.00).
2. `MapView.tsx` rysował całą brygadę zawsze linią przerywaną `9 6` (też przybliżony kurs).
3. Obwódka każdego wariantu przecinała kolorową linię poprzedniego (wspólne ulice).
4. Oś przystanków w karcie kursu składała się z osobnych kresek 1 px.

**Poprawki**

- `shapeRepair.ts` – tylko odcinki ≥ 250 m są kandydatami do naprawy; wynik to **zawsze
  jedna ciągła linia** (nieuzupełniona luka = cięciwa), limit czasu 6 s na kształt.
- `gtfsStore.ts` / `journeyPlanner.ts` – większy limit zapytań, ciągła geometria.
- `MapView.tsx` – linia ciągła (bez `dashArray`), najpierw wszystkie obwódki, potem kolory,
  zaokrąglone końce; przybliżony kurs (sam łańcuch przystanków) jest tylko jaśniejszy.
- `CoursePreviewCard.tsx` – ciągła oś trasy 2 px w kolorze linii.

Test (`scripts/check-course.ts`, 210 kształtów, OSRM niedostępny = najgorszy przypadek):
kursy z przerwami **172 → 0**.

## Dziennik ulubionego autobusu: okresy linii

**Pomysł.** Historia mówiła tylko „kiedy widziany i na jakiej linii”, więc nie
było z niej widać najważniejszego: **czy i o której wóz zmienił linię**.
Teraz panel ulubionych pokazuje to jednym zdaniem:

- jedna linia → `Linia 5 · 05:30–16:00`,
- zmiana linii → `Linia 5 od 05:30 do 16:00, potem linia 18 od 16:00`,
- kilka dni → `2 dni · linia 5, 18` (dni nie są sklejane w jeden przedział).

**Jak to liczymy**

- `sightingLinePeriods()` (`src/lib/favorites.ts`) skleja kolejne wpisy w
  nieprzerwane okresy jednej linii. Jeden dzień = jedna oś czasu, więc zmiana
  linii po północy startuje nowy okres.
- Koniec okresu rozciągamy do następnego zapisu: `recordFavoriteBusSightings`
  wpisuje kontakt co `SIGHTING_MIN_GAP_MS`, więc ostatnie minuty jazdy linią 5
  nie mogą zostać obcięte do „15:55” (zamiast 16:00).
- Ostatni okres nie ma godziny końca — wóz nadal na niej jedzie.
- `describeLinePeriods()` / `hasLineChanges()` dają gotowe zdanie do panelu.

**Dokładność godzin**

- `SIGHTING_MIN_GAP_MS` 60 s → **5 min**, `MAX_SIGHTINGS` 24 → **320** (ok. 6 dni
  po 8 h albo 2 dni po 24 h w localStorage),
- `recordFavoriteBusSightings` przyjmuje stałą w sesji fazę próbkowania
  (`sightingPhaseRef`), więc zapisy nie „przyklejają się” do pełnych 5 minut
  i godzina zmiany linii jest dokładna, a historia nie zapisuje pozycji co 10 s.
- `warsawDayKey()` i `warsawMinutesToMs()` (`src/lib/core/time.ts`) liczą dzień
  i godziny w `Europe/Warsaw` (zmiana CET/CEST nie przesuwa opisu).

Test regresyjny: `scripts/test-user-view.tsx` (okresy 5 → 18, brak komunikatu
przy jednej linii, pojedynczy kontakt, dzień letni, wiele dni, SSR panelu).

## Spójne panele i guziki (jedna skala warstw)

**Przyczyna.** Każdy panel nad mapą miał własną, ręcznie wpisaną warstwę:
560 (podgląd kursu), 620 (karta autobusu na telefonie), 640 (szuflada planera),
650/660 (panel boczny i pasek ikon), 679-720 (warstwy Leafleta), 1150 (menu
kontekstowe), 3000 (okna), 4000 (toast). Dwie liczby potrafiły wypaść blisko
siebie, a o kolejności decydowała kolejność w DOM — stąd szuflada planera
zasłaniająca panel boczny i dolne akcje planera na telefonie. Obok tego stały
cztery warianty promienia (`rounded-md/lg/xl/[9px]`), cztery wysokości
przycisków (24/26/28/32 px) i dwa różne paski powiadomień.

**Poprawki**

- `src/config/ui.ts` — jedno źródło prawdy: `LAYERS` (mapHud 500, mapPanel 560,
  mapEdgeTab 600, mobileCard 620, mobileSheet 640, sidebar 650, sidebarRail 660,
  mapSelection 700, mapSelectionBar 710, mapProgress 800, developerHud 900,
  contextMenu 1150, modal 3000, toast 4000) oraz wspólne powłoki
  (`MAP_PANEL_SURFACE`, `MAP_PANEL_HEADER`, `MAP_HUD_SURFACE`,
  `MAP_POPOVER_SURFACE`, `MOBILE_SHEET_SURFACE`, `SAFE_AREA_BOTTOM`).
  W JSX nie ma już ani jednej klasy `z-[...]` — warstwy ustawia `layerStyle()`.
- `MapView.tsx` — wszystkie panele Leafleta w jednej tabeli `MAP_PANES`
  (z-index + `passive` dla warstw czysto wizualnych), więc nie da się już
  położyć klikalnej warstwy pod inną.
- `UI.tsx` — `CONTROL_RADIUS` (10 px), `CONTROL_FOCUS`, `PANEL_ICON_BUTTON`,
  `PANEL_TITLE`, `PANEL_EYEBROW`; `IconButton`, `Button` i `CollapseToggle`
  korzystają z tych samych stałych.
- Panele nad mapą (karta autobusu, karta przystanku, HUD nawigacji, porównywarka,
  podgląd kursu, szuflada planera) używają wspólnej powłoki i wspólnego
  nagłówka; przyciski-ikonki w nagłówkach mają jeden wariant (28 px).
- Telefon: karta autobusu i szuflada planera kończą się nad paskiem gestów
  (`env(safe-area-inset-bottom)` z bezpiecznym `bottom-2`), a serce ulubionych
  ustępuje dolnej karcie autobusu, zamiast wchodzić na jej przycisk zamknięcia.
- Powiadomienia: jedna implementacja (`Toast.tsx`, re-eksport z `Modals.tsx`),
  jedna warstwa, zawijanie długiego tekstu i odstęp od dolnej krawędzi.
- Akcje główne w panelach planera i karcie autobusu mają tę samą wysokość
  (32 px) i promień (10 px); przyciski mają widoczny focus także na klawiaturze.

Test regresyjny (`scripts/test-user-view.tsx`, sekcja 8) pilnuje, że warstwy
rosną bez remisów i z zapasem min. 10, że szuflada planera leży pod panelem
bocznym, że w JSX nie wraca `z-[...]`, że panele używają wspólnej powłoki i że
nie wraca druga kopia powiadomienia.

## Dla tej wersji (Vite)

Ta kopia działa jako statyczna strona (`dist/index.html`), bez Next.js/PostgreSQL:
`index.html` ustawia tryb statyczny, a `src/embeddedGtfs.ts` podmienia pobieranie
`data/walbrzych-gtfs.zip` na paczkę „full" wbudowaną w bundle.

Narzędzia diagnostyczne: `npx tsx scripts/check-brigades.ts <zip> 20261201 30`
oraz `npx tsx scripts/check-course.ts <zip> [online]`.

## Widoczność przystanków

- Przystanki z rozkładu są wyświetlane bez czekania na opcjonalne dane o wiatach
  z OpenStreetMap; błąd lub limit czasu tego źródła nie usuwa znaczników.
- Podczas ładowania GTFS i w przypadku jego niedostępności mapa pokazuje lokalną
  migawkę przystanków. Jest ona oznaczona jako potencjalnie nieaktualna; po
  wczytaniu GTFS zostaje zastąpiona aktualnymi danymi.
- Znaczniki są większe, kontrastowe i dostępne z klawiatury. Odświeżenie bieżącego
  widoku nie usuwa przystanków z pozostałego obszaru. Zapisany tryb „przy trasie”
  pokazuje wszystkie przystanki, dopóki trasa nie została wyznaczona.
- Paczka GTFS w `src/assets/` jest dostarczana przez workflow wdrożenia; lokalny
  build działa również bez niej, korzystając z dostępnych źródeł zapasowych.

## Wybór przystanku i rozkład

- Automatyczny pierwszy odczyt GPS nie przenosi już mapy poza sieć przystanków
  Wałbrzycha. Przycisk lokalizacji nadal pozwala świadomie wycentrować mapę na
  użytkowniku; ręczne przesunięcie lub wybranie przystanku zatrzymuje śledzenie.
- Przycisk **Przystanki** pozwala wyszukać nazwę lub linię, wybrać stanowisko
  i wrócić do niego na mapie. Gdy warstwa jest ukryta, można ją przywrócić.
- Rozkład statyczny jest pokazywany bez oczekiwania na GPS, który uzupełnia go
  później. Jeśli GTFS jest niedostępny, zbyt długo się ładuje lub nie obejmuje
  wybranej daty, aplikacja próbuje pobrać oznaczony rozkład awaryjny z
  zbiorkom.live. Ten rozkład nie obsługuje podglądu przebiegu kursu. Gdy GTFS
  nie obejmuje całego dnia, a źródło awaryjne jest niedostępne, znane kursy po
  północy z poprzedniego dnia obsługi są oznaczane jako niepełny rozkład.
- Dopasowanie stanowiska między źródłami wymaga zgodnej nazwy i położenia;
  niejednoznaczne dopasowanie nie pokazuje rozkładu sąsiedniego przystanku.
  Zmiana przystanku lub daty unieważnia wcześniejsze odpowiedzi.
- Karta przystanku ma dostępne przyciski również na wąskim ekranie, a w razie
  braku danych pokazuje komunikat zamiast pozornie pustego rozkładu.

Testy: `npm run test:stops` oraz `npm run test:stops:e2e` (dla testu przeglądarkowego
potrzebny jest Chromium, np. `npx playwright-core install chromium`, lub ścieżka
w zmiennej `CHROMIUM_PATH`). `npm run test:stops:build` sprawdza również osadzoną
paczkę w produkcyjnym, jednoplikowym buildzie pod ścieżką `/Mapa2/`. Testy
przeglądarkowe używają syntetycznej paczki GTFS oraz zapisanych odpowiedzi API,
a nie weryfikują bieżącej dostępności API ani CORS.

Mając prawdziwą paczkę, można dodatkowo uruchomić
`REAL_GTFS_ZIP=src/assets/walbrzych-gtfs.zip npm run test:stops:real`. Test sprawdza
widoczny i klikalny przystanek oraz godzinę odjazdu względem plików CSV paczki na
ekranie komputera i telefonu. Paczka musi obejmować bieżący dzień.

## Oficjalna legenda wariantów linii (jedno źródło prawdy)

Dotąd litery przy godzinach były **zgadywane** z pierwszej litery nazwy kierunku
(`11:25g → Głuszyca`), więc te same kursy miały różne oznaczenia w różnych
miejscach. Teraz litery pochodzą z jednej tabeli: `src/lib/lineLegend.ts`.

| Linia | Legenda                                                                                                                                                                                                                                                                                                               |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2     | b – kurs przedłużony do Starego Leśieńca (przez Kuźnice lub bez) · k – kurs przedłużony do Boguszowa-Gorc - Kuźnic · d – kurs przedłużony do Boguszowa-Gorc - Dzikowca przez Kuźnice · p – kurs tylko do Placu Grunwaldzkiego · v – kurs przez Galerię Victoria                                                       |
| 5     | \* – do Głuszycy Górnej przez Jedlinę-Zdrój · ^ – przez Jedlinę-Zdrój (Uzdrowisko) · e – do Głuszycy przez Jedlinę-Zdrój · u – do Jedliny-Zdroju /Uzdrowisko/ · k – do ul. Kolejowej w Szczawnie-Zdroju                                                                                                               |
| 8     | a – kurs przez Al. Podwale · l – kurs przedłużony do Lubiechowa · z – kurs przedłużony do Zamku Książ przez Lubiechów · d – kurs do Dworca Miasto · g – kurs przedłużony przez Stare Bogaczowice do Gostkowa · s – kurs przedłużony do Strugi · y – kurs przedłużony do Gostkowa przez Chwaliszów i Stare Bogaczowice |
| 9     | \* – przesiadka na Uczniowska-US linią 18 · a – kurs przedłużony do przystanku Podwale - Forteczna · d – kurs do Dworca Szczawienko · s – kurs przez ul. Sokołowskiego /szpital/ · c – kurs przedłużony do ul. Jachimowicza · j – kurs przedłużony do ul. Jachimowicza (Faurecia)                                     |
| 12    | a – kurs przedłużony do Andrzejówki · d – kurs do Dworca Głównego PKP · p – kurs tylko do Śródmieścia                                                                                                                                                                                                                 |
| 15    | p – kurs tylko do Placu Grunwaldzkiego · t – kurs przez ul. Batorego · a – kurs przedłużony przez Sokołowsko, Mieroszów do Golińska · b – kurs przez ul. Beethovena · m – kurs przedłużony przez Sokołowsko do Mieroszowa · z – kurs do ul. Beethovena (MZUK)                                                         |
| 18    | q – do ul. Ratuszowej /Aqua Zdroju/ · j – do ul. Uczniowskiej i ul. Jachimowicza · m – (Mando) · r – (Ronal) · t – (Toyota) · u – (Urząd Skarbowy)                                                                                                                                                                    |
| 19    | \* – przesiadka na Uczniowska-US linią 18 · a – kurs przedłużony do przystanku Podwale - Forteczna · d – kurs do Dworca Szczawienko · s – kurs przez ul. Sokołowskiego /szpital/ · c – kurs przedłużony do ul. Jachimowicza · j – kurs przedłużony do ul. Jachimowicza (Faurecia)                                     |
| A     | a – przez Auchan · s – przez ul. Sokołowskiego - Szpital                                                                                                                                                                                                                                                              |
| C     | a – przez Auchan · v – przez Galerię Victoria                                                                                                                                                                                                                                                                         |
| EX    | v – przez Galerię Victoria                                                                                                                                                                                                                                                                                            |

**Jak rozpoznawany jest wariant.** Po kierunku kursu (`trip_headsign` / ostatni
przystanek) _oraz_ po przystankach na trasie — warianty „przez …” (Galeria
Victoria, Al. Podwale, Auchan, Szpital, Batorego, Beethovena, Chwaliszów,
Uzdrowisko) nie da się odróżnić samą nazwą celu. Kurs bez litery jest kursem
podstawowym. Rozkład awaryjny zbiorkom.live nie podaje pełnej trasy, więc
rozpoznaje tylko warianty wynikające z kierunku — nie dopisuje liter „na
wyczucie”. Linie spoza tabeli zachowują dotychczasowy podział (kierunek główny

- odchylenia) i nie dostają wymyślonych liter.

Gdzie to działa:

- **rozkład na przystanku** – litery przy godzinach i legenda pod linią pokazują
  oficjalny opis wariantu (np. `b → kurs przedłużony do Boguszowa-Gorc`),
  szczegóły odjazdu podają dodatkowo kierunek,
- **podgląd kursu** – plakietka `2b` i opis wariantu,
- **wydruk kursówki (PDF)** – kolumna _Linia_ pokazuje numer z literą (`2b`, `8s`,
  `18q`), a stopka każdej strony zawiera legendę **tylko użytych** wariantów,
- **opis funkcji w Pomocy** – zaktualizowany do oficjalnej legendy.

### Wzór wydruku kursówki — jak papierowy `RJ_KWKI_90(Z0)`

Każda kursówka PDF (bez względu na linię) ma teraz ten sam układ, odwzorowany
z rozkładu dla kierowców:

```
>>> MAPA2 / ROZKŁAD KURSÓW [firma]            zakres · wydrukowano dd.MM.rrrr hh:mm · 1/1
Wersja RJ ważna od dd.MM.rrrr do dd.MM.rrrr                            Dzień: <dzień, data>

┌────────────┬──────────┬──────────────┬──────────────────┬───────────────┬──────────┬─────┐
│ KURSÓWKA   │ FIRMA    │ RODZAJ DNIA  │ CZAS PRACY       │ CZAS PRZERWANY│ DROGA    │ ZM. │
│ 9/01       │ MZUK     │ ROBOCZY …    │ 8:14 (04:59-23:05)│ (-)          │ 312,7 km │ 1   │
└────────────┴──────────┴──────────────┴──────────────────┴───────────────┴──────────┴─────┘

┌───────┬───────┬───────┬──────────┬──────────────────────────────────────────┬────────┬───────┐
│ Linia │ Uwagi │ Godz. │ Początek │        Przystanki kontrolne               │ Koniec │Zakoń. │
├───────┼───────┼───────┼──────────┼───────┬──────┬───────┬──────┬───────┬──────┼────────┼───────┤
│ 9     │ sj*   │ 05:00 │ Stacyjna │ 05:07 │ …    │ 05:14 │ …    │ 05:21 │ …    │ Jachim…│ 05:28 │
└───────┴───────┴───────┴──────────┴───────┴──────┴───────┴──────┴───────┴──────┴────────┴───────┘

UWAGI:  *  na przystanku Uczniowska-US przesiadka pasażerów linią-18
        a  kurs przedłużony do przystanku Podwale - Forteczna
        d  kurs do Dworca Szczawienko
        s  kurs przez ul. Sokołowskiego /szpital/
        c  kurs przedłużony do ul. Jachimowicza
        j  kurs przedłużony do ul. Jachimowicza (Faurecia)
WY: wyjazd, PRZ: przejazd techniczny, ZJ: zjazd. ~: według reguł, …
```

- **Pas podsumowania** ma siedem pól jak w papierze: kursówka, firma, rodzaj dnia,
  czas pracy z zakresem godzin, czas przerwany (`(-)` gdy brak), droga i liczba
  zmian.
- **Nagłówek tabeli jest dwupoziomowy**: wysokie kolumny `Linia | Uwagi | Godz. |
Początek | Koniec | Zakoń.` oraz grupa `Przystanki kontrolne` nad czterema
  parami (godzina + przystanek).
- **Blok `UWAGI:`** to **jedna płaska lista** `litera | opis` — bez numeru
  linii przy każdej literze (przy kursówce jednej linii był to czysty
  duplikat, a przy dwóch liniach dublował wiersze). Maksymalnie 7 liter
  (`TIMETABLE_LEGEND_MAX_ROWS`); jeśli pełna legenda linii się nie mieści,
  druk bierze litery użyte w danej kursówce. Gdyby ta sama litera znaczyła co
  innego na dwóch liniach, opisy trafiają do jednego wiersza.
- **Kursy przedłużone są nazwane wprost**: `kurs przedłużony do …` /
  `kurs przedłużony przez … do …` (linie 2, 8, 9, 12, 15, 19). Skrócone kursy
  zostają przy `kurs tylko do …`, a warianty trasowe przy `kurs przez …`.
- Geometria jest deterministyczna (stałe `TIMETABLE_LEGEND_ROW_HEIGHT`,
  wysokości nagłówka), więc test PDF liczy pozycje pasków „zebra” bez
  mierzenia tekstu.

### Kolumna „Uwagi” z literami legendy — jak w rozkładzie dla kierowców

Oficjalny rozkład z `RJ_KWKI_90(Z0)` ma po numerze linii osobną kolumnę
**Uwagi**, a litery opisują kursy — **kurs może mieć kilka liter naraz**
(`sj`, `sd`, `j*`, `*a`). Tak samo działa teraz wydruk z planisty:

| Kolumna | Zawartość                                                        |
| ------- | ---------------------------------------------------------------- |
| Linia   | samo oznaczenie linii (`9`, `19`, `2`, `PRZ`, `ZJ`…) — bez liter |
| Uwagi   | litery legendy dla tego kursu, np. `sj`, `sd`, `a`, `c`          |

Legenda linii 9 i 19 (wspólna, kolejność jak w rozpisce):

| Litera | Znaczenie                                                 |
| ------ | --------------------------------------------------------- |
| `*`    | na przystanku Uczniowska-US przesiadka pasażerów linią-18 |
| `a`    | kurs przedłużony do przystanku Podwale - Forteczna        |
| `d`    | kurs do Dworca Szczawienko                                |
| `s`    | kurs przez ul. Sokołowskiego /szpital/                    |
| `c`    | kurs przedłużony do ul. Jachimowicza                      |
| `j`    | kurs przedłużony do ul. Jachimowicza (Faurecia)           |

- Litery **sumują się**: `s` (przez szpital) i `*` (przesiadka) dokładają się do
  litery końca kursu. Wykluczają się tylko warianty końcowe — kurs kończy się
  w jednym miejscu (`a`/`d`/`c`/`j`). Kolejność w kolumnie: `s`, koniec, `*`.
- **Kierunkiem jest rzeczywisty ostatni przystanek kursu**, nie `trip_headsign`
  z GTFS. Wcześniej kurs kończący się na Dworcu Szczawienko dostawał literę
  „do Jachimowicza”, bo taki miał `headsign`; teraz dostaje `d` (i `s`, jeśli
  jechał przez szpital).
- Stopka wydruku wypisuje **pełną** legendę każdej linii z kursówki (wszystkie
  litery, nie tylko użyte w tym dniu). Stopka rezerwuje stałe 3 linijki
  (`TIMETABLE_LEGEND_RESERVED_LINES`) i pojawia się tylko wtedy, gdy kursówka ma
  choć jedną literę; jeśli pełna legenda się nie mieści, druk wraca do liter
  użytych w danym dniu.

## Zjazd zawsze osobno, bez „C/ZJ*”

- Numer linii na wydruku to **samo oznaczenie linii** (C, 8, 2…). Zjazd nie jest
  już dopisywany do numeru kursu w postaci `C/ZJ*`.
- Kurs, którego kierunek lub opis przystanku mówi o zjeździe, dostaje **osobny
  wiersz `ZJ`** zaraz po sobie (`Plac Grunwaldzki → Zajezdnia`). Ten sam kurs
  pozostaje kursem pasażerskim — nie zmieniamy klasyfikacji ani kilometrażu.
- Zajezdnia nazywa się po prostu **„Zajezdnia”** (wcześniej „Zajezdnia (do
  ustalenia)”, a przy braku potwierdzenia „Do ustalenia (kurs z zajezdni)”).
  Wiersz wyjazdu/zjazdu nie powstaje, gdy kurs i tak zaczyna się lub kończy na
  zajezdni.
- Stopka wydruku mówi wprost: „Zjazd zawsze osobnym wierszem (ZJ) — nie
  dopisujemy go do numeru linii”.

Testy: `npm run test:legend` (pełna tabela legendy + rozpoznawanie wariantów +
litera na wydruku), `npm run test:stops` (litery w rozkładzie przystanku
z prawdziwego indeksu GTFS) oraz `npm run test:duty-pdf` (osobny wiersz ZJ,
brak `linia/ZJ*`, nazwa „Zajezdnia”).

## Kierunek trasy bez animacji — statyczne strzałki

Ruchoma („płynąca”) linia na wyznaczonej trasie zniknęła: usunięto warstwę
`.route-flow` i animację `routeDash` (`src/app/globals.css`). Zamiast migającego
wzoru kierunek pokazują **statyczne strzałki** (`src/lib/routeArrows.ts`,
rysowane jako `L.divIcon` w panelu `routeArrows`, `z-index` 450 — nad linią,
pod przystankami i pinezkami). Nic się nie przesuwa, nie ma timerów ani
`animation`.

Skąd biorą się strzałki (w tej kolejności):

1. **Skrzyżowania i skręty** – z opisu manewrów OSRM (`turn`, `fork`,
   `roundabout`, `ramp`, `merge`, `end of road`, „lekko w prawo/lewo”).
   Strzałka stoi ~10 m za skrzyżowaniem i pokazuje kierunek drogi, w którą
   faktycznie skręca trasa. „Prosto”, zmiana nazwy ulicy i `continue` nie
   tworzą strzałki.
2. **Ta sama ulica w obie strony** (np. objazd i powrót) – odcinki w przeciwnym
   kierunku bliżej niż 26 m dostają strzałki w **obu** kierunkach, w kolorze
   pomarańczowym (`.route-arrow--reverse`), co ~130 m.
3. **Długie proste** bez skrętów – pojedyncza, mniejsza strzałka co ~1100 m,
   żeby na prostym odcinku też było widać kierunek.
4. Trasa bez żadnych manewrów (np. tryb demo) – jedna strzałka w połowie
   (dwie przy trasie > 1,5 km).

Odstępy są pilnowane (min. 55 m, skręty 40 m, maks. 40 strzałek), więc trasa
nie zmienia się w ciąg strzałek. Kolor strzałki (białe ramię + ciemna obwódka)
jest czytelny na jasnych i ciemnych kafelkach, a `pointer-events: none` oraz
`interactive: false` zostawiają działanie „kliknij linię, aby dodać punkt
pośredni”.

Testy: `npm run test:arrows` (kierunki na prostej, skręt, odcinek w obie
strony, brak fałszywych trafień na objazdzie kwartału, odstępy i limit,
odporność na `NaN`, czas liczenia oraz brak animacji w CSS i w `MapView`).

## Płynność planisty: mniej przerasterowania, mniej przerysowań

Planista „gubił klatki" przy przesuwaniu i przybliżaniu mapy oraz przy każdym
ticku flory/GPS. Cztery najdroższe rzeczy:

1. **Ciemna mapa filtrowana w całości.** Domyślny motyw to ciemny, a motyw
   ciemny oznacza kafle OSM przepuszczone przez
   `filter: invert(0.86) hue-rotate(180deg) brightness(1.38) contrast(0.98) saturate(0.86)`
   nałożony na **całą warstwę kafli**. Przeglądarka przerasterowywała wtedy cały
   widok mapy w każdej klatce ruchu. Teraz filtr siedzi na **pojedynczych
   kaflach** (`.basemap-layer--dark .leaflet-tile`) — kafel jest nieruchomy, więc
   wynik filtra zostaje w pamięci, a przesuwanie to samo compositing.
2. **24 px rozmycia tła w ~20 panelach nad mapą.** Panele mają tło kryjące w
   88–96%, więc rozmycie 24 px nic nie dawało wizualnie, a kazało przeglądarce
   rozmywać tło pod każdym panelem w każdej klatce ruchu mapy. `--blur-xl`
   schodzi do 8 px (`@theme` w `globals.css`).
3. **Etykiety przystanków.** Przy `zoom ≥ 16` mapa otwierała tooltip dla
   **każdego** widocznego przystanku (nawet 200+ elementów DOM) i przepisywała
   `tabindex` wszystkich ~550 markerów przy każdym `moveend`. Teraz otwarte
   etykiety są śledzone w `Set`, ograniczone do 80 najbliższych środka widoku
   (`MAX_STOP_LABELS`), `tabindex` zapisujemy tylko przy zmianie stanu, a
   `moveend` + `zoomend` w jednej klatce dają jedno odświeżenie (rAF).
4. **Pełny re-render planisty na szum danych.** GPS potrafi drgnąć o metr, gdy
   telefon leży na biurku — każdy taki odczyt przerysowywał całe drzewo.
   `useUserLocation` wysyła nową pozycję dopiero po ruchu ≥ 1,5 m, zmianie
   dokładności o 5 m, prędkości o 2 km/h albo po 3 s ciszy. Aktualizacje floty
   mają dodatkowo odcisk danych (`fleetSignature`), więc identyczny snapshot nie
   wywołuje re-rendera.

Dodatkowo:

- `updateWhenZooming: false` na kaflach — nowe kafle dopiero po animacji zoomu,
  w trakcie wystarcza przeskalowany raster,
- strzałki trasy liczą się w kolejnej klatce (`requestAnimationFrame`), więc
  sama linia trasy pojawia się natychmiast po odpowiedzi OSRM,
- usunięte selektory `:has()` (były na ~600 markerach) — kursor „grab" to teraz
  klasa `pin-wrap--grabbable`,
- `.route-arrow` bez `drop-shadow` (filtr = dodatkowa rasteryzacja przy zoomie).

**Jak to sprawdzić.** `?perf=1` (albo
`localStorage.setItem("mapplaner.perf","1")`) włącza licznik w lewym dolnym
rogu: FPS, najdłuższą klatkę, liczbę klatek > 34 ms na sekundę i liczbę węzłów
DOM. Bez tego parametru `PerfHud` nic nie renderuje i nie zakłada timerów.

Testy: `npm run test:perf` (pilnuje, żeby ciemne kafle nie wróciły do filtra CSS,
nie było `backdrop-filter` ani klas `backdrop-blur`, kafle nie wymuszały
`will-change`, etykiety przystanków miały limit, kafle nie pytały serwera
w trakcie zoomu, GPS miał próg ruchu, flota odcisk danych, a licznik FPS był
opt-in).

### 9 fps przy ruchu mapy: kafle w kanwie i koniec rozmywania tła

**Przyczyny.** Ruch mapy nie rysuje niczego od nowa — Leaflet przesuwa tylko
warstwę kafli. Cały koszt siedział więc w kompozycji:

1. Ciemny motyw był filtrem CSS **na każdym z ~40 kafli**, a Leaflet dokłada do
   każdego kafla `mix-blend-mode: plus-lighter`. Filtr + mieszanie to dwie
   dodatkowe powierzchnie na kafel, przeliczane przy każdym ruchu.
2. Panele nad mapą (kilkanaście) miały `backdrop-filter: blur(...)` — rozmycie
   tła jest liczone **od nowa w każdej klatce**, bo tło się przesuwa.
3. Kafle miały `will-change: opacity`, czyli osobną warstwę kompozycji każdy.
4. W trakcie ruchu dalej działały nieskończone animacje markerów (`pinPulse`,
   `vehicleFloat`), których przy przesuwaniu i tak nie widać.

**Poprawki**

- `src/lib/mapTiles.ts` — nowa warstwa kafli `createDarkTileLayer`: kafel jest
  przyciemniany **raz**, w kanwie (`ctx.filter`), a na ekran trafia zwykły
  `<canvas>`: zero filtra CSS, zero `mix-blend-mode`, zero dodatkowych
  powierzchni. Przeglądarki bez `ctx.filter` dostają filtr tylko na kaflu
  (fallback, ten sam wygląd).
- `globals.css` — `backdrop-filter` wyłączony globalnie (`none !important`),
  usunięte `will-change: opacity` z kafli; klasy `backdrop-blur*` zniknęły
  z komponentów, a panele dostały kryjące tło (92–95%), więc wygląd się nie
  zmienia.
- `MapView.tsx` + `globals.css` — podczas przesuwania/przybliżania kontener mapy
  dostaje klasę `map-busy`, która pauzuje pulsowanie i unoszenie markerów.
- `npm run test:perf` pilnuje wszystkich czterech punktów, żeby nie wróciły.

### Przystanki tylko wokół widoku

Warstwa przystanków trzymała w DOM **wszystkie ~550 markerów** miasta niezależnie
od kadru — plus hit-testowanie każdego z nich przy ruchu myszy. Teraz markery są
dodawane z zapasem 12% widoku (`STOP_SHOW_PAD`) i usuwane dopiero po wyjściu
poza bufor 50% (`STOP_KEEP_PAD`), więc przy przesuwaniu nie migają. Wybrany
przystanek nigdy nie znika. Dochodzenie markerów idzie partiami po 140 na klatkę
(`STOP_ADD_PER_FRAME`), żeby przesunięcie mapy nie kończyło się długim zadaniem.

Test `npm run test:stops:e2e` sprawdza teraz przycinanie zamiast „wszystkie
przystanki w DOM”: liczba markerów w kadrze jest mniejsza niż zbiór danych,
a po przeskoku w inny rejon mapy stare markery znikają (nowy przypadek
`TEST_CASE=culling`). `waitForGtfs` czeka na przystanek z centrum kadru, bo
dalsze przystanki fikstury pojawiają się dopiero po przesunięciu mapy.

## Tablica najbliższych odjazdów i legenda pod listą (wzór: myBus 3.0)

Ekran przystanku z **myBus 3.0** (PZI TARAN, używany w Wałbrzychu przez ZDKiUM)
zbiera najbliższe odjazdy i rozkład dnia na jednym ekranie, a pod listą chowa
wyjaśnienia oznaczeń. Nasza karta przystanku robi to samo:

- **Trzy zakładki** nad listą: **Najbliższe | Cały dzień | Od teraz**.
  `Najbliższe` to płaska tablica **10 najbliższych kursów wszystkich linii**
  (myBus pokazuje tablicę odjazdów, nie rozbicie na linie), sortowana po czasie
  prognozowanym z GPS — opóźniony kurs spada na właściwe miejsce, a kurs już
  odjechany znika. Obok godziny jest odliczanie (`teraz`, `za 3 min`, `za 1 h 5 min`).
- **Kolory punktualności** jak w myBus: zielony = na czas / przyspieszenie do
  1 min, pomarańczowy = opóźnienie do 3 min, czerwony = powyżej 3 min, szary
  pierścień = brak prognozy GPS. Kolor jest kropką przy godzinie, a jego opis
  znajduje się w legendzie.
- **„Legenda oznaczeń”** — link pod listą (domyślnie zwinięty) rozwija litery
  wariantów **użyte w tym widoku** (kod + oficjalny opis z legendy linii, z numerem
  linii), opis kolorów punktualności i przypomnienie, że kurs bez litery jest
  kursem podstawowym. Znika statyczne zdanie o „kursie przedłużonym do Boguszowa-Gorc”,
  które było nieprawdziwe.
- **Szczegóły odjazdu** (GPS, wóz, przewoźnik, „Pokaż przebieg kursu na mapie”,
  kursówka) są współdzielone przez tablicę i pełny rozkład — `StopDepartureDetail.tsx`.

`src/lib/stopBoard.ts` trzyma czystą logikę (`nextDepartures`, `minutesUntil`,
`formatEta`, `boardLegend`, `PUNCTUALITY_LEGEND`), więc tablicę pokrywa szybki
test `npm run test:board` (dołączony też do `npm run test:stops`). Domyślnie
karta otwiera się na „Cały dzień”, żeby dotychczasowe nawigacje i testy
przeglądarkowe działały bez zmian.

## Klik w autobus: cały przebieg kursu i każdy przystanek (wzór: myBus 3.0)

W myBus 3.0 kliknięcie pojazdu na ekranie „Pojazdy na żywo” pokazuje jego
kierunek, stan („Czeka na odjazd o 10:01”, „Pojazd 1”, „Zadanie 9/01”), legendę
punktualności i zakładki **Odjazdy / Szczegóły**, a pod nimi cały kurs. Nasza
karta pojazdu robi teraz to samo:

- **Cały kurs, nie tylko pozostałe przystanki.** Nowa `getVehicleTripStops(bus)`
  (`src/lib/engine/gtfsStore.ts`) dopasowuje pojazd do kursu w paczce GTFS i
  zwraca **wszystkie** przystanki od początku do końcowego z flagą „przebyty”.
  Dopasowanie kursu wydzielono do wspólnego `resolveVehicleTrip`, więc lista
  „do końcowego” i pełny przebieg korzystają z jednej logiki (w tym kursy po
  północy i różne numeracje `stop_sequence`).
- **Oś przebiegu** (`src/components/LiveBusRunPanel.tsx`): przebyte przystanki
  wyszarzone i przekreślone, bieżący z ikoną autobusu i podpisem „tu jest”,
  następny wyróżniony, końcowy z flagą. Obok godzina z rozkładu i **prognoza
  GPS** w kolorze punktualności.
- **Nagłówek karty** jak w myBus: kierunek, litera wariantu z oficjalnej legendy
  linii (np. `s` – przez Sokołowskiego) z opisem, chipsy `Czeka na odjazd o …` /
  `Pojazd #…` / `Zadanie 9/01` / model wozu.
- **Zakładki „Odjazdy” (domyślnie) i „Szczegóły”** — szczegóły (dopasowanie
  brygady, prędkość, edycja przewoźnika) zostały bez zmian, tylko schowane pod
  drugą zakładką; przyciski „Wszystkie kursy …” i centrowanie są widoczne zawsze.
- **Klik w autobus rysuje od razu trasę kursu na mapie** — bez zamykania karty
  (nowe opcje `keepBusCard` / `silent` w `handlePreviewCourse`). Gdy kursu nie ma
  w paczce, karta mówi to wprost („pokazano tylko przystanki z GPS”) i nie
  wymyśla wcześniejszej trasy.
- **Nowy stan punktualności „Czeka na odjazd”** (`WAITING_STYLE` w `src/lib/delay.ts`)
  — w legendzie karty i w chipsie nagłówka.

Logika jest czysta (`src/lib/liveBusProgress.ts`: `buildTripProgress`,
`currentStopIndex`, `waitingForDeparture`, `tripVariantLabel`, `describeStopDelta`,
`serviceDateId`), więc pokrywają ją szybkie testy `npm run test:bus`
(`test-live-bus-progress.ts` + render `test-live-bus-card.tsx`).

## Linia 2: litera `b` to Stary Lesieniec, nie Boguszów-Gorce

Wpis `b – kurs przedłużony do Boguszowa-Gorc (przez Stary Lesieniec)` był
nieprawdziwy: **nie ma kursu przedłużonego do Boguszowa-Gorc przez Stary
Lesieniec**. Kursy kończą się na przystanku **Stary Lesieniec** (przez Kuźnice
lub bez), a sam Boguszów-Gorce to zwykły kierunek podstawowy.

- `src/lib/lineLegend.ts` — `b` → „kurs przedłużony do Starego Leśieńca (przez
  Kuźnice lub bez)”, dopasowanie **tylko** po przystanku „Stary Lesieniec”
  (`to: ["lesieniec"]`). Wcześniej reguła pasowała też do każdego kierunku
  zawierającego „Boguszów”, więc kurs do samego Boguszowa-Gorc dostawał
  błędną literę `b`; teraz zostaje bez litery (kurs podstawowy).
- Skutek uboczny poprawki: kurs Boguszów-Gorce jadący przez Galerię Victoria
  dostaje teraz właściwą literę `v`, a nie `b`.
- Zaktualizowane testy (`test-line-legend.ts`, `test-stop-legend.ts`): kurs do
  Starego Leśieńca = `b`, kurs do Boguszowa-Gorc = bez litery, fixture PDF
  używa kursu do Starego Leśieńca.
- Teksty pomocy i tabela legendy w `ZMIANY.md` mówią to samo.

Uwaga eksploatacyjna: dojazd do Starego Leśieńca jest **obecnie wstrzymany
z powodu remontu** — legenda opisuje warianty rozkładowe, a nie bieżącą
przejezdność; aplikacja nie obiecuje, że dziś dojedziesz na ten przystanek.

## Klik w autobus rysuje jego trasę na mapie (poprawka)

Karta pojazdu odświeżała się poprawnie, ale **trasa kursu nie pojawiała się na
mapie**. Trzy przyczyny, wszystkie usunięte:

1. **Klik w marker autobusu na mapie nie korzystał z `handleSelectBus`** — inline
   handler tylko otwierał kartę, więc podgląd trasy w ogóle nie był wywoływany.
   Teraz klik w inny autobus wybiera go (karta + trasa), a klik w ten sam zamyka
   kartę i chowa trasę (`liveBusTap`).
2. **Kurs brany z surowego `bus.tripId`**, którego GPS często nie podaje albo
   podaje w innym formacie. Nowa `getVehicleCourseTrip(bus)` używa tego samego
   dopasowania co lista przystanków (`resolveVehicleTrip`), sprawdza dzień obsługi
   (także kursy po północy) i zwraca `{tripId, dateId}` gotowe dla
   `getCoursePreview`.
3. **Pusta polilinia, gdy naprawa luk OSRM nie odpowiedziała** — `repairShapeGaps`
   zwracało zero linii, więc mapa nie rysowała nic. Teraz, gdy naprawa nic nie
   dała, rysowana jest surowa linia po kształcie/przystankach. Trasa jest widoczna
   zawsze, także offline i bez `shapes.txt`.

Dodatkowo: trasa pochodząca z kliknięcia autobusu znika razem z kartą (nie
zostaje „sierota” po wybraniu innego obiektu), a u podróżnego nie dubluje się
karta podglądu kursu. Test regresyjny: `npm run test:bus` →
`test-live-bus-route.ts` (pojazd bez `tripId` → kurs, dzień obsługi i polilinia
z ≥ 2 punktami).

## Klik w autobus na mapie — dlaczego nie działał (naprawa)

Zgłoszenie: „klikam na autobus na mapie i nie działa”. Test w prawdziwej
przeglądarce (`npm run test:bus:e2e`) potwierdził dwie niezależne przyczyny.

1. **Klik nie dochodził do markera.** Ikona autobusu ma na opakowaniu
   `pointer-events: none` (przezroczysty prostokąt 210×56 nie może zasłaniać
   mapy), a kliknięcie obsługiwał wewnętrzny mechanizm Leafleta. Teraz klik jest
   **delegowany na pane'cie pojazdów**: każda pigułka ma `data-vehicle-id`,
   a pane łapie kliknięcie z bąbelkowania i wywołuje wybór autobusu. Nie zależy
   to już od dispatchu Leafleta ani od kolejności warstw.
2. **Trasa była zależna od kalendarza.** `getCoursePreview` wymaga **aktywnej
   obsługi w wybranym dniu obsługi**. Gdy paczka GTFS nie miała bieżącego dnia
   w `calendar_dates`/`calendar`, podgląd zwracał `null` — po cichu, więc karta
   się otwierała, a mapy nie rysowało nic. Nowa `getVehicleRouteOverlay(bus)`
   bierze kurs z `tripId` (albo z dopasowania po linii, przystanku i godzinie)
   i **nie sprawdza kalendarza** — autobus jedzie tym kursem właśnie teraz.
   Gdy trasy nie da się ustalić, aplikacja mówi to wprost w toaście, zamiast
   milczeć.

Klik w ten sam autobus zamyka kartę i usuwa trasę. Nowe testy:
`test-live-bus-route.ts` (bez dnia w kalendarzu trasa nadal powstaje — dowód, że
regresja nie wróci) oraz `test:bus:e2e` (Chromium: klik w pigułkę → karta
z całym kursem → trasa na mapie z podpisem „Trasa linii 7” → drugi klik chowa).

## Telefon: karta autobusu jako dolna szuflada, mapa zostaje widoczna

Zgłoszenie: „ciężko w ogóle cokolwiek widzieć na mapie po kliknięciu w autobus”.
Na wąskim ekranie karta kursu była panelem na całą wysokość i zasłaniała mapę
razem z narysowaną trasą. Zmiany (desktop bez zmian):

1. **Karta to dolna szuflada** (`max-sm:fixed`, `inset-x-2`, `bottom-2`,
   `max-h: 52dvh`, zaokrąglona). Mapa zostaje odsłonięta nad nią.
2. **Uchwyt do zwijania** (`data-testid="bus-sheet-handle"`, `aria-expanded`):
   schowanie zostawia sam nagłówek z linią i kierunkiem (na telefonie
   wysokość karty spada z ~369 px do ~170 px), a po rozwinięciu wracają
   zakładki, godziny i lista przystanków.
3. **Trasa dopasowuje się do widocznej części mapy.** `fitOverlayMap` liczy
   paddingi z realnego rozmiaru mapy (`getSize()`), a przy otwartej szufladzie
   (`bottomSheetOpen`) dolny zapas to `24 + połowa wysokości mapy` — cały
   przejazd mieści się **nad** kartą (na 390×844: trasa 161–396 px, karta
   zaczyna się na 479 px).
4. **Mniej zasłoniętej listy brygad** — na telefonie lista brygad chowa się,
   gdy wybrany jest autobus (`hidden sm:contents`).
5. **Drobniejsze pigułki autobusów** na wąskim ekranie (24 px wysokości, 10 px
   numer linii, mniejsze opóźnienie i strzałka), żeby nie przykrywały ulic.

Test `npm run test:bus:e2e` ma teraz drugą fazę w Chromium na 390×844
(`isMobile`, `hasTouch`, DPR 2): sprawdza `position: fixed`, odstępy od
krawędzi, wysokość ≤ 56% ekranu, ukrytą listę brygad, to, że trasa zaczyna się
i kończy **nad** szufladą, oraz zwijanie/rozwijanie uchwytem.

## Szybsze i płynniejsze wczytywanie danych (rozkład, przystanki, trasy)

Zgłoszenie: „zoptymalizuj cały kod pod względem wczytywania danych, żeby robił to
szybciej i płynniej”. Wczytanie rozkładu to jeden długi blok pracy na wątku
głównym: rozpakowanie ZIP-a, parsowanie kilkudziesięciu tysięcy wierszy CSV,
indeks brygad i zapis do IndexedDB. Przeglądarka nie może wtedy odmalować mapy
ani obsłużyć dotyku.

**Co zmieniono**

1. **Parsowanie oddaje sterowanie przeglądarce.** Nowe `core/cooperative.ts`
   (`yieldToMain`, `scheduler.yield()` → `MessageChannel` → `setTimeout`) i czytnik
   CSV `createCsvReader()` pozwalają przerwać pracę co ~2000 wierszy oraz między
   plikami paczki. Nie ma już jednego zadania blokującego interfejs na ~0,5 s.
2. **`shapes.txt` dochodzi leniwie.** To najdroższy plik paczki i nie jest
   potrzebny do pierwszego ekranu. Rozpakowanie pomija go (`unzipSync` z filtrem),
   a `ensureShapesReady()` parsuje go porcjami dopiero wtedy, gdy ktoś rysuje
   trasę (linie, kurs, plan podróży) — i tylko raz na bazę. W tle, po pierwszym
   ekranie, geometria i tak się dociepla.
3. **Gotowa baza w IndexedDB.** Sparsowany rozkład (`gtfs_parsed_*`) jest zapisywany
   jako structured clone (Mapy/Set-y bez konwersji do JSON), więc powrót na
   stronę nie rozpakowuje ZIP-a ani nie parsuje CSV. Zapis i zapis bajtów paczki
   czekają na bezczynność (2 s + `requestIdleCallback`), żeby nie konkurowały
   z pierwszym rysowaniem mapy.
4. **Bez powtarzania tej samej pracy.** `loadAndBuild` liczy tożsamość paczki
   (długość + sumy skrajnych fragmentów + źródło) i przy tych samych bajtach
   zwraca istniejący magazyn. Zniknął też zapis wielomegabajtowego archiwum przy
   każdym wejściu oraz ponowne parsowanie przy odświeżeniu rozkładu.
5. **Równoległe zapytania na starcie.** Paczka, gotowa baza i obserwacje GPS
   startują jednocześnie; `warmUpStorage()` otwiera IndexedDB już przy starcie
   modułu (samo otwarcie bazy potrafiło zająć ~300 ms w środku ścieżki startu).
6. **Tańsze parsowanie CSV.** `timeToMinutes` nie alokuje tablicy na wiersz,
   `parseCsvLine` przycina pola tylko wtedy, gdy naprawdę mają spacje.
7. **Indeks obsad linii 7 liczony raz na typ dnia.** Rekonstrukcja brygad dla
   każdej daty (90 dat × kursy) była liczona od nowa; teraz wynik jest
   współdzielony przez daty o tym samym zestawie rozkładów, a kursy są grupowane
   po `service_id` zamiast filtrowane dla każdej daty.

**Pomiar** (`npm run bench:load`, Chromium, syntetyczna paczka 1,1 MB: 2100 kursów,
63 tys. wierszy `stop_times`, 90 tys. punktów kształtu; mediana z 3 wejść)

| Metryka                                | Przed                   | Po                                      |
| -------------------------------------- | ----------------------- | --------------------------------------- |
| Zimno: pierwszy autobus na mapie       | 1564 ms                 | **1438 ms**                             |
| Zimno: blokady UI (suma / najdłuższa)  | 720 ms / 422 ms         | **352 ms / 146 ms**                     |
| Ciepło: pierwszy autobus na mapie      | 1621 ms                 | **1286 ms**                             |
| Ciepło: blokady UI (suma / najdłuższa) | 642 ms / 406 ms         | **319 ms / 154 ms**                     |
| Ciepło: etapy wczytywania danych       | pełne parsowanie ~0,6 s | **~0,55 s z cache, bez rozpakowywania** |

**Diagnostyka.** `core/perfMarks.ts` zapisuje czasy etapów (`gtfs:archive`,
`gtfs:unzip`, `gtfs:csv:*`, `gtfs:index`, `gtfs:shapes`, `gtfs:cache*`). Widać je
w HUD (`?perf=1`, linia „dane … ms”), w osi czasu DevTools (`performance.measure`)
oraz przez `window.__mapplanerPerf.getTimings()`.

**Testy.** Nowy `npm run test:load` (`scripts/test-gtfs-load.ts`) pilnuje, że
a) `shapes.txt` nie jest parsowany na starcie,
b) wczytywanie oddaje sterowanie (timer zdąża się wykonać w trakcie),
c) ta sama paczka nie jest rozpakowywana drugi raz,
d) kształty dochodzą przy pierwszym rysowaniu trasy i tylko raz.
Do pomiaru w przeglądarce doszło `npm run bench:load` (syntetyczna paczka w
`scripts/lib/syntheticGtfs.ts`).

## Ciągłe trasy i koniec linii 11 na pętli Kozice

Zgłoszenia: „linie urywają się w połowie i pokazują od losowego miejsca” oraz
„linia 11 kończy na pętli Kozice, a nie jakieś 300 m od pętli”.

**Dlaczego linie się rwały**

1. `repairShapeGaps` dzielił polilinię przy **każdym** odcinku ≥ 120 m między
   punktami kształtu. Takie odcinki to w tej paczce zwykle rzadkie próbkowanie
   prostej drogi (pomiar sprzed miesięcy: 2955 „luk” w 483 z 513 kształtów), a nie
   błąd danych. Gdy OSRM nie odpowiedział w budżecie, dziura zostawała otwarta —
   na mapie widać było kawałek trasy od przypadkowego miejsca.
2. Kawałek złożony z jednego punktu był pomijany, więc linia potrafiła
   „zaczynać się” dopiero ~120 m za pierwszym przystankiem.
3. `shapes.txt` bywa opisany w kilku blokach pod tym samym `shape_id` (numeracja
   `shape_pt_sequence` zaczyna się od nowa). Sortowanie po samym numerze mieszało
   bloki, a linia skakała po mieście.

**Poprawki**

- **Kształt z paczki jest rysowany dosłownie** — jedna ciągła polilinia, bez
  dzielenia i bez pytań do OSRM (`repairShapeGaps` dla `stopChain=false` zwraca
  ścieżkę bez zmian). Trasa pojawia się natychmiast, także offline.
- **Trasa z samych przystanków** (brak `shapes.txt`) jest sklejana w całość:
  odcinki wyznaczone przez OSRM idą po drogach, nieuzupełnione — prosto między
  przystankami. Dziur nie ma, komunikat w karcie mówi wprost
  „…odcinków poprowadzono w linii prostej” zamiast „pominięto je na mapie”.
- **Bloki kształtu**: punkty sortowane po (blok, numer), więc kolejność z pliku
  jest zachowana.
- Test `npm run test:bus:e2e` sprawdza teraz, że trasa to **jedna** linia
  (2 ścieżki SVG: obwódka + kolor), a nie seria kawałków.

**Linia 11 i pętla Kozice**

Ostatni wpis `stop_times` kursu bywa **węzłem** (`location_type=1`) — pętlą.
Parser pomijał takie wiersze w `stopsById`, więc ostatni przystanek kursu
znikał, a rysowanie kończyło się na poprzednim („Strzegomska - na żądanie”),
ok. 360 m przed pętlą „Strzegomska - Kozice”. Dodatkowo kształt linii 11 kończy
się na skrzyżowaniu przed pętlą.

- Nowa mapa `stationById` trzyma współrzędne węzłów, a `stopPointFor()` używa ich
  wszędzie tam, gdzie potrzebny jest punkt do narysowania lub nazwa przystanku
  (karta autobusu, kurs, kursówka, lista przystanków kursu, planer).
- `connectEndsToStops()` dociąga narysowaną linię do pierwszego i ostatniego
  przystanku kursu, gdy kształt kończy się wcześniej (do 400 m — dłuższych
  „ogonów” nie dorysowujemy).
- Reguła działa w podglądzie autobusu, kursu, brygady i w katalogu linii
  (`getLineCatalogue`), więc dotyczy zarówno mapy, jak i rozkładów.
- Wersja schematu cache → `…-v4-full` (stare kopie bez `stationById` są
  odrzucane).

**Testy:** nowy `npm run test:geometry` (`scripts/test-route-geometry.ts`) na
paczce z pętlą jako węzłem, rzadkim próbkowaniem kształtu, częściowo działającym
OSRM i kształtem w dwóch blokach — pilnuje, że linia jest jedna, kompletna i
kończy się na pętli. Reszta zestawu (`tsc`, `test:bus|board|stops|duty-pdf|
legend|arrows|perf|load`, `test:bus:e2e`, `build`) zielona.

## Linia 11 nigdy nie jedzie do Nowego Julianowa

Zgłoszenie: „linia 11 na mapie pokazuje, że leci aż do Nowego Julianowa, a leci
tylko i wyłącznie na Strzegomska – Kozice”. Poprzednia poprawka naprawiła koniec
trasy (pętla), ale **kierunek** nadal pochodził z `trip_headsign` z paczki,
a katalog linii mieszał okresy rozkładowe.

**Przyczyny**

1. `trip_headsign` w paczce jest nieaktualny (pamięta dawny koniec trasy), a był
   używany jako kierunek w karcie autobusu, tablicy odjazdów, planerze i katalogu
   linii. Nazwa ostatniego przystanku z `stop_times` była dopiero drugim wyborem.
2. `shapes.txt` ma **wspólny** `shape_id` dla kursów kończących na Kozicach i dla
   dawnego wariantu do Julinowa — rysowana linia biegła za pętlę, bo kształt
   rysowano w całości.
3. `getLineCatalogue()` budowało warianty ze **wszystkich** kursów w paczce
   (okresy 387 i 388), a `getLineRouteGeometry()` składało geometrię linii ze
   wszystkich kształtów w historii paczki.

**Poprawki**

- `gtfsStore.ts`: nowe `trimShapeToStops()` / `shapeForTripStops()` — kształt jest
  **przycinany do łańcucha przystanków kursu** (ogon i początek dłuższe niż 120 m
  poza skrajnym przystankiem są obcinane, a pętla na końcu trasy zostaje), potem
  dociągany do przystanków przez `connectEndsToStops()`. Wszystkie widoki trasy
  (karta autobusu, kurs, kursówka, katalog linii) rysują przez tę funkcję.
- `gtfsStore.ts`: kierunek = **ostatni przystanek kursu** w tablicy odjazdów
  (`finalStop`), w podglądzie kursu (`headsign`) i w karcie pojazdu
  (`getVehicleTripStops()` zwraca teraz `destination`).
- `gtfsStore.ts`: `getVehicleDestinations()` + `MapView.tsx` — podpowiedź na mapie
  („Kierunek”) bierze kierunek z rozkładu, nie z tablicy kierunkowej GPS; wynik
  liczony raz na zmianę zestawu kursów.
- `lineRoutes.ts`: katalog pokazuje **tylko warianty kursujące w dniu
  odniesienia** (`activeOnRef`), a kierunek i skrajne przystanki wariantu pochodzą
  z rozkładu przypisanego do mapy (`stopPointFor`). Dzień odniesienia działa też
  dla paczek bez nazw `*_RS`.
- `gtfsStore.ts`: `getLineRouteGeometry()` filtruje kursy do najbliższego dnia z
  rozkładem (wcześniej: suma wszystkich okresów).
- `journeyPlanner.ts`: kierunek odcinka w planerze to ostatni przystanek kursu.

**Testy:** `npm run test:geometry` ma nowe przypadki na paczce, w której kształt
linii 11 biegnie jeszcze 2,5 km za pętlę, `trip_headsign` mówi „Nowy Julianów”,
a w paczce jest też wygasły kurs do Julinowa: trasa autobusu i kursu kończy się na
pętli i nigdzie nie sięga Julinowa, tablica odjazdów pokazuje „Strzegomska -
Kozice”, a katalog linii zawiera wyłącznie warianty z dnia odniesienia. Reszta
zestawu (`tsc`, `test:bus|board|stops|duty-pdf|legend|arrows|perf|load`,
`test:bus:e2e`, `build`) zielona.

## Kolor trasy: odcinek przejechany i odcinek przed autobusem

Zgłoszenie: „chcę, aby linia, która już została wykonana przez autobus, miała
inny kolor niż ta, która ma być wykonana w przyszłości”. Druga część zgłoszenia
(„nadal są linie przerywane”) jest pilnowana testem — trasa nigdy nie może być
kreskowana.

**Co doszło**

- Nowy `src/lib/routeProgress.ts` — `splitRouteAtBus()` dzieli przebieg kursu
  w miejscu, w którym jest autobus. Punkt podziału jest **rzutowany na odcinek**
  trasy (a nie na najbliższy wierzchołek kształtu), więc oba kolory stykają się
  w jednym punkcie: żadnej dziury i żadnej „kreski” przy pojeździe. Suma obu
  odcinków to cała trasa (test: `npm run test:progress`).
- Gdy trasa biegnie tą samą ulicą dwa razy (pętla, „tam i z powrotem”), podział
  trzyma się nitki, na której już był (`nearIndex`) — granica nie przeskakuje na
  drugą nitkę przy każdym odczycie GPS.
- `MapView.tsx` — nowa warstwa `routeDone` (nad linią kursu, pod przystankami):
  odcinek za autobusem jest **szary** (neutralny, inny niż kolory linii), a cała
  trasa przed autobusem zostaje w kolorze linii. Warstwa aktualizuje się przy
  każdej pozycji GPS i nie rusza dopasowania trasy do ekranu.
- `MapOverlays.tsx` / `MapPlanerApp.tsx` — panel trasy pokazuje legendę
  „przejechane / przed nami” z tymi samymi kolorami.
- Koniec kursu: cała trasa jest szara (nic już nie zostało). Start: cała
  w kolorze linii.

**Testy**

- `npm run test:progress` (nowy) — podział pod autobusem, ciągłość obu kolorów,
  suma długości równa trasie, pętla „tam i z powrotem”, krańce kursu, GPS poza
  trasą, neutralność koloru.
- `test:bus:e2e` — autobus w fiksturze jedzie **w połowie odcinka** (poprzednio
  stał na przystanku, więc podziału nie dało się sprawdzić), a test czyta z DOM
  kolor i `stroke-dasharray` obu warstw: przejechany odcinek ma inny kolor i
  **żadnego** wzoru kreskowego. Fikstura `location` jest teraz w kolejności
  `[lon, lat]`, tak jak podaje API zbiorkom (wcześniej współrzędne były
  zamienione, a test tego nie wychwytywał).
- `test:perf` — nowy warunek: `dashArray` wolno używać tylko dla odcinków
  pieszych w planerze (`2 7`) i szkicu własnej trasy (`5 7`). Trasa kursu nie
  może wrócić do linii przerywanej (`9 6` z poprzedniej wersji).

## Kolory punktualności oraz postępu kursu GPS

- Kolor znacznika autobusu, jego karty, wyniku wyszukiwania i prognoz oznacza
  punktualność, a nie firmę: planowo do 60 s przyspieszenia — jasnozielony;
  powyżej 60 s przyspieszenia — ciemnozielony; opóźnienie od 1 do 180 s —
  jasnoczerwony; powyżej 180 s — czerwony. Opisy i legenda są zgodne z kolorami.
  Nazwy przewoźników i filtry pozostają dostępne bez kolorowania według firmy.
- Trasa wybranego autobusu jest zielona przed pojazdem i szara za nim. Kropki
  przystanków tego kursu są zielone przed autobusem, szare za nim; zmieniają się
  na podstawie numeru następnego przystanku z GPS, zgodnie z kartą kursu. Gdy
  numer kolejnego przystanku nie jest znany, postęp przystanków nie jest zgadywany
  (szaroniebieskie oznaczenie i wyjaśnienie po najechaniu). Granicę kolorów trasy
  nadal wyznacza rzut pozycji pojazdu na geometrię, nie czas rozkładowy.
- Poprawiono pamięć przypisania brygad: przechowuje przypisanie, ale nie może
  zastępować bieżących odczytów położenia, punktualności i przystanków danymi z
  poprzedniego odświeżenia. Zmiana samego kolejnego przystanku wyzwala aktualizację.
- Test przeglądarkowy obejmuje zmianę przystanku bez zmiany pozycji, zmianę
  wszystkich czterech kolorów autobusu, ruch granicy trasy oraz brak kreskowania.

## Poprawka kolorów trasy po kliknięciu autobusu

- Odcinek przejechany i przyszły są rysowane jako dwie rzeczywiste, ciągłe
  polilinie (szara i zielona), a nie jako szara nakładka na całą zieloną trasę.
  Zielony jest na wierzchu w miejscach, w których fragmenty kursu się pokrywają.
  Szary ma neutralny odcień dopasowany do jasnego i ciemnego motywu.
- Pozycja jest dopasowywana do odcinka między przystankami, o ile udało się
  wiarygodnie przyporządkować przystanki do geometrii; pomaga to przy pętlach
  i przejazdach tą samą ulicą w obu kierunkach. Poprawiono też wybór nitki
  przy niewielkich wahaniach GPS i białą przerwę przy samym początku/końcu.
- Gdy GPS jest dalej niż 250 m od odpowiedniej geometrii, granica jest
  szacowana do ostatniego potwierdzonego przystanku i widać odpowiedni komunikat.
  Gdy nie można ustalić postępu, trasa pozostaje neutralna i pojawia się
  komunikat o braku danych, zamiast pozornie całej zielonej trasy.
- Uwzględniono różnicę numeracji przystanków GPS (od 0) i GTFS (od 1).
  Przy wyborze nowego autobusu znika stara trasa, a spóźniona odpowiedź z
  poprzedniego wyboru nie może jej przywrócić.
- Testy obejmują dwukolorową linię, różne systemy numeracji, przesunięty GPS,
  brak danych, pętlę i ciągłość na krańcach oraz zmianę położenia na żywo.

## Widok Użytkownika: węższy panel kursu i „trasa do przystanku”

Zgłoszenie: „Panel boczny przy wybraniu danego kursu powinien być delikatnie
zmniejszony, aby było widać więcej mapy. Dodaj również możliwość zobaczenia
trasy do danego przystanku — niekoniecznie do końcowego. Widok Użytkownika.”

**Węższy panel (więcej mapy)**

- Prawy panel przebiegu kursu: **336 px → 300 px** (na telefonie
  `min(300 px, 84 vw)`). Zmniejszone są też wewnętrzne odstępy (`px-3` →
  `px-2.5`), więc wszystkie informacje — godziny, kierunek, brygada, lista
  przystanków — nadal się mieszczą.
- Dopasowanie trasy do ekranu (`fitBounds`) rezerwuje teraz miejsce po prawej
  stronie panelu, a nie po lewej (`paddingBottomRight`). Wcześniej margines był
  po stronie przeciwnej, przez co linia potrafiła schować się **pod panelem** —
  teraz trasa ląduje na środku widocznej części mapy.
- Gdy panel jest zwinięty (na telefonie startuje zwinięty), trasa dostaje całą
  szerokość ekranu; kadr zmienia się tylko przy otwarciu/zwinięciu panelu, a nie
  przy każdym odczycie GPS.
- Na telefonie przyciemniamy już tylko wąski pas mapy obok panelu (wcześniej
  cały ekran), więc trasa pozostaje widoczna i przesuwalna.

**Trasa do wybranego przystanku (nie tylko do końca)**

- Klik w dowolny przystanek na liście kursu pokazuje na mapie **dojazd tylko do
  tego przystanku**: fioletowa, ciągła linia od startu kursu do wybranego
  przystanku (rzut na geometrię — linia kończy się dokładnie pod przystankiem),
  a pozostała część kursu zostaje wygaszona jako tło.
- Ten sam przystanek kliknięty drugi raz (albo przycisk **„Cała trasa”**)
  przywraca pełny przebieg kursu. Wybór kasuje się przy zmianie kursu.
- Panel pokazuje podsumowanie dojazdu: nazwę przystanku, godziny
  odjazd → przyjazd, czas jazdy i długość odcinka, a wybrany wiersz jest
  oznaczony jako **„Tu wysiadasz”**; przystanki za celem blakną.
- Klik w kropkę przystanku **na mapie** działa tak samo jak klik na liście
  (kropki kursu mają kursor „pointer”); panel sam podjeżdża do właściwego
  wiersza.
- Klik w ikonę pinezki obok przystanku nadal tylko centruje mapę na przystanku
  (bez zmiany trasy).
- Nowa geometria liczy się z tej samej (naprawionej) polilinii, którą rysuje
  mapa — wspólne `src/lib/courseRoute.ts` + `courseUpToStop()` w
  `routeProgress.ts`. Na pętli (ta sama ulica dwa razy) brany jest pierwszy
  przejazd, a dla przystanku końcowego ostatni — trasa nie robi objazdu.

**Testy**

- `npm run test:course` (nowy) — `test-user-view.tsx` sprawdza węższy panel,
  podsumowanie „trasy do przystanku”, wyróżnienie wybranego przystanku,
  powrót do całej trasy, przyciemnianie tylko obok panelu oraz geometrię
  wycinka (koniec pod przystankiem, pętla, odrzucanie błędnych danych);
  `test-route-progress.ts` ma nowe przypadki `courseUpToStop()`.
- `npm run test:course:e2e` (nowy, Chromium) — cała droga podróżnego:
  Kursówki → brygada → „Przebieg” → panel 300 px → klik przystanku →
  fioletowy odcinek krótszy niż cały kurs i wygaszone tło → klik w kropkę
  na mapie → powrót do całej trasy → telefon (panel startuje zwinięty).

## Kursówka 15/02: MZUK w dni robocze — i roster przewoźników z paczek „1 - SKA” / „2 - MZUK”

**Zgłoszenie dyspozytora (2.12.2026).** „15/02 pokazuje na ŚKA, a jest na MZUK” — doprecyzowanie:
tylko w dni robocze (wariant `RS`); w soboty, niedziele i święta zostaje przy ŚKA.

**Skąd się brał podział kursówek na firmy.** Roster (`src/data/live-duty-operators.json`,
`dutyOperators` w `live-duty-snapshot.json`) powstał w erze Next.js z proxy
`/api/transit/gtfs?kind=operators`: pobierało ono **dwie paczki po jednym przewoźniku**
z gtfs.walbrzych.eu (`GTFS/ST/1 - SKA/GTFS (full).zip` i `2 - MZUK/…`), czytało z każdej
`trips.txt` pary `service_id` + `block_id` i budowało mapę `service_id|kursówka → firma`
(najpierw wiersze ŚKA, potem MZUK — te nadpisują kolizje). Przewoźnik jest więc per
**typ dnia** (`_RS`, `_SO`, `_NS`, `_NH`), bo tyle jest `service_id` w paczkach; część
kursówek ma różnych przewoźników w różne dni (15/02, C/03, 5/02…). Po przejściu na Vite
proxy zniknęło, a roster został „zamrożony” i ręcznie poprawiany.

**Poprawki**

- `scripts/lib/dutyOperatorSplit.ts` + `scripts/build-duty-operators.ts`
  (`npm run duty:operators`) — **ta sama reguła, co pierwotne proxy**, 1:1 (fflate, CSV
  z cudzysłowami, BOM/CRLF, `formatDutyCode`), plus strażniki paczek (brak `trips.txt`,
  za mało kluczy → exit 2), `--dry-run`, `--check` (exit 1, gdy zapisany roster ≠ wyliczony),
  `--json`, `--full <zip>` do kontroli `service_id` z paczki pełnej. Zapisuje oba pliki
  (`dutyOperators` + `patterns[].duties[].operator` + `manualCorrections`), bez zmian w
  pozostałych polach migawki.
- `src/data/duty-operator-overrides.json` — **jedyne** miejsce ręcznych korekt
  (na razie: 15/02 → MZUK w `RS`). Nakładane po podziale, per typ dnia, dla każdego
  wydania w paczkach; `manualCorrections` w migawce powstaje z niej automatycznie
  (z polem `before` = przewoźnik z paczek).
- `.github/workflows/duty-operators.yml` — regeneracja na runnerze (sandbox nie ma
  dostępu do gtfs.walbrzych.eu): pobiera paczki, generuje, **testy + typecheck przed
  commitem** na tę samą gałąź; po `main` dodatkowo odpala `deploy.yml`. Trigger: push
  zmieniający regułę/korekty albo ręcznie („Run workflow”, opcja `dry_run`).
- `src/lib/engine/brigadeVerification.ts` — fallback, gdy roster nie zna `service_id`:
  najpierw **ten sam typ dnia** z sufiksu (`_SO` → wariant SO z innego wydania), potem
  `RS`, potem pierwszy klucz. Dzięki temu listopadowe wzorce 387_* i przyszłe wydania
  (389_*) rozwiązują się poprawnie także w soboty/niedziele.
- `DUTY_SCHEMA_VERSION` → `…-v5-full` (przewoźnik jest wypiekany w kursy przy parsowaniu;
  bez podbicia przeglądarka trzyma stare wartości do 12 h).

**Wynik regeneracji 2.12.2026** (commit bota na gałęzi, generator + testy zielone):

|                               | przed          | po                                                     |
| ----------------------------- | -------------- | ------------------------------------------------------ |
| Klucze `service_id\|kursówka` | 352            | **177**                                                |
| Wydania rozkładu              | 387_\*, 388_\* | **388\_\*** (387 = listopad, nie ma go już w paczkach) |
| `388_RS\|15/02`               | mzuk (korekta) | **mzuk** — paczki mówią to samo (`before: mzuk`)       |
| `388_RS\|18/02`               | mzuk           | **ska** — jedyna zmiana wartości z paczek              |
| Pozostałe 388_\*              | —              | bez zmian (ten sam zbiór kluczy)                       |
| Wzorce 387_\* w migawce       | —              | zostają z dotychczasowymi przewoźnikami (lista)        |

**Testy**

- `npm run test:duty-operator-split` (nowy) — syntetyczne paczki: BOM/CRLF/cudzysłowy,
  różna kolejność kolumn, `15/02` / `15-2` / `15/2`, puste `block_id`; kolejność kluczy
  i kolizje ŚKA→MZUK; korekty per typ dnia (zmiana, nowy klucz, no-op); zapis migawki;
  cały CLI (`--dry-run`, `--check`, `--no-overrides`, `--full`, `--json`, strażniki).
- `npm run test:duty-operators` — spójność obu plików, 15/02 → MZUK w `RS` dla **każdego**
  wydania w rosterze (test nie zakłada 387/388), `manualCorrections` = korekty z pliku,
  fallback per typ dnia (`399_NS` → wariant NS), listopad przez wzorce 387_*.
