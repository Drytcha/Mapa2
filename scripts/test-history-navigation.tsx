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
const baseTrip = {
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
};
globalThis.fetch = async () =>
  Response.json({
    dbConfigured: true,
    limit: 100,
    records: [
      baseTrip,
      { ...baseTrip, id: "second-trip", vehicleId: "22" },
      { ...baseTrip, id: "duplicate-vehicle" },
      { ...baseTrip, id: "other-duty", brigade: "30/02", vehicleId: "23", lastStop: "—" },
      { ...baseTrip, id: "unknown-duty", brigade: "02", vehicleId: "99" },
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
  const groups = [...element.querySelectorAll('[data-testid="history-brigade-vehicle-group"]')];
  assert.equal(groups.length, 2, "same pełne brygady");
  assert.match(groups[0].textContent ?? "", /30\/01.*21.*22/);
  assert.equal(groups[0].querySelectorAll("svg").length, 2, "wozy bez duplikatów");
  assert.match(groups[1].textContent ?? "", /30\/02.*23/);
  assert.doesNotMatch(groups.map((g) => g.textContent).join(""), /99/);
  const routes = element.querySelectorAll('[data-testid="history-trip-route"]');
  assert.equal(routes[0].querySelectorAll('[data-testid="history-trip-connector"]').length, 2);
  assert.equal(
    routes[3].querySelectorAll('[data-testid="history-trip-connector"]').length,
    0,
    "jeden punkt nie tworzy linii",
  );
  const dutyButton = [...element.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "30/02",
  );
  assert.ok(dutyButton);
  await act(async () => dutyButton.click());
  assert.equal(element.querySelectorAll('[data-testid="history-brigade-vehicle-group"]').length, 1);
  assert.match(
    element.querySelector('[data-testid="history-brigade-vehicles"]')?.textContent ?? "",
    /30\/02.*23/,
  );
  const allButton = [...element.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "Wszystkie brygady",
  );
  assert.ok(allButton);
  await act(async () => allButton.click());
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

  // Test trybu pojazdu: wyszukiwanie pojazdu i widok wszystkich kursów pojazdu pogrupowanych datami
  const backButton = [...element.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Historia"),
  );
  assert.ok(backButton);
  await act(async () => backButton.click());

  const listButton = [...element.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Lista"),
  );
  assert.ok(listButton);
  await act(async () => listButton.click());

  const vehicleModeButton = [...element.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Wg pojazdu"),
  );
  assert.ok(vehicleModeButton);
  await act(async () => vehicleModeButton.click());

  const searchInput = element.querySelector(
    '[data-testid="history-vehicle-search"]',
  ) as HTMLInputElement;
  assert.ok(searchInput, "wyszukiwarka pojazdu jest dostępna");

  const vehicleBtn21 = [...element.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("#21"),
  );
  assert.ok(vehicleBtn21, "przycisk pojazdu #21 jest na liście");
  await act(async () => vehicleBtn21.click());

  assert.ok(element.textContent?.includes("Pojazd #21"));
  assert.ok(element.querySelector('[data-testid="history-vehicle-date-groups"]'));
  assert.equal(new URL(dom.window.location.href).searchParams.get("historyMode"), "vehicle");
  assert.equal(new URL(dom.window.location.href).searchParams.get("historyKey"), "21");

  await act(async () => {
    root.unmount();
  });
} finally {
  globalThis.fetch = previousFetch;
  dom.window.close();
}
console.log(
  "OK: historia zachowuje linię i dzień po ponownym otwarciu oraz obsługuje wyszukiwarkę i kursy pojazdu",
);
