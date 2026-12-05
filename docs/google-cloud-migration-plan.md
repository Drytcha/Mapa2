# Migracja historii Mapa2 do Google Cloud — plan roboczy

Status: Firestore `(default)` w Warszawie i prywatny staging Cloud Run działają. Izolowane testy zweryfikowały zapytania Firestore, źródło danych z Cloud Run, odczyt/zapis oraz pojedyncze wywołanie Scheduler → Cloud Run → Firestore (125 zapisów). Test nie dowodzi gotowości produkcyjnej ani kosztu przy pełnym obciążeniu. Produkcyjne D1 i zbieracz Cloudflare nadal działają; Google nie zbiera cyklicznie. Użytkownik zrezygnował z przenoszenia starej historii. Nie usuwać jej z Cloudflare.

## Zakres i zgodność

- W nowej historii zachować strukturę wszystkich pięciu tabel z `worker/schema.sql`: `trip_observations`, `hourly_observations`, `stop_observations`, `stop_observation_details`, `vehicle_position_observations`, w tym klucze, nullable pola i `raw_json`. Istniejących danych nie importujemy ani nie usuwamy; filtrować PRZ/WY/ZJ w zapisie i wynikach jak obecnie, nie wykluczać S1–S4.
- Zachować kontrakty `/api/history/health`, `positions`, `stops`, `hours`, `trips`, walidację, sortowanie i paginację. Szczególnie uwzględnić złączenie szczegółów przystanków także po `observed_ms` oraz `fromMs` i `compact` w pozycjach.
- Zachować semantykę istniejącego zbierania i zaplanować retencję, nie przepisywać jej bez testów równoważności. Aktywność pojazdu pozostaje heurystyką świeżości GPS, nie potwierdzeniem zalogowania. Pusta paczka nie powinna tworzyć rekordów.
- Firestore nie jest SQL: potrzebuje zaprojektowania indeksów, deterministycznych identyfikatorów dokumentów, transakcyjnych aktualizacji i odrębnej implementacji zapytań. Sprawdzić limity rozmiaru dokumentu i indeksowania `raw_json`, kolejność i koszty paginacji. Nie zakładać, że bezpośrednie tłumaczenie zapytań będzie efektywne.
- Zapewnić eksport w formacie umożliwiającym odtworzenie wszystkich pól i kluczy w D1; Firestore managed export sam w sobie nie jest importem SQL do D1.

## Przed wdrożeniem

1. Zmierzyć liczby rekordów i wielkości tabel D1 oraz typowe użycie endpointów. Oszacować import, dzienne zapisy, odczyty, retencję i transfer Firestore; uwzględnić indeksy i narzut oraz fakt, że alert budżetowy nie jest limitem.
2. Zaimplementować serwis Cloud Run, dostęp do Firestore z konta usługi o minimalnych uprawnieniach, oraz zabezpieczony endpoint zbieracza wywoływany przez Cloud Scheduler z OIDC. Publiczne API historii musi mieć ograniczenia chroniące przed nadużyciami i kosztami. Frontend GitHub Pages musi mieć odpowiednie URL i CORS.
3. Przetestować lokalnie i na odizolowanych danych: wszystkie endpointy, filtry, paginację, powtórne próbki, aktualizacje kursów, okres bez autobusów, retencję oraz eksport i odtworzenie nowej historii.
4. Przygotować wdrożenie bez długoterminowych kluczy w czacie: użytkownik uruchamia sprawdzone polecenia w Google Cloud Shell lub osobno konfiguruje federację GitHub OIDC. Nie wdrażać ani nie nadawać uprawnień bez świadomego zatwierdzenia.

## Przełączenie bez importu starych danych

1. Stara historia pozostaje w D1 i **nie pojawi się** w nowym backendzie. Potwierdzić, że użytkownik akceptuje początek historii od przełączenia. Nie eksportować ani nie usuwać jej bez osobnej decyzji.
2. Przed udostępnieniem API wdrożyć i przetestować ochronę przed nadużyciem, ograniczenia zapytań oraz realistyczny koszt; CORS, budżet Google i ograniczenie instancji nie są twardymi limitami wydatków. Jedna opcja to Cloud Armor + zewnętrzny load balancer i ingress Cloud Run ograniczony do load balancera; to dodatkowe opłaty i osobna decyzja. Nie publikować niechronionego API tylko po to, by przyspieszyć start.
3. Przećwiczyć zapis i odczyt przy rzeczywistym wolumenie, eksport i przywrócenie nowej historii oraz monitorowanie. Ustalić retencję: w prototypie nie ma automatycznego usuwania danych. Zweryfikować indeksy i wyłączenie indeksowania dużych pól `raw_json` bez naruszania innych indeksów.
4. Przed właściwym przełączeniem zatrzymać stary cron i zaczekać na jego zakończenie, następnie uruchomić Google Scheduler co minutę i przełączyć frontend po testach. Zanotować czas oraz ewentualną lukę w zbieraniu. Przy rollbacku zachować lub przenieść dane, które powstały już w Google, zanim stary zbieracz zostanie wznowiony.
5. Monitorować błędy, liczbę próbek i koszty. Z dużym wyprzedzeniem przed 7 marca 2027 wykonać i zweryfikować przenośny eksport poza projekt próbny; nie zakładać, że zasoby przetrwają koniec okresu próbnego.
