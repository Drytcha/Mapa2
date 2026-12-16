import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  roundCoord,
  isValidLatLng,
  sanitizePath,
  simplifyPath,
  insertVertexOnPath,
  moveVertexInPath,
  removeVertexFromPath,
  nearestVertexOnPath,
  replacePathSegment,
  snapEndsToStops,
  pointToSegmentMeters,
  routeSegmentViaOsrm,
  routeThroughStopsViaOsrm,
} from "./routeEditorGeometry";

type Pt = [number, number];

const base: Pt[] = [
  [50.77, 16.28],
  [50.771, 16.281],
  [50.772, 16.282],
  [50.773, 16.283],
];

describe("routeEditorGeometry — czyste funkcje", () => {
  it("roundCoord: 6 miejsc po przecinku", () => {
    expect(roundCoord([50.77000049, 16.28000049])).toEqual([50.77, 16.28]);
    expect(roundCoord([50.7700005, 16.28])).toEqual([50.770001, 16.28]);
  });

  it("isValidLatLng: odrzuca NaN / zakresy / brak wartości", () => {
    expect(isValidLatLng([50.77, 16.28])).toBe(true);
    expect(isValidLatLng([NaN, 16.28])).toBe(false);
    expect(isValidLatLng([91, 16.28])).toBe(false);
    expect(isValidLatLng([50.77, 181])).toBe(false);
    expect(isValidLatLng(null)).toBe(false);
    expect(isValidLatLng([50.77] as unknown as [number, number])).toBe(false);
  });

  it("sanitizePath: zaokrągla, wyrzuca nieprawidłowe, scala punkty <0.5 m", () => {
    const out = sanitizePath([
      [50.77, 16.28],
      [50.77, 16.280001], // ~0.07 m od poprzedniego → wypada
      [NaN, 16.28], // nieprawidłowy → wypada
      [50.771, 16.281],
    ]);
    expect(out).toEqual([
      [50.77, 16.28],
      [50.771, 16.281],
    ]);
  });

  it("simplifyPath (8 m): prostą trasę redukuje do 2 punktów, krańce zachowane", () => {
    const dense: Pt[] = [];
    for (let i = 0; i < 30; i++) dense.push([50.77 + i * 0.0001, 16.28 + i * 0.0001]);
    const out = simplifyPath(dense, 8);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual(dense[0]);
    expect(out[out.length - 1]).toEqual(dense[dense.length - 1]);
  });

  it("simplifyPath: punkt z odchyleniem >8 m zostaje (rogi zachowane)", () => {
    const withCorner: Pt[] = [
      [50.77, 16.28],
      [50.7705, 16.2805], // ~55 m od prostej 50.77→50.771 → zostaje
      [50.771, 16.28],
    ];
    const out = simplifyPath(withCorner, 8);
    expect(out).toHaveLength(3);
    expect(out[1]).toEqual([50.7705, 16.2805]);
  });

  it("pointToSegmentMeters: rzut prostopadły na odcinek", () => {
    // Punkt na osi lat, odcinek pionowy przez niego — t=0.5, dystans 0.
    const on = pointToSegmentMeters(0, 0, 1, 0, -1, 0);
    expect(on.t).toBeCloseTo(0.5, 6);
    expect(on.distance).toBeCloseTo(0, 6);
    // 0.001° szerokości przy równiku ≈ 111.32 m.
    const off = pointToSegmentMeters(0, 0.001, 1, 0, -1, 0);
    expect(off.t).toBeCloseTo(0.5, 6);
    expect(off.distance).toBeCloseTo(111.32, 1);
    // Punkt za końcem b odcinka → t=1 (clamped); za a → t=0.
    expect(pointToSegmentMeters(5, 0, -1, 0, 1, 0).t).toBe(1);
    expect(pointToSegmentMeters(-5, 0, -1, 0, 1, 0).t).toBe(0);
  });

  it("insertVertexOnPath: klik na środku odcinka wstawia punkt (idx+1)", () => {
    const { path, index } = insertVertexOnPath(base, [50.7705, 16.2805]);
    expect(index).toBe(1);
    expect(path).toHaveLength(5);
    expect(path[1]).toEqual([50.7705, 16.2805]);
  });

  it("moveVertexInPath / removeVertexFromPath: przesuwa i usuwa (min 2 pkt)", () => {
    const moved = moveVertexInPath(base, 1, [50.79, 16.29]);
    expect(moved[1]).toEqual([50.79, 16.29]);
    expect(moved).toHaveLength(4);
    const removed = removeVertexFromPath(base, 1);
    expect(removed).toHaveLength(3);
    // Usuwanie poniżej minimum zwraca ścieżkę bez zmian.
    const two: Pt[] = [
      [50.77, 16.28],
      [50.78, 16.29],
    ];
    expect(removeVertexFromPath(two, 0)).toHaveLength(2);
  });

  it("nearestVertexOnPath: trafia w wierzchołek, poza promieniem = null", () => {
    expect(nearestVertexOnPath(base, [50.771, 16.281])).toBe(1);
    expect(nearestVertexOnPath(base, [50.9, 16.5])).toBeNull();
  });

  it("replacePathSegment: podmienia [start..end], obsługuje odwróconą kolejność", () => {
    const repl: Pt[] = [
      [50.771, 16.27],
      [50.772, 16.27],
    ];
    const out = replacePathSegment(base, 1, 2, repl);
    expect(out).toEqual([base[0], repl[0], repl[1], base[3]]);
    // start > end — auto-rewers (jak stary panel).
    expect(replacePathSegment(base, 2, 1, repl)).toEqual(out);
    // Pusta podmiana → bez zmian.
    expect(replacePathSegment(base, 1, 2, [])).toEqual(base);
  });

  it("snapEndsToStops: >15 m dokleja, ≤15 m podmienia końce", () => {
    const far: Pt = [50.78, 16.28]; // ~1.1 km
    const farOut = snapEndsToStops(base, { lat: far[0], lon: far[1] }, null);
    expect(farOut).toHaveLength(base.length + 1);
    expect(farOut[0]).toEqual(far);
    // ~11 m (0.0001°) → podmiana pierwszego punktu.
    const near: Pt = [50.7701, 16.28];
    const nearOut = snapEndsToStops(base, { lat: near[0], lon: near[1] }, null);
    expect(nearOut).toHaveLength(base.length);
    expect(nearOut[0]).toEqual(near);
  });
});

describe("routeEditorGeometry — routeSegmentViaOsrm (fetch mock)", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const okPayload = (coords: Array<[number, number]>) => ({
    code: "Ok",
    routes: [{ geometry: { coordinates: coords } }],
  });

  it("zwraca geometrię po drogach (snapped: true) przy code=Ok", async () => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () =>
        okPayload([
          [16.28, 50.77],
          [16.281, 50.771],
          [16.282, 50.772],
        ]),
    }));
    const { path, snapped } = await routeSegmentViaOsrm(base);
    expect(snapped).toBe(true);
    expect(path).toHaveLength(3);
    expect(path[0]).toEqual([50.77, 16.28]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // URL zawiera współrzędne w formacie lon,lat.
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("16.28,50.77;16.281,50.771");
    expect(url).toContain("overview=full");
  });

  it("code != Ok → fallback: wejściowa ścieżka, snapped: false", async () => {
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: "NoRoute", routes: [] }),
    }));
    const { path, snapped } = await routeSegmentViaOsrm(base);
    expect(snapped).toBe(false);
    expect(path).toEqual(base);
  });

  it("błąd sieci → fallback snapped: false (bez rzucania)", async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError("fetch failed");
    });
    const { path, snapped } = await routeSegmentViaOsrm(base);
    expect(snapped).toBe(false);
    expect(path).toEqual(base);
  });

  it("już przerwany sygnał → rzuca AbortError (bez fetch)", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(routeSegmentViaOsrm(base, controller.signal)).rejects.toSatisfy(
      (e: unknown) => e instanceof DOMException && e.name === "AbortError",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("routeEditorGeometry — routeThroughStopsViaOsrm (fetch mock)", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    // Echo: zwraca te same współrzędne (lon,lat) co w URL — bez dodatkowych
    // oczekiwań na kolejkę (każdy chunk i tak czeka ~1.1 s — patrz timeout).
    fetchMock.mockImplementation(async (input: string) => ({
      ok: true,
      status: 200,
      json: async () => {
        const m = /\/driving\/([^?]+)/.exec(String(input));
        const coords = (m?.[1] ?? "")
          .split(";")
          .filter(Boolean)
          .map((pair) => {
            const [lon, lat] = pair.split(",").map(Number);
            return [lon, lat] as [number, number];
          });
        return { code: "Ok", routes: [{ geometry: { coordinates: coords } }] };
      },
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("45 przystanków → 3 chunki (20+20+7), merged bez duplikatów, snappedChunks=3", async () => {
    const stops: Array<{ lat: number; lon: number }> = [];
    for (let i = 0; i < 45; i++) stops.push({ lat: 50.77 + i * 0.001, lon: 16.28 + i * 0.001 });
    const progress: Array<[number, number]> = [];
    const { path, snappedChunks, totalChunks } = await routeThroughStopsViaOsrm(
      stops,
      undefined,
      (done, total) => progress.push([done, total]),
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(totalChunks).toBe(3);
    expect(snappedChunks).toBe(3);
    // Merge: 1. chunk 20 pkt → +19 → +19 → +6 = 45 pkt bez duplikatów.
    expect(path).toHaveLength(45);
    expect(path[0]).toEqual([50.77, 16.28]);
    expect(path[44]).toEqual([50.814, 16.324]);
    expect(progress.at(-1)).toEqual([3, 3]);
  }, 15_000);

  it("przerwany sygnał → AbortError przed pierwszym requestem", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      routeThroughStopsViaOsrm(
        [
          { lat: 50.77, lon: 16.28 },
          { lat: 50.78, lon: 16.29 },
        ],
        controller.signal,
      ),
    ).rejects.toSatisfy((e: unknown) => e instanceof DOMException && e.name === "AbortError");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
