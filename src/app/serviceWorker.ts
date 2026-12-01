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
        .catch(() => {
          // Brak Service Workera nie może psuć aplikacji — działa jak dotychczas.
        });
    },
    { once: true },
  );
}
