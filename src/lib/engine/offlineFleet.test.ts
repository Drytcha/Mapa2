import { describe, it, expect } from "vitest";
import { buildScheduleFleet } from "./offlineFleet";
import { gtfsTimeToMs } from "../core/time";
import type { GtfsMemoryStore } from "../types";

function makeStore(): GtfsMemoryStore {
  const mkRoute = (id: string, short: string) => ({
    routeId: id,
    routeShortName: short,
    routeLongName: "",
    routeColor: "0e6655",
    routeTextColor: "ffffff",
    agencyId: "MZUK",
  });
  const mkTrip = (id: string, routeId: string, serviceId: string, blockId: string) => ({
    tripId: id,
    routeId,
    serviceId,
    shapeId: "",
    blockId,
    directionId: 0,
    headsign: "Centrum",
  });
  const allDays = {
    monday: true,
    tuesday: true,
    wednesday: true,
    thursday: true,
    friday: true,
    saturday: true,
    sunday: true,
    startDate: "20260101",
    endDate: "20261231",
  };
  return {
    routes: new Map([
      ["r1", mkRoute("r1", "15")],
      ["rT", mkRoute("rT", "ZJ")], // linia techniczna — pomijana
    ]),
    trips: new Map([
      ["t1", mkTrip("t1", "r1", "s1", "15/01")],
      ["tZJ", mkTrip("tZJ", "rT", "s1", "")],
      ["tOff", mkTrip("tOff", "r1", "sUnknown", "")], // usługa nieaktywna
    ]),
    stops: new Map([
      ["A", { stopId: "A", stopName: "Rynek", stopLat: 50.77, stopLon: 16.28, stopCode: "" }],
      ["B", { stopId: "B", stopName: "Galeria", stopLat: 50.78, stopLon: 16.3, stopCode: "" }],
      ["C", { stopId: "C", stopName: "Deptak", stopLat: 50.79, stopLon: 16.32, stopCode: "" }],
    ]),
    stopTimes: new Map([
      [
        "t1",
        [
          { tripId: "t1", stopId: "A", stopSequence: 1, arrival: 8 * 3600, departure: 8 * 3600 },
          {
            tripId: "t1",
            stopId: "B",
            stopSequence: 2,
            arrival: 8 * 3600 + 600,
            departure: 8 * 3600 + 600,
          },
          {
            tripId: "t1",
            stopId: "C",
            stopSequence: 3,
            arrival: 8 * 3600 + 1200,
            departure: 8 * 3600 + 1200,
          },
        ],
      ],
      [
        "tZJ",
        [
          { tripId: "tZJ", stopId: "A", stopSequence: 1, arrival: 8 * 3600, departure: 8 * 3600 },
          {
            tripId: "tZJ",
            stopId: "B",
            stopSequence: 2,
            arrival: 8 * 3600 + 600,
            departure: 8 * 3600 + 600,
          },
        ],
      ],
      [
        "tOff",
        [
          { tripId: "tOff", stopId: "A", stopSequence: 1, arrival: 8 * 3600, departure: 8 * 3600 },
          {
            tripId: "tOff",
            stopId: "B",
            stopSequence: 2,
            arrival: 8 * 3600 + 600,
            departure: 8 * 3600 + 600,
          },
        ],
      ],
    ]),
    calendar: new Map([["s1", allDays]]),
    calendarDates: new Map(),
    shapes: new Map(),
    feedInfo: null,
    agency: new Map([["MZUK", "MZUK Wałbrzych"]]),
  };
}

// Wybieramy moment: 08:05 → pierwszy odcinek A→B (08:00–08:10), połowa drogi.
const serviceDate = "2026-12-11";
const now = gtfsTimeToMs(serviceDate, 8 * 3600 + 300);

describe("buildScheduleFleet — autobusy z rozkładu (offline)", () => {
  it("buduje tylko aktywne, nietechniczne kursy w trakcie", () => {
    const fleet = buildScheduleFleet(makeStore(), now);
    expect(fleet).toHaveLength(1);
    const bus = fleet[0];
    expect(bus.vehicleId).toBe("R-t1");
    expect(bus.tripId).toBe("t1");
    expect(bus.routeName).toBe("15");
    expect(bus.simulated).toBe(true);
    expect(bus.delayKnown).toBe(false);
  });

  it("interpoluje pozycję w połowie odcinka A→B", () => {
    const bus = buildScheduleFleet(makeStore(), now)[0];
    expect(bus.lat).toBeCloseTo(50.775, 3);
    expect(bus.lon).toBeCloseTo(16.29, 3);
  });

  it("nie pokazuje kursu przed pierwszym odjazdem i po ostatnim przyjeździe", () => {
    const store = makeStore();
    const before = buildScheduleFleet(store, gtfsTimeToMs(serviceDate, 7 * 3600));
    const after = buildScheduleFleet(store, gtfsTimeToMs(serviceDate, 9 * 3600));
    expect(before).toHaveLength(0);
    expect(after).toHaveLength(0);
  });

  it("operator pochodzi z heurystyki linii (widoczny w filtrze)", () => {
    const bus = buildScheduleFleet(makeStore(), now)[0];
    expect(bus.operatorKey).toBe("mzuk"); // linia 15 → MZUK
    expect(bus.operatorName).toBe("MZUK");
  });
});
