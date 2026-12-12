import { describe, it, expect } from "vitest";
import { planJourneysFromBase } from "./journeyPlannerCore";
import { gtfsTimeToMs } from "../core/time";
import type { GtfsMemoryStore } from "../types";

function makeStore(): GtfsMemoryStore {
  return {
    routes: new Map([
      [
        "r1",
        {
          routeId: "r1",
          routeShortName: "15",
          routeLongName: "Rynek – Biały Kamień",
          routeColor: "0e6655",
          routeTextColor: "ffffff",
          agencyId: "MZUK",
        },
      ],
    ]),
    trips: new Map([
      [
        "t1",
        {
          tripId: "t1",
          routeId: "r1",
          serviceId: "s1",
          shapeId: "",
          blockId: "15/01",
          directionId: 0,
          headsign: "Biały Kamień",
        },
      ],
    ]),
    stops: new Map([
      ["A", { stopId: "A", stopName: "Rynek", stopLat: 50.77, stopLon: 16.28, stopCode: "" }],
      ["B", { stopId: "B", stopName: "Galeria", stopLat: 50.78, stopLon: 16.3, stopCode: "" }],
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
        ],
      ],
    ]),
    calendar: new Map([
      [
        "s1",
        {
          monday: true,
          tuesday: true,
          wednesday: true,
          thursday: true,
          friday: true,
          saturday: true,
          sunday: true,
          startDate: "20260101",
          endDate: "20261231",
        },
      ],
    ]),
    calendarDates: new Map(),
    shapes: new Map(),
    feedInfo: null,
    agency: new Map([["MZUK", "MZUK Wałbrzych"]]),
  };
}

describe("journeyPlannerCore — RAPTOR-lite", () => {
  const serviceDate = "2026-12-11";
  const departMs = gtfsTimeToMs(serviceDate, 7 * 3600); // 07:00, kurs o 08:00

  it("znajduje kurs bezpośrednio z przystanku do przystanku", () => {
    const plan = planJourneysFromBase(makeStore(), {
      fromLat: 50.77,
      fromLon: 16.28,
      toLat: 50.78,
      toLon: 16.3,
      departMs,
      serviceDate,
    });
    expect(plan.journeys.length).toBeGreaterThan(0);
    const j = plan.journeys[0];
    const bus = j.legs.find((l) => l.type === "bus");
    expect(bus).toBeDefined();
    if (bus && bus.type === "bus") {
      expect(bus.line).toBe("15");
      expect(bus.tripId).toBe("t1");
      expect(bus.departMs).toBe(gtfsTimeToMs(serviceDate, 8 * 3600));
      expect(bus.arriveMs).toBe(gtfsTimeToMs(serviceDate, 8 * 3600 + 600));
    }
    expect(j.transfers).toBe(0);
    expect(j.walkM).toBe(0); // start i cel dokładnie na przystankach
  });

  it("pusty wynik, gdy cel jest poza promieniem dojścia (1600 m)", () => {
    const plan = planJourneysFromBase(makeStore(), {
      fromLat: 50.77,
      fromLon: 16.28,
      toLat: 51.0, // ~25 km dalej
      toLon: 16.5,
      departMs,
      serviceDate,
    });
    expect(plan.journeys).toHaveLength(0);
  });

  it("nie podaje kursu odjeżdżającego przed żądaną godziną", () => {
    const afterTrip = gtfsTimeToMs(serviceDate, 9 * 3600); // 09:00 > 08:10
    const plan = planJourneysFromBase(makeStore(), {
      fromLat: 50.77,
      fromLon: 16.28,
      toLat: 50.78,
      toLon: 16.3,
      departMs: afterTrip,
      serviceDate,
    });
    expect(plan.journeys).toHaveLength(0);
  });
});
