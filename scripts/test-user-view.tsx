import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CoursePreviewCard from "../src/components/CoursePreviewCard";
import CourseNavigationHud from "../src/components/CourseNavigationHud";
import BusSearch from "../src/components/BusSearch";
import KursowkiDialog from "../src/components/KursowkiDialog";
import MapInfoSidebar from "../src/components/MapInfoSidebar";
import {
  BusStopCard,
  LiveBusCard,
  LiveFleetControl,
  MapQuickBar,
} from "../src/components/MapOverlaysLazy";
import { MapControls } from "../src/components/MapControls";
import { buildBusMarker } from "../src/lib/busMarker";
import { buildCourseNavRoute, evaluateCourseNavigation } from "../src/lib/courseNavigation";
import { EMPTY_ROUTE } from "../src/lib/data";
import { DEFAULT_VISIBILITY } from "../src/lib/visibility";
import { warsawMinutesToMs } from "../src/lib/core/time";
import type { CoursePreview } from "../src/lib/engine/gtfsStore";
import type { BusStop, LiveBusVehicle } from "../src/lib/types";

const noop = () => {};
const baseSidebarProps = {
  open: true,
  onClose: noop,
  theme: "light" as const,
  onToggleTheme: noop,
  kursowkiOpen: false,
  linesOpen: false,
  onOpenKursowki: noop,
  onOpenLines: noop,
  onOpenPlanner: noop,
  onOpenSteps: noop,
  onOpenFleet: noop,
  onOpenReport: noop,
  onOpenSettings: noop,
  onOpenPdf: noop,
  pdfDisabled: true,
  onRoleChange: noop,
  showLiveBuses: true,
  onToggleLiveBuses: noop,
  operatorFilter: "all" as const,
  onOperatorFilter: noop,
  liveVehicles: [],
  liveTraffic: null,
  liveLoading: false,
  onRefreshLive: noop,
  mapStopCount: 0,
  busLoading: false,
  onRefreshBusStops: noop,
  visibility: DEFAULT_VISIBILITY,
  onVisibilityChange: noop,
  signalCount: 0,
  turnaroundCount: 0,
  mapStyle: "dark" as const,
  onMapStyle: noop,
  onFit: noop,
  locationStatus: "idle" as const,
  userLocation: null,
  followingUser: false,
  onLocate: noop,
  onRetryLocation: noop,
  onOpenTripPlanner: noop,
  route: EMPTY_ROUTE,
};
const user = renderToStaticMarkup(
  <MapInfoSidebar {...baseSidebarProps} role="traveler" isPlanner={false} />,
);
// Pasażer nie widzi MODUŁÓW planisty (Planer, Dyspozytor, Kalkulator km).
// Widzi natomiast samo wejście do logowania służbowego: bez niego, w PWA bez
// paska adresu, planista nie miał żadnej drogi do panelu (`?planista=1` było
// jedyną i niedostępną). Wejście jest ikoną z etykietą dla czytnika ekranu.
assert.doesNotMatch(user, /Planista|Planer|Dyspozytor|Podróżny/i);
assert.doesNotMatch(user, /Kalkulator km/);
assert.match(user, /Kursówki/);
assert.match(user, /Linie/);
const planner = renderToStaticMarkup(
  <MapInfoSidebar {...baseSidebarProps} role="planner" isPlanner={true} />,
);
assert.match(planner, /Planista/);
assert.match(planner, /Planer/);

const course = {
  tripId: "t",
  dateId: "20261119",
  routeShort: "7",
  routeLong: "7",
  headsign: "Centrum",
  dutyCode: "7/01",
  operatorKey: "other",
  operatorName: "Inny",
  color: "#000000",
  textColor: "#ffffff",
  startMs: 0,
  endMs: 3600000,
  distanceMeters: 12500,
  path: [],
  polylines: [],
  approximate: false,
  unresolvedGaps: 0,
  stops: [
    {
      id: "a",
      name: "Start",
      lat: 50,
      lon: 16,
      sequence: 1,
      arrivalMs: 0,
      departureMs: 0,
      afterMidnight: false,
    },
    {
      id: "b",
      name: "Koniec",
      lat: 50,
      lon: 16,
      sequence: 2,
      arrivalMs: 3600000,
      departureMs: 3600000,
      afterMidnight: false,
    },
  ],
} satisfies CoursePreview;
const card = renderToStaticMarkup(
  <CoursePreviewCard
    course={course}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
  />,
);
assert.doesNotMatch(card, /12,5 km/);
assert.match(card, /przystanków/);
assert.match(card, /course-preview-sidebar-root/);
assert.match(card, /course-drawer-collapse/);
// Panel kursu jest delikatnie węższy, żeby widzieć więcej mapy — bez zmiany
// wszystkich informacji (czas, kierunek, przystanki).
assert.match(card, /md:w-\[300px\]/, "panel kursu ma 300 px zamiast 336 px");
assert.doesNotMatch(card, /md:w-\[336px\]/, "stara, szersza wersja panelu nie wróciła");

// Symulacja telefonu (< 768px): prawy sidebar startuje zwinięty z uchwytem po prawej krawędzi,
// dzięki czemu cała mapa trasy jest od razu widoczna.
(globalThis as unknown as { window?: unknown }).window = {
  matchMedia: () => ({ matches: false }),
};
const mobileCard = renderToStaticMarkup(
  <CoursePreviewCard
    course={course}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
  />,
);
assert.match(
  mobileCard,
  /course-drawer-toggle/,
  "na telefonie renderuje uchwyt do wysuwania prawego sidebara",
);
assert.match(
  mobileCard,
  /data-open="false"/,
  "na telefonie prawy sidebar startuje zwinięty, nie zasłaniając mapy",
);

// Na telefonie po wysunięciu panelu przyciemniamy tylko wąski pas mapy obok
// panelu (mapa z trasą zostaje widoczna), a nie cały ekran.
(globalThis as unknown as { window?: unknown }).window = {
  matchMedia: () => ({ matches: true }),
};
const openMobile = renderToStaticMarkup(
  <CoursePreviewCard
    course={course}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
  />,
);
assert.match(openMobile, /data-open="true"/);
assert.match(
  openMobile,
  /w-\[calc\(100%-min\(300px,84vw\)\)\]/,
  "przyciemnienie tylko obok panelu",
);
assert.doesNotMatch(
  openMobile,
  /absolute inset-0 bg-black\/25/,
  "nie przyciemniamy całej mapy na telefonie",
);
delete (globalThis as unknown as { window?: unknown }).window;
delete (globalThis as unknown as { window?: unknown }).window;

// ── Trasa do wybranego przystanku (podróżny wysiada wcześniej niż na pętli) ──
const coursePath: [number, number][] = [
  [50.77, 16.28],
  [50.77, 16.29],
  [50.77, 16.3],
];
const timedCourse = {
  ...course,
  polylines: [coursePath],
  path: coursePath,
  stops: [
    {
      id: "a",
      name: "Start",
      lat: 50.77,
      lon: 16.28,
      sequence: 1,
      arrivalMs: 0,
      departureMs: 0,
      afterMidnight: false,
    },
    {
      id: "b",
      name: "Pośredni",
      lat: 50.77,
      lon: 16.295,
      sequence: 2,
      arrivalMs: 600_000,
      departureMs: 600_000,
      afterMidnight: false,
    },
    {
      id: "c",
      name: "Koniec",
      lat: 50.77,
      lon: 16.3,
      sequence: 3,
      arrivalMs: 1_200_000,
      departureMs: 1_200_000,
      afterMidnight: false,
    },
  ],
} satisfies CoursePreview;

const requestCourse: CoursePreview = {
  ...timedCourse,
  stops: timedCourse.stops.map((stop, index) =>
    index === 1 ? { ...stop, onRequest: true } : stop,
  ),
};
const requestCard = renderToStaticMarkup(
  <CoursePreviewCard
    course={requestCourse}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
  />,
);
assert.match(requestCard, /data-testid="course-preview-stop-request"/);
assert.match(requestCard, /Na żądanie/);
assert.match(requestCard, /N\/Z/);
assert.equal(
  requestCard.match(/data-testid="course-preview-stop-request"/g)?.length,
  1,
  "tylko przystanek na żądanie dostaje znacznik w liście kursu",
);

const targets: Array<number | null> = [];
const withTarget = renderToStaticMarkup(
  <CoursePreviewCard
    course={timedCourse}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
    targetStopIndex={1}
    onSelectRouteTarget={(index) => targets.push(index)}
  />,
);
assert.match(
  withTarget,
  /Trasa do przystanku/,
  "panel pokazuje podsumowanie dojazdu do wybranego przystanku",
);
assert.match(withTarget, /Pośredni/, "wybrany przystanek jest nazwany");
assert.match(withTarget, /Tu wysiadasz/, "wybrany przystanek jest wyróżniony na osi kursu");
assert.match(withTarget, /course-target-clear/, "jest powrót do całej trasy kursu");
// Węższy panel musi pomieścić podsumowanie dojazdu bez skracania treści.
assert.match(withTarget, /Na mapie widać dojazd do tego przystanku/);
assert.match(withTarget, /Dopasuj/);
assert.match(withTarget, /10 min jazdy/, "czas jazdy do przystanku liczony od startu kursu");
assert.match(
  withTarget,
  /course-preview-stop-center/,
  "obok wyboru trasy jest nadal podgląd przystanku na mapie",
);

const wholeCourse = renderToStaticMarkup(
  <CoursePreviewCard
    course={timedCourse}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
    onSelectRouteTarget={noop}
  />,
);
assert.doesNotMatch(wholeCourse, /Trasa do przystanku/, "bez wyboru nie ma podsumowania wycinka");
assert.match(
  wholeCourse,
  /Kliknij przystanek, aby zobaczyć trasę do niego/,
  "lista podpowiada, że klik pokazuje trasę do przystanku",
);

// Geometria: trasa do przystanku kończy się pod tym przystankiem, nie na pętli.
const { courseStopTarget, courseRoutePath } = await import("../src/lib/courseRoute");
assert.deepEqual(
  courseRoutePath(timedCourse),
  coursePath,
  "liczymy po tej samej geometrii, którą rysuje mapa",
);
const slice = courseStopTarget(timedCourse, 1);
assert.ok(slice, "wycinek do przystanku pośredniego istnieje");
assert.ok(Math.abs(slice!.path.at(-1)![1] - 16.295) < 0.0002, "linia kończy się pod przystankiem");
assert.ok(slice!.rideMs === 600_000, "jazda od startu do przystanku to 10 minut");
const toEnd = courseStopTarget(timedCourse, 2);
assert.ok(
  toEnd && Math.abs(toEnd.meters - 1_408) < 60,
  "do końca kursu jest ok. 1,4 km po tej szerokości geograficznej",
);

// ── 1. Ultra-kompaktowy prawy pasek narzędzi mapy (MapControls) ──
const controlsHtml = renderToStaticMarkup(
  <MapControls onZoomIn={noop} onZoomOut={noop} onFit={noop} onLocate={noop} locateState="idle" />,
);
assert.equal(
  (controlsHtml.match(/data-testid="map-controls-bar"/g) ?? []).length,
  1,
  "narzędzia po prawej stronie mapy są w jednym kompaktowym kontenerze",
);
for (const label of ["Wycentruj na mojej lokalizacji", "Przybliż mapę", "Oddal mapę"]) {
  assert.match(controlsHtml, new RegExp(`aria-label="${label}"`), `zachowany przycisk: ${label}`);
}
assert.doesNotMatch(
  controlsHtml,
  /Dopasuj trasę do widoku/,
  "bez aktywnej trasy nie zajmujemy miejsca guzikiem dopasowania",
);
const controlsWithFitHtml = renderToStaticMarkup(
  <MapControls
    onZoomIn={noop}
    onZoomOut={noop}
    onFit={noop}
    onLocate={noop}
    locateState="idle"
    showFit
  />,
);
assert.match(controlsWithFitHtml, /Dopasuj trasę do widoku/);
// Serce nie siedzi już w pionowym pasku narzędzi — jest osobną zakładką
// przyklejoną do prawej krawędzi mapy, bez napisu i bez licznika w treści.
const controlsWithoutFavoritesHtml = renderToStaticMarkup(
  <MapControls onZoomIn={noop} onZoomOut={noop} onFit={noop} onLocate={noop} locateState="idle" />,
);
assert.doesNotMatch(
  controlsWithoutFavoritesHtml,
  /data-testid="map-favorites-toggle"/,
  "serce ulubionych nie zajmuje miejsca w pionowym pasku narzędzi mapy",
);

// Serce przy krawędzi mapy zostało usunięte — ulubione mają jedno wejście
// (wiersz „Ulubione przystanki” w menu głównym). Eksport nie może wrócić,
// bo dublował to samo miejsce trzy razy.
const mapOverlaysExports = await import("../src/components/MapOverlays");
assert.equal(
  "MapEdgeFavoriteTab" in mapOverlaysExports,
  false,
  "zakładka serca przy krawędzi mapy nie może wrócić jako eksport",
);

// ── 2. Kompaktowy pasek na mapie (MapQuickBar) + wysuwany sidebar (MapInfoSidebar) ──
const sampleStops: BusStop[] = [
  {
    id: "tt-a",
    name: "Piłsudskiego - Plac Tuwima",
    lat: 50.76697,
    lon: 16.28661,
    lines: ["7", "9", "S1"],
    shelter: false,
    source: "timetable",
  },
  {
    id: "tt-b",
    name: "Sikorskiego - Teatr",
    lat: 50.769,
    lon: 16.283,
    lines: ["2", "11"],
    shelter: true,
    source: "timetable",
  },
];

const sampleVehicles: LiveBusVehicle[] = [
  {
    vehicleId: "404",
    model: "Solaris",
    operatorKey: "ska",
    operatorName: "ŚKA",
    operatorSource: "auto",
    routeName: "7",
    routeColor: "#1e6fbf",
    brigade: "01",
    dutyCode: "7/01",
    dutyStatus: "confirmed",
    dutyLine: "7",
    dutySource: "trip",
    kursowka: "7/01",
    tripId: "t7",
    lat: 50.77,
    lon: 16.28,
    bearing: 90,
    delaySeconds: 30,
    speedKmh: 24,
    headsign: "Koniec",
    timestamp: 0,
    upcomingStops: [],
  },
];

const quickBarHtml = renderToStaticMarkup(
  <MapQuickBar
    sidebarOpen={false}
    onToggleSidebar={noop}
    showLiveBuses={true}
    liveVehicles={sampleVehicles}
    busStops={sampleStops}
    onSelectBus={noop}
    onSelectStop={noop}
  />,
);
assert.match(quickBarHtml, /data-testid="map-sidebar-toggle"/, "ikonka do rozwijania sidebaru");
assert.match(quickBarHtml, /Otwórz panel boczny mapy/);
assert.match(
  quickBarHtml,
  /wyszukiwanie przystanku lub autobusu/i,
  "kompaktowa wyszukiwarka obok ikonki",
);

const sampleUserLocation = {
  lat: 50.77,
  lon: 16.28,
  accuracy: 10,
  altitude: 582,
  heading: null,
  speedKmh: 0,
  maxSpeedKmh: 0,
  distanceM: 12,
  timestamp: Date.now(),
};

const closedSidebarHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open={false}
    isPlanner={false}
    liveVehicles={sampleVehicles}
    mapStopCount={sampleStops.length}
    locationStatus="active"
    userLocation={sampleUserLocation}
  />,
);
assert.match(
  closedSidebarHtml,
  /data-open="false"/,
  "sidebar startuje zwinięty, odsłaniając 100% mapy",
);
assert.match(closedSidebarHtml, /inert=""/, "zwinięty sidebar jest nieaktywny dla tabulacji");

// Główny widok sidebara ("home") pokazuje zwięzłe skróty zamiast wszystkich przełączników naraz
const homeSidebarHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open={true}
    initialView="home"
    isPlanner={false}
    liveVehicles={sampleVehicles}
    mapStopCount={sampleStops.length}
    locationStatus="active"
    userLocation={sampleUserLocation}
  />,
);
assert.match(homeSidebarHtml, /data-open="true"/);
assert.match(homeSidebarHtml, /data-view="home"/);
assert.match(homeSidebarHtml, /data-testid="sidebar-settings"/);
assert.doesNotMatch(
  homeSidebarHtml,
  /Autobusy GPS na żywo|Styl mapy i motyw|Legenda punktualności GPS|Przywróć domyślne ustawienia/,
  "GPS i styl mapy są bezpośrednio na mapie, nie w podwidokach sidebara",
);

const settingsSidebarHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open
    view="settings"
    isPlanner={false}
    visibility={DEFAULT_VISIBILITY}
    onVisibilityChange={noop}
    signalCount={3}
    turnaroundCount={2}
    textScale="default"
    onStepTextScale={noop}
    liveVehicles={sampleVehicles}
    mapStopCount={sampleStops.length}
    locationStatus="active"
    userLocation={sampleUserLocation}
  />,
);
assert.match(settingsSidebarHtml, /Widoczność na mapie/);
assert.match(settingsSidebarHtml, /przystanki w kadrze \(2\)/i);
assert.match(settingsSidebarHtml, /Wygląd i czytelność/);
assert.match(settingsSidebarHtml, /data-testid="text-size-control"/);
assert.match(settingsSidebarHtml, /data-testid="theme-control"/);
assert.match(settingsSidebarHtml, /data-testid="theme-light"/);
assert.match(settingsSidebarHtml, /data-testid="theme-dark"/);

// Pasek Autobusy GPS na mapie (LiveFleetControl) jest widoczny cały czas, ma wyłącznik i nie zawiera kategorii „Inni”
const liveFleetHtml = renderToStaticMarkup(
  <LiveFleetControl
    hideSearch
    showLiveBuses={true}
    onToggleLiveBuses={noop}
    operatorFilter="all"
    onOperatorFilter={noop}
    liveVehicles={sampleVehicles}
    busStops={sampleStops}
    liveTraffic={null}
    liveLoading={false}
    onRefreshLive={noop}
    onSelectBus={noop}
    onSelectStop={noop}
  />,
);
assert.match(liveFleetHtml, /data-testid="live-fleet-bar"/);
assert.match(liveFleetHtml, /data-testid="fleet-controls-toggle"/);
assert.doesNotMatch(
  liveFleetHtml,
  /Inni|Inny|Pozostali operatorzy/,
  "brak kategorii 'inne' w filtrach przewoźnika",
);
assert.doesNotMatch(
  liveFleetHtml,
  /type="search"/,
  "hideSearch zapobiega duplikacji pola wyszukiwania pod MapQuickBar",
);

const liveFleetOffHtml = renderToStaticMarkup(
  <LiveFleetControl
    hideSearch
    showLiveBuses={false}
    onToggleLiveBuses={noop}
    operatorFilter="all"
    onOperatorFilter={noop}
    liveVehicles={sampleVehicles}
    busStops={sampleStops}
    liveTraffic={null}
    liveLoading={false}
    onRefreshLive={noop}
    onSelectBus={noop}
    onSelectStop={noop}
  />,
);
// Serce filtra floty zniknęło z paska GPS — filtr „tylko ulubione” ma jedno
// miejsce (widok Ulubionych), a pasek GPS zajmuje się wyłącznie GPS-em
// i przewoźnikami. Sterowanie filtrem nie może wrócić jako duplikat.
const liveFleetFavoritesHtml = renderToStaticMarkup(
  <LiveFleetControl
    hideSearch
    showLiveBuses={true}
    onToggleLiveBuses={noop}
    operatorFilter="all"
    onOperatorFilter={noop}
    liveVehicles={sampleVehicles}
    busStops={sampleStops}
    liveTraffic={null}
    liveLoading={false}
    onRefreshLive={noop}
    onSelectBus={noop}
    onSelectStop={noop}
    favoritesOnly={true}
  />,
);
assert.doesNotMatch(
  liveFleetFavoritesHtml,
  /data-testid="live-favorites-filter"/,
  "pasek GPS nie powiela już serca filtra ulubionych",
);
assert.doesNotMatch(liveFleetFavoritesHtml, /Filtruj: tylko ulubione/);
assert.match(
  liveFleetFavoritesHtml,
  /data-testid="fleet-controls-toggle"/,
  "pasek GPS nadal działa — usunięte jest tylko serce",
);

assert.match(liveFleetOffHtml, /text-mute/);
assert.doesNotMatch(
  liveFleetOffHtml,
  /Wszystkie \(1\)/,
  "po wyłączeniu GPS filtry chowają się, a sam przycisk GPS pozostaje na mapie",
);

// Styl mapy znajduje się w prawym pionowym pasku MapControls
const mapControlsWithStyleHtml = renderToStaticMarkup(
  <MapControls
    mapStyle="light"
    onMapStyle={noop}
    onZoomIn={noop}
    onZoomOut={noop}
    onFit={noop}
    onLocate={noop}
    locateState="idle"
  />,
);
assert.match(mapControlsWithStyleHtml, /data-testid="map-controls-bar"/);
assert.match(mapControlsWithStyleHtml, /data-testid="map-style-toggle"/);
assert.match(mapControlsWithStyleHtml, /aria-label="Styl mapy"/);

const visibilityViewHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open={true}
    initialView="visibility"
    isPlanner={false}
    mapStopCount={sampleStops.length}
  />,
);
assert.match(visibilityViewHtml, /data-view="settings"/);
assert.match(visibilityViewHtml, /aria-label="Ustawienia"/);
assert.match(visibilityViewHtml, /Oznaczenia autobusów na mapie/);
assert.match(visibilityViewHtml, /Przywróć domyślne ustawienia/);

const locationViewHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open={true}
    initialView="location"
    isPlanner={false}
    locationStatus="active"
    userLocation={sampleUserLocation}
  />,
);
assert.match(locationViewHtml, /data-view="location"/);
assert.match(locationViewHtml, /582 m n\.p\.m\./);

// Wyszukiwanie linii „7” pokazuje jednocześnie autobus GPS i przystanek tej linii; podróżny nie widzi S1.
const combinedTravelerSearch = renderToStaticMarkup(
  <BusSearch
    vehicles={sampleVehicles}
    stops={sampleStops}
    onSelectVehicle={noop}
    onSelectStop={noop}
    query="7"
    defaultOpen
    isPlanner={false}
  />,
);
assert.match(combinedTravelerSearch, /Brygada 7\/01/, "pokazuje pasujący autobus GPS");
assert.match(combinedTravelerSearch, /Piłsudskiego - Plac Tuwima/, "pokazuje pasujący przystanek");
assert.doesNotMatch(
  combinedTravelerSearch,
  /\bS1\b/,
  "podróżny nie widzi linii planistycznej S1 na przystanku",
);

const travelerS1Search = renderToStaticMarkup(
  <BusSearch
    vehicles={sampleVehicles}
    stops={sampleStops}
    onSelectVehicle={noop}
    onSelectStop={noop}
    query="S1"
    defaultOpen
    isPlanner={false}
  />,
);
assert.match(
  travelerS1Search,
  /Brak przystanków pasujących do wyszukiwania/,
  "S1 nie zwraca przystanków dla podróżnego",
);

const plannerS1Search = renderToStaticMarkup(
  <BusSearch
    vehicles={sampleVehicles}
    stops={sampleStops}
    onSelectVehicle={noop}
    onSelectStop={noop}
    query="S1"
    defaultOpen
    isPlanner={true}
  />,
);
assert.match(
  plannerS1Search,
  /Piłsudskiego - Plac Tuwima/,
  "planista znajduje przystanek po linii S1",
);
assert.match(plannerS1Search, /\bS1\b/, "planista widzi S1 na liście linii przystanku");

// ── 3. Usunięty komunikat „Przystanki są ukryte. Pokaż przystanki” i dolny guzik „Przystanki” ──
const appSource = await readFile(
  new URL("../src/components/MapPlanerApp.tsx", import.meta.url),
  "utf8",
);
const sidebarSource = await readFile(
  new URL("../src/components/MapInfoSidebar.tsx", import.meta.url),
  "utf8",
);
assert.doesNotMatch(
  appSource,
  /Przystanki są ukryte\./,
  "usunięto komunikat o ukrytych przystankach",
);
assert.doesNotMatch(appSource, /StopFinder/, "usunięto osobny dolny przycisk Przystanki");

// ── 4. Pasek ikon przy lewej krawędzi (Icon Rail) + zintegrowane widoki w jednym sidebarze ──
const desktopClosedWithRailHtml = renderToStaticMarkup(
  <>
    <MapQuickBar
      sidebarOpen={false}
      onToggleSidebar={noop}
      showLiveBuses={true}
      liveVehicles={sampleVehicles}
      busStops={sampleStops}
      onSelectBus={noop}
      onSelectStop={noop}
      hideToggle={true}
    />
    <MapInfoSidebar
      {...baseSidebarProps}
      open={false}
      showRail={true}
      isPlanner={false}
      liveVehicles={sampleVehicles}
      mapStopCount={sampleStops.length}
      userLocation={sampleUserLocation}
      locationStatus="active"
    />
  </>,
);
assert.match(
  desktopClosedWithRailHtml,
  /data-testid="map-icon-rail"/,
  "na desktopie stały wąski pasek ikon przy lewej krawędzi",
);
for (const railId of [
  "map-sidebar-toggle",
  "rail-trip",
  "rail-lines",
  "rail-kursowki",
  "rail-settings",
]) {
  assert.match(
    desktopClosedWithRailHtml,
    new RegExp(`data-testid="${railId}"`),
    `ikona na pasku bocznym: ${railId}`,
  );
}
assert.doesNotMatch(
  desktopClosedWithRailHtml,
  /data-testid="rail-theme"/,
  "przełącznik motywu nie jest już na pasku ikon",
);
assert.equal(
  (desktopClosedWithRailHtml.match(/data-testid="map-sidebar-toggle"/g) ?? []).length,
  1,
  "dokładnie jeden przycisk map-sidebar-toggle (brak duplikatu między MapQuickBar a paskiem ikon)",
);
assert.equal(
  (desktopClosedWithRailHtml.match(/data-testid="map-search-toggle"/g) ?? []).length,
  1,
  "dokładnie jeden przycisk wyszukiwania gdy sidebar jest zwinięty",
);
assert.equal(
  (desktopClosedWithRailHtml.match(/data-testid="user-speed"/g) ?? []).length,
  1,
  "dokładnie jeden wskaźnik prędkości GPS na pasku ikon gdy sidebar jest zwinięty",
);
assert.doesNotMatch(desktopClosedWithRailHtml, /Planista|Planer|Dyspozytor|Podróżny/i);
assert.doesNotMatch(desktopClosedWithRailHtml, /Kalkulator km/);
// Wejście do logowania jest w szynie również przy zwiniętym panelu — inaczej
// na telefonie (gdzie szyna jest domyślnym widokiem) planista nie ma wejścia.
assert.match(
  desktopClosedWithRailHtml,
  /data-testid="rail-trip"/,
  "szyna jest w tym widoku renderowana (inaczej asercja niżej nic nie wnosi)",
);
assert.match(
  await readFile(new URL("../src/components/MapInfoSidebar.tsx", import.meta.url), "utf8"),
  /testId="rail-staff-login"/,
  "wejście do logowania służbowego istnieje w szynie — także przy zwiniętym panelu",
);

// Otwarty widok przystanku, autobusu i kursu wewnątrz tego samego lewego sidebara
const embeddedStopHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open={true}
    showRail={true}
    view="stop"
    isPlanner={false}
    userLocation={sampleUserLocation}
    locationStatus="active"
    stopContent={
      <BusStopCard
        embedded
        stop={sampleStops[0]}
        isPlanner={false}
        alreadyInRoute={false}
        canAdd={true}
        isFavorite
        onToggleFavorite={noop}
        onClose={noop}
        onAddVia={noop}
        onSetStart={noop}
        onSetEnd={noop}
        onCenter={noop}
      />
    }
  />,
);
assert.match(embeddedStopHtml, /data-view="stop"/);
assert.match(
  embeddedStopHtml,
  /data-testid="map-sidebar-(back|close)"/,
  "widok przystanku pozwala jednym kliknięciem wrócić do menu",
);
assert.match(embeddedStopHtml, /Piłsudskiego - Plac Tuwima/);
assert.match(embeddedStopHtml, /data-testid="favorite-stop-toggle"/);
assert.equal(
  (embeddedStopHtml.match(/data-testid="user-speed"/g) ?? []).length,
  1,
  "wskaźnik prędkości GPS pozostaje widoczny na pasku ikon podczas przeglądania przystanku",
);

const favoriteSidebarHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open
    showRail
    view="favorites"
    isPlanner={false}
    userLocation={sampleUserLocation}
    locationStatus="active"
    favoriteStops={[sampleStops[0]]}
    favoriteBuses={[
      {
        vehicleId: sampleVehicles[0].vehicleId,
        routeName: sampleVehicles[0].routeName,
        operatorName: sampleVehicles[0].operatorName,
        lat: sampleVehicles[0].lat,
        lon: sampleVehicles[0].lon,
        lastSeen: sampleVehicles[0].timestamp,
      },
    ]}
    favoriteLines={[
      { shortName: "7", longName: "Linia 7", color: "#14532d", textColor: "#ffffff" },
    ]}
    activeFavoriteStop={sampleStops[0]}
    activeFavoriteStopIsSaved
    activeFavoriteBus={sampleVehicles[0]}
    activeFavoriteLine={{
      shortName: "7",
      longName: "Linia 7",
      color: "#14532d",
      textColor: "#ffffff",
    }}
    onToggleFavoriteStop={noop}
    onToggleFavoriteBus={noop}
    onToggleFavoriteBusItem={noop}
    onToggleFavoriteLine={noop}
    onSelectFavoriteBus={noop}
    onSelectFavoriteLine={noop}
    onToggleFavoritesOnly={noop}
    favoriteBusCount={1}
  />,
);
assert.match(favoriteSidebarHtml, /Dodaj bieżący wybór/);
assert.match(favoriteSidebarHtml, /Autobusy · 1/);
assert.match(favoriteSidebarHtml, /Linie · 1/);
assert.match(favoriteSidebarHtml, /Usuń autobus/);

// Karta ulubionego autobusu pokazuje, kiedy był logowany i na jakiej linii.
assert.match(favoriteSidebarHtml, /data-testid="favorite-bus-log"/);
assert.match(
  favoriteSidebarHtml,
  /Ostatnio widziany: <\/span>brak zapisanych sygnałów/,
  "bez zapisów panel mówi wprost, że nie ma historii kontaktu",
);

// W widoku ulubionych jest kompaktowy przełącznik filtra (serce + licznik),
// bez długiego napisu zajmującego miejsce w panelu.
assert.match(favoriteSidebarHtml, /data-testid="map-buses-favorites-toggle"/);
assert.match(favoriteSidebarHtml, /Pokaż na mapie tylko ulubione autobusy/);
assert.match(favoriteSidebarHtml, /wszystkie/, "stan filtra to krótka plakietka, nie zdanie");

const favoritesFilteredHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open
    showRail
    view="favorites"
    isPlanner={false}
    userLocation={sampleUserLocation}
    locationStatus="active"
    favoritesOnly
    onToggleFavoritesOnly={noop}
    favoriteBusCount={1}
    favoriteBuses={[
      {
        vehicleId: sampleVehicles[0].vehicleId,
        routeName: sampleVehicles[0].routeName,
        operatorName: sampleVehicles[0].operatorName,
        lat: sampleVehicles[0].lat,
        lon: sampleVehicles[0].lon,
        lastSeen: sampleVehicles[0].timestamp,
      },
    ]}
  />,
);
assert.match(
  favoritesFilteredHtml,
  /Pokaż wszystkie autobusy \(filtr ulubionych włączony, 1\)/,
  "włączony filtr opisuje, że na mapie widać wyłącznie ulubione autobusy",
);
assert.match(favoritesFilteredHtml, /aria-pressed="true"/);

// ── Dziennik ulubionego autobusu: kiedy widziany i na jakiej linii ──
const {
  describeAge,
  describeLinePeriods,
  describeSighting,
  hasLineChanges,
  recordFavoriteBusSightings,
  sightingLinePeriods,
  sightingLines,
  toggleFavoriteBusNotify,
  addCustomFavoriteBus,
  MAX_SIGHTINGS,
  SIGHTING_MIN_GAP_MS,
} = await import("../src/lib/favorites");

const sightingBase = Date.UTC(2026, 10, 27, 9, 30, 0);
const logged = recordFavoriteBusSightings(
  [
    {
      vehicleId: sampleVehicles[0].vehicleId,
      routeName: "7",
      operatorName: "ŚKA",
      lat: 50.77,
      lon: 16.28,
      lastSeen: sightingBase,
      sightings: [],
    },
  ],
  [sampleVehicles[0]],
  sightingBase,
);
assert.ok(logged, "pierwszy kontakt ulubionego autobusu trafia do dziennika");
assert.equal(logged![0].sightings?.length, 1);
assert.equal(logged![0].sightings?.[0].line, "7", "dziennik zapisuje linię, na której jechał wóz");
assert.equal(
  describeSighting(logged![0].sightings?.[0], sightingBase),
  "pt., 27.11, 10:30 · linia 7 · teraz",
  "opis kontaktu zawiera datę, godzinę i linię",
);

// Ten sam kontakt w odstępie kilku sekund nie mnoży wpisów (minuta zapasu).
assert.equal(
  recordFavoriteBusSightings(logged!, [sampleVehicles[0]], sightingBase + 20_000),
  null,
  "kolejne odświeżenie GPS w tej samej minucie nie zaśmieca historii",
);
assert.ok(
  SIGHTING_MIN_GAP_MS <= 5 * 60_000,
  "odstęp próbkowania jest krótki, żeby godzina zmiany linii była dokładna",
);

// Zmiana linii jest odnotowana od razu, bez czekania na odstęp.
const relined = recordFavoriteBusSightings(
  logged!,
  [{ ...sampleVehicles[0], routeName: "11" }],
  sightingBase + 30_000,
);
assert.ok(relined, "przesiadka na inną linię jest nowym wpisem w dzienniku");
assert.equal(relined![0].sightings?.at(-1)?.line, "11");
assert.equal(relined![0].routeName, "11", "ulubiony pokazuje aktualną linię wozu");
assert.deepEqual(
  sightingLines(relined![0].sightings),
  ["11", "7"],
  "podsumowanie linii sortuje od najczęstszej",
);
assert.match(describeAge(sightingBase, sightingBase + 2 * 60_000), /2 min temu/);
assert.match(describeAge(sightingBase, sightingBase + 3 * 3_600_000), /3 godz. temu/);

// Dziennik jest przycinany, żeby nie rozdmuchiwał localStorage.
const manySightings = Array.from({ length: MAX_SIGHTINGS + 10 }, (_, index) => ({
  at: sightingBase + index * 2 * 60_000,
  line: "7",
  operatorName: "ŚKA",
}));
const trimmed = recordFavoriteBusSightings(
  [
    {
      vehicleId: "404",
      routeName: "7",
      operatorName: "ŚKA",
      lat: 50.77,
      lon: 16.28,
      lastSeen: sightingBase,
      sightings: manySightings,
    },
  ],
  [sampleVehicles[0]],
  sightingBase + (MAX_SIGHTINGS + 10) * 2 * 60_000 + 15 * 60_000,
);
assert.equal(trimmed![0].sightings?.length, MAX_SIGHTINGS, "dziennik trzyma tylko ostatnie wpisy");

// Zapisany dziennik od razu zasila kartę autobusu i panel ulubionych.
const loggedSightings = relined![0].sightings ?? [];
const sidebarWithLogHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open
    showRail
    view="favorites"
    isPlanner={false}
    favoriteBuses={[relined![0]]}
    onToggleFavoriteBusItem={noop}
    onSelectFavoriteBus={noop}
  />,
);
assert.match(
  sidebarWithLogHtml,
  /Ostatnio widziany: <\/span>.*linia 11/s,
  "panel ulubionych pokazuje datę, godzinę i linię ostatniego kontaktu",
);
assert.match(sidebarWithLogHtml, /Historia \(2\)/);

// Okresy linii: pokazujemy, KIEDY wóz jeździł którą linią — i tylko wtedy
// dopisujemy zdanie o zmianie, gdy naprawdę się zmieniła.
const periodDay = "2026-11-27";
const periodAt = (minutes: number) => warsawMinutesToMs(periodDay, minutes);
const daySightings = [
  { at: periodAt(330), line: "5", operatorName: "MZUK" },
  { at: periodAt(600), line: "5", operatorName: "MZUK" },
  { at: periodAt(955), line: "5", operatorName: "MZUK" },
  { at: periodAt(960), line: "18", operatorName: "MZUK" },
  { at: periodAt(1080), line: "18", operatorName: "MZUK" },
];
assert.deepEqual(
  sightingLinePeriods(daySightings).map((period) => [period.line, period.count]),
  [
    ["5", 3],
    ["18", 2],
  ],
  "dziennik dzieli się na nieprzerwane okresy jazdy jedną linią",
);
assert.equal(
  describeLinePeriods(daySightings),
  "Linia 5 od 05:30 do 16:00, potem linia 18 od 16:00",
  "przy zmianie linii piszemy kiedy i na jaką linię przesiadł się wóz",
);
assert.equal(hasLineChanges(daySightings), true);
assert.equal(
  describeLinePeriods(daySightings.slice(0, 3)),
  "Linia 5 · 05:30–15:55",
  "bez zmiany linii zostaje sam zakres godzin",
);
assert.equal(hasLineChanges(daySightings.slice(0, 3)), false);
assert.equal(
  describeLinePeriods([{ at: periodAt(330), line: "5", operatorName: "MZUK" }]),
  "Linia 5 · 05:30–05:30",
  "pojedynczy kontakt to punkt, nie wymyślony przedział",
);
// Zmiana czasu zimowego/lata nie przesuwa godzin w opisie.
assert.equal(
  describeLinePeriods([
    { at: warsawMinutesToMs("2026-07-01", 330), line: "5", operatorName: "MZUK" },
    { at: warsawMinutesToMs("2026-07-01", 960), line: "18", operatorName: "MZUK" },
  ]),
  "Linia 5 od 05:30 do 16:00, potem linia 18 od 16:00",
  "godziny okresów nie zależą od zmiany czasu (CET/CEST)",
);
// Dwa dni: nie sklejamy ich w jeden przedział.
assert.match(
  describeLinePeriods([
    ...daySightings,
    { at: warsawMinutesToMs("2026-11-28", 400), line: "5", operatorName: "MZUK" },
  ]),
  /^2 dni · linia /,
  "kilka dni to osobne okresy, nie jeden przedział godzin",
);

const sidebarWithChangedLineHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open
    showRail
    view="favorites"
    isPlanner={false}
    favoriteBuses={[{ ...relined![0], sightings: daySightings }]}
    onToggleFavoriteBusItem={noop}
    onSelectFavoriteBus={noop}
  />,
);
assert.match(
  sidebarWithChangedLineHtml,
  /data-testid="favorite-bus-line-periods"[^>]*>Linia 5 od 05:30 do 16:00, potem linia 18 od 16:00</,
  "panel ulubionych pokazuje okresy linii z godzinami zmiany",
);
assert.match(
  sidebarWithChangedLineHtml,
  /data-testid="favorite-bus-line-change"/,
  "zmiana linii jest dodatkowo oznaczona w panelu ulubionych",
);
assert.doesNotMatch(
  renderToStaticMarkup(
    <MapInfoSidebar
      {...baseSidebarProps}
      open
      showRail
      view="favorites"
      isPlanner={false}
      favoriteBuses={[{ ...relined![0], sightings: daySightings.slice(0, 3) }]}
      onToggleFavoriteBusItem={noop}
      onSelectFavoriteBus={noop}
    />,
  ),
  /data-testid="favorite-bus-line-change"/,
  "bez zmiany linii nie ma zbędnego komunikatu — zostaje sam zakres",
);

// Powiadomienia o pojawieniu się autobusu na mapie (dodanie do ulubionych + przełącznik alertu).
const notifFavs = addCustomFavoriteBus([], "21", true);
assert.equal(notifFavs.length, 1);
assert.equal(notifFavs[0].vehicleId, "21");
assert.equal(notifFavs[0].notifyOnActive, true);
const toggledOff = toggleFavoriteBusNotify(notifFavs, "21");
assert.equal(toggledOff[0].notifyOnActive, undefined);
const toggledOn = toggleFavoriteBusNotify(toggledOff, "21");
assert.equal(toggledOn[0].notifyOnActive, true);

const sidebarWithNotifHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open
    showRail
    view="favorites"
    isPlanner={true}
    favoriteBuses={notifFavs}
    onToggleFavoriteBusItem={noop}
    onToggleFavoriteBusNotify={noop}
    onAddFavoriteBusNotify={noop}
    onSelectFavoriteBus={noop}
  />,
);
assert.match(sidebarWithNotifHtml, /data-testid="favorite-bus-notify-button"/);
assert.match(sidebarWithNotifHtml, /Alert/);
assert.match(sidebarWithNotifHtml, /aria-label="Numer autobusu do obserwacji z powiadomieniem"/);

const liveBusWithNotifHtml = renderToStaticMarkup(
  <LiveBusCard
    embedded
    isPlanner={true}
    bus={sampleVehicles[0]}
    isFavorite={true}
    isFavoriteNotify={true}
    onToggleFavorite={noop}
    onToggleFavoriteNotify={noop}
    onClose={noop}
    onOpenKursowka={noop}
    onCenter={noop}
    onSetOperator={noop}
  />,
);
assert.match(liveBusWithNotifHtml, /data-testid="favorite-bus-notify-toggle"/);
assert.match(liveBusWithNotifHtml, /Powiadomienie aktywne/);

// Filtr floty w widoku głównym: serce zostało usunięte, bo dublowało widok
// Ulubionych. Sterowanie filtrem żyje tylko tam („Autobusy na mapie”).
const favoriteFleetSidebarHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open
    showRail={false}
    view="home"
    isPlanner={false}
    liveVehicles={sampleVehicles}
    favoritesOnly
    onToggleFavoritesOnly={noop}
    favoriteBusCount={1}
  />,
);
assert.doesNotMatch(
  favoriteFleetSidebarHtml,
  /data-testid="sidebar-favorites-filter"/,
  "widok główny nie ma już serca filtra — filtr jest w widoku Ulubionych",
);
assert.match(
  favoriteFleetSidebarHtml,
  /data-testid="sidebar-favorite-stops"/,
  "wejście do ulubionych zostaje jako wiersz „Ulubione przystanki”",
);

const embeddedBusHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open={true}
    showRail={true}
    view="bus"
    isPlanner={false}
    busContent={
      <LiveBusCard
        embedded
        isPlanner={false}
        bus={sampleVehicles[0]}
        isFavorite
        onToggleFavorite={noop}
        onClose={noop}
        onOpenKursowka={noop}
        onSetOperator={noop}
        onCenter={noop}
      />
    }
  />,
);
assert.match(embeddedBusHtml, /data-view="bus"/);
assert.match(embeddedBusHtml, /data-testid="favorite-bus-toggle"/);

const busCardWithLogHtml = renderToStaticMarkup(
  <LiveBusCard
    embedded
    isPlanner={false}
    bus={sampleVehicles[0]}
    isFavorite
    onToggleFavorite={noop}
    favoriteLog={loggedSightings}
    onClose={noop}
    onOpenKursowka={noop}
    onSetOperator={noop}
    onCenter={noop}
  />,
);
assert.match(busCardWithLogHtml, /data-testid="live-bus-favorite-log"/);
assert.match(busCardWithLogHtml, /Dziennik ulubionego/);
assert.match(busCardWithLogHtml, /Ostatnio: .*linia 11/);
assert.doesNotMatch(
  embeddedBusHtml,
  /data-mobile-sheet="bus"/,
  "w trybie embedded karta autobusu nie tworzy osobnej dolnej szuflady",
);

const embeddedCourseHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open={true}
    showRail={true}
    view="course"
    isPlanner={false}
    courseContent={
      <CoursePreviewCard
        embedded
        course={timedCourse}
        onClose={noop}
        onFit={noop}
        onBack={noop}
        onSelectStop={noop}
      />
    }
  />,
);
assert.match(embeddedCourseHtml, /data-view="course"/);
assert.match(embeddedCourseHtml, /course-preview-card/);
assert.doesNotMatch(
  embeddedCourseHtml,
  /course-drawer-tab/,
  "osadzony w lewym sidebarze podgląd kursu nie dubluje prawego uchwytu",
);

// ── 5. Znaczniki zależne od przybliżenia + kompaktowe pigułki autobusów bez pustych boksów ──
const cssSource = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");
assert.match(
  cssSource,
  /data-zoom-tier="far"/,
  "styl kropek przystanków dla dalekiego widoku mapy",
);
assert.match(
  cssSource,
  /data-zoom-tier="city"/,
  "styl dyskretnych kropek przystanków dla skali miasta",
);
assert.doesNotMatch(
  cssSource,
  /\.live-bus-label\s*\{\s*opacity:\s*0/,
  "nie ukrywamy numeru linii przez opacity:0 (co zostawiało szerokie puste boksy)",
);
assert.match(
  cssSource,
  /\[data-zoom-tier="far"\][\s\S]*?display:\s*none/,
  "rozszerzenia i etykiety są chowane przez display:none przy oddaleniu mapy",
);

assert.equal(
  DEFAULT_VISIBILITY.busVehicleNumber,
  true,
  "numer taborowy pojazdu jest domyślnie włączony na mapie",
);

const busMarkerSample = buildBusMarker(
  sampleVehicles[0],
  { kursowka: true, vehicleNumber: true },
  false,
);
assert.match(
  busMarkerSample.html,
  /class="live-bus-line">7</,
  "numer linii jest zawsze oznaczony jako główny element pigułki",
);
assert.match(
  busMarkerSample.html,
  /class="live-bus-extra"><span class="live-bus-sep">\|<\/span>7\/01<\/span>/,
  "pełna brygada jest osobnym polem za separatorem, nie sklejoną końcówką linii",
);
assert.match(
  busMarkerSample.html,
  /class="live-bus-veh-group"><span class="live-bus-sep">\|<\/span><span class="live-bus-veh">#404<\/span><\/span>/,
  "numer pojazdu (#404) jest poza klasą live-bus-extra, więc pozostaje widoczny również z daleka",
);
assert.doesNotMatch(
  cssSource,
  /\.live-bus-veh[^{]*\{[^}]*display:\s*none/,
  "CSS nie ukrywa numeru pojazdu przy oddaleniu mapy",
);

// Ulubiony autobus ma serduszko na pigułce, a zwykły nie — i to na każdym zoomie.
const favoriteBusMarker = buildBusMarker(
  sampleVehicles[0],
  { kursowka: true, vehicleNumber: true, favorite: true },
  false,
);
assert.match(
  favoriteBusMarker.html,
  /data-testid="live-bus-favorite-badge"/,
  "ulubiony autobus dostaje serduszko na pigułce na mapie",
);
assert.match(favoriteBusMarker.html, /live-bus-wrap--favorite/);
assert.doesNotMatch(
  busMarkerSample.html,
  /live-bus-favorite/,
  "zwykły autobus nie ma serduszka na mapie",
);
assert.doesNotMatch(
  cssSource,
  /\[data-zoom-tier="[a-z]+"\][^{]*\.live-bus-favorite[^{]*\{[^}]*display:\s*none/,
  "serduszko ulubionego autobusu nie chowa się przy zmianie zoomu",
);

// Autobus bez wybranej linii pokazuje '—' zamiast pustego lub znaku zapytania
for (const emptyRoute of ["", "   ", "?", "-"]) {
  const noLineMarker = buildBusMarker(
    { ...sampleVehicles[0], routeName: emptyRoute, kursowka: "", vehicleId: "340" },
    { kursowka: false, vehicleNumber: false },
    false,
  );
  assert.match(
    noLineMarker.html,
    /<span class="live-bus-line">—<\/span>/,
    `gdy routeName="${emptyRoute}", pigułka pokazuje '—' dla braku linii`,
  );
  assert.doesNotMatch(noLineMarker.html, />\?<|live-bus-veh-group/);
}

// ── 7. Telefon: szuflada planera nie może nachodzić na panel boczny mapy ──

// ── Planer na telefonie: jedno miejsce (panel boczny), bez drugiej szuflady ──
// Wcześniej na wąskim ekranie planer trafiał do dolnej szuflady, a widok
// "planner" w panelu bocznym był zablokowany — to samo planowanie miało dwa UI.
assert.doesNotMatch(
  appSource,
  /MobilePlannerSheet/,
  "aplikacja nie renderuje już drugiej, dolnej szuflady planera",
);
assert.doesNotMatch(appSource, /mobileExpanded/, "zniknął stan rozwinięcia dolnej szuflady");
assert.doesNotMatch(
  appSource,
  /!isDesktop/,
  "decyzje o planerze nie zależą już od szerokości ekranu (tylko CSS)",
);
assert.match(
  appSource,
  /if \(!isPlanner && sidebarView === "planner"\)/,
  "widok planera wciąż wraca do menu, gdy użytkownik nie jest planistą",
);
// Panel boczny jest sterowany przez `sidebarActions` (setView/setOpen), a nie
// przez stare settery `setSidebarView`/`setMapSidebarOpen` — inaczej ten test
// sprawdzał nieistniejący już kod.
assert.match(
  appSource,
  /openPlannerFromSidebar[\s\S]{0,220}?sidebarActions\.setView\("planner"\)[\s\S]{0,120}?sidebarActions\.setOpen\(true\)/,
  "każde wejście w planer otwiera go w panelu bocznym — także na telefonie",
);
assert.match(
  appSource,
  /plannerContent=\{\s*isPlanner \?/,
  "planer jest renderowany w panelu bocznym niezależnie od szerokości ekranu",
);

// „Parametry trasy” było drugim ekranem opisującym tę samą trasę — teraz część planera.
assert.doesNotMatch(
  sidebarSource,
  /sidebar-nav-route|Parametry trasy/,
  "panel boczny nie ma już osobnego ekranu „Parametry trasy”",
);
assert.doesNotMatch(
  sidebarSource,
  /view === "route"/,
  "widok „Parametry trasy” został usunięty z panelu bocznego",
);
const planningPanelSource = await readFile(
  new URL("../src/components/PlanningPanel.tsx", import.meta.url),
  "utf8",
);
assert.match(planningPanelSource, /MapRouteCard/, "karta trasy jest teraz częścią planera");
assert.match(
  planningPanelSource,
  /Dopasuj trasę do widoku mapy/,
  "dopasowanie trasy do widoku jest w planerze",
);
assert.doesNotMatch(
  planningPanelSource,
  /Planer tras · GIS|Zaplanuj trasę/,
  "planer nie powtarza tytułu, który pokazuje już nagłówek panelu bocznego",
);

const mapViewSource = await readFile(
  new URL("../src/components/MapView.tsx", import.meta.url),
  "utf8",
);
assert.match(
  mapViewSource,
  /dataset\.zoomTier/,
  "MapView aktualizuje data-zoom-tier przy zmianie przybliżenia",
);
assert.match(mapViewSource, /"close"/, "MapView ustawia pełny tryb close przy dużym przybliżeniu");
assert.match(
  mapViewSource,
  /courseStopLabels/,
  "MapView tworzy warstwę numerów przystanków 1, 2, 3…",
);
assert.match(
  mapViewSource,
  /data-course-stop-num="\$\{stopNumber\}"/,
  "MapView renderuje numerowane plakietki dla wszystkich typów tras",
);
assert.match(
  mapViewSource,
  /getStopNumberBadgeOffsets\(/,
  "plakietki numerów są rozsuwane, gdy przystanki blisko siebie nachodzą na siebie",
);
assert.match(
  mapViewSource,
  /courseStopLabelGroupRef\.current/,
  "numery przystanków są rysowane w oddzielnej, pasywnej warstwie mapy",
);
assert.match(
  mapViewSource,
  /map\.on\("zoomend", syncBadgeZoom\)/,
  "układ plakietek jest ponownie liczony po zmianie przybliżenia",
);

// Kanwa floty (L.canvas) to pełnoekranowy <canvas>. Gdyby została klikalna,
// leżałaby nad warstwami edytora tras (z-index 640/660) i blokowała
// przesuwanie wierzchołków, klikanie linii i dodawanie punktów u Planisty.
assert.ok(
  /MAP_PANES[\s\S]{0,2000}?name: "vehicles", z: "680"/.test(mapViewSource),
  "warstwa pojazdów leży nad edytorem tras",
);
assert.ok(
  /name: "lineEditorHandles", z: "660"/.test(mapViewSource),
  "uchwyty edytora tras leżą w osobnej warstwie nad linią trasy",
);
assert.ok(
  /for \(const pane of MAP_PANES\)[\s\S]{0,400}?pointerEvents = "none"/.test(mapViewSource),
  "warstwy oznaczone jako wizualne naprawdę dostają pointer-events: none",
);

// ── 6. Porównywarka NS vs NH wyłącznie w widoku Planisty ──
const passengerKursowkiHtml = renderToStaticMarkup(
  <KursowkiDialog
    open={true}
    embedded={true}
    isPlanner={false}
    liveVehicles={sampleVehicles}
    onSelectBus={noop}
    onClose={noop}
    onOpenNsNhDiff={noop}
    onLoadTripToPlanner={noop}
  />,
);
assert.doesNotMatch(
  passengerKursowkiHtml,
  /NS vs NH|kursowki-open-ns-nh-diff/,
  "pasażer nie widzi porównywarki NS vs NH",
);

const plannerKursowkiHtml = renderToStaticMarkup(
  <KursowkiDialog
    open={true}
    embedded={true}
    isPlanner={true}
    liveVehicles={sampleVehicles}
    onSelectBus={noop}
    onClose={noop}
    onOpenNsNhDiff={noop}
    onLoadTripToPlanner={noop}
  />,
);
assert.match(
  plannerKursowkiHtml,
  /kursowki-open-ns-nh-diff/,
  "planista widzi porównywarkę NS vs NH w Kursówkach",
);

// ── 7. Numery przystanków 1, 2, 3… oraz nawigacja po całym przebiegu kursu (sterownik autobusu) ──
const courseCardWithNavHtml = renderToStaticMarkup(
  <CoursePreviewCard
    embedded
    course={timedCourse}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
    onStartNavigation={noop}
  />,
);
assert.match(
  courseCardWithNavHtml,
  /course-start-navigation/,
  "w podglądzie kursu jest przycisk uruchomienia nawigacji po trasie",
);
assert.match(courseCardWithNavHtml, /Nawiguj po trasie kursu/);

// Trasa ze skrętem w prawo o 90° (północ -> wschód) i 3 przystankami
const turnCourse: CoursePreview = {
  ...timedCourse,
  startMs: 1_700_000_000_000,
  endMs: 1_700_000_600_000,
  polylines: [
    [
      [50.77, 16.28],
      [50.772, 16.28],
      [50.774, 16.28], // skręt w prawo na wschód
      [50.774, 16.284],
      [50.774, 16.288],
    ],
  ],
  stops: [
    {
      id: "s1",
      name: "Piłsudskiego - Start",
      lat: 50.77,
      lon: 16.28,
      sequence: 1,
      arrivalMs: 1_700_000_000_000,
      departureMs: 1_700_000_000_000,
      afterMidnight: false,
    },
    {
      id: "s2",
      name: "Sikorskiego - Skrzyżowanie",
      lat: 50.774,
      lon: 16.28,
      sequence: 2,
      arrivalMs: 1_700_000_300_000,
      departureMs: 1_700_000_300_000,
      afterMidnight: false,
    },
    {
      id: "s3",
      name: "Piaskowa Góra - Pętla",
      lat: 50.774,
      lon: 16.288,
      sequence: 3,
      arrivalMs: 1_700_000_600_000,
      departureMs: 1_700_000_600_000,
      afterMidnight: false,
    },
  ],
};

const navRoute = buildCourseNavRoute(turnCourse);
assert.ok(navRoute, "buduje strukturę nawigacji z przebiegu kursu");
assert.equal(navRoute.stops.length, 3);
assert.deepEqual(
  navRoute.stops.map((s) => s.number),
  [1, 2, 3],
  "przystanki w nawigacji mają kolejną numerację 1, 2, 3",
);
assert.ok(
  navRoute.maneuvers.some((m) => m.kind === "right"),
  "wykrywa skręt w prawo na trasie kursu",
);

// Pozycja GPS na pierwszym odcinku (w połowie drogi między przystankiem #1 a zakrętem #2), spóźniony o 90 s
const onRouteState = evaluateCourseNavigation({
  route: navRoute,
  mode: "gps",
  gps: { lat: 50.772, lon: 16.28, accuracy: 10, speedKmh: 32, heading: 0 },
  simMeters: 0,
  prevAlongMeters: 0,
  nowMs: 1_700_000_150_000 + 90_000,
  startedAtMs: 1_700_000_000_000,
  punctualityMode: "schedule",
});
assert.equal(onRouteState.offRoute, false, "pojazd na trasie nie zgłasza zjechania z linii");
assert.equal(onRouteState.nextStop?.number, 2, "następny przystanek to #2");
assert.equal(
  onRouteState.nextManeuver.kind,
  "right",
  "sterownik zapowiada zbliżający się skręt w prawo",
);
assert.ok(
  onRouteState.scheduleDeltaSeconds !== null &&
    Math.abs(onRouteState.scheduleDeltaSeconds - 90) <= 5,
  `odchyłka rozkładowa wylicza ~90 s opóźnienia (jest ${onRouteState.scheduleDeltaSeconds})`,
);
assert.ok(
  onRouteState.splitPath.passed.length >= 2 && onRouteState.splitPath.remaining.length >= 2,
);

const hudOnRouteHtml = renderToStaticMarkup(
  <CourseNavigationHud
    route={navRoute}
    state={onRouteState}
    mode="gps"
    onModeChange={noop}
    simPlaying={false}
    onToggleSimPlay={noop}
    simSpeedMultiplier={1}
    onCycleSimSpeed={noop}
    gpsAvailable={true}
    gpsSpeedKmh={32}
    followingCamera={true}
    onRecenterCamera={noop}
    punctualityMode="schedule"
    onTogglePunctualityMode={noop}
    onStepStop={noop}
    onJumpToStop={noop}
    onStopNavigation={noop}
  />,
);
assert.match(hudOnRouteHtml, /course-nav-hud/);
assert.match(hudOnRouteHtml, /Skręć w prawo/);
assert.match(hudOnRouteHtml, /Sikorskiego - Skrzyżowanie/);
assert.match(hudOnRouteHtml, /-1:30/, "sterownik pokazuje opóźnienie w formacie -1:30");

// Zjechanie z trasy (> 200 m na zachód) uruchamia ostrzeżenie na sterowniku
const offRouteState = evaluateCourseNavigation({
  route: navRoute,
  mode: "gps",
  gps: { lat: 50.772, lon: 16.275, accuracy: 10, speedKmh: 25 },
  simMeters: 0,
  prevAlongMeters: onRouteState.alongMeters,
  nowMs: 1_700_000_200_000,
  startedAtMs: 1_700_000_000_000,
  punctualityMode: "schedule",
});
assert.equal(offRouteState.offRoute, true, "wykrywa zjechanie z trasy linii");
const hudOffRouteHtml = renderToStaticMarkup(
  <CourseNavigationHud
    route={navRoute}
    state={offRouteState}
    mode="gps"
    onModeChange={noop}
    simPlaying={false}
    onToggleSimPlay={noop}
    simSpeedMultiplier={1}
    onCycleSimSpeed={noop}
    gpsAvailable={true}
    gpsSpeedKmh={25}
    followingCamera={true}
    onRecenterCamera={noop}
    punctualityMode="schedule"
    onTogglePunctualityMode={noop}
    onStepStop={noop}
    onJumpToStop={noop}
    onStopNavigation={noop}
  />,
);
assert.match(
  hudOffRouteHtml,
  /course-nav-offroute/,
  "sterownik ostrzega o zjechaniu z trasy linii",
);

// ── 8. Jedna skala warstw i wspólne panele/guziki ──
// Wszystkie panele nad mapą muszą brać kolejność z `src/config/ui.ts`, a nie z
// własnych, ręcznie wpisanych liczb. Bez tego dwie warstwy potrafiły wypaść
// obok siebie (np. szuflada planera 750 nad panelem bocznym 650) i zasłonić
// wyjście z widoku planisty.
const { LAYERS, LAYER_ORDER } = await import("../src/config/ui");
const orderedValues = LAYER_ORDER.map((name) => LAYERS[name]);
assert.deepEqual(
  orderedValues,
  [...orderedValues].sort((a, b) => a - b),
  "kolejność warstw w LAYERS rośnie od dołu do góry — bez remisów",
);
assert.equal(
  new Set(orderedValues).size,
  orderedValues.length,
  "każda warstwa ma unikalny numer (remis = kolejność zależna od DOM)",
);
const gaps = orderedValues.slice(1).map((value, index) => value - orderedValues[index]);
assert.ok(
  gaps.every((gap) => gap >= 10),
  "między warstwami jest zapas min. 10, więc poprawka jednej nie przestawia sąsiadów",
);
assert.ok(
  LAYERS.mobileCard < LAYERS.sidebar && LAYERS.sidebar < LAYERS.sidebarRail,
  "karta autobusu leży pod panelem bocznym, a panel pod paskiem ikon",
);
assert.equal(
  "mobileSheet" in LAYERS,
  false,
  "warstwa dawnej dolnej szuflady planera została usunięta",
);
assert.ok(
  LAYERS.developerHud < LAYERS.contextMenu &&
    LAYERS.contextMenu < LAYERS.modal &&
    LAYERS.modal < LAYERS.toast,
  "diagnostyka < menu kontekstowe < okna modalne < powiadomienia",
);

// Żaden panel nie może wrócić do własnego `z-[...]` w JSX ani do rozproszonych
// warstw poza `src/config/ui.ts`. Wszystkie panele biorą numer z LAYERS.
const uiSources = await Promise.all(
  [
    "../src/components/MapOverlaysLazy.tsx",
    "../src/components/MapControls.tsx",
    "../src/components/MapPlanerApp.tsx",
    "../src/components/MapInfoSidebar.tsx",
    "../src/components/MapView.tsx",
    "../src/components/CoursePreviewCard.tsx",
    "../src/components/Modals.tsx",
    "../src/components/Toast.tsx",
    "../src/components/PerfHud.tsx",
    "../src/components/BusSearch.tsx",
    "../src/components/RouteForm.tsx",
    "../src/components/TripPlannerPanel.tsx",
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")),
);
for (const [index, source] of uiSources.entries()) {
  assert.doesNotMatch(
    source,
    /z-\[\d+\]/,
    `warstwy paneli biorą numer z LAYERS, a nie z klasy z-[...] (plik #${index + 1})`,
  );
}

// Geometria przycisków: w panelach nie ma już 28-px ikonek w kilku wariantach
// promienia. Nowe przyciski używają 10 px (`rounded-[10px]`) albo wspólnej stałej.
const overlaysSource = uiSources[0];
assert.doesNotMatch(
  overlaysSource,
  /rounded-md/,
  "panele nad mapą nie mieszają promienia `rounded-md` z resztą kontrolek",
);

// Wspólne powłoki: karta autobusu, HUD nawigacji i porównywarka mają ten sam
// promień, obramowanie i cień.
const floatingBusCardHtml = renderToStaticMarkup(
  <LiveBusCard
    isPlanner={false}
    bus={sampleVehicles[0]}
    onClose={noop}
    onOpenKursowka={noop}
    onSetOperator={noop}
    onCenter={noop}
  />,
);
assert.match(
  floatingBusCardHtml,
  /rounded-\[14px\] border border-line\/80 bg-surface\/96/,
  "karta autobusu używa wspólnej powłoki paneli",
);
assert.match(
  floatingBusCardHtml,
  /style="z-index:620"/,
  "karta autobusu na telefonie ma warstwę z LAYERS",
);
assert.match(
  floatingBusCardHtml,
  /max-sm:bottom-2[^"]*env\(safe-area-inset-bottom\)/,
  "karta autobusu na telefonie omija dolny pasek gestów",
);

// Pasek narzędzi mapy: wszystkie ikonki mają jeden rozmiar i jeden promień.
const toolClassMatches = [...controlsHtml.matchAll(/class="([^"]*grid h-8 w-8[^"]*)"/g)].map(
  (match) => match[1],
);
assert.ok(toolClassMatches.length >= 3, "pasek narzędzi mapy ma co najmniej 3 ikonki");
for (const className of toolClassMatches) {
  assert.match(className, /rounded-\[10px\]/, "ikonki paska narzędzi mają jeden promień (10px)");
  assert.doesNotMatch(className, /rounded-xl|rounded-lg/, "stare promienie ikonek nie wracają");
}

// Powiadomienia: jedna implementacja i jedna warstwa.
const toastModule = await readFile(new URL("../src/components/Toast.tsx", import.meta.url), "utf8");
assert.match(toastModule, /layerStyle\("toast"\)|LAYERS\.toast/, "toast bierze warstwę z LAYERS");
assert.match(
  toastModule,
  /env\(safe-area-inset-bottom\)/,
  "toast nie wchodzi pod pasek gestów na telefonie",
);
assert.match(
  toastModule,
  /whitespace-normal break-words/,
  "toast zawija wielozdaniowe komunikaty bez obcinania",
);
const modalsModule = await readFile(
  new URL("../src/components/Modals.tsx", import.meta.url),
  "utf8",
);
assert.match(
  modalsModule,
  /export \{ Toast \}/,
  "Modals re-eksportuje wspólny Toast zamiast własnej kopii",
);
assert.equal(
  (modalsModule.match(/function Toast\(/g) ?? []).length,
  0,
  "w Modals nie ma drugiej, rozjeżdżającej się kopii powiadomienia",
);

// Zunifikowany lewy sidebar dla planisty: brak podwójnego <aside> w MapPlanerApp,
// a MapInfoSidebar w trybie planisty udostępnia rail-planner i widok data-view="planner".
assert.doesNotMatch(
  appSource,
  /<aside className="flex min-h-0 w-\[404px\]/,
  "planer nie dokuje drugiego lewego paska obok MapInfoSidebar",
);
const plannerUnifiedHtml = renderToStaticMarkup(
  <MapInfoSidebar
    {...baseSidebarProps}
    open={true}
    showRail={true}
    view="planner"
    role="planner"
    isPlanner={true}
    plannerContent={<div data-testid="embedded-planner-slot">Zaplanuj trasę</div>}
  />,
);
assert.match(
  plannerUnifiedHtml,
  /data-testid="rail-planner"/,
  "pasek ikon planisty ma przycisk Planera",
);
assert.match(plannerUnifiedHtml, /data-view="planner"/, "sidebar otwiera się w widoku planera");
assert.match(
  plannerUnifiedHtml,
  /data-testid="embedded-planner-slot"/,
  "treść planera renderuje się wewnątrz zunifikowanego sidebara",
);

// Widoczność znaczników autobusów GPS na mapie: większa i wyraźniejsza pigułka (29px z bliska,
// 26px w skali miasta, 23px z daleka), mocny halo-cień oraz szybki przełącznik „Brygady” na pasku GPS dla Planisty/Dyspozytora.
assert.match(
  cssSource,
  /\.live-bus\s*\{[\s\S]*?min-height:\s*25px;/,
  "pigułka autobusu ma określoną minimalną wysokość",
);
assert.doesNotMatch(
  cssSource,
  /\[data-zoom-tier="city"\][^{\n]*\.live-bus-extra/,
  "w skali miasta (city) włączona kursówka na autobusie pozostaje widoczna",
);
const staffFleetBarHtml = renderToStaticMarkup(
  <LiveFleetControl
    isPlanner={true}
    hideSearch
    showLiveBuses={true}
    onToggleLiveBuses={noop}
    operatorFilter="all"
    onOperatorFilter={noop}
    liveVehicles={sampleVehicles}
    busStops={[]}
    liveTraffic={null}
    onRefreshLive={noop}
    onSelectBus={noop}
  />,
);
assert.doesNotMatch(
  staffFleetBarHtml,
  /data-testid="live-kursowka-toggle"/,
  "widoczność brygady zmieniamy w ustawieniach",
);

// Osadzony widok Kursówek w sidebarze (.sidebar-single-col) nie może ograniczać wysokości
// .duty-panel do 100% rodzica (co na desktopie >=900px ucinało wykaz kursów bez możliwości przewinięcia).
assert.match(
  cssSource,
  /\.sidebar-single-col\s+\.duty-panel\s*\{\s*height:\s*auto;\s*min-height:\s*100%;/,
  "osadzony w sidebarze panel kursówek rozwija się w dół i pozwala przewinąć całą kursówkę",
);
assert.match(
  cssSource,
  /\.sidebar-single-col\s+\.duty-detail-pane\s*\{[\s\S]*?overflow:\s*visible;/,
  "szczegóły wybranej brygady w sidebarze nie przycinają kursów przez overflow:hidden",
);
const embeddedKursowkiHtml = renderToStaticMarkup(
  <KursowkiDialog
    open={true}
    embedded={true}
    isPlanner={true}
    liveVehicles={[]}
    onSelectBus={noop}
    onClose={noop}
    onLoadTripToPlanner={noop}
  />,
);
assert.match(embeddedKursowkiHtml, /sidebar-single-col/);
assert.doesNotMatch(
  embeddedKursowkiHtml,
  /duty-panel[^"]*(?:^|\s)h-full(?:\s|$)/,
  "w trybie compact/sidebar duty-panel nie ma klasy h-full blokującej przewijanie w dół",
);

console.log("user view tests passed");
