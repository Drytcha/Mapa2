/**
 * Rejestracja Service Workera.
 *
 * Sam Service Worker (strategie cache'owania) to `src/app/sw.template.js`,
 * emitowany do `sw.js` w buildzie przez `serviceWorkerPlugin`. Tutaj tylko
 * decydujemy, *czy* go włączyć: celowo nie rejestrujemy go w dev-serwerze
 * (HMR i cache nie idą w parze) ani w buildzie jednoplikowym (brak assetów).
 *
 * Rejestracja jest wyłączona:
 * - w dev-serwerze (`import.meta.env.DEV`) — HMR i cache nie idą w parze,
 * - w buildzie jednoplikowym — nie ma `/assets/*` do cache'owania,
 * - gdy przeglądarka nie wspiera Service Workerów.
 */
/** Słabe łącze / tryb oszczędzania danych: nie grzejemy ~3 MB chunków w tle. */
function weakConnection(): boolean {
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (connection?.saveData) return true;
  return connection?.effectiveType === "2g" || connection?.effectiveType === "slow-2g";
}

export function registerServiceWorker(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (import.meta.env.DEV) return;

  window.addEventListener(
    "load",
    () => {
      // Ścieżka względem `BASE_URL` (GitHub Pages serwuje aplikację pod /Mapa2/).
      const swUrl = `${import.meta.env.BASE_URL}sw.js`;
      void navigator.serviceWorker
        .register(swUrl, { scope: import.meta.env.BASE_URL })
        .then((registration) => {
          // Faza 2 precache: instalacja SW pobiera tylko graf wejścia, a reszta
          // (~3 MB leniwych chunków) rusza dopiero stąd — po idle, gdy strona
          // stoi i nie konkuruje o pasmo z pierwszym rysowaniem. Przy pierwszej
          // wizycie aktywacja trwa chwilę, więc czekamy na `activated`.
          const nudgeRestPrecache = () => {
            // Na Save-Data / 2g nie pobieramy reszty chunków w tle — każdy
            // z nich i tak wyląduje w cache przy pierwszym użyciu (cache-first
            // dla `/assets/*`), a oszczędzanie pasma jest ważniejsze niż
            // gotowość offline wszystkich widoków od razu.
            if (weakConnection()) return;
            const post = () => registration.active?.postMessage({ type: "PRECACHE_REST" });
            const scheduleIdle = (callback: () => void): void => {
              if (typeof window.requestIdleCallback === "function") {
                window.requestIdleCallback(callback);
              } else {
                window.setTimeout(callback, 4000);
              }
            };
            scheduleIdle(() => {
              if (registration.active) {
                post();
                return;
              }
              registration.installing?.addEventListener("statechange", () => {
                if (registration.active) post();
              });
            });
          };
          nudgeRestPrecache();
          const offer = () => {
            if (
              !registration.waiting ||
              !navigator.serviceWorker.controller ||
              document.getElementById("mapa-update")
            )
              return;
            const banner = document.createElement("aside");
            banner.id = "mapa-update";
            banner.setAttribute("role", "status");
            banner.className =
              "fixed bottom-3 left-14 right-3 z-[5000] rounded-xl bg-surface p-3 text-body text-ink shadow-xl sm:max-w-sm";
            banner.textContent = "Dostępna jest nowa wersja Mapa2. Aktualizacja przeładuje stronę.";
            const apply = document.createElement("button");
            apply.textContent = "Aktualizuj teraz";
            apply.className = "mt-2 rounded-lg bg-brand p-2 text-on-brand";
            const later = document.createElement("button");
            later.textContent = "Później";
            later.className = "ml-2 p-2";
            later.onclick = () => banner.remove();
            apply.onclick = () => {
              if (!registration.waiting) {
                window.location.reload();
                return;
              }
              navigator.serviceWorker.addEventListener(
                "controllerchange",
                () => window.location.reload(),
                { once: true },
              );
              registration.waiting.postMessage("ACTIVATE_UPDATE");
            };
            banner.append(document.createElement("br"), apply, later);
            document.body.append(banner);
          };
          const watch = () => registration.installing?.addEventListener("statechange", offer);
          registration.addEventListener("updatefound", watch);
          watch();
          offer();
        })
        .catch(() => {
          // Brak Service Workera nie może psuć aplikacji — działa jak dotychczas.
        });
    },
    { once: true },
  );
}
