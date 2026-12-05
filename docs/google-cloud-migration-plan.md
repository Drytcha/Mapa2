# Migracja historii Mapa2 do Google Cloud — plan roboczy

Status: baza Firestore `(default)` została utworzona przez użytkownika; backend i migracja nie są jeszcze zaimplementowane ani wdrożone. Produkcyjne D1 i zbieracz Cloudflare pozostają źródłem prawdy.

## Zakres i zgodność

- Zachować dane wszystkich pięciu tabel z `worker/schema.sql`: `trip_observations`, `hourly_observations`, `stop_observations`, `stop_observation_details`, `vehicle_position_observations`, w tym klucze, nullable pola i `raw_json`. Nie usuwać starych danych technicznych podczas importu; filtrować PRZ/WY/ZJ w zapisie i wynikach jak obecnie, nie wykluczać S1–S4.
- Zachować kontrakty `/api/history/health`, `positions`, `stops`, `hours`, `trips`, walidację, sortowanie i paginację. Szczególnie uwzględnić złączenie szczegółów przystanków także po `observed_ms` oraz `fromMs` i `compact` w pozycjach.
- Przenieść istniejącą logikę zbierania i retencji, nie przepisywać jej bez testów równoważności. Aktywność pojazdu pozostaje heurystyką świeżości GPS, nie potwierdzeniem zalogowania. Pusta paczka nie powinna tworzyć rekordów.
- Firestore nie jest SQL: potrzebuje zaprojektowania indeksów, deterministycznych identyfikatorów dokumentów, transakcyjnych aktualizacji i odrębnej implementacji zapytań. Sprawdzić limity rozmiaru dokumentu i indeksowania `raw_json`, kolejność i koszty paginacji. Nie zakładać, że bezpośrednie tłumaczenie zapytań będzie efektywne.
- Zapewnić eksport w formacie umożliwiającym odtworzenie wszystkich pól i kluczy w D1; Firestore managed export sam w sobie nie jest importem SQL do D1.

## Przed wdrożeniem

1. Zmierzyć liczby rekordów i wielkości tabel D1 oraz typowe użycie endpointów. Oszacować import, dzienne zapisy, odczyty, retencję i transfer Firestore; uwzględnić indeksy i narzut oraz fakt, że alert budżetowy nie jest limitem.
2. Zaimplementować serwis Cloud Run, dostęp do Firestore z konta usługi o minimalnych uprawnieniach, oraz zabezpieczony endpoint zbieracza wywoływany przez Cloud Scheduler z OIDC. Publiczne API historii musi mieć ograniczenia chroniące przed nadużyciami i kosztami. Frontend GitHub Pages musi mieć odpowiednie URL i CORS.
3. Przetestować lokalnie i na odizolowanych danych: wszystkie endpointy, filtry, paginację, powtórne próbki, aktualizacje kursów, okres bez autobusów, retencję, import i eksport powrotny. Porównać wyniki ze źródłowym D1.
4. Przygotować wdrożenie bez długoterminowych kluczy w czacie: użytkownik uruchamia sprawdzone polecenia w Google Cloud Shell lub osobno konfiguruje federację GitHub OIDC. Nie wdrażać ani nie nadawać uprawnień bez świadomego zatwierdzenia.

## Przeniesienie i przełączenie

1. Przed zmianami wykonać i zweryfikować kopię wszystkich tabel D1 w prywatnym miejscu; nie publikować historii w repozytorium. D1 nadal zbiera dane podczas wstępnego importu.
2. Wgrać kopię do Firestore, zweryfikować liczniki, klucze i wartości, w tym przykłady zapytań i odtwarzania. Import musi być powtarzalny i odporny na duplikaty.
3. Na czas końcowego przełączenia zatrzymać stary cron, zaczekać na zakończenie uruchomień, wykonać końcowy eksport/uzgodnienie wszystkich zmienionych rekordów (nie tylko nowych pozycji, bo kursy i agregaty aktualizują się), zweryfikować go i dopiero wtedy uruchomić nowy cron. Zaplanować krótkie okno bez zbierania i sprawdzić ewentualną lukę; nie uruchamiać obu zbieraczy jednocześnie jako aktywnych źródeł.
4. Przełączyć frontend/API po testach produkcyjnych. Zachować D1 i możliwość powrotu; przy rollbacku trzeba przenieść także zmiany powstałe już w Google, zanim stary zbieracz zostanie wznowiony.
5. Monitorować błędy, liczbę próbek i koszty. Przed 7 marca 2027 wykonać i zweryfikować eksport poza projekt próbny; nie zakładać, że zasoby przetrwają koniec okresu próbnego.
