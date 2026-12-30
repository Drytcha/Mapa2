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
import "./app/installPrompt";
import { preloadKursowki, shouldEagerLoadKursowki } from "./lib/kursowkiPreload";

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
// Kursówki mają być widoczne od razu po kliknięciu rail „Kursowki i brygady”,
// nie po kilkusetmiliskundowym parsowaniu GTFS. Dlatego preload startuje **od razu**
// po renderze (równolegle z mapą; parsowanie idzie w Workerze), a nie dopiero
// w idle — `preloadKursowki` grzeje chunki widoku, linie i katalog brygad
// dzisiejszego dnia. Przy Save-Data / 2g zostaje oszczędna ścieżka idle niżej.
const eagerKursowki = shouldEagerLoadKursowki();
if (eagerKursowki) void preloadKursowki();

const scheduleIdle =
  typeof window.requestIdleCallback === "function"
    ? window.requestIdleCallback.bind(window)
    : (cb: () => void) => window.setTimeout(cb, 400);
const role = loadRole();
const prefetchKeys = startupPrefetchKeys(role);
scheduleIdle(() => {
  prefetchBuiltInData(prefetchKeys.filter((key) => key !== "dutySnapshot"));
  prefetchDutySnapshotForRole(role);
  // Kursowki: `KursowkiDialog` w MapPlanerApp jest lazy i dotychczas pobieral
  // sie dopiero przy pierwszym kliknieciu — a otwarcie ciagnie od razu kilka
  // chunkow naraz (KursowkiDialog ~88 kB + brigades, Modals,
  // DutyMileageCalculator...), stad dlugie
  // ladowanie przy pierwszym wejsciu do widoku. `import()` po pierwszej klatce
  // grzeje ten sam graf chunkow (identyczny modul, co lazy w MapPlanerApp)
  // oraz cache `getGtfsLines()`, wiec widok otwiera sie od razu.
  // Rail „Kursowki i brygady" jest widoczny dla kazdej roli, wiec preload
  // nie jest warunkowany rola. `CoursePreviewCard` (14 kB) to druga
  // czesc tego samego przeplywu — podglad kursu po kliknieciu kursowki.
  void import("./components/KursowkiDialog");
  void import("./components/CoursePreviewCard");
  void import("./lib/engine/gtfsStore")
    .then((module) => module.getGtfsLines())
    .catch(() => undefined);
});

// Powłoka offline: rejestracja po `load`, po migawkach w tle. Service Worker
// nie jest krytyczny dla działania — jego brak tylko pozbawia offline'u.
registerServiceWorker();
