import { describe, expect, it } from "vitest";
import { MYBUS_FRESH_MS, mybusToRawFix, mybusVehiclesUrl, parseMybusPayload } from "./mybus";

const NOW = 1_700_000_000_000;

function vehicle(over: Record<string, unknown> = {}) {
  return {
    id: "3/1",
    line: "5",
    direction: "",
    destination: "Rusinowa",
    brigade: "5-01",
    lat: 50.76197,
    lon: 16.32444,
    bearing: 134,
    delayMs: -21000,
    speedKmh: 24.5,
    lastPositionMs: NOW - 10_000,
    lastSeenMs: NOW - 5_000,
    source: "zbiorkom-positions",
    ...over,
  };
}

describe("mybus: parser payloadu", () => {
  it("przepuszcza świeże, poprawne pojazdy", () => {
    const out = parseMybusPayload({ ok: true, vehicles: [vehicle()] }, NOW);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("3/1");
    expect(out[0].speedKmh).toBe(24.5);
    expect(out[0].destination).toBe("Rusinowa");
  });

  it("odrzuca nieświeże (ponad5 min), śmieci i złe współrzędne", () => {
    const out = parseMybusPayload(
      {
        vehicles: [
          vehicle({ id: "stale", lastPositionMs: NOW - MYBUS_FRESH_MS - 1 }),
          vehicle({ id: "zero", lat: 0, lon: 0 }),
          vehicle({ id: "bad", lat: "x" }),
          vehicle({ id: "ok" }),
          "garbage",
          null,
        ],
      },
      NOW,
    );
    expect(out.map((v) => v.id)).toEqual(["ok"]);
  });

  it("pusty/obcy payload → []", () => {
    expect(parseMybusPayload(null, NOW)).toEqual([]);
    expect(parseMybusPayload({}, NOW)).toEqual([]);
    expect(parseMybusPayload({ vehicles: "nope" }, NOW)).toEqual([]);
  });
});

describe("mybus: RawFix", () => {
  it("mapuje pola API na RawFix (delay, prędkość, headsign)", () => {
    const fix = mybusToRawFix(parseMybusPayload({ vehicles: [vehicle()] }, NOW)[0]);
    expect(fix.vehicleId).toBe("3/1");
    expect(fix.routeName).toBe("5");
    expect(fix.delayMs).toBe(-21000);
    expect(fix.delayKnown).toBe(true);
    expect(fix.headsign).toBe("Rusinowa");
    expect(fix.speedKmh).toBe(24.5);
    expect(fix.timestamp).toBe(NOW - 10_000);
  });

  it("brak opóźnienia → delayKnown=false", () => {
    const fix = mybusToRawFix(
      parseMybusPayload({ vehicles: [vehicle({ delayMs: null })] }, NOW)[0],
    );
    expect(fix.delayMs).toBeNull();
    expect(fix.delayKnown).toBe(false);
    expect(fix.headsign).toBe("Rusinowa");
  });
});

describe("mybus: URL API", () => {
  it("pusty base = ścieżka względna (ten sam origin)", () => {
    expect(mybusVehiclesUrl("")).toBe("/api/mybus/vehicles");
  });
  it("base z Workers origin + bez końcowego slasha", () => {
    expect(mybusVehiclesUrl("https://mapa2.xdrytcha.workers.dev/")).toBe(
      "https://mapa2.xdrytcha.workers.dev/api/mybus/vehicles",
    );
  });
});
