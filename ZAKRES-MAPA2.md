# Mapa2 — ustalenia dla wspólnego wydania

Baza: 2f961fc. Dokument opisuje wymagania, nie stan wdrożenia. Numery odpowiadają ankiecie. Jedna publikacja po integracji, bez osobnych wdrożeń modułów.

## 1–11. Interfejs
Wałbrzych i okolice, wszystkie role. Ostatni widok, domyślnie motyw urządzenia. Zachować stary pasek i wygląd, poprawić czytelność. Konto na dole, nad nim ustawienia, bez dolnej strzałki i panelu powitalnego. Status GPS, Mybus i źródła w „i” z zachowaniem licencji. Telefon: pełna szerokość, zamykanie po wyborze trasy tylko na telefonie.

## 12–24. Mapa i linie
Jasna, ciemna, OSM, satelita, opcjonalna szkoleniowa do oceny. Pytanie o GPS na starcie, śledzenie po włączeniu. Na trasie tylko jej przystanki i autobusy tej linii. Sygnalizacja, przystanki na żądanie i tymczasowe, strzałki. Linia → kierunek → wariant. Dwa kolory kierunków, strzałki i grubszy główny przebieg. Bez opisów i porównania wariantów. Wszystkie rodzaje kursów do oceny. S1–S4 tylko Planista i Dyspozytor.

## 25–40. Przystanki i brygady
Mniejsze ikony z kierunkiem, numeracja w nauce. Karta: nazwa, linie, odjazdy, pełny rozkład, opóźnienia, brygada, firma, ulubione, start/cel, zdjęcie jeśli dostępne. Kliknięcie odjazdu nie otwiera całego przebiegu. Kursówki i kalendarz jak w bazie; zapamiętać filtr MZUK/ŚKA/wszyscy. Wiersz brygady: numer, firma, godziny i miejsca startu/końca, liczba kursów, km, linie, pojazd. Kurs: linia, oś czasu, krańce, czas, dystans, liczba przystanków, przebieg/mapa/symulacja. Przerwy, status czasowy, przewijanie po rozwinięciu, ponowny klik zwija. Mapa brygady: wszystkie, unikalne przebiegi lub jeden kurs.

## 41–57. Symulacja
Skok między przystankami lub płynna jazda po geometrii; strzałka, północ lub obrót, czas GTFS lub stała prędkość, suwak, kilkusekundowy postój. Bez głosu i osobnego pełnego ekranu. HUD: linia, kierunek, bieżący i następny przystanek, dystans do niego, liczba pozostałych, prędkość, brygada, postęp i najbliższy manewr. Skok po kliknięciu geometrii. Jeden kurs albo cała brygada. Bez modułu Nauka tras, postępów, egzaminów i powtórek. Pozostaje symulacja.

## 58–69. GPS i konta
Połączyć źródła GPS bez duplikatów. Tylko rzeczywiste pozycje, nieaktualne przyciemniać, usuwać po 3 min. Śledzenie pojazdu. Marker: linia, numer taborowy, brygada, prędkość, opóźnienie, kierunek, firma. Źródło przypisania brygady tylko dla Planisty i Dyspozytora. Gość, Dyspozytor, Planista (= Administrator). Bez profilu kierowcy. Pozostawić dotychczasowe logowanie; zmiany kont w przyszłości. Nie usuwać opisów ustawień. Uprawnienia chronionych operacji weryfikować na serwerze.

## 70–82. Planista i dyspozytor
Kreator ZIP jak w bazie. Nazwy, mapa i rysowanie, przeciąganie kolejności. Jeden istniejący edytor rozszerzony o funkcje poprawy tras, bez duplikowania modułu. Zamknięta baza nowych tras. Zapis lokalny i publikacja GitHub, konflikty GTFS wymagają zatwierdzenia. Kalkulator: zakres godzin brygady, km GTFS/GPS/poprawione obok siebie, dojazdy i zjazdy do zajezdni, odejmowanie kursów, podział brygady na kierowców i pojazdy.

## 83–100. Dokumenty, dane i utrzymanie
PDF linii, wariantu, kursu, brygady (także z mapami), przystanków z godzinami, rozkładu, kilometrów, porównania i nauki. Wybór podkładu, A4 poziomo lub A3, numeracja i legenda. Historia przejazdów dla wszystkich poza gościem. Archiwum GTFS: zmiany linii, kursów, godzin, geometrii, przystanków, km, brygad i firm; bez alertów o poznanych trasach. Porównać dane obu wersji przed migracją. Zachować Pages, Worker, D1, synchronizację, historię i automatyzacje. Optymalizacje ładowania, GPS, pamięci, markerów i przetwarzania. PWA, komunikat z przyciskiem aktualizacji, blokada wygaszania podczas symulacji. Offline: rozkłady, kursówki, zapisane trasy; bez pobierania linii.
