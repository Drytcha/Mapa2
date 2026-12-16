import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  newRouteId,
  loadNewRoutes,
  saveNewRoutes,
  getNewRoute,
  upsertNewRoute,
  deleteNewRoute,
  validateNewRoute,
} from "./newRoutesStore";
import type { NewRoute } from "../types";

function makeRoute(over: Partial<NewRoute> = {}): NewRoute {
  return {
    id: newRouteId(),
    name: "Linia testowa",
    stops: [
      { stopId: "s1", name: "Rynek", lat: 50.77, lon: 16.28 },
      { stopId: "s2", name: "Dworzec", lat: 50.78, lon: 16.29 },
    ],
    path: [
      [50.77, 16.28],
      [50.775, 16.285],
      [50.78, 16.29],
    ],
    createdAt: "2026-12-11T10:00:00.000Z",
    updatedAt: "2026-12-11T10:00:00.000Z",
    ...over,
  };
}

// localStorage stub — środowisko vitest to node (brak localStorage).
describe("newRoutesStore — zamknięta baza nowych tras", () => {
  const mem = new Map<string, string>();

  beforeEach(() => {
    mem.clear();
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
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("newRouteId: prefiks nr: i unikalność", () => {
    const a = newRouteId();
    expect(a.startsWith("nr:")).toBe(true);
    expect(newRouteId()).not.toBe(a);
  });

  it("pusta baza: loadNewRoutes = [] (także przy brudnym JSON)", () => {
    expect(loadNewRoutes()).toEqual([]);
    mem.set("mapplaner.newRoutes.v1", "{not json");
    expect(loadNewRoutes()).toEqual([]);
    mem.set("mapplaner.newRoutes.v1", '{"a":1}');
    expect(loadNewRoutes()).toEqual([]);
  });

  it("upsert: tworzy nową i nadpisuje po id (updatedAt odświeżane)", () => {
    const r = makeRoute();
    const saved = upsertNewRoute(r);
    expect(saved.id).toBe(r.id);
    expect(loadNewRoutes()).toHaveLength(1);

    const updated = upsertNewRoute({ ...r, name: "Zmieniona", stops: r.stops.slice(0, 1) });
    expect(updated.name).toBe("Zmieniona");
    const list = loadNewRoutes();
    expect(list).toHaveLength(1); // bez duplikatu
    expect(list[0].name).toBe("Zmieniona");
    expect(list[0].createdAt).toBe(r.createdAt);
    expect(updated.updatedAt >= r.updatedAt).toBe(true);
  });

  it("getNewRoute / deleteNewRoute: pobranie i usuwanie", () => {
    const a = makeRoute({ name: "A" });
    const b = makeRoute({ name: "B" });
    upsertNewRoute(a);
    upsertNewRoute(b);
    expect(getNewRoute(a.id)?.name).toBe("A");
    expect(getNewRoute("nr:brak")).toBeNull();
    expect(deleteNewRoute(a.id)).toBe(1);
    expect(loadNewRoutes().map((r) => r.name)).toEqual(["B"]);
    expect(deleteNewRoute("nr:brak")).toBe(0); // brak zmian
  });

  it("saveNewRoutes: pełny zapis listy (roundtrip)", () => {
    const list = [makeRoute({ name: "X" }), makeRoute({ name: "Y" })];
    saveNewRoutes(list);
    expect(loadNewRoutes()).toEqual(list);
  });

  it("validateNewRoute: nazwa, ≥2 przystanki, przebieg ≥2 pkt", () => {
    const ok = makeRoute();
    expect(validateNewRoute(ok)).toBeNull();
    expect(validateNewRoute({ ...ok, name: "  " })).toBe("Podaj nazwę trasy.");
    expect(validateNewRoute({ ...ok, stops: ok.stops.slice(0, 1) })).toMatch(/2 przystanki/);
    expect(validateNewRoute({ ...ok, path: [[50.77, 16.28]] })).toMatch(/przebieg/);
    expect(validateNewRoute({ ...ok, path: [] })).toMatch(/przebieg/);
  });

  it("id nie koliduje z innymi systemami (edit:/shape id)", () => {
    const id = newRouteId();
    expect(id.startsWith("edit:")).toBe(false);
    expect(id.startsWith("shape")).toBe(false);
  });
});
