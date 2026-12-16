import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  overrideKey,
  encodePath,
  decodePath,
  insertVertex,
  moveVertex,
  deleteVertex,
  deleteSegment,
  deleteInBox,
  diffPaths,
  compactRoute,
  validateOverride,
  buildOverride,
  pathLengthKm,
  setShapeEdit,
  loadShapeEdits,
  newShapeEditId,
  loadOverridesFile,
  saveOverridesFile,
  adoptOverridesFile,
  clearTripShapeOverrides,
  commitShapePath,
  undoShapePath,
  redoShapePath,
  pathsEqual,
  resetSegmentSelection,
  MAX_EDIT_HISTORY,
  type ShapeEditSession,
} from "./routeEditorCore";

const path: Array<[number, number]> = [
  [50.77, 16.28],
  [50.771, 16.281],
  [50.772, 16.282],
  [50.773, 16.283],
];

describe("routeEditorCore — edytor tras", () => {
  it("overrideKey: shape > direction > fallback (nigdy samodzielna sygnatura)", () => {
    expect(overrideKey({ lineShort: "15", shapeId: "sh-1" })).toBe("variant:sh-1");
    expect(overrideKey({ lineShort: "15", shapeId: null, directionId: 1 })).toBe("direction:1");
    expect(overrideKey({ lineShort: "15", shapeId: null, directionId: 0 })).toBe("direction:15");
    expect(overrideKey({ lineShort: "15", variantKey: "sh-9" })).toBe("variant:sh-9");
  });

  it("encode/decode path z dokładnością 6 miejsc", () => {
    const enc = encodePath(path);
    expect(enc[0]).toBe("50.770000,16.280000");
    expect(decodePath(enc)).toEqual(path);
    expect(decodePath(["bad", "50.1,16.2"])).toEqual([[50.1, 16.2]]);
  });

  it("operacje na wierzchołkach: insert/move/delete z limitem 2 punktów", () => {
    const ins = insertVertex(path, 2, 50.7715, 16.2815);
    expect(ins).toHaveLength(5);
    expect(ins[2]).toEqual([50.7715, 16.2815]);

    const mv = moveVertex(path, 0, 50.7, 16.27);
    expect(mv[0]).toEqual([50.7, 16.27]);
    expect(moveVertex(path, 99, 1, 1)).toBe(path);

    const del = deleteVertex(path, 1);
    expect(del).toHaveLength(3);
    expect(deleteVertex(path.slice(0, 2), 0)).toHaveLength(2); // blokada <2

    const seg = deleteSegment(path, 1, 2);
    expect(seg).toEqual([path[0], path[3]]);
    expect(deleteSegment(path, 0, 0)).toBe(path);
  });

  it("deleteInBox usuwa punkty w prostokącie, zostawiając ≥2", () => {
    const boxed = deleteInBox(path, {
      minLat: 50.7705,
      minLon: 16.2805,
      maxLat: 50.7725,
      maxLon: 16.2825,
    });
    expect(boxed).toEqual([path[0], path[3]]);
    const all = deleteInBox(path, { minLat: 0, minLon: 0, maxLat: 90, maxLon: 180 });
    expect(all).toBe(path); // nie usuwa poniżej 2 punktów
  });

  it("diffPaths liczy zmienione i dodane/usunięte", () => {
    const edited = [...path, [50.774, 16.284] as [number, number]];
    edited[1] = [50.7711, 16.2811];
    const d = diffPaths(path, edited);
    expect(d.added).toBe(1);
    expect(d.removed).toBe(0);
    expect(d.changed).toBeGreaterThanOrEqual(1);
    expect(d.unchanged).toBeGreaterThanOrEqual(2);
  });

  it("compactRoute obcina do limitu z zachowaniem końca", () => {
    const long: Array<[number, number]> = [];
    for (let i = 0; i < 500; i++) long.push([50.77 + i * 0.0001, 16.28]);
    const c = compactRoute(long, 100);
    expect(c.length).toBeLessThanOrEqual(101);
    expect(c[c.length - 1]).toEqual(long[long.length - 1]);
    expect(compactRoute(path)).toBe(path);
  });

  it("validateOverride: punkty, zakres, precyzja", () => {
    expect(validateOverride({ lineShort: "15", variantKey: "v", path })).toHaveLength(0);
    expect(validateOverride({ lineShort: "", variantKey: "v", path }).length).toBeGreaterThan(0);
    const tooFew = validateOverride({ lineShort: "15", variantKey: "v", path: [[1, 1]] });
    expect(tooFew.length).toBeGreaterThanOrEqual(1); // min. 2 punkty (+ poza zakresem)
    expect(tooFew.join(" ")).toContain("co najmniej 2 punkty");
    expect(
      validateOverride({ lineShort: "15", variantKey: "v", path: [[50.77, 16.28, 1] as never] })
        .length,
    ).toBeGreaterThan(0); // za dużo miejsc? nie — tuple >2 elementów ignorowane przez destrukturę
    expect(
      validateOverride({
        lineShort: "15",
        variantKey: "v",
        path: [
          [50.77, 16.28],
          [60.9, 30.1],
        ],
      }).length,
    ).toBeGreaterThan(0); // poza Polską
    expect(
      validateOverride({
        lineShort: "15",
        variantKey: "v",
        path: [[50.7712345, 16.28]],
      }).length,
    ).toBeGreaterThan(0); // 7 miejsc po przecinku
  });

  it("buildOverride kompaktuje i nadaje klucz", () => {
    const o = buildOverride({
      lineShort: "15",
      shapeId: "sh-77",
      path,
      note: "test",
      nowIso: "2026-12-11T10:00:00.000Z",
    });
    expect(o.variantKey).toBe("variant:sh-77");
    expect(o.path).toHaveLength(4);
    expect(o.updatedAt).toBe("2026-12-11T10:00:00.000Z");
    expect(pathLengthKm(path)).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// shapeEdits (edytowane przebiegi) — localStorage stub + faketimery, bo
// moduł ma TTL-cache 600 ms, a środowisko vitest to node (brak localStorage).
// ---------------------------------------------------------------------------
describe("routeEditorCore — shapeEdits", () => {
  const mem = new Map<string, string>();
  let fakeNow = 1_700_000_000_000;

  beforeEach(() => {
    mem.clear();
    fakeNow += 10_000; // co test > TTL cache — cache nie przenosi stanu
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
      key: () => null,
      length: 0,
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("setShapeEdit: zaokrąglenie do 6 miejsc, klucz + plik nadpisań", () => {
    const id = newShapeEditId();
    expect(id.startsWith("edit:")).toBe(true);
    expect(newShapeEditId()).not.toBe(id); // unikalne

    setShapeEdit(id, [
      [50.771234567, 16.289876543],
      [50.772, 16.29],
    ]);
    const edits = loadShapeEdits();
    expect(edits[id]).toEqual([
      [50.771235, 16.289877],
      [50.772, 16.29],
    ]);
    // Plik nadpisań (publikacja GitHub) też zawiera edycję
    const file = loadOverridesFile();
    expect(file.shapeEdits?.[id]).toHaveLength(2);
  });

  it("saveOverridesFile synchronizuje shapeEdits do klucza (import/eksport)", () => {
    setShapeEdit("edit:aaa", [
      [50.77, 16.28],
      [50.78, 16.29],
    ]);
    // Import pliku bez shapeEdits — czyści klucz (jak tripShapeOverrides)
    saveOverridesFile({ version: 1, updatedAt: new Date().toISOString(), overrides: {} });
    expect(loadShapeEdits()).toEqual({});
    // Import pliku z shapeEdits — odtwarza klucz
    saveOverridesFile({
      version: 1,
      updatedAt: new Date().toISOString(),
      overrides: {},
      shapeEdits: {
        "edit:bbb": [
          [50.77, 16.28],
          [50.78, 16.29],
        ],
      },
    });
    expect(Object.keys(loadShapeEdits())).toEqual(["edit:bbb"]);
  });

  it("adoptOverridesFile: unia shapeEdits (lokalne wygrywają przy kolizji id)", () => {
    setShapeEdit("edit:local", [
      [50.77, 16.28],
      [50.78, 16.29],
    ]);
    const changed = adoptOverridesFile({
      version: 1,
      updatedAt: new Date().toISOString(),
      overrides: {},
      shapeEdits: {
        "edit:remote": [
          [50.79, 16.3],
          [50.8, 16.31],
        ],
        "edit:local": [
          [50.9, 16.4],
          [50.91, 16.41],
        ],
      },
    });
    expect(changed).toBeGreaterThan(0);
    const edits = loadShapeEdits();
    expect(edits["edit:remote"]).toHaveLength(2);
    // Lokalna wersja nietknięta
    expect(edits["edit:local"]).toEqual([
      [50.77, 16.28],
      [50.78, 16.29],
    ]);
  });

  it("clearTripShapeOverrides czyści oba klucze", () => {
    setShapeEdit("edit:x", [
      [50.77, 16.28],
      [50.78, 16.29],
    ]);
    clearTripShapeOverrides();
    expect(loadShapeEdits()).toEqual({});
    expect(loadOverridesFile().shapeEdits ?? {}).toEqual({});
  });
});

// ── Sesja edycji przebiegu (5.9) ─────────────────────────────────────────────

function makeSession(over: Partial<ShapeEditSession> = {}): ShapeEditSession {
  return {
    path: path.map((p) => [...p] as [number, number]),
    original: path.map((p) => [...p] as [number, number]),
    mode: "vertices",
    history: [],
    future: [],
    snapToRoads: true,
    showOriginal: true,
    segmentStart: null,
    segmentEnd: null,
    segmentDraft: [],
    segmentPreview: [],
    busy: null,
    stops: [],
    ...over,
  };
}

describe("routeEditorCore — sesja edycji przebiegu", () => {
  it("commitShapePath: sanitizacja + push obecnej ścieżki do historii + czyści future", () => {
    const s = makeSession({ future: [[[50.8, 16.3] as [number, number]]] });
    const next: Array<[number, number]> = [
      [50.77, 16.28],
      [50.79, 16.29],
    ];
    const out = commitShapePath(s, next);
    expect(out.path).toEqual(next);
    expect(out.history).toHaveLength(1);
    expect(out.history[0]).toEqual(s.path);
    expect(out.future).toEqual([]);
  });

  it("commitShapePath: identyczna ścieżka = bez zmian (ta sama referencja)", () => {
    const s = makeSession();
    expect(commitShapePath(s, s.path)).toBe(s);
  });

  it("undo/redo: przenoszą ścieżki między stosami", () => {
    const s1 = commitShapePath(makeSession(), [
      [50.77, 16.28],
      [50.79, 16.29],
    ]);
    const undone = undoShapePath(s1);
    expect(undone.path).toEqual(path);
    expect(undone.history).toHaveLength(0);
    expect(undone.future).toHaveLength(1);
    const redone = redoShapePath(undone);
    expect(redone.path).toEqual(s1.path);
    expect(redone.history).toHaveLength(1);
    expect(redone.future).toHaveLength(0);
    // Pusty stos — bez zmian (ta sama referencja).
    const empty = makeSession();
    expect(undoShapePath(empty)).toBe(empty);
    expect(redoShapePath(empty)).toBe(empty);
  });

  it(`historia: cap ${MAX_EDIT_HISTORY} wpisów`, () => {
    let s = makeSession();
    for (let i = 0; i < MAX_EDIT_HISTORY + 10; i++) {
      s = commitShapePath(s, [
        [50.77 + i * 0.001, 16.28],
        [50.79 + i * 0.001, 16.29],
      ]);
    }
    expect(s.history).toHaveLength(MAX_EDIT_HISTORY);
    // Najstarszy wpis wypadł, ostatni push = ścieżka z commitu i=58
    // (60 commitów i=0..59, każdy pushuje poprzednią ścieżkę).
    expect(s.history[MAX_EDIT_HISTORY - 1][0][0]).toBeCloseTo(50.77 + 58 * 0.001, 6);
  });

  it("resetSegmentSelection: czyści A→B/draft/podgląd; bez wyboru — ta sama referencja", () => {
    const s = makeSession({
      mode: "segment",
      segmentStart: 0,
      segmentEnd: 3,
      segmentDraft: [[50.7705, 16.2805]],
      segmentPreview: [
        [50.77, 16.28],
        [50.773, 16.283],
      ],
    });
    const out = resetSegmentSelection(s);
    expect(out.segmentStart).toBeNull();
    expect(out.segmentEnd).toBeNull();
    expect(out.segmentDraft).toEqual([]);
    expect(out.segmentPreview).toEqual([]);
    expect(out.mode).toBe("segment");
    const clean = makeSession();
    expect(resetSegmentSelection(clean)).toBe(clean);
  });

  it("pathsEqual: tolerancja 1e-6 i zgodność długości", () => {
    expect(
      pathsEqual(
        path,
        path.map((p) => [...p] as [number, number]),
      ),
    ).toBe(true);
    expect(
      pathsEqual(path, [
        [50.77, 16.28],
        [50.771, 16.281],
        [50.772, 16.282],
        [50.7731, 16.283],
      ]),
    ).toBe(false);
    expect(pathsEqual(path, path.slice(0, 3))).toBe(false);
  });
});
