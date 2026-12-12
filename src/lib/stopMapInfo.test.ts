import { describe, expect, it } from "vitest";
import {
  buildStopDirectionIndex,
  cachedStopDirectionIndex,
  explicitStopBearing,
  getStopBearing,
  stopMapLabel,
  stopSourceIds,
} from "./stopMapInfo";
import type { BusStop, GtfsMemoryStore } from "./types";

function stop(partial: Partial<BusStop>): BusStop {
  return {
    id: "s1",
    name: "Rynek",
    lat: 50.77,
    lon: 16.3,
    lines: [],
    shelter: false,
    ...partial,
  };
}

function storeFixture(): GtfsMemoryStore {
  const stops = new Map<
    string,
    GtfsMemoryStore["stops"] extends Map<string, infer V> ? V : never
  >();
  stops.set("A", {
    stopId: "A",
    stopName: "Rynek",
    stopLat: 50.77,
    stopLon: 16.3,
    stopCode: "",
  });
  // A → B na południe: oczekiwany kierunek180°.
  stops.set("B", {
    stopId: "B",
    stopName: "Dolna",
    stopLat: 50.76,
    stopLon: 16.3,
    stopCode: "",
  });
  const stopTimes = new Map([
    [
      "T1",
      [
        { tripId: "T1", stopId: "A", stopSequence: 1, arrival: 0, departure: 0 },
        { tripId: "T1", stopId: "B", stopSequence: 2, arrival: 0, departure: 0 },
      ],
    ],
  ]);
  return {
    routes: new Map(),
    trips: new Map(),
    stops,
    stopTimes,
    calendar: new Map(),
    calendarDates: new Map(),
    shapes: new Map(),
    feedInfo: null,
    agency: new Map(),
  };
}

describe("stopMapInfo", () => {
  it("etykieta używa identyfikatorów źródłowych", () => {
    expect(stopSourceIds(stop({ id: "x", gtfsId: "42" }))).toEqual(["42"]);
    expect(stopMapLabel(stop({ id: "x", name: "Rynek", gtfsId: "42" }))).toBe("Rynek (42)");
    expect(stopMapLabel(stop({ id: "x", name: "Rynek" }))).toBe("Rynek (x)");
  });

  it("kompas OSM: kierunki kartinalne i liczby", () => {
    expect(explicitStopBearing("N")).toBe(0);
    expect(explicitStopBearing("sw")).toBe(225);
    expect(explicitStopBearing("123°")).toBe(123);
    expect(explicitStopBearing("brah")).toBeNull();
    expect(explicitStopBearing("400")).toBeNull();
  });

  it("kierunek z geometrii GTFS tylko gdy wektory są zgodne", () => {
    const store = storeFixture();
    const index = buildStopDirectionIndex(store);
    expect(index.get("A")).toBe(180);
    expect(index.has("B")).toBe(false); // brak następnego przystanku

    const bearing = getStopBearing(stop({ id: "A", gtfsId: "A" }), index, store.stops);
    expect(bearing).toBe(180);

    // ID bez pozycji w GTFS → brak strzałki (nie zgadujemy).
    expect(getStopBearing(stop({ id: "A", gtfsId: "ZZZ" }), index, store.stops)).toBeNull();

    // Jawny kierunek OSM wygrywa z geometrią.
    expect(getStopBearing(stop({ id: "A", gtfsId: "A", direction: "W" }), index)).toBe(270);
  });

  it("cache kierunków liczy indeks raz na magazyn", () => {
    const store = storeFixture();
    expect(cachedStopDirectionIndex(store)).toBe(cachedStopDirectionIndex(store));
  });
});
