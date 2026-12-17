// @vitest-environment jsdom
import { vi, test, expect } from "vitest";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import NewRoutesPanel from "../src/components/NewRoutesPanel";
import { NEW_ROUTE_POINT_EVENT } from "../src/lib/newRoutes";
vi.mock("../src/lib/engine/gtfsStore", () => ({
  normalizeStopName: (s: string) => s.toLowerCase(),
  ensureGtfsSeeded: async () => ({
    base: {
      rawTripsById: new Map([
        [
          "trip",
          {
            rawTripId: "trip",
            routeShort: "5",
            firstStopName: "Rusinów",
            lastStopName: "Rusinów",
            startMinutes: 300,
            stopCount: 3,
          },
        ],
      ]),
      rawStopTimesByTrip: new Map([
        ["trip", [300, 310, 320].map((departureMinutes) => ({ departureMinutes }))],
      ]),
    },
  }),
  getTripOrderedStops: async () =>
    ["Rusinów", "Szczawno", "Rusinów"].map((name, i) => ({
      id: name,
      name,
      lat: 50 + (i % 2),
      lon: 16,
      sequence: i + 1,
    })),
}));
test("planner selects a loop, returns to the editor and copies a complete trip without a server key", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("fetch", async () => Response.json({ routes: [], ok: true }));
  vi.stubGlobal("confirm", () => true);
  const preview = vi.fn();
  function Panel() {
    const [pick, set] = useState(false);
    return React.createElement(NewRoutesPanel, {
      basePath: "/",
      isPlanner: true,
      pickActive: pick,
      onPickActiveChange: set,
      onToast: () => {},
      onPreviewRoute: preview,
    });
  }
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  try {
    await act(async () => root.render(React.createElement(Panel)));
    const click = async (selector: string) =>
      act(async () => {
        el.querySelector<HTMLButtonElement>(selector)!.click();
      });
    await click("[data-testid=new-route-create]");
    await act(async () => {
      for (const name of ["A", "B", "A"])
        window.dispatchEvent(
          new CustomEvent(NEW_ROUTE_POINT_EVENT, {
            detail: { name, lat: 50, lon: 16, stopId: name },
          }),
        );
    });
    expect(preview.mock.lastCall?.[0].points.map((p: { name: string }) => p.name)).toEqual([
      "A",
      "B",
      "A",
    ]);
    await click("[data-testid=new-route-pick-toggle]");
    const byText = async (text: string) =>
      act(async () => {
        Array.from(el.querySelectorAll("button"))
          .find((b) => b.textContent?.includes(text))!
          .click();
      });
    await byText("Pokaż kursy");
    await byText("Rusinów");
    expect(preview.mock.lastCall?.[0].points.map((p: { name: string }) => p.name)).toEqual([
      "Rusinów",
      "Szczawno",
      "Rusinów",
    ]);
    await click("[data-testid=new-route-editor] button");
    await byText("Pokaż kursy");
    await byText("Rusinów");
    expect(
      Array.from(el.querySelectorAll<HTMLInputElement>("input[type=time]")).map((i) => i.value),
    ).toEqual(["05:00", "05:10", "05:20"]);
  } finally {
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});
