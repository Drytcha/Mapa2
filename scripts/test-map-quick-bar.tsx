import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";

const dom = new JSDOM(
  '<!doctype html><html><body><div id="root"></div><div id="outside"></div></body></html>',
  { url: "https://example.test/" },
);
Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true });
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
      operatorFilter="all"
      onOperatorFilter={(op) => {
        operator = op;
      }}
      liveVehicles={[]}
      liveTraffic={null}
      liveLoading={false}
      onRefreshLive={() => refreshes++}
      signalCount={0}
      showTrafficSignals={false}
      onToggleTrafficSignals={() => {}}
      turnaroundCount={0}
      showTurnarounds={false}
      onToggleTurnarounds={() => {}}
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
dom.window.close();
console.log("OK: zwinięta lupa, rozwijanie z focusem i szybki dostęp do A–B");

const { readFileSync } = await import("node:fs");
const app = readFileSync("src/components/MapPlanerApp.tsx", "utf8");
assert.match(
  app,
  /onOpenTripPlanner=\{\(\) => \{[\s\S]*?setTripOpen\(true\);[\s\S]*?sidebarActions\.setView\("trip"\);/,
);
assert.match(app, /isPlanner: isPlanner && sidebarView !== "trip"/);
assert.match(app, /tripContent=\{\s*<Suspense/);
assert.match(app, /if \(tripPick && !isRailViewport\)/);
