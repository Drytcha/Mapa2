import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";

const dom = new JSDOM(
  '<!doctype html><html><body><div id="root"></div><div id="outside"></div></body></html>',
  { url: "https://example.test/" },
);
Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true });
Object.defineProperty(globalThis, "localStorage", {
  value: dom.window.localStorage,
  configurable: true,
});
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
const { createRoot } = await import("react-dom/client");
const { MapQuickBar, LiveFleetControl } = await import("../src/components/MapOverlays");
const rootElement = dom.window.document.getElementById("root")!;
const root = createRoot(rootElement);
let tripCalls = 0;
const props = {
  sidebarOpen: false,
  onToggleSidebar: () => {},
  showLiveBuses: false,
  busStops: [],
  liveVehicles: [],
  onSelectBus: () => {},
  onSelectStop: () => {},
  hideToggle: true,
  onOpenTripPlanner: () => {
    tripCalls++;
  },
};
await act(async () => {
  root.render(<MapQuickBar {...props} />);
});
assert.ok(rootElement.querySelector('[data-testid="map-search-toggle"]'));
assert.ok(rootElement.querySelector('[data-testid="map-trip-planner"]'));
assert.equal(
  rootElement.querySelector('input[type="search"]'),
  null,
  "wyszukiwanie zwinięte na starcie",
);
await act(async () => {
  (rootElement.querySelector('[data-testid="map-search-toggle"]') as HTMLButtonElement).click();
});
const search = rootElement.querySelector('input[type="search"]');
assert.ok(search);
assert.equal(dom.window.document.activeElement, search, "rozwinięcie ustawia kursor w polu");
assert.ok(
  rootElement.querySelector('[data-testid="map-trip-planner"]'),
  "ikona dojazdu pozostaje obok wyszukiwarki",
);
await act(async () => {
  (rootElement.querySelector('[aria-label="Zwiń wyszukiwanie"]') as HTMLButtonElement).click();
});
assert.equal(rootElement.querySelector('input[type="search"]'), null);
await act(async () => {
  (rootElement.querySelector('[data-testid="map-trip-planner"]') as HTMLButtonElement).click();
});
assert.equal(tripCalls, 1);
await act(async () => {
  (rootElement.querySelector('[data-testid="map-search-toggle"]') as HTMLButtonElement).click();
});
await act(async () => {
  dom.window.document
    .getElementById("outside")!
    .dispatchEvent(new dom.window.MouseEvent("pointerdown", { bubbles: true }));
});
assert.equal(
  rootElement.querySelector('input[type="search"]'),
  null,
  "kliknięcie poza wyszukiwarką zwija ją",
);
let toggles = 0;
let operator = "";
let refreshes = 0;
await act(async () => {
  root.render(
    <LiveFleetControl
      hideSearch
      showLiveBuses
      onToggleLiveBuses={() => toggles++}
      operatorFilter={{ mzuk: true, ska: true }}
      onOperatorFilter={(op) => {
        operator = op;
      }}
      liveVehicles={[]}
      liveTraffic={null}
      liveLoading={false}
      onRefreshLive={() => refreshes++}
      onSelectBus={() => {}}
    />,
  );
});
const fleetToggle = rootElement.querySelector(
  '[data-testid="fleet-controls-toggle"]',
) as HTMLButtonElement;
assert.equal(fleetToggle.getAttribute("aria-expanded"), "false");
assert.equal(rootElement.querySelector('[data-testid="live-gps-toggle"]'), null);
await act(async () => fleetToggle.click());
assert.equal(fleetToggle.getAttribute("aria-expanded"), "true");
const fleetPanel = rootElement.querySelector('[data-testid="fleet-controls-panel"]') as HTMLElement;
const operatorList = fleetPanel.querySelector('[data-testid="fleet-operator-list"]') as HTMLElement;
const legend = fleetPanel.querySelector('[data-testid="fleet-legend"]') as HTMLElement;
assert.match(fleetPanel.className, /w-40/);
assert.match(fleetPanel.className, /max-h-\[calc\(100dvh-76px\)\]/);
assert.match(operatorList.className, /flex-col/);
const panelButtons = [...fleetPanel.querySelectorAll("button")];
const order = ["GPS", "MZUK", "ŚKA", "Legenda"].map((label) =>
  panelButtons.findIndex((b) => b.textContent?.includes(label)),
);
assert.ok(
  order.every((index, i) => index >= 0 && (i === 0 || index > order[i - 1])),
  "GPS, MZUK, ŚKA i legenda są kolejno pod sobą",
);
const legendButton = legend.querySelector("button")!;
await act(async () => legendButton.click());
assert.equal(legendButton.getAttribute("aria-expanded"), "true");
assert.match(legend.textContent ?? "", /opóźnienie > 3 min/);
assert.match(legend.querySelector("div")!.className, /flex-col/);
await act(async () => legendButton.click());
assert.equal(legendButton.getAttribute("aria-expanded"), "false");
await act(async () =>
  (rootElement.querySelector('[data-testid="live-gps-toggle"]') as HTMLButtonElement).click(),
);
assert.equal(toggles, 1);
const operators = [...rootElement.querySelectorAll("button")];
await act(async () => operators.find((button) => button.textContent?.includes("MZUK"))!.click());
assert.equal(operator, "mzuk");
await act(async () =>
  (
    rootElement.querySelector('[aria-label="Odśwież pozycje GPS autobusów"]') as HTMLButtonElement
  ).click(),
);
assert.equal(refreshes, 1);
await act(async () =>
  dom.window.document
    .getElementById("outside")!
    .dispatchEvent(new dom.window.MouseEvent("pointerdown", { bubbles: true })),
);
assert.equal(fleetToggle.getAttribute("aria-expanded"), "false");
assert.equal(rootElement.querySelector('[data-testid="live-gps-toggle"]'), null);
await act(async () => root.unmount());

const { useLiveFleetState } = await import("../src/lib/hooks/useLiveFleetState");
const { emitRuntimeEvent } = await import("../src/lib/core/runtimeHub");
const secondRoot = createRoot(rootElement);
let latest: ReturnType<typeof useLiveFleetState>;
function FleetHarness({ gps }: { gps: boolean }) {
  latest = useLiveFleetState({
    isPlanner: false,
    showLiveBuses: gps,
    tripOpen: false,
    kursowkiOpen: false,
    hasSelectedStop: false,
  });
  return (
    <LiveFleetControl
      hideSearch
      showLiveBuses={gps}
      onToggleLiveBuses={() => {}}
      operatorFilter={latest.operatorFilter}
      onOperatorFilter={(op) =>
        latest.setOperatorFilter((current) => ({ ...current, [op]: !current[op] }))
      }
      liveVehicles={latest.availableLiveBuses}
      liveTraffic={null}
      liveLoading={false}
      onRefreshLive={() => {}}
      onSelectBus={() => {}}
    />
  );
}
await act(async () => secondRoot.render(<FleetHarness gps={true} />));
assert.deepEqual(latest!.operatorFilter, { mzuk: true, ska: true });
await act(async () =>
  emitRuntimeEvent("fleet:updated", {
    signature: "test",
    snapshot: {
      source: "test",
      traffic: null as never,
      vehicles: [
        {
          lat: 50.77,
          lon: 16.28,
          timestamp: Date.now(),
          vehicleId: "1",
          operatorKey: "mzuk",
          routeName: "1",
        },
        {
          lat: 50.77,
          lon: 16.28,
          timestamp: Date.now(),
          vehicleId: "2",
          operatorKey: "ska",
          routeName: "2",
        },
        {
          lat: 50.77,
          lon: 16.28,
          timestamp: Date.now(),
          vehicleId: "3",
          operatorKey: "other",
          routeName: "3",
        },
      ] as never,
    },
  }),
);
const ids = () => latest!.visibleLiveBuses.map((bus) => bus.vehicleId);
assert.deepEqual(ids(), ["1", "2"]);
await act(async () =>
  (rootElement.querySelector('[data-testid="fleet-controls-toggle"]') as HTMLButtonElement).click(),
);
const button = (name: string) =>
  [...rootElement.querySelectorAll("button")].find((b) => b.textContent?.includes(name))!;
assert.equal(button("MZUK").getAttribute("aria-pressed"), "true");
assert.equal(button("ŚKA").getAttribute("aria-pressed"), "true");
assert.ok(!rootElement.textContent?.includes("Wszystkie"));
await act(async () => button("ŚKA").click());
assert.deepEqual(ids(), ["1"]);
await act(async () => button("MZUK").click());
assert.deepEqual(ids(), []);
await act(async () => button("ŚKA").click());
assert.deepEqual(ids(), ["2"]);
await act(async () => button("MZUK").click());
assert.deepEqual(ids(), ["1", "2"]);
await act(async () => button("ŚKA").click());
await act(async () => secondRoot.render(<FleetHarness gps={false} />));
await act(async () => secondRoot.render(<FleetHarness gps={true} />));
assert.deepEqual(latest!.operatorFilter, { mzuk: true, ska: false });
assert.deepEqual(ids(), ["1"]);
await act(async () => secondRoot.unmount());
const thirdRoot = createRoot(rootElement);
await act(async () => thirdRoot.render(<FleetHarness gps={false} />));
assert.deepEqual(
  latest!.operatorFilter,
  { mzuk: true, ska: false },
  "wybór przetrwa ponowne uruchomienie widoku",
);
await act(async () => thirdRoot.unmount());
dom.window.close();
console.log("OK: zwinięta lupa, rozwijanie z focusem i szybki dostęp do A–B");

const { readFileSync } = await import("node:fs");
const app = readFileSync("src/components/MapPlanerApp.tsx", "utf8");
// `onOpenTripPlanner` jest wyodrębniony do `useCallback` (stabilna tożsamość
// dla `memo` sidebara) — sprawdzamy podłączenie i ciało handlera.
assert.match(app, /onOpenTripPlanner=\{openTripPlannerFromSidebar\}/);
assert.match(
  app,
  /const openTripPlannerFromSidebar = useCallback\([\s\S]*?setTripOpen\(true\);[\s\S]*?sidebarActions\.setView\("trip"\);/,
);
assert.match(app, /isPlanner: isPlanner && sidebarView !== "trip"/);
// Węzły treści też są w `memo` (elementy tworzone raz, nie przy każdym ticku).
assert.match(app, /tripContent=\{tripContentNode\}/);
assert.match(app, /const tripContentNode = useMemo\([\s\S]*?<TripPlannerPanel/);
assert.match(app, /if \(tripPick && !isRailViewport\)/);

assert.match(
  app,
  /absolute right-2\.5 top-2\.5 flex flex-col items-end[\s\S]*?<LiveFleetControl[\s\S]*?<MapControls/,
);
