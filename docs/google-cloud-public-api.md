# Publiczne API historii — przygotowanie

Decyzja użytkownika: na okres około trzech miesięcy akceptuje szacunkowy koszt
Cloud Armor Standard oraz zewnętrznego Application Load Balancer z kredytu Google
Cloud. To nie jest zgoda na zmianę planu płatności. Opłata za forwarding rule
(~0,025 USD/godzinę) oraz politykę i reguły (~5 USD/mies. za politykę i
1 USD/mies. za regułę) jest naliczana również niezależnie od ruchu. Dochodzą
transfer, żądania, Cloud Run, Firestore, indeksy i inne opłaty; wycena jest
orientacyjna, zależy od aktualnych stawek, konfiguracji i wykorzystania kredytu.
Budżet 100 zł jest alertem, a nie limitem. Wszystkie zasoby trzeba potem
zidentyfikować i usunąć lub wyłączyć zgodnie z osobną decyzją.

## Warunki wdrożenia

- Osobna prywatna usługa zbieracza: Cloud Scheduler OIDC, osobne konto z
  uprawnieniami zapisu, brak publicznego dostępu; jeden minutowy cron dopiero
  po uzgodnieniu przełączenia. Testy jednorazowe nie dowodzą ciągłości działania.
- Osobna usługa API, z kontem tylko do odczytu, bez zbieracza. Jej Cloud Run
  musi mieć ingress `internal-and-cloud-load-balancing`, aby publiczny adres
  `run.app` nie pozwalał obejść Cloud Armor. Weryfikować to rzeczywistym testem.
- HTTPS wymaga odpowiedniej domeny i certyfikatu. Google-managed certificate
  wymaga publicznego DNS wskazującego na IP load balancera; nie zmieniać DNS
  obecnej strony ani nie zakładać dostępu do domeny. Wydanie może się opóźnić.
- Cloud Armor na backendzie powinien ograniczać ruch do `/api/history/` i mieć
  regułę ograniczania częstotliwości; dobrać progi i zweryfikować normalny ruch
  oraz błędy 429. Nie eksponować endpointów wewnętrznych. Ograniczenia Armor
  są przybliżone, nie są limitem rozliczeń ani gwarancją przeciw rozproszonemu
  nadużyciu. Osobno ustawić alerty i obserwować odczyty, koszty i błędy.
- Przygotować indeksy pod produkcyjny prefiks, zwłaszcza wyjątek `raw_json`,
  bez usuwania innych indeksów. Sprawdzić zapytania z realnymi danymi i
  rzeczywisty koszt. Odtwarzanie danych z eksportu nadal wymaga testu.
- Nie przełączać frontendu ani nie zatrzymywać Cloudflare, zanim API nie
  przejdzie testów TLS, CORS, API, paginacji i zabezpieczeń; zaplanować okno,
  powrót i eksport przed końcem próby. Istniejąca historia D1 nie jest
  importowana ani usuwana.

Źródła: https://cloud.google.com/load-balancing/pricing,
https://cloud.google.com/vpc/network-pricing,
https://docs.cloud.google.com/run/docs/securing/ingress,
https://docs.cloud.google.com/armor/docs/rate-limiting-overview,
https://docs.cloud.google.com/load-balancing/docs/ssl-certificates/google-managed-certs.
