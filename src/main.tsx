import { WhatsNew } from "./components/WhatsNew";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app/globals.css";
import { installEmbeddedGtfs } from "./embeddedGtfs";
import { prefetchBuiltInData } from "./lib/engine/builtInData";
import { prefetchDutySnapshotForRole } from "./lib/engine/brigadeVerification";
import { warmUpStorage } from "./lib/engine/storage";
import { startupPrefetchKeys } from "./lib/startupPrefetch";
import { loadRole } from "./lib/stores/rolePreferences";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { registerServiceWorker } from "./app/serviceWorker";

installEmbeddedGtfs();
// Baza IndexedDB (rozklad, obserwacje GPS) otwiera sie od razu, rownolegle
// z pobieraniem i parsowaniem GTFS — nie blokuje pierwszego ekranu.
warmUpStorage();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary scope="app">
      <App />
    </ErrorBoundary>
    <ErrorBoundary scope="WhatsNew">
      <WhatsNew />
    </ErrorBoundary>
  </StrictMode>,
);

// Migawki (przystanki, sygnalizacja, brygady) są potrzebne dopiero po pierwszym
// rysowaniu mapy. Pobieramy je w tle, po oddaniu klatki — nie konkurują wtedy
// z krytycznym chunkiem GTFS o pasmo i wątek główny. **Zestaw zależy od roli**
// (`startupPrefetchKeys`): pasażer nie potrzebuje sygnalizacji, zawracania ani
// migawki brygad (razem ~22 kB gzip), a te pliki i tak trafiałyby do jego
// pamięci bez pożytku.
const scheduleIdle =
  typeof window.requestIdleCallback === "function"
    ? window.requestIdleCallback.bind(window)
    : (cb: () => void) => window.setTimeout(cb, 400);
const role = loadRole();
const prefetchKeys = startupPrefetchKeys(role);
scheduleIdle(() => {
  prefetchBuiltInData(prefetchKeys.filter((key) => key !== "dutySnapshot"));
  prefetchDutySnapshotForRole(role);
});

// Powłoka offline: rejestracja po `load`, po migawkach w tle. Service Worker
// nie jest krytyczny dla działania — jego brak tylko pozbawia offline'u.
registerServiceWorker();
