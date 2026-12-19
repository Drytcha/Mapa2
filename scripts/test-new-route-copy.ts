// @vitest-environment jsdom
import { vi, test, expect } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import NewRoutesPanel from "../src/components/NewRoutesPanel";

vi.mock("../src/lib/engine/gtfsStore", () => ({
  normalizeStopName: (value: string) => value.toLowerCase(),
  ensureGtfsSeeded: async () => ({
    base: { rawTripsById: new Map(), rawStopTimesByTrip: new Map() },
  }),
  ensureShapesReady: async () => {},
  resolveTripShape: () => ({ approximate: true, path: [] }),
  getTripOrderedStops: async () => [],
}));

test("copying a saved route creates a new draft and reversing recalculates stops and via anchors", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const plannerKeyStorage = "mapa2:new-routes:planner-key";
  const storageSnapshot = Array.from({ length: localStorage.length }, (_, index) => {
    const key = localStorage.key(index)!;
    return [key, localStorage.getItem(key)!] as const;
  });
  localStorage.clear();
  localStorage.setItem(plannerKeyStorage, "dobry");

  const sourceRoute = {
    slug: "7K3M9QXB2T4A",
    groupName: "Nowe trasy (nieautoryzowane)",
    line: "30",
    label: "Trasa źródłowa",
    note: "Kopia nie nadpisuje tej trasy",
    status: "nieautoryzowana",
    points: [
      { name: "A", lat: 50, lon: 16, stopId: "A" },
      { name: "B", lat: 50.01, lon: 16.01, stopId: "B" },
      { name: "C", lat: 50.02, lon: 16.02, stopId: "C" },
    ],
    viaPoints: [
      { lat: 50.005, lon: 16.005, legIndex: 0 },
      { lat: 50.015, lon: 16.015, legIndex: 1 },
    ],
    path: [
      [50, 16],
      [50.005, 16.005],
      [50.01, 16.01],
      [50.015, 16.015],
      [50.02, 16.02],
    ],
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  let saveBody: Record<string, unknown> | undefined;
  const osrm = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("router.project-osrm.org")) {
      const coordinates = (url.split("/route/v1/driving/")[1] ?? "")
        .split("?")[0]
        .split(";")
        .filter(Boolean)
        .map((pair) => pair.split(",").map(Number));
      return Response.json({
        code: "Ok",
        routes: [{ geometry: { coordinates } }],
      });
    }
    if (url.includes("/api/new-routes")) {
      if (init?.method === "POST") {
        saveBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Response.json({
          ok: true,
          route: {
            ...sourceRoute,
            slug: "7K3M9QXB2T4B",
            points: saveBody.points,
            viaPoints: saveBody.viaPoints,
            path: saveBody.path,
            label: saveBody.label,
            note: saveBody.note,
          },
        });
      }
      if (url.includes("slug=")) return Response.json({ route: sourceRoute });
      return Response.json({ ok: true, dbConfigured: true, routes: [sourceRoute] });
    }
    return Response.json({});
  });
  vi.stubGlobal("fetch", osrm);
  const preview = vi.fn();
  const toast = vi.fn();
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
      el.querySelector<HTMLButtonElement>(selector)!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });
  try {
    await act(async () =>
      root.render(
        React.createElement(NewRoutesPanel, {
          slug: sourceRoute.slug,
          basePath: "/",
          isPlanner: true,
          pickActive: false,
          onEditMap: () => {},
          onPickActiveChange: () => {},
          onViaPickActiveChange: () => {},
          onToast: toast,
          onPreviewRoute: preview,
        }),
      ),
    );
    await waitFor(() => el.querySelector("[data-testid=new-route-copy]") !== null);
    await click("[data-testid=new-route-copy]");
    await waitFor(() => el.querySelector("[data-testid=new-route-editor]") !== null);
    expect(el.querySelector("[data-testid=new-route-save]")?.textContent).toContain(
      "Opublikuj i utwórz link",
    );

    await click("[data-testid=new-route-reverse-stops]");
    await waitFor(
      () =>
        preview.mock.lastCall?.[0]?.points
          ?.map((point: { name: string }) => point.name)
          .join(",") === "C,B,A",
    );
    expect(preview.mock.lastCall?.[0].viaPoints).toEqual([
      { lat: 50.015, lon: 16.015, legIndex: 0 },
      { lat: 50.005, lon: 16.005, legIndex: 1 },
    ]);
    await waitFor(() =>
      osrm.mock.calls.some(([input]) =>
        String(input).includes(
          "16.020000,50.020000;16.015000,50.015000;16.010000,50.010000;16.005000,50.005000;16.000000,50.000000",
        ),
      ),
    );
    await waitFor(() => {
      const path = preview.mock.lastCall?.[0]?.path as [number, number][] | undefined;
      return path?.[0]?.[0] === 50.02 && path?.at(-1)?.[0] === 50;
    });
    await waitFor(() => {
      const button = el.querySelector<HTMLButtonElement>("[data-testid=new-route-save]");
      return button !== null && !button.disabled;
    });
    const publicationSummary = Array.from(el.querySelectorAll("summary")).find((summary) =>
      summary.textContent?.includes("Publikacja dla wszystkich"),
    )!;
    await act(async () => publicationSummary.click());
    await click("[data-testid=new-route-save]");
    await waitFor(() => saveBody !== undefined);

    expect(saveBody?.slug).toBeUndefined();
    expect((saveBody?.points as Array<{ name: string }>).map((point) => point.name)).toEqual([
      "C",
      "B",
      "A",
    ]);
    expect(saveBody?.viaPoints).toEqual([
      { lat: 50.015, lon: 16.015, legIndex: 0 },
      { lat: 50.005, lon: 16.005, legIndex: 1 },
    ]);
    expect(sourceRoute.slug).toBe("7K3M9QXB2T4A");
    expect(sourceRoute.points.map((point) => point.name)).toEqual(["A", "B", "C"]);
  } finally {
    await act(async () => root.unmount());
    el.remove();
    localStorage.clear();
    for (const [key, value] of storageSnapshot) localStorage.setItem(key, value);
    vi.unstubAllGlobals();
  }
});
