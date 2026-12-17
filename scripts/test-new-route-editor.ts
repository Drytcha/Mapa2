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
      onEditMap: () => {},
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
    const sometimesStops = el.querySelectorAll<HTMLInputElement>(
      '[data-testid="new-route-stop-sometimes"]',
    );
    expect(sometimesStops).toHaveLength(3);
    await act(async () => sometimesStops[0].click());
    expect(preview.mock.lastCall?.[0].points[0].sometimes).toBe(true);
    expect(
      el.querySelector('[data-testid="new-route-draft-point"]')?.classList.contains("opacity-80"),
    ).toBe(true);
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
    const osrm = vi.fn(async (input: string) =>
      Response.json({
        code: "Ok",
        routes: [
          {
            geometry: {
              coordinates: input.includes("16.150000,50.300000")
                ? [
                    [16.1, 50.1],
                    [16.15, 50.3],
                    [16, 51],
                  ]
                : [
                    [16.1, 50.105],
                    [16.2, 50.5],
                    [16, 51.005],
                    [16, 50.005],
                  ],
            },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", osrm);
    await byText("Zmień początek");
    await click("[data-testid=new-route-pick-toggle]");
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(NEW_ROUTE_POINT_EVENT, {
          detail: { name: "Nowa pętla", stopId: "PT", lat: 50.1, lon: 16.1 },
        }),
      );
    });
    expect(preview.mock.lastCall?.[0].points.map((p: { name: string }) => p.name)).toEqual([
      "Nowa pętla",
      "Szczawno",
      "Rusinów",
    ]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(osrm).toHaveBeenCalledWith(
      expect.stringContaining(
        "/route/v1/driving/16.100000,50.100000;16.000000,51.000000;16.000000,50.000000",
      ),
      expect.anything(),
    );
    expect(preview.mock.lastCall?.[0].path[1]).toEqual([50.5, 16.2]);

    // Dragging the road line must send the moved point back to OSRM as a via
    // waypoint, then replace the visible path with the routed geometry.
    const routedPath = preview.mock.lastCall?.[0].path;
    expect(routedPath).toHaveLength(4);
    osrm.mockClear();
    const draggedPosition: [number, number] = [50.3, 16.15];
    await act(async () =>
      preview.mock.lastCall?.[0].onAdjust({
        vertex: 1,
        original: routedPath,
        position: draggedPosition,
        path: [routedPath[0], draggedPosition, ...routedPath.slice(1)],
      }),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    });
    expect(osrm).toHaveBeenCalledWith(
      expect.stringContaining("16.150000,50.300000"),
      expect.anything(),
    );
    expect(preview.mock.lastCall?.[0].path).toHaveLength(4);

    await byText("Zacznij tutaj");
    expect(preview.mock.lastCall?.[0].points).toHaveLength(2);
    await byText("Cofnij zmianę");
    const change = {
      stop: 1,
      position: [50.4, 16.1],
      path: [
        [50, 16],
        [50.4, 16.1],
        [50, 16],
      ],
    };
    await act(async () => preview.mock.lastCall?.[0].onAdjust(change));
    expect(preview.mock.lastCall?.[0].points[1].lat).toBe(50.4);
    await byText("Cofnij zmianę");
    expect(preview.mock.lastCall?.[0].points[1].lat).toBe(51);
    const reopen = async () => {
      await act(async () => root.render(null));
      await act(async () => root.render(React.createElement(Panel)));
    };
    await reopen();
    await byText("Wznów szkic");
    expect(preview.mock.lastCall?.[0].points[0].name).toBe("Nowa pętla");
    expect(preview.mock.lastCall?.[0].path[1]).toEqual([50.3, 16.15]);
    osrm.mockClear();
    await click("[data-testid=save-local-route]");
    expect(osrm).not.toHaveBeenCalled();
    await reopen();
    await byText("Edytuj · 5");
    expect(preview.mock.lastCall?.[0].points[0].name).toBe("Nowa pętla");
    expect(preview.mock.lastCall?.[0].path[1]).toEqual([50.3, 16.15]);
    await click("[data-testid=new-route-editor] button");
    await byText("Pokaż kursy");
    await byText("05:00 Rusinów");
    await act(async () => preview.mock.lastCall?.[0].onAdjust(change));
    await reopen();
    await byText("Wznów szkic · 5 · Podstawowy");
    expect(preview.mock.lastCall?.[0].path).toEqual(change.path);
    expect(
      Array.from(el.querySelectorAll<HTMLInputElement>("input[type=time]")).map((i) => i.value),
    ).toEqual(["05:00", "05:10", "05:20"]);
  } finally {
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});

test("Leaflet: drag a segment, move a stop and cancel without committing", async () => {
  const L = await import("leaflet");
  const { bindRouteDrag } = await import("../src/lib/routeDrag");
  const el = document.createElement("div");
  document.body.append(el);
  Object.assign(el, { setPointerCapture: () => {}, hasPointerCapture: () => false });
  Object.defineProperties(el, { clientWidth: { value: 600 }, clientHeight: { value: 400 } });
  const map = L.map(el).setView([50, 16], 15);
  map.createPane("lineEditor");
  map.createPane("lineEditorHandles");
  const commit = vi.fn();
  const detach = bindRouteDrag(
    L,
    map,
    [
      [50, 15.995],
      [50, 16.005],
    ],
    [
      { lat: 50, lon: 15.995 },
      { lat: 50, lon: 16.005 },
    ],
    commit,
  );
  function pointer(type: string, x: number, y: number) {
    const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
    Object.assign(e, { pointerId: 1, isPrimary: true, pointerType: "mouse" });
    el.dispatchEvent(e);
  }
  try {
    pointer("pointerdown", 300, 200);
    expect(map.dragging.enabled()).toBe(false);
    pointer("pointermove", 300, 240);
    pointer("pointerup", 300, 240);
    expect(commit.mock.calls[0][0].path).toHaveLength(3);
    expect(map.dragging.enabled()).toBe(true);
    const start = map.latLngToContainerPoint([50, 15.995]);
    pointer("pointerdown", start.x, start.y);
    pointer("pointerup", start.x, 250);
    expect(commit.mock.calls[1][0].stop).toBe(0);
    pointer("pointerdown", 300, 200);
    pointer("pointercancel", 300, 240);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(map.dragging.enabled()).toBe(true);
  } finally {
    detach();
    map.remove();
    el.remove();
  }
});

test("przeciągnięcie ostatniego kafelka na początek przenosi też czas i wariant", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { default: StopTiles } = await import("../src/components/StopTiles");
  const items = [
    { name: "A", time: "05:00", sometimes: false },
    { name: "B", time: "05:10", sometimes: false },
    { name: "A", time: "05:20", sometimes: true },
  ];
  const change = vi.fn();
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  try {
    await act(async () =>
      root.render(
        React.createElement(StopTiles, { items, onChange: change, children: () => null }),
      ),
    );
    const rows = Array.from(el.querySelectorAll("li"));
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () => new DOMRect(10, 100 * i, 250, 90);
    });
    expect(el.querySelectorAll("li details:not([open])")).toHaveLength(3);
    expect(rows[2].querySelector("button")?.textContent).toContain("05:20");
    const grip = rows[2].querySelector("button")!;
    async function pointer(target: EventTarget, type: string, y: number) {
      const e = new MouseEvent(type, { clientX: 50, clientY: y, bubbles: true, cancelable: true });
      Object.assign(e, { pointerId: 1, isPrimary: true, pointerType: "touch" });
      await act(async () => {
        target.dispatchEvent(e);
      });
    }
    await pointer(grip, "pointerdown", 220);
    await pointer(document, "pointermove", 200);
    await pointer(document, "pointermove", 20);
    await pointer(document, "pointerup", 20);
    expect(change).toHaveBeenCalledWith([items[2], items[0], items[1]]);
  } finally {
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});
