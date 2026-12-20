// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { useRoadEditor } from "../src/components/RouteTools";
import { routeSegmentViaOsrm, routeThroughStopsViaOsrm } from "../src/lib/routeEditorGeometry";

test("road editor keeps a usable preview and recalculates after a failed request", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const stops = [
    { name: "A", lat: 50, lon: 16 },
    { name: "B", lat: 50.01, lon: 16.01 },
  ];
  function Harness() {
    const [path, setPath] = useState<[number, number][]>();
    const editor = useRoadEditor(stops, path, setPath);
    return React.createElement(
      React.Fragment,
      null,
      editor.controls,
      React.createElement("output", { "data-testid": "path" }, JSON.stringify(path ?? null)),
    );
  }
  const fetchMock = vi.fn(async () => Response.json({ code: "NoRoute", routes: [] }));
  vi.stubGlobal("fetch", fetchMock);
  try {
    await act(async () => root.render(React.createElement(Harness)));
    const recalc = Array.from(host.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Przelicz całą trasę"),
    )!;
    await act(async () => recalc.click());
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 1800)));
    expect(JSON.parse(host.querySelector("output")!.textContent!)).toEqual([
      [50, 16],
      [50.01, 16.01],
    ]);
    fetchMock.mockImplementation(async () =>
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
    await act(async () => recalc.click());
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 1500)));
    expect(JSON.parse(host.querySelector("output")!.textContent!)).toContainEqual([50.005, 16.005]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("adding a via re-enables road routing with the latest anchor", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const stops = [
    { name: "A", lat: 50, lon: 16 },
    { name: "B", lat: 50.01, lon: 16.01 },
  ];
  function Harness() {
    const [path, setPath] = useState<[number, number][]>();
    const [vias, setVias] = useState<Array<{ lat: number; lon: number; legIndex: number }>>([]);
    const editor = useRoadEditor(stops, path, setPath, vias, false);
    return React.createElement(
      React.Fragment,
      null,
      editor.controls,
      React.createElement(
        "button",
        {
          id: "add-via",
          onClick: () => {
            setVias([{ lat: 50.005, lon: 16.005, legIndex: 0 }]);
            editor.recalcWithRoad();
          },
        },
        "Dodaj via",
      ),
      React.createElement("output", { "data-testid": "path" }, JSON.stringify(path ?? null)),
    );
  }
  const fetchMock = vi.fn(async () =>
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
  vi.stubGlobal("fetch", fetchMock);
  try {
    await act(async () => root.render(React.createElement(Harness)));
    const roadMode = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => roadMode.click());
    expect(roadMode.checked).toBe(false);
    await act(async () => host.querySelector<HTMLButtonElement>("#add-via")!.click());
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 1800)));
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("16.005000,50.005000"),
      expect.anything(),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("continue_straight=false"),
      expect.anything(),
    );
    expect(host.querySelector("output")!.textContent).toContain("50.005");
    expect(roadMode.checked).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("road editor routes embedded and edge anchors without turning them into stops", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const items = [
    { name: "leading", lat: 49.99, lon: 15.99, isStop: false },
    { name: "A", lat: 50, lon: 16 },
    { name: "embedded", lat: 50.005, lon: 16.005, isStop: false },
    { name: "B", lat: 50.01, lon: 16.01 },
    { name: "trailing", lat: 50.02, lon: 16.02, isStop: false },
  ];
  const viaPoints = [{ lat: 50.002, lon: 16.002, legIndex: 0 }];
  function Harness() {
    const [path, setPath] = useState<[number, number][]>();
    const editor = useRoadEditor(items, path, setPath, viaPoints, false, true);
    return React.createElement(
      React.Fragment,
      null,
      editor.controls,
      React.createElement("output", { "data-testid": "path" }, JSON.stringify(path ?? null)),
    );
  }
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const coordinates = String(input)
      .split("/driving/")[1]
      .split("?")[0]
      .split(";")
      .map((coordinate) => coordinate.split(",").map(Number));
    return Response.json({ code: "Ok", routes: [{ geometry: { coordinates } }] });
  });
  vi.stubGlobal("fetch", fetchMock);
  try {
    await act(async () => root.render(React.createElement(Harness)));
    const recalc = Array.from(host.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Przelicz całą trasę"),
    )!;
    await act(async () => recalc.click());
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 1800)));
    const requested = String(fetchMock.mock.calls[0]?.[0]).split("/driving/")[1].split("?")[0];
    expect(requested).toBe(
      "15.990000,49.990000;16.000000,50.000000;16.005000,50.005000;16.002000,50.002000;16.010000,50.010000;16.020000,50.020000",
    );
    expect(host.querySelector("output")!.textContent).toContain("49.99");
    expect(host.querySelector("output")!.textContent).toContain("50.02");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("OSRM leg geometries are used instead of guessing anchors on the overview", async () => {
  const fetchMock = vi.fn(async () =>
    Response.json({
      code: "Ok",
      routes: [
        {
          geometry: {
            coordinates: [
              [16, 50],
              [16.5, 50.5],
              [16.02, 50.02],
            ],
          },
          legs: [
            {
              steps: [
                {
                  geometry: {
                    coordinates: [
                      [16, 50],
                      [16.002, 50.001],
                      [16.01, 50.01],
                    ],
                  },
                },
              ],
            },
            {
              steps: [
                {
                  geometry: {
                    coordinates: [
                      [16.01, 50.01],
                      [16.015, 50.015],
                      [16.02, 50.02],
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  try {
    const result = await routeSegmentViaOsrm([
      [50, 16],
      [50.01, 16.01],
      [50.02, 16.02],
    ]);
    expect(result.snapped).toBe(true);
    expect(result.path).toEqual([
      [50, 16],
      [50.001, 16.002],
      [50.01, 16.01],
      [50.015, 16.015],
      [50.02, 16.02],
    ]);
    expect(result.path).not.toContainEqual([50.5, 16.5]);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("steps=true"),
      expect.anything(),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

test("OSRM retries a failed snap with a wider radius and keeps the road path", async () => {
  let calls = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    calls += 1;
    if (calls === 1) return Response.json({ code: "NoRoute", routes: [] });
    expect(String(input)).toContain("radiuses=1000;1000");
    return Response.json({
      code: "Ok",
      waypoints: [{ distance: 250 }, { distance: 0 }],
      routes: [
        {
          geometry: {
            coordinates: [
              [16.002, 50.002],
              [16.01, 50.01],
            ],
          },
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  try {
    const result = await routeSegmentViaOsrm([
      [50, 16],
      [50.01, 16.01],
    ]);
    expect(calls).toBe(2);
    expect(result.snapped).toBe(true);
    expect(result.path).toEqual([
      [50, 16],
      [50.002, 16.002],
      [50.01, 16.01],
    ]);
    expect(result.path[0]).toEqual([50, 16]);
    expect(result.path.at(-1)).toEqual([50.01, 16.01]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("recalculation uses the latest draft when stops change in the same event", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const initial = [
    { name: "A", lat: 50, lon: 16 },
    { name: "B", lat: 50.01, lon: 16.01 },
  ];
  const next = [
    { name: "C", lat: 50.04, lon: 16.04 },
    { name: "D", lat: 50.05, lon: 16.05 },
  ];
  function Harness() {
    const [items, setItems] = useState(initial);
    const [path, setPath] = useState<[number, number][]>();
    const editor = useRoadEditor(items, path, setPath);
    return React.createElement(
      React.Fragment,
      null,
      editor.controls,
      React.createElement(
        "button",
        {
          id: "replace-stops",
          onClick: () => {
            setItems(next);
            setPath(undefined);
            editor.recalc();
          },
        },
        "Zmień przystanki",
      ),
      React.createElement("output", null, JSON.stringify(path ?? null)),
    );
  }
  const fetchMock = vi.fn(async () =>
    Response.json({
      code: "Ok",
      routes: [
        {
          geometry: {
            coordinates: [
              [16.04, 50.04],
              [16.045, 50.045],
              [16.05, 50.05],
            ],
          },
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  try {
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => host.querySelector<HTMLButtonElement>("#replace-stops")!.click());
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 1800)));
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("16.040000,50.040000;16.050000,50.050000"),
      expect.anything(),
    );
    expect(host.querySelector("output")!.textContent).toContain("50.045");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("OSRM step geometry retains requested stops when endpoints are road-snapped", async () => {
  const fetchMock = vi.fn(async () =>
    Response.json({
      code: "Ok",
      waypoints: [{ distance: 110 }, { distance: 110 }],
      routes: [
        {
          geometry: {
            coordinates: [
              [16.001, 50.001],
              [16.004, 50.004],
              [16.009, 50.009],
            ],
          },
          legs: [
            {
              steps: [
                {
                  geometry: {
                    coordinates: [
                      [16.001, 50.001],
                      [16.004, 50.004],
                      [16.009, 50.009],
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  try {
    const result = await routeSegmentViaOsrm([
      [50, 16],
      [50.01, 16.01],
    ]);
    expect(result.snapped).toBe(true);
    expect(result.path[0]).toEqual([50, 16]);
    expect(result.path.at(-1)).toEqual([50.01, 16.01]);
    expect(result.path).toContainEqual([50.004, 16.004]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("wider-radius retry still anchors every requested waypoint", async () => {
  let calls = 0;
  const fetchMock = vi.fn(async () => {
    calls += 1;
    if (calls === 1) return Response.json({ code: "NoRoute", routes: [] });
    return Response.json({
      code: "Ok",
      waypoints: [{ distance: 250 }, { distance: 250 }, { distance: 250 }],
      routes: [
        {
          geometry: {
            coordinates: [
              [16.002, 50.002],
              [16.005, 50.005],
              [16.012, 50.012],
            ],
          },
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  const stops: [number, number][] = [
    [50, 16],
    [50.005, 16.005],
    [50.01, 16.01],
  ];
  try {
    const result = await routeSegmentViaOsrm(stops);
    expect(calls).toBe(2);
    expect(result.snapped).toBe(true);
    const indices = stops.map((stop) =>
      result.path.findIndex((point) => point[0] === stop[0] && point[1] === stop[1]),
    );
    expect(indices.every((index) => index >= 0)).toBe(true);
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  } finally {
    vi.unstubAllGlobals();
  }
});

test("chunk fallback preserves every stop and a continuous polyline", async () => {
  const stops = Array.from({ length: 21 }, (_, index) => ({
    lat: 50 + index * 0.001,
    lon: 16 + index * 0.001,
  }));
  const fetchMock = vi.fn(async () => Response.json({ code: "InvalidQuery", routes: [] }));
  vi.stubGlobal("fetch", fetchMock);
  try {
    const result = await routeThroughStopsViaOsrm(stops);
    expect(result.totalChunks).toBe(2);
    expect(result.snappedChunks).toBe(0);
    expect(result.path).toEqual(stops.map(({ lat, lon }) => [lat, lon]));
  } finally {
    vi.unstubAllGlobals();
  }
});
