import assert from "node:assert/strict";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { createRoot } from "react-dom/client";
import TripsHistoryPanel from "../src/components/TripsHistoryPanel";
import { formatLocalDateId, shiftDateIdDays } from "../src/lib/analyticsHistoryStore";

const today = formatLocalDateId(Date.now());
const yesterday = shiftDateIdDays(today, -1);
const dom = new JSDOM('<!doctype html><div id="root"></div>', {
  url: `https://example.test/historia?historyMode=line&historyKey=30&historyDate=${yesterday}&x=1`,
});
Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true });
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true });
const previousFetch = globalThis.fetch;
const now = Date.now();
globalThis.fetch = async () =>
  Response.json({
    dbConfigured: true,
    limit: 100,
    records: [
      {
        id: "trip-30",
        dateId: yesterday,
        hour: 8,
        line: "30",
        brigade: "30/01",
        vehicleId: "21",
        destination: "Centrum",
        firstStop: "Plac",
        lastStop: "Centrum",
        firstSeenMs: now,
        lastSeenMs: now,
        firstDelayMin: 0,
        lastDelayMin: 0,
        maxDelayMin: 0,
      },
    ],
  });
try {
  const element = dom.window.document.getElementById("root")!;
  let root = createRoot(element);
  await act(async () => {
    root.render(<TripsHistoryPanel />);
  });
  assert.ok(element.textContent?.includes("Linia 30"), "odświeżenie zachowuje linię");
  assert.ok(element.textContent?.includes("Centrum"), "odświeżenie przywraca wpisy dla dnia");
  assert.equal(new URL(dom.window.location.href).searchParams.get("historyDate"), yesterday);
  assert.equal(new URL(dom.window.location.href).searchParams.get("x"), "1");
  const card = element.querySelector('[data-testid="history-trip-card"]') as HTMLButtonElement;
  await act(async () => {
    card.click();
  });
  assert.equal(new URL(dom.window.location.href).searchParams.get("historyTrip"), "trip-30");
  await act(async () => {
    root.unmount();
  });
  root = createRoot(element);
  await act(async () => {
    root.render(<TripsHistoryPanel />);
  });
  assert.ok(
    element.querySelector('[data-testid="history-trip-header"]'),
    "odświeżenie przywraca szczegóły kursu",
  );
  assert.equal(new URL(dom.window.location.href).searchParams.get("historyTrip"), "trip-30");
  await act(async () => {
    root.unmount();
  });
} finally {
  globalThis.fetch = previousFetch;
  dom.window.close();
}
console.log("OK: historia zachowuje linię i dzień po ponownym otwarciu");
