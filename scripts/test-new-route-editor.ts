// @vitest-environment jsdom
import { vi, test, expect } from "vitest";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import NewRoutesPanel from "../src/components/NewRoutesPanel";
import type { LineRouteEditorMapState } from "../src/components/MapView";
import CourseNavigationHud from "../src/components/CourseNavigationHud";
import { NEW_ROUTE_POINT_EVENT, NEW_ROUTE_VIA_POINT_EVENT } from "../src/lib/newRoutes";
import { buildRouteBetweenPoints, normalizeRouteDraftGeometry } from "../src/lib/newRouteGeometry";
import { routeSegmentViaOsrm } from "../src/lib/routeEditorGeometry";
import { buildCourseNavRoute, evaluateCourseNavigation } from "../src/lib/courseNavigation";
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
    const [viaPick, setViaPick] = useState(false);
    return React.createElement(NewRoutesPanel, {
      basePath: "/",
      isPlanner: true,
      pickActive: pick,
      viaPickActive: viaPick,
      onEditMap: () => {},
      onPickActiveChange: (active: boolean) => {
        set(active);
        setViaPick(false);
      },
      onViaPickActiveChange: (active: boolean) => {
        set(false);
        setViaPick(active);
      },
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
    expect(
      el.querySelector<HTMLButtonElement>("[data-testid=new-route-via-pick-toggle]")?.disabled,
    ).toBe(true);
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
                    [16, 50],
                  ]
                : [
                    [16.1, 50.1],
                    [16.2, 50.5],
                    [16, 51],
                    [16, 50],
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
    await click("[data-testid=new-route-via-pick-toggle]");
    expect(
      el
        .querySelector<HTMLButtonElement>("[data-testid=new-route-via-pick-toggle]")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(NEW_ROUTE_VIA_POINT_EVENT, { detail: { lat: 50.3, lon: 16.15 } }),
      );
    });
    expect(preview.mock.lastCall?.[0].points).toHaveLength(3);
    expect(preview.mock.lastCall?.[0].viaPoints).toEqual([{ lat: 50.3, lon: 16.15, legIndex: 0 }]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(osrm).toHaveBeenCalledWith(
      expect.stringContaining(
        "/route/v1/driving/16.100000,50.100000;16.150000,50.300000;16.000000,51.000000;16.000000,50.000000",
      ),
      expect.anything(),
    );
    expect(preview.mock.lastCall?.[0].path[1]).toEqual([50.3, 16.15]);

    // Dragging the road line must send the moved point back to OSRM as a via
    // waypoint, then replace the visible path with the routed geometry.
    const routedPath = preview.mock.lastCall?.[0].path;
    expect(routedPath).toHaveLength(4);
    osrm.mockClear();
    const draggedPosition: [number, number] = [50.31, 16.16];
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
    expect(osrm).toHaveBeenCalledWith(
      expect.stringContaining("16.160000,50.310000"),
      expect.anything(),
    );
    expect(preview.mock.lastCall?.[0].path).toHaveLength(5);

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
    expect(preview.mock.lastCall?.[0].viaPoints).toEqual([
      { lat: 50.3, lon: 16.15, legIndex: 0 },
      { lat: 50.31, lon: 16.16, legIndex: 0 },
    ]);
    expect(preview.mock.lastCall?.[0].path[1]).toEqual([50.31, 16.16]);
    osrm.mockClear();
    await click("[data-testid=save-local-route]");
    expect(osrm).not.toHaveBeenCalled();
    await reopen();
    await byText("Edytuj · 5");
    expect(preview.mock.lastCall?.[0].points[0].name).toBe("Nowa pętla");
    expect(preview.mock.lastCall?.[0].viaPoints).toEqual([
      { lat: 50.3, lon: 16.15, legIndex: 0 },
      { lat: 50.31, lon: 16.16, legIndex: 0 },
    ]);
    expect(preview.mock.lastCall?.[0].path[1]).toEqual([50.31, 16.16]);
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

test("saved new-route previews route through non-stop via points but return only bus stops", async () => {
  const stops = [
    { name: "A", lat: 50, lon: 16, stopId: "A" },
    { name: "B", lat: 50.01, lon: 16.01, stopId: "B" },
  ];
  const via = { lat: 50.005, lon: 16.005, legIndex: 0 };
  const osrm = vi.fn(async () =>
    Response.json({
      code: "Ok",
      routes: [
        {
          geometry: {
            coordinates: [
              [16, 50],
              [16.005, 50.005],
              [16.01, 50.01],
            ],
          },
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", osrm);
  try {
    const built = await buildRouteBetweenPoints(stops, undefined, [via]);
    expect(osrm).toHaveBeenCalledWith(
      expect.stringContaining(
        "/route/v1/driving/16.000000,50.000000;16.005000,50.005000;16.010000,50.010000",
      ),
      expect.anything(),
    );
    expect(osrm).toHaveBeenCalledWith(
      expect.stringContaining("continue_straight=false"),
      expect.anything(),
    );
    expect(built.points).toEqual(stops);
    expect(built.points).toHaveLength(2);
    expect(built.path).toContainEqual([50.005, 16.005]);
    expect(built.snapped).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("mixed stops and embedded geometry anchors survive routing without duplicates", async () => {
  const a = { name: "A", lat: 50, lon: 16, stopId: "A" };
  const b = { name: "B", lat: 50, lon: 16.02, stopId: "B" };
  const c = { name: "C", lat: 50.01, lon: 16.02, stopId: "C" };
  const embeddedV = { name: "V", lat: 50.005, lon: 16.005, isStop: false as const };
  const embeddedW = { name: "W", lat: 50.005, lon: 16.015, isStop: false as const };
  const input = [a, embeddedV, b, embeddedW, c];
  const newVia = { lat: 50.002, lon: 16.002, legIndex: 0 };
  const osrm = vi.fn(async (inputUrl: string) => {
    const coordinates = inputUrl
      .split("/driving/")[1]
      .split("?")[0]
      .split(";")
      .map((coordinate) => coordinate.split(",").map(Number));
    return Response.json({
      code: "Ok",
      routes: [{ geometry: { coordinates } }],
    });
  });
  vi.stubGlobal("fetch", osrm);
  try {
    const built = await buildRouteBetweenPoints(input, undefined, [
      { lat: embeddedV.lat, lon: embeddedV.lon, legIndex: 0 },
      newVia,
    ]);
    const requested = osrm.mock.calls[0]?.[0].split("/driving/")[1].split("?")[0];
    expect(requested).toBe(
      "16.000000,50.000000;16.005000,50.005000;16.002000,50.002000;16.020000,50.000000;16.015000,50.005000;16.020000,50.010000",
    );
    expect(built.points.map((point) => point.name)).toEqual(["A", "B", "C"]);
    expect(built.path).toContainEqual([50.005, 16.005]);
    expect(built.path).toContainEqual([50.002, 16.002]);
    expect(built.path).toContainEqual([50.005, 16.015]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("mixed draft anchors use the existing viaPoints format without adding stops", () => {
  const a = { name: "A", lat: 50, lon: 16, stopId: "A" };
  const b = { name: "B", lat: 50, lon: 16.02, stopId: "B" };
  const c = { name: "C", lat: 50.01, lon: 16.02, stopId: "C" };
  const embeddedV = { name: "V", lat: 50.005, lon: 16.005, isStop: false as const };
  const embeddedW = { name: "W", lat: 50.005, lon: 16.015, isStop: false as const };
  const separateVia = { lat: 50.002, lon: 16.002, legIndex: 0 };
  const normalized = normalizeRouteDraftGeometry([a, embeddedV, b, embeddedW, c], [separateVia]);
  expect(normalized.points.map((point) => point.name)).toEqual(["A", "B", "C"]);
  expect(normalized.viaPoints).toHaveLength(3);
  expect(normalized.viaPoints).toEqual(
    expect.arrayContaining([
      { lat: embeddedV.lat, lon: embeddedV.lon, legIndex: 0 },
      { lat: embeddedW.lat, lon: embeddedW.lon, legIndex: 1 },
      separateVia,
    ]),
  );

  const ordinary = normalizeRouteDraftGeometry([a, b], [separateVia]);
  expect(ordinary.points).toEqual([a, b]);
  expect(ordinary.viaPoints).toEqual([separateVia]);

  const edgeAnchors = normalizeRouteDraftGeometry([embeddedV, a, b], [separateVia]);
  expect(edgeAnchors.points).toHaveLength(3);
  expect(edgeAnchors.viaPoints).toEqual([separateVia]);
});

test("New Routes tiles reorder real stops without dropping edge anchors", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("fetch", async () => Response.json({ routes: [], ok: true }));
  const storageKey = "mapa2:local-routes:v1:public:mixed-tiles";
  const points = [
    { name: "leading", lat: 49.99, lon: 15.99, isStop: false },
    { name: "A", lat: 50, lon: 16, stopId: "A" },
    { name: "internal", lat: 50.001, lon: 16.005, isStop: false },
    { name: "B", lat: 50, lon: 16.01, stopId: "B" },
    { name: "C", lat: 50.01, lon: 16.02, stopId: "C" },
    { name: "trailing", lat: 50.02, lon: 16.03, isStop: false },
  ];
  const originalPath = points.map((point) => [point.lat, point.lon] as [number, number]);
  localStorage.setItem(
    storageKey,
    JSON.stringify({
      line: "30",
      note: "",
      points,
      viaPoints: [],
      path: originalPath,
    }),
  );
  const preview = vi.fn();
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  try {
    await act(async () =>
      root.render(
        React.createElement(NewRoutesPanel, {
          basePath: "/",
          isPlanner: true,
          pickActive: false,
          onEditMap: () => {},
          onPickActiveChange: () => {},
          onToast: () => {},
          onPreviewRoute: preview,
        }),
      ),
    );
    const edit = Array.from(el.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Edytuj · 30"),
    );
    expect(edit).toBeDefined();
    await act(async () => edit?.click());
    const moveUp = Array.from(
      el.querySelectorAll<HTMLButtonElement>('[aria-label="Przesuń wyżej"]'),
    ).find((button) => !button.disabled);
    expect(moveUp).toBeDefined();
    await act(async () => moveUp?.click());
    const latest = preview.mock.lastCall?.[0];
    expect(latest.points.map((point: { name: string }) => point.name)).toEqual([
      "leading",
      "B",
      "A",
      "C",
      "trailing",
    ]);
    expect(
      latest.points.filter((point: { isStop?: boolean }) => point.isStop !== false),
    ).toHaveLength(3);
    expect(
      latest.points.filter((point: { isStop?: boolean }) => point.isStop === false),
    ).toHaveLength(2);
    expect(latest.viaPoints).toHaveLength(1);

    const movedLeading: [number, number] = [49.98, 15.98];
    const adjustedPath = [movedLeading, ...originalPath.slice(1)];
    await act(async () =>
      latest.onAdjust({
        vertex: 0,
        original: originalPath,
        position: movedLeading,
        path: adjustedPath,
      }),
    );
    const adjusted = preview.mock.lastCall?.[0];
    expect(adjusted.points[0]).toMatchObject({
      name: "leading",
      lat: movedLeading[0],
      lon: movedLeading[1],
      isStop: false,
    });
    expect(
      adjusted.points.filter((point: { isStop?: boolean }) => point.isStop === false),
    ).toHaveLength(2);
  } finally {
    await act(async () => root.unmount());
    el.remove();
    localStorage.removeItem(storageKey);
    vi.unstubAllGlobals();
  }
});

test("degenerate mixed routes keep anchors between duplicate stops", async () => {
  const a = { name: "A", lat: 50, lon: 16 };
  const anchor = { name: "V", lat: 50.001, lon: 16.001, isStop: false as const };
  const built = await buildRouteBetweenPoints([a, anchor, { ...a }]);
  expect(built.points).toHaveLength(1);
  expect(built.path).toEqual([
    [50, 16],
    [50.001, 16.001],
    [50, 16],
  ]);
});

test("route building dedupes consecutive stops and remaps via legs", async () => {
  const a = { name: "A", lat: 50, lon: 16, stopId: "A" };
  const b = { name: "B", lat: 50.01, lon: 16.01, stopId: "B" };
  const osrm = vi.fn(async () =>
    Response.json({
      code: "Ok",
      routes: [
        {
          geometry: {
            coordinates: [
              [16, 50],
              [16.005, 50.005],
              [16.01, 50.01],
            ],
          },
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", osrm);
  try {
    const built = await buildRouteBetweenPoints([a, { ...a }, b], undefined, [
      { lat: 50.005, lon: 16.005, legIndex: 1 },
    ]);
    expect(built.points.map((point) => point.name)).toEqual(["A", "B"]);
    expect(osrm).toHaveBeenCalledWith(
      expect.stringContaining("16.000000,50.000000;16.005000,50.005000;16.010000,50.010000"),
      expect.anything(),
    );
    expect(built.path).toContainEqual([50.005, 16.005]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("OSRM keeps every requested stop as an ordered route point", async () => {
  const stops: [number, number][] = [
    [50.75, 16.25],
    [50.76, 16.26],
    [50.77, 16.27],
  ];
  const osrm = vi.fn(async () =>
    Response.json({
      code: "Ok",
      routes: [
        {
          geometry: {
            coordinates: [
              [16.25005, 50.75],
              [16.255, 50.755],
              [16.2601, 50.76],
              [16.265, 50.765],
              [16.27005, 50.77],
            ],
          },
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", osrm);
  try {
    const result = await routeSegmentViaOsrm(stops);
    expect(result.snapped).toBe(true);
    expect(result.path[0]).toEqual(stops[0]);
    expect(result.path.at(-1)).toEqual(stops.at(-1));
    for (const stop of stops) expect(result.path).toContainEqual(stop);
    expect(osrm).toHaveBeenCalledWith(
      expect.stringContaining("radiuses=150;150;150"),
      expect.anything(),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a regular viewer can start a simulation for an unapproved new route", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", async () =>
    Response.json({
      ok: true,
      dbConfigured: true,
      groupName: "Nowe trasy (nieautoryzowane)",
      status: "nieautoryzowana",
      routes: [
        {
          slug: "SIM30",
          groupName: "Nowe trasy (nieautoryzowane)",
          line: "30",
          label: "Proponowana pętla",
          note: "",
          status: "nieautoryzowana",
          points: [
            { name: "Początek", lat: 50.75, lon: 16.25 },
            { name: "Koniec", lat: 50.76, lon: 16.26 },
          ],
          path: [
            [50.75, 16.25],
            [50.755, 16.255],
            [50.76, 16.26],
          ],
          viaPoints: [{ lat: 50.755, lon: 16.255, legIndex: 0 }],
          sortOrder: 0,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    }),
  );
  const onSimulateRoute = vi.fn();
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  try {
    await act(async () =>
      root.render(
        React.createElement(NewRoutesPanel, {
          basePath: "/",
          isPlanner: false,
          pickActive: false,
          onEditMap: () => {},
          onPickActiveChange: () => {},
          onToast: () => {},
          onPreviewRoute: () => {},
          onSimulateRoute,
        }),
      ),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const card = el.querySelector<HTMLButtonElement>("[data-testid=new-route-card]");
    expect(card).not.toBeNull();
    await act(async () => card?.click());
    const simulate = el.querySelector<HTMLButtonElement>("[data-testid=new-route-simulate]");
    expect(simulate).not.toBeNull();
    expect(simulate?.disabled).toBe(false);
    await act(async () => simulate?.click());
    expect(onSimulateRoute).toHaveBeenCalledWith(
      expect.objectContaining({
        line: "30",
        label: "Proponowana pętla",
        path: [
          [50.75, 16.25],
          [50.755, 16.255],
          [50.76, 16.26],
        ],
        viaPoints: [{ lat: 50.755, lon: 16.255, legIndex: 0 }],
      }),
    );
  } finally {
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});

test("unauthorized route navigation displays the warning and cannot switch to GPS", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  const route = buildCourseNavRoute({
    title: "30 · Proponowana trasa",
    lineShort: "30",
    color: "#f59e0b",
    polylines: [
      [
        [50.75, 16.25],
        [50.76, 16.26],
      ],
    ],
    stops: [
      { name: "Początek", lat: 50.75, lon: 16.25, sequence: 1 },
      { name: "Koniec", lat: 50.76, lon: 16.26, sequence: 2 },
    ],
    simulationOnly: true,
  });
  expect(route).not.toBeNull();
  const state = evaluateCourseNavigation({
    route: route!,
    mode: "sim",
    gps: null,
    simMeters: 0,
    prevAlongMeters: 0,
    nowMs: 1,
    startedAtMs: 1,
    punctualityMode: "relative",
  });
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  try {
    await act(async () =>
      root.render(
        React.createElement(CourseNavigationHud, {
          route: route!,
          state,
          mode: "sim",
          onModeChange: () => {},
          simMode: "fixed",
          onSimMode: () => {},
          simKmh: 30,
          simPlaying: true,
          onToggleSimPlay: () => {},
          simSpeedMultiplier: 1,
          onSimSpeedChange: () => {},
          gpsAvailable: false,
          gpsSpeedKmh: null,
          followingCamera: true,
          onRecenterCamera: () => {},
          punctualityMode: "relative",
          onTogglePunctualityMode: () => {},
          onStepStop: () => {},
          onJumpToStop: () => {},
          onStopNavigation: () => {},
        }),
      ),
    );
    expect(el.querySelector('[data-testid="course-nav-simulation-only"]')?.textContent).toContain(
      "Trasa nieautoryzowana · tylko symulacja",
    );
    expect(el.querySelector('[data-testid="course-nav-mode-gps"]')).toBeNull();
    expect(el.querySelector('[data-testid="course-nav-mode-sim"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});

test("opening and editing a saved route without geometry recalculates OSRM", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const route = {
    slug: "ABCDEF",
    groupName: "Nowe trasy (nieautoryzowane)",
    line: "30",
    label: "Trasa bez geometrii",
    note: "",
    status: "nieautoryzowana",
    points: [
      { name: "A", lat: 50, lon: 16, stopId: "A" },
      { name: "B", lat: 50.01, lon: 16.01, stopId: "B" },
    ],
    viaPoints: [{ lat: 50.005, lon: 16.005, legIndex: 0 }],
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  const osrmCalls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("router.project-osrm.org")) {
        osrmCalls.push(url);
        return Response.json({
          code: "Ok",
          routes: [
            {
              geometry: {
                coordinates: [
                  [16, 50],
                  [16.005, 50.005],
                  [16.01, 50.01],
                ],
              },
            },
          ],
        });
      }
      if (url.includes("/api/new-routes")) {
        if (url.includes("slug=")) return Response.json({ route });
        return Response.json({ ok: true, dbConfigured: true, routes: [] });
      }
      return Response.json({});
    }),
  );
  const preview = vi.fn();
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  const waitFor = async (predicate: () => boolean, timeoutMs = 7000) => {
    const started = Date.now();
    while (!predicate() && Date.now() - started < timeoutMs) {
      await act(async () => await new Promise((resolve) => setTimeout(resolve, 100)));
    }
    expect(predicate()).toBe(true);
  };
  try {
    await act(async () =>
      root.render(
        React.createElement(NewRoutesPanel, {
          slug: route.slug,
          basePath: "/",
          isPlanner: true,
          pickActive: false,
          viaPickActive: false,
          onEditMap: () => {},
          onPickActiveChange: () => {},
          onViaPickActiveChange: () => {},
          onToast: () => {},
          onPreviewRoute: preview,
        }),
      ),
    );
    await waitFor(
      () =>
        osrmCalls.length > 0 &&
        Array.isArray(preview.mock.lastCall?.[0]?.path) &&
        preview.mock.lastCall?.[0]?.estimated === false,
    );
    expect(osrmCalls[0]).toContain("16.000000,50.000000;16.005000,50.005000;16.010000,50.010000");

    osrmCalls.length = 0;
    const edit = Array.from(el.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Edytuj"),
    )!;
    await act(async () => edit.click());
    await waitFor(
      () =>
        osrmCalls.length > 0 &&
        Array.isArray(preview.mock.lastCall?.[0]?.path) &&
        preview.mock.lastCall?.[0]?.estimated === false,
    );
    expect(preview.mock.lastCall?.[0].path).toContainEqual([50.005, 16.005]);
  } finally {
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});

test("via anchors can be added to a chosen leg and moved without changing stops", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const osrm = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.includes("router.project-osrm.org")) {
      return Response.json({ ok: true, dbConfigured: true, routes: [] });
    }
    const coordinates = (url.split("/route/v1/driving/")[1] ?? "")
      .split("?")[0]
      .split(";")
      .filter(Boolean)
      .map((pair) => pair.split(",").map(Number));
    return Response.json({
      code: "Ok",
      routes: [{ geometry: { coordinates } }],
    });
  });
  vi.stubGlobal("fetch", osrm);
  const preview = vi.fn();
  function Panel() {
    const [pick, setPick] = useState(false);
    const [viaPick, setViaPick] = useState(false);
    const [viaEdit, setViaEdit] = useState<number | null>(null);
    return React.createElement(NewRoutesPanel, {
      basePath: "/",
      isPlanner: true,
      pickActive: pick,
      viaPickActive: viaPick,
      viaEditIndex: viaEdit,
      onEditMap: () => {},
      onPickActiveChange: (active: boolean) => {
        setPick(active);
        setViaPick(false);
        setViaEdit(null);
      },
      onViaPickActiveChange: (active: boolean, editIndex: number | null = null) => {
        setPick(false);
        setViaPick(active);
        setViaEdit(active ? editIndex : null);
      },
      onToast: () => {},
      onPreviewRoute: preview,
    });
  }
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  const waitFor = async (predicate: () => boolean, timeoutMs = 7000) => {
    const started = Date.now();
    while (!predicate() && Date.now() - started < timeoutMs) {
      await act(async () => await new Promise((resolve) => setTimeout(resolve, 100)));
    }
    expect(predicate()).toBe(true);
  };
  const click = async (selector: string) =>
    act(async () => {
      el.querySelector<HTMLButtonElement>(selector)!.click();
    });
  const mapVia = async (lat: number, lon: number) =>
    act(async () => {
      window.dispatchEvent(new CustomEvent(NEW_ROUTE_VIA_POINT_EVENT, { detail: { lat, lon } }));
    });
  try {
    await act(async () => root.render(React.createElement(Panel)));
    await click("[data-testid=new-route-create]");
    for (const [name, lat, lon] of [
      ["A", 50, 16],
      ["B", 50, 16.02],
      ["C", 50.02, 16.02],
    ] as const) {
      await act(async () => {
        window.dispatchEvent(
          new CustomEvent(NEW_ROUTE_POINT_EVENT, {
            detail: { name, lat, lon, stopId: name },
          }),
        );
      });
    }
    await waitFor(() => preview.mock.lastCall?.[0]?.points?.length === 3);

    const leg = el.querySelector<HTMLSelectElement>("[data-testid=new-route-via-leg]")!;
    await act(async () => {
      leg.value = "1";
      leg.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("[data-testid=new-route-via-pick-toggle]");
    await mapVia(50.01, 16.01);
    await waitFor(() => preview.mock.lastCall?.[0]?.viaPoints?.length === 1);
    expect(preview.mock.lastCall?.[0].viaPoints).toEqual([{ lat: 50.01, lon: 16.01, legIndex: 1 }]);
    expect(preview.mock.lastCall?.[0].points.map((point: { name: string }) => point.name)).toEqual([
      "A",
      "B",
      "C",
    ]);

    await click('[aria-label="Przesuń punkt pośredni 1"]');
    expect(
      el.querySelector("[data-testid=new-route-via-pick-toggle]")?.getAttribute("aria-pressed"),
    ).toBe("true");
    await mapVia(50.015, 16.015);
    await waitFor(() => preview.mock.lastCall?.[0]?.viaPoints?.[0]?.lat === 50.015);
    expect(preview.mock.lastCall?.[0].viaPoints).toEqual([
      { lat: 50.015, lon: 16.015, legIndex: 1 },
    ]);
    expect(preview.mock.lastCall?.[0].points).toHaveLength(3);
    await waitFor(() =>
      osrm.mock.calls.some(([input]) => String(input).includes("16.015000,50.015000")),
    );
    expect(
      osrm.mock.calls.some(([input]) => String(input).includes("continue_straight=false")),
    ).toBe(true);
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

test("Leaflet: mixed stops keep raw drag indexes and geometry anchors stay geometry", async () => {
  const L = await import("leaflet");
  const { bindRouteDrag } = await import("../src/lib/routeDrag");
  const el = document.createElement("div");
  document.body.append(el);
  Object.assign(el, { setPointerCapture: () => {}, hasPointerCapture: () => false });
  Object.defineProperties(el, { clientWidth: { value: 600 }, clientHeight: { value: 400 } });
  const map = L.map(el).setView([50, 16.02], 15);
  map.createPane("lineEditor");
  map.createPane("lineEditorHandles");
  const path: [number, number][] = [
    [50, 16],
    [50.001, 16.005],
    [50, 16.02],
    [50.001, 16.025],
    [50, 16.03],
    [50.001, 16.035],
    [50, 16.04],
  ];
  const stops = path.map(([lat, lon], index) => ({
    lat,
    lon,
    isStop: index === 1 || index === 3 || index === 5 ? (false as const) : undefined,
  }));
  const commit = vi.fn();
  const detach = bindRouteDrag(L, map, path, stops, commit);
  function pointer(type: string, point: [number, number], dy = 0) {
    const screen = map.latLngToContainerPoint(point);
    const event = new MouseEvent(type, {
      clientX: screen.x,
      clientY: screen.y + dy,
      bubbles: true,
      cancelable: true,
    });
    Object.assign(event, { pointerId: 1, isPrimary: true, pointerType: "mouse" });
    el.dispatchEvent(event);
  }
  try {
    pointer("pointerdown", path[2]);
    pointer("pointermove", path[2], 20);
    pointer("pointerup", path[2], 20);
    expect(commit.mock.calls[0][0].stop).toBe(2);
    expect(commit.mock.calls[0][0].path).toHaveLength(path.length);
    expect(commit.mock.calls[0][0].original).toEqual(path);

    pointer("pointerdown", path[1]);
    pointer("pointermove", path[1], 20);
    pointer("pointerup", path[1], 20);
    expect(commit.mock.calls[1][0].stop).toBeUndefined();
    expect(commit.mock.calls[1][0].path).toHaveLength(path.length);
  } finally {
    detach();
    map.remove();
    el.remove();
  }
});

test("Leaflet: real route ends stay draggable when geometry anchors are at the raw edges", async () => {
  const L = await import("leaflet");
  const { bindRouteDrag } = await import("../src/lib/routeDrag");
  const el = document.createElement("div");
  document.body.append(el);
  Object.assign(el, { setPointerCapture: () => {}, hasPointerCapture: () => false });
  Object.defineProperties(el, { clientWidth: { value: 600 }, clientHeight: { value: 400 } });
  const map = L.map(el).setView([50.002, 16.015], 15);
  map.createPane("lineEditor");
  map.createPane("lineEditorHandles");
  const path: [number, number][] = [
    [50, 16],
    [50.001, 16.005],
    [50.002, 16.01],
    [50.003, 16.015],
    [50.004, 16.02],
    [50.005, 16.025],
  ];
  const stops = path.map(([lat, lon], index) => ({
    lat,
    lon,
    isStop: index === 0 || index === 2 || index === 5 ? (false as const) : undefined,
  }));
  const commit = vi.fn();
  const detach = bindRouteDrag(L, map, path, stops, commit);
  const drag = (index: number) => {
    const point = path[index];
    const screen = map.latLngToContainerPoint(point);
    const event = (type: string, dy = 0) => {
      const pointer = new MouseEvent(type, {
        clientX: screen.x,
        clientY: screen.y + dy,
        bubbles: true,
        cancelable: true,
      });
      Object.assign(pointer, { pointerId: 1, isPrimary: true, pointerType: "mouse" });
      el.dispatchEvent(pointer);
    };
    event("pointerdown");
    event("pointermove", 20);
    event("pointerup", 20);
  };
  try {
    drag(1);
    expect(commit.mock.calls[0][0]).toMatchObject({ stop: 1, vertex: 1 });
    expect(commit.mock.calls[0][0].path).toHaveLength(path.length);

    drag(4);
    expect(commit.mock.calls[1][0]).toMatchObject({ stop: 4, vertex: 4 });
    expect(commit.mock.calls[1][0].path).toHaveLength(path.length);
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

test("a summary list loads the saved geometry when a route is selected", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  const savedRoute = {
    slug: "7K3M9QXB2T4A",
    groupName: "Nowe trasy (nieautoryzowana)",
    line: "30",
    label: "Zapisana trasa",
    note: "",
    status: "nieautoryzowana",
    points: [
      { name: "Początek", lat: 50.75, lon: 16.25 },
      { name: "Koniec", lat: 50.76, lon: 16.26 },
    ],
    path: [
      [50.75, 16.25],
      [50.755, 16.255],
      [50.76, 16.26],
    ],
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input, "https://example.test");
    if (url.searchParams.get("slug") === savedRoute.slug) {
      return Response.json({ ok: true, route: savedRoute });
    }
    return Response.json({
      ok: true,
      dbConfigured: true,
      routes: [{ ...savedRoute, path: [] }],
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  const onPreviewRoute = vi.fn();
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  try {
    await act(async () =>
      root.render(
        React.createElement(NewRoutesPanel, {
          basePath: "/",
          isPlanner: false,
          pickActive: false,
          onEditMap: () => {},
          onPickActiveChange: () => {},
          onToast: () => {},
          onPreviewRoute,
        }),
      ),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    const card = el.querySelector<HTMLButtonElement>("[data-testid=new-route-card]");
    expect(card).not.toBeNull();
    await act(async () => {
      card?.click();
    });
    await vi.waitFor(
      () => {
        expect(fetchMock).toHaveBeenCalledWith(
          expect.stringContaining("slug=7K3M9QXB2T4A"),
          expect.anything(),
        );
        expect(onPreviewRoute).toHaveBeenCalledWith(
          expect.objectContaining({ path: savedRoute.path }),
        );
      },
      { timeout: 5000 },
    );
  } finally {
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});

test("planner can delete an already shared route and clear its map preview", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("confirm", () => true);
  const previousPlannerKey = localStorage.getItem("mapa2:new-routes:planner-key");
  localStorage.setItem("mapa2:new-routes:planner-key", "test-key");
  const savedRoute = {
    slug: "7K3M9QXB2T4A",
    groupName: "Nowe trasy (nieautoryzowana)",
    line: "30",
    label: "Udostępniona trasa",
    note: "",
    status: "nieautoryzowana",
    points: [
      { name: "Początek", lat: 50.75, lon: 16.25 },
      { name: "Koniec", lat: 50.76, lon: 16.26 },
    ],
    path: [
      [50.75, 16.25],
      [50.755, 16.255],
      [50.76, 16.26],
    ],
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  let routes = [savedRoute];
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "https://example.test");
    if (init?.method === "DELETE") {
      expect(url.searchParams.get("slug")).toBe(savedRoute.slug);
      expect(new Headers(init.headers).get("x-planner-key")).toBe("test-key");
      routes = routes.filter((route) => route.slug !== savedRoute.slug);
      return Response.json({ ok: true, dbConfigured: true, slug: savedRoute.slug });
    }
    const slug = url.searchParams.get("slug");
    if (slug) {
      const route = routes.find((candidate) => candidate.slug === slug);
      return route
        ? Response.json({ ok: true, route })
        : Response.json({ ok: false, error: "Nie ma takiej trasy" }, { status: 404 });
    }
    return Response.json({ ok: true, dbConfigured: true, routes });
  });
  vi.stubGlobal("fetch", fetchMock);
  const onPreviewRoute = vi.fn();
  const onToast = vi.fn();
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  try {
    await act(async () =>
      root.render(
        React.createElement(NewRoutesPanel, {
          basePath: "/",
          isPlanner: true,
          pickActive: false,
          onEditMap: () => {},
          onPickActiveChange: () => {},
          onToast,
          onPreviewRoute,
        }),
      ),
    );
    await vi.waitFor(() => {
      expect(el.querySelector("[data-testid=new-route-card]")).not.toBeNull();
      expect(el.querySelector("[data-testid=new-route-card-delete]")).not.toBeNull();
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>("[data-testid=new-route-card]")?.click();
    });
    await vi.waitFor(() => {
      expect(el.querySelector("[data-testid=new-route-delete]")).not.toBeNull();
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>("[data-testid=new-route-delete]")?.click();
    });
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(`slug=${savedRoute.slug}`),
        expect.objectContaining({ method: "DELETE" }),
      );
      expect(el.querySelector("[data-testid=new-route-detail]")).toBeNull();
      expect(onPreviewRoute).toHaveBeenLastCalledWith(null);
    });
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining("Usunięto udostępnioną trasę"));
  } finally {
    await act(async () => root.unmount());
    el.remove();
    if (previousPlannerKey === null) localStorage.removeItem("mapa2:new-routes:planner-key");
    else localStorage.setItem("mapa2:new-routes:planner-key", previousPlannerKey);
    vi.unstubAllGlobals();
  }
});

test("swiping a route right reveals a red delete button and requires a click", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const previousPlannerKey = localStorage.getItem("mapa2:new-routes:planner-key");
  localStorage.setItem("mapa2:new-routes:planner-key", "test-key");
  const savedRoute = {
    slug: "7K3M9QXB2T4A",
    groupName: "Nowe trasy (nieautoryzowana)",
    line: "30",
    label: "Udostępniona trasa",
    note: "",
    status: "nieautoryzowana",
    points: [
      { name: "Początek", lat: 50.75, lon: 16.25 },
      { name: "Koniec", lat: 50.76, lon: 16.26 },
    ],
    path: [
      [50.75, 16.25],
      [50.76, 16.26],
    ],
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  let routes = [savedRoute];
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      routes = [];
      return Response.json({ ok: true, dbConfigured: true, slug: savedRoute.slug });
    }
    return Response.json({ ok: true, dbConfigured: true, routes });
  });
  vi.stubGlobal("fetch", fetchMock);
  const confirmMock = vi.fn(() => false);
  vi.stubGlobal("confirm", confirmMock);
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  const deleteCalls = () => fetchMock.mock.calls.filter((call) => call[1]?.method === "DELETE");
  try {
    await act(async () =>
      root.render(
        React.createElement(NewRoutesPanel, {
          basePath: "/",
          isPlanner: true,
          pickActive: false,
          onEditMap: () => {},
          onPickActiveChange: () => {},
          onToast: () => {},
          onPreviewRoute: () => {},
        }),
      ),
    );
    await vi.waitFor(() => {
      expect(el.querySelector("[data-testid=new-route-card-swipe]")).not.toBeNull();
    });
    const swipe = el.querySelector<HTMLElement>("[data-testid=new-route-card-swipe]")!;
    const deleteButton = el.querySelector<HTMLButtonElement>(
      "[data-testid=new-route-card-delete]",
    )!;
    expect(deleteButton.disabled).toBe(true);
    const pointer = async (type: string, clientX: number) => {
      await act(async () => {
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, {
          pointerId: 1,
          clientX,
          clientY: 20,
          button: 0,
          isPrimary: true,
        });
        swipe.dispatchEvent(event);
      });
    };
    await pointer("pointerdown", 10);
    await pointer("pointermove", 80);
    await pointer("pointerup", 80);
    expect(deleteCalls()).toHaveLength(0, "sam gest nie usuwa trasy");
    expect(deleteButton.disabled).toBe(false);
    expect(deleteButton.getAttribute("aria-hidden")).toBe("false");
    expect(deleteButton.className).toContain("bg-red-600");
    expect(confirmMock).not.toHaveBeenCalled();
    await act(async () => deleteButton.click());
    await vi.waitFor(() => expect(deleteCalls()).toHaveLength(1));
    expect(confirmMock).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    el.remove();
    if (previousPlannerKey === null) localStorage.removeItem("mapa2:new-routes:planner-key");
    else localStorage.setItem("mapa2:new-routes:planner-key", previousPlannerKey);
    vi.unstubAllGlobals();
  }
});

test("new-route panel publishes and clears geometry editor map state", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("fetch", async (input: string) => {
    if (input.includes("route/v1")) return Response.json({ code: "NoRoute" });
    return Response.json({ ok: true, dbConfigured: true, routes: [] });
  });
  let latestGeometryState: LineRouteEditorMapState | null = null;
  function Panel() {
    const [pick, setPick] = useState(false);
    const [mapActive, setMapActive] = useState(false);
    return React.createElement(
      "div",
      { "data-map-active": String(mapActive) },
      React.createElement(
        "button",
        { "data-testid": "external-map-exit", onClick: () => setMapActive(false) },
        "exit",
      ),
      React.createElement(NewRoutesPanel, {
        basePath: "/",
        isPlanner: true,
        pickActive: pick,
        onEditMap: () => setMapActive(true),
        onPickActiveChange: (active: boolean) => {
          setPick(active);
          setMapActive(false);
        },
        onToast: () => {},
        onPreviewRoute: () => {},
        mapEditingActive: mapActive,
        onGeometryEditMap: () => {
          setPick(false);
          setMapActive(true);
        },
        onGeometryEditorStateChange: (state: LineRouteEditorMapState | null) => {
          latestGeometryState = state;
        },
      }),
    );
  }
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  const click = async (selector: string) =>
    act(async () => {
      el.querySelector<HTMLButtonElement>(selector)!.click();
    });
  try {
    await act(async () => root.render(React.createElement(Panel)));
    await click("[data-testid=new-route-create]");
    await act(async () => {
      for (const [index, name] of ["A", "B", "C"].entries()) {
        window.dispatchEvent(
          new CustomEvent(NEW_ROUTE_POINT_EVENT, {
            detail: { name, lat: 50 + index * 0.005, lon: 16 + index * 0.005, stopId: name },
          }),
        );
      }
    });
    await vi.waitFor(() => {
      expect(el.querySelector("[data-testid=new-route-geometry-edit]")).not.toBeNull();
    });
    await click("[data-testid=new-route-geometry-edit]");
    await vi.waitFor(() => {
      // Tak jak edytor linii: wejście startuje w trybie „Przeciągnij\".
      expect(latestGeometryState?.mode).toBe("vertices");
    });
    expect(el.querySelector("[data-map-active]")?.getAttribute("data-map-active")).toBe("true");
    await click("[data-testid=external-map-exit]");
    await vi.waitFor(() => {
      expect(latestGeometryState).toBeNull();
    });
    expect(el.querySelector("[data-map-active]")?.getAttribute("data-map-active")).toBe("false");
  } finally {
    await act(async () => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});
