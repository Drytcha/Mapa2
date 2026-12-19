// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import NewRoutesPanel from "../src/components/NewRoutesPanel";
import { useRoadEditor } from "../src/components/RouteTools";
import { NEW_ROUTE_POINT_EVENT, NEW_ROUTE_VIA_POINT_EVENT } from "../src/lib/newRoutes";
import { orderRouteViaPoints } from "../src/lib/newRouteGeometry";
import { pathHasOrderedPoints } from "../src/lib/routeEditorGeometry";
import type { NewRouteViaPoint } from "../src/lib/newRouteGeometry";

vi.mock("../src/lib/engine/gtfsStore", () => ({
  normalizeStopName: (value: string) => value.toLowerCase(),
  ensureGtfsSeeded: async () => ({
    base: { rawTripsById: new Map(), rawStopTimesByTrip: new Map() },
  }),
  getTripOrderedStops: async () => [],
  searchGtfsStops: async () => [],
}));

const stops = [
  { name: "A", lat: 50, lon: 16, stopId: "A" },
  { name: "B", lat: 50, lon: 16.02, stopId: "B" },
  { name: "C", lat: 50.02, lon: 16.02, stopId: "C" },
];

async function waitFor(predicate: () => boolean, timeoutMs = 7000) {
  const started = Date.now();
  while (!predicate() && Date.now() - started < timeoutMs) {
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 100)));
  }
  expect(predicate()).toBe(true);
}

test("via picking stays active and routes several points in click order", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const osrm = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.includes("/route/v1/")) {
      return Response.json({ ok: true, dbConfigured: true, routes: [] });
    }
    const coordinates = (url.split("/route/v1/driving/")[1] ?? "")
      .split("?")[0]
      .split(";")
      .filter(Boolean)
      .map((pair) => pair.split(",").map(Number));
    return Response.json({ code: "Ok", routes: [{ geometry: { coordinates } }] });
  });
  vi.stubGlobal("fetch", osrm);
  const preview = vi.fn();
  const editMap = vi.fn();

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
      onEditMap: editMap,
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

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const click = async (selector: string) =>
    act(async () => {
      host.querySelector<HTMLButtonElement>(selector)!.click();
    });
  const addStop = async (point: (typeof stops)[number]) =>
    act(async () => {
      window.dispatchEvent(new CustomEvent(NEW_ROUTE_POINT_EVENT, { detail: point }));
    });
  const addVia = async (lat: number, lon: number) =>
    act(async () => {
      window.dispatchEvent(new CustomEvent(NEW_ROUTE_VIA_POINT_EVENT, { detail: { lat, lon } }));
    });

  try {
    await act(async () => root.render(React.createElement(Panel)));
    await click("[data-testid=new-route-create]");
    for (const stop of stops) await addStop(stop);
    await waitFor(() => preview.mock.lastCall?.[0]?.points?.length === 3);

    const leg = host.querySelector<HTMLSelectElement>("[data-testid=new-route-via-leg]")!;
    await act(async () => {
      leg.value = "0";
      leg.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("[data-testid=new-route-via-pick-toggle]");
    expect(
      host.querySelector("[data-testid=new-route-via-pick-toggle]")?.getAttribute("aria-pressed"),
    ).toBe("true");

    // The second point is geometrically before the first one on A → B. Click
    // order, not the old path projection, must decide the OSRM waypoint order.
    await addVia(50.001, 16.015);
    expect(
      host.querySelector("[data-testid=new-route-via-pick-toggle]")?.getAttribute("aria-pressed"),
    ).toBe("true");
    await addVia(50.001, 16.005);
    await waitFor(() => preview.mock.lastCall?.[0]?.viaPoints?.length === 2);

    const first = { lat: 50.001, lon: 16.015, legIndex: 0 };
    const second = { lat: 50.001, lon: 16.005, legIndex: 0 };
    expect(preview.mock.lastCall?.[0].viaPoints).toEqual([first, second]);
    expect(leg.value).toBe("0");
    await waitFor(() =>
      osrm.mock.calls.some(([input]) => {
        const url = String(input);
        return url.includes("16.015000,50.001000") && url.includes("16.005000,50.001000");
      }),
    );
    const routedUrl = osrm.mock.calls
      .map(([input]) => String(input))
      .find((url) => url.includes("16.015000,50.001000") && url.includes("16.005000,50.001000"));
    expect(routedUrl).toBeDefined();
    expect(routedUrl!.indexOf("16.015000,50.001000")).toBeLessThan(
      routedUrl!.indexOf("16.005000,50.001000"),
    );
    await waitFor(() => {
      const path = preview.mock.lastCall?.[0]?.path;
      return (
        Array.isArray(path) &&
        path.some((point: [number, number]) => point[0] === first.lat && point[1] === first.lon) &&
        path.some((point: [number, number]) => point[0] === second.lat && point[1] === second.lon)
      );
    });

    // Leaving the continuous picker is an explicit edit action, not merely
    // another way to cancel map clicks. This keeps the route draggable.
    await click("[data-testid=new-route-via-pick-toggle]");
    expect(editMap).toHaveBeenCalledTimes(1);
    expect(
      host.querySelector("[data-testid=new-route-via-pick-toggle]")?.getAttribute("aria-pressed"),
    ).toBe("false");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("a failed recalculation cannot retain a path which misses a new via", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const initialStops = stops.slice(0, 2);
  const oldPath: [number, number][] = [
    [50, 16],
    [50, 16.02],
  ];

  function Harness() {
    const [vias, setVias] = useState<NewRouteViaPoint[]>([]);
    const [path, setPath] = useState<[number, number][] | undefined>(oldPath);
    const editor = useRoadEditor(initialStops, path, setPath, vias, false, true);
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(
        "button",
        {
          id: "add-via",
          onClick: () => {
            setVias([{ lat: 50.001, lon: 16.01, legIndex: 0 }]);
            editor.recalcWithRoad();
          },
        },
        "Dodaj via",
      ),
      React.createElement("output", null, JSON.stringify(path ?? null)),
    );
  }

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ code: "NoRoute", routes: [] })),
  );
  try {
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => host.querySelector<HTMLButtonElement>("#add-via")!.click());
    await waitFor(() => {
      const current = JSON.parse(host.querySelector("output")!.textContent!);
      return (
        Array.isArray(current) &&
        current.some((point: [number, number]) => point[0] === 50.001 && point[1] === 16.01)
      );
    }, 12000);
    const path = JSON.parse(host.querySelector("output")!.textContent!);
    expect(path).toContainEqual([50.001, 16.01]);
    expect(
      pathHasOrderedPoints(path, [
        [50, 16],
        [50.001, 16.01],
        [50, 16.02],
      ]),
    ).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("freehand map editing keeps the dragged geometry without adding an OSRM via", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const osrm = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.includes("/route/v1/")) {
      return Response.json({ ok: true, dbConfigured: true, routes: [] });
    }
    const coordinates = (url.split("/route/v1/driving/")[1] ?? "")
      .split("?")[0]
      .split(";")
      .filter(Boolean)
      .map((pair) => pair.split(",").map(Number));
    return Response.json({ code: "Ok", routes: [{ geometry: { coordinates } }] });
  });
  vi.stubGlobal("fetch", osrm);
  const preview = vi.fn();

  function Panel() {
    const [pick, setPick] = useState(false);
    const [viaPick, setViaPick] = useState(false);
    const [viaEdit, setViaEdit] = useState<number | null>(null);
    const [editNonce, setEditNonce] = useState(0);
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(
        "button",
        { id: "external-edit-map", onClick: () => setEditNonce((value) => value + 1) },
        "Edit map",
      ),
      React.createElement(NewRoutesPanel, {
        basePath: "/",
        isPlanner: true,
        pickActive: pick,
        viaPickActive: viaPick,
        viaEditIndex: viaEdit,
        editMapNonce: editNonce,
        onEditMap: () => setEditNonce((value) => value + 1),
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
      }),
    );
  }

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const click = async (selector: string) =>
    act(async () => {
      host.querySelector<HTMLButtonElement>(selector)!.click();
    });
  const addStop = async (point: (typeof stops)[number]) =>
    act(async () => {
      window.dispatchEvent(new CustomEvent(NEW_ROUTE_POINT_EVENT, { detail: point }));
    });
  const addVia = async (lat: number, lon: number) =>
    act(async () => {
      window.dispatchEvent(new CustomEvent(NEW_ROUTE_VIA_POINT_EVENT, { detail: { lat, lon } }));
    });

  try {
    await act(async () => root.render(React.createElement(Panel)));
    await click("[data-testid=new-route-create]");
    for (const stop of stops.slice(0, 2)) await addStop(stop);
    await waitFor(() => preview.mock.lastCall?.[0]?.points?.length === 2);

    await click("[data-testid=new-route-via-pick-toggle]");
    await addVia(50.001, 16.01);
    await waitFor(() => {
      const current = preview.mock.lastCall?.[0];
      return (
        current?.viaPoints?.length === 1 &&
        current.path?.some((point: [number, number]) => point[0] === 50.001 && point[1] === 16.01)
      );
    });
    await waitFor(
      () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked === true,
    );

    // This is the external map-bar request, not the panel button's own handler.
    await click("#external-edit-map");
    await waitFor(
      () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked === false,
    );
    const original = preview.mock.lastCall?.[0]?.path as [number, number][];
    expect(original.length).toBeGreaterThanOrEqual(3);
    const manualPosition: [number, number] = [50.0004, 16.004];
    const manualPath: [number, number][] = [original[0], manualPosition, ...original.slice(1)];
    const routeCallsBefore = osrm.mock.calls.filter(([input]) =>
      String(input).includes("/route/v1/"),
    ).length;

    await act(async () => {
      preview.mock.lastCall?.[0]?.onAdjust({
        vertex: 1,
        original,
        position: manualPosition,
        path: manualPath,
      });
    });
    await waitFor(() => {
      const path = preview.mock.lastCall?.[0]?.path;
      return path?.some(
        (point: [number, number]) =>
          point[0] === manualPosition[0] && point[1] === manualPosition[1],
      );
    });
    const current = preview.mock.lastCall?.[0];
    expect(current.path).toEqual(manualPath);
    expect(current.viaPoints).toEqual([{ lat: 50.001, lon: 16.01, legIndex: 0 }]);
    expect(
      pathHasOrderedPoints(current.path, [
        [50, 16],
        [50.001, 16.01],
        [50, 16.02],
      ]),
    ).toBe(true);

    const viaPosition: [number, number] = [50.002, 16.012];
    const viaIndex = current.path.findIndex(
      (point: [number, number]) => point[0] === 50.001 && point[1] === 16.01,
    );
    expect(viaIndex).toBeGreaterThan(0);
    const movedPath = current.path.map((point: [number, number], index: number) =>
      index === viaIndex ? viaPosition : point,
    );
    await act(async () => {
      preview.mock.lastCall?.[0]?.onAdjust({
        vertex: viaIndex,
        original: current.path,
        position: viaPosition,
        path: movedPath,
      });
    });
    await waitFor(() => preview.mock.lastCall?.[0]?.viaPoints?.[0]?.lat === viaPosition[0]);
    const moved = preview.mock.lastCall?.[0];
    expect(moved.path).toEqual(movedPath);
    expect(moved.viaPoints).toEqual([{ lat: viaPosition[0], lon: viaPosition[1], legIndex: 0 }]);
    expect(pathHasOrderedPoints(moved.path, [[50, 16], viaPosition, [50, 16.02]])).toBe(true);

    await act(async () => await new Promise((resolve) => setTimeout(resolve, 800)));
    expect(osrm.mock.calls.filter(([input]) => String(input).includes("/route/v1/"))).toHaveLength(
      routeCallsBefore,
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("manual via order can be retained without changing legacy geometric ordering", () => {
  const points = stops.slice(0, 2);
  const vias: NewRouteViaPoint[] = [
    { lat: 50.001, lon: 16.015, legIndex: 0 },
    { lat: 50.001, lon: 16.005, legIndex: 0 },
  ];
  const path: [number, number][] = [
    [50, 16],
    [50.001, 16.005],
    [50.001, 16.015],
    [50, 16.02],
  ];
  expect(orderRouteViaPoints(points, vias, path).map((via) => via.lon)).toEqual([16.005, 16.015]);
  expect(orderRouteViaPoints(points, vias, path, true).map((via) => via.lon)).toEqual([
    16.015, 16.005,
  ]);
});
