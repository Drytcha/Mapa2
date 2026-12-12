import { describe, it, expect } from "vitest";
import { decodeGtfsRt, buildLiveVehicles, RT_POSITION_MAX_AGE_MS } from "./gtfsRt";
import type { RtEvidence } from "./gtfsRt";

// Ręczne złożenie komunikatu protobuf wg OFICJALNEGO schematu gtfs-realtime.proto
// (ten schemat serwuje api.zbiorkom.live — weryfikacja niezależnym parserem w
// toczke/polish-public-transport-card: 27 encji GTFS-RT dla Wałbrzycha).
function encVarint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  while (v > 127) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
}
/** int32 (także ujemne —10 bajtów dopełnienia do 2^64). */
function encVarintSigned32(n: number): number[] {
  let v = BigInt.asUintN(64, BigInt(n));
  const out: number[] = [];
  for (let i = 0; i < 10; i++) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
    if (v === 0n) {
      out[out.length - 1] &= 0x7f;
      break;
    }
  }
  return out;
}
const tag = (field: number, wire: number): number[] => encVarint((field << 3) | wire);
const encStr = (field: number, s: string): number[] => {
  const bytes = [...new TextEncoder().encode(s)];
  return [...tag(field, 2), ...encVarint(bytes.length), ...bytes];
};
const encMsg = (field: number, bytes: number[]): number[] => [
  ...tag(field, 2),
  ...encVarint(bytes.length),
  ...bytes,
];
const encVar = (field: number, v: number): number[] => [...tag(field, 0), ...encVarint(v)];
const encVarSigned = (field: number, v: number): number[] => [
  ...tag(field, 0),
  ...encVarintSigned32(v),
];
const encFloat = (field: number, v: number): number[] => {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, v, true);
  return [...tag(field, 5), ...new Uint8Array(buf)];
};

const nowSec = Math.floor(Date.now() / 1000);

/** FeedHeader { gtfs_realtime_version=1 } — wariant schematu feedu. */
const feedHeader = (version: string) => encMsg(1, encStr(1, version));

/** TripDescriptor { trip_id=1, route_id=2 }. */
const tripDesc = (trip: string, route: string) => [...encStr(1, trip), ...encStr(2, route)];

/** TripUpdate { trip=1, stop_time_update=2, delay=5 }. */
function encTripUpdate(trip: string, route: string, delay?: number): number[] {
  const parts = [encMsg(1, tripDesc(trip, route))];
  if (delay !== undefined) parts.push(encVarSigned(5, delay));
  return parts.flat();
}

/** VehiclePosition { trip=1, vehicle=2, position=3, timestamp=6 }. */
function encVehiclePosition(opts: {
  trip?: string;
  route?: string;
  id?: string;
  label?: string;
  lat?: number;
  lon?: number;
  bearing?: number;
  timestampSec?: number;
}): number[] {
  const parts: number[][] = [];
  if (opts.trip) parts.push(encMsg(1, tripDesc(opts.trip, opts.route || "")));
  if (opts.id || opts.label)
    parts.push(
      encMsg(2, [
        ...(opts.id ? encStr(1, opts.id) : []),
        ...(opts.label ? encStr(2, opts.label) : []),
      ]),
    );
  if (opts.lat !== undefined && opts.lon !== undefined)
    parts.push(
      encMsg(3, [
        ...encFloat(1, opts.lat),
        ...encFloat(2, opts.lon),
        ...(opts.bearing !== undefined ? encFloat(3, opts.bearing) : []),
      ]),
    );
  if (opts.timestampSec !== undefined) parts.push(encVar(6, opts.timestampSec));
  return parts.flat();
}

describe("gtfsRt — dekoder protobuf (oficjalny schemat GTFS-RT)", () => {
  it("dekoduje encję z trip_update i vehicle: pozycja, trasa, opóźnienie", () => {
    const entity = [
      ...encStr(1, "e1"),
      ...encMsg(3, encTripUpdate("t-123", "15", 60)), // trip_update=3
      ...encMsg(
        4, // vehicle=4
        encVehiclePosition({
          trip: "t-123",
          route: "15",
          id: "urn:vehicle:24",
          label: "24",
          lat: 50.77,
          lon: 16.28,
          bearing: 90,
          timestampSec: nowSec,
        }),
      ),
    ];
    const out = decodeGtfsRt(new Uint8Array(encMsg(2, entity)));
    expect(out).toHaveLength(1);
    const ev = out[0];
    expect(ev.tripId).toBe("t-123");
    expect(ev.routeId).toBe("15");
    expect(ev.vehicleLabel).toBe("24");
    expect(ev.vehicleId).toBe("urn:vehicle:24");
    expect(ev.lat).toBeCloseTo(50.77, 3);
    expect(ev.lon).toBeCloseTo(16.28, 3);
    expect(ev.bearing).toBeCloseTo(90, 1);
    expect(ev.positionMs).toBe(nowSec * 1000);
    expect(ev.tripDelaySeconds).toBe(60);
  });

  it("dekoduje opóźnienie ze stop_time_update (pole delay=1, także ujemne)", () => {
    const stopTimeUpdate = [
      ...encVar(1, 5), // stop_sequence=5
      ...encMsg(2, encVarSigned(1, -60)), // arrival.delay = -60 s
    ];
    const entity = [
      ...encStr(1, "e1"),
      ...encMsg(3, [...encMsg(1, tripDesc("t-9", "5")), ...encMsg(2, stopTimeUpdate)]),
      ...encMsg(
        4,
        encVehiclePosition({ id: "7", label: "7", lat: 50.7, lon: 16.3, timestampSec: nowSec }),
      ),
    ];
    const out = decodeGtfsRt(new Uint8Array(encMsg(2, entity)));
    expect(out).toHaveLength(1);
    expect(out[0].stopDelays.get(5)).toBe(-60);
    expect(out[0].tripDelaySeconds).toBe(-60);
  });

  it("encja tylko z pojazdem (bez trip_update) jest zachowana, jeśli ma pozycję", () => {
    const entity = [
      ...encStr(1, "e1"),
      ...encMsg(
        4,
        encVehiclePosition({ id: "12", label: "12", lat: 50.78, lon: 16.29, timestampSec: nowSec }),
      ),
    ];
    const out = decodeGtfsRt(new Uint8Array(encMsg(2, entity)));
    expect(out).toHaveLength(1);
    expect(out[0].tripId).toBe("");
    expect(out[0].vehicleLabel).toBe("12");
    expect(out[0].lat).toBeCloseTo(50.78, 3);
  });

  it("encja bez trip_id i bez pozycji jest pomijana", () => {
    const entity = [...encStr(1, "e1"), ...encMsg(4, encMsg(2, encStr(1, "24")))];
    expect(decodeGtfsRt(new Uint8Array(encMsg(2, entity)))).toHaveLength(0);
  });

  it("wariant v2.0 — nagłówek 2.0: position=2, timestamp=5, vehicle=8, route_id=5", () => {
    // VehiclePosition wg v2.0: trip=1, position=2, timestamp=5, vehicle=8
    const vpV2 = [
      ...encMsg(1, [...encStr(1, "t-77"), ...encStr(5, "4")]), // TripDescriptor: trip_id=1, route_id=5
      ...encMsg(2, [...encFloat(1, 50.75), ...encFloat(2, 16.3)]), // position=2
      ...encVar(5, nowSec), // timestamp=5
      ...encMsg(8, [...encStr(1, "urn:vehicle:5"), ...encStr(2, "5")]), // vehicle=8
    ];
    const entity = [...encStr(1, "e1"), ...encMsg(4, vpV2)];
    const feed = [...feedHeader("2.0"), ...encMsg(2, entity)];
    const out = decodeGtfsRt(new Uint8Array(feed));
    expect(out).toHaveLength(1);
    const ev = out[0];
    expect(ev.tripId).toBe("t-77");
    expect(ev.routeId).toBe("4");
    expect(ev.vehicleLabel).toBe("5");
    expect(ev.lat).toBeCloseTo(50.75, 3);
    expect(ev.lon).toBeCloseTo(16.3, 3);
    expect(ev.positionMs).toBe(nowSec * 1000);
  });

  it("wariant v1.0 — nagłówek 1.0: vehicle=2, position=3, timestamp=6, route_id=2", () => {
    const vpV1 = [
      ...encMsg(1, [...encStr(1, "t-88"), ...encStr(2, "7")]), // trip_id=1, route_id=2
      ...encMsg(2, [...encStr(1, "9")]), // vehicle=2
      ...encMsg(3, [...encFloat(1, 50.7), ...encFloat(2, 16.25)]), // position=3
      ...encVar(6, nowSec), // timestamp=6
    ];
    const entity = [...encStr(1, "e1"), ...encMsg(4, vpV1)];
    const feed = [...feedHeader("1.0"), ...encMsg(2, entity)];
    const out = decodeGtfsRt(new Uint8Array(feed));
    expect(out).toHaveLength(1);
    expect(out[0].tripId).toBe("t-88");
    expect(out[0].routeId).toBe("7");
    expect(out[0].vehicleLabel).toBe("9");
    expect(out[0].lat).toBeCloseTo(50.7, 3);
    expect(out[0].positionMs).toBe(nowSec * 1000);
  });

  it("uszkodzony bufor daje pustą listę, nie rzuca", () => {
    expect(decodeGtfsRt(new Uint8Array([0xff, 0xff, 0xff, 0xff]))).toHaveLength(0);
    expect(decodeGtfsRt(new Uint8Array([]))).toHaveLength(0);
  });
});

describe("buildLiveVehicles — pojazdy z GTFS-RT, gdy JSON positions jest pusty", () => {
  const fresh = (over: Partial<RtEvidence> = {}): RtEvidence => ({
    tripId: "t-1",
    vehicleLabel: "24",
    stopDelays: new Map(),
    sourceMs: Date.now(),
    vehicleId: "urn:vehicle:24",
    lat: 50.77,
    lon: 16.28,
    bearing: 90,
    positionMs: Date.now(),
    routeId: "15",
    tripDelaySeconds: 45,
    ...over,
  });

  it("buduje pojazdy z RT, gdy fixes jest puste", () => {
    const fleet = buildLiveVehicles(
      [],
      [fresh(), fresh({ vehicleLabel: "30", tripId: "t-2", lat: 50.78, lon: 16.3 })],
      {},
    );
    expect(fleet).toHaveLength(2);
    const bus = fleet[0];
    expect(bus.vehicleId).toBe("24");
    expect(bus.routeName).toBe("15");
    expect(bus.tripId).toBe("t-1");
    expect(bus.delaySeconds).toBe(45);
    expect(bus.delayKnown).toBe(true);
    expect(bus.delaySource).toBe("trip-update");
    // Pojazd 24 nie wpada w zakresy MZUK/ŚKA → "other" (domyślnie widoczny w filtrze).
    expect(bus.operatorKey).toBe("other");
  });

  it("uzupełnia nazwę linii z rozkładu, gdy feed nie podaje route_id", () => {
    const ev = fresh({ routeId: undefined });
    const fleet = buildLiveVehicles([], [ev], {}, (tripId) => (tripId === "t-1" ? "8" : null));
    expect(fleet[0].routeName).toBe("8");
  });

  it("nie duplikuje pojazdu obecnego w JSON i pomija nieaktualne pozycje", () => {
    const fix = {
      vehicleId: "24",
      routeName: "15",
      brigade: "15/01",
      lat: 50.77,
      lon: 16.28,
      timestamp: Date.now(),
      delayMs: null,
      delayKnown: false,
      bearing: null,
      headsign: null,
      upcomingStops: [],
      model: null,
      raw: null,
    };
    const stale = fresh({
      vehicleLabel: "99",
      positionMs: Date.now() - RT_POSITION_MAX_AGE_MS - 1000,
    });
    const fleet = buildLiveVehicles([fix as never], [fresh(), stale], {});
    expect(fleet).toHaveLength(1);
    expect(fleet[0].vehicleId).toBe("24");
    expect(fleet[0].brigade).toBe("15/01"); // dane z JSON zachowane
  });
});
