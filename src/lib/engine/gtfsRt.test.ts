import { describe, it, expect } from "vitest";
import { decodeGtfsRt } from "./gtfsRt";

// Ręczne złożenie komunikatu protobuf (bez zależności).
function encVarint(n: number): number[] {
  const out: number[] = [];
  while (n > 127) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n);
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

describe("gtfsRt — własny dekoder protobuf", () => {
  it("dekoduje trip_update z opóźnieniem i etykietę pojazdu", () => {
    const tripDesc = encStr(1, "t-123"); // TripDescriptor.trip_id
    const timeRange = encVar(2, 120); // TimeRange.delay = 120 s
    const stopTimeUpdate = [...encVar(1, 5), ...encMsg(2, timeRange)]; // stop_sequence=5
    const tripUpdate = [...encMsg(1, tripDesc), ...encMsg(2, stopTimeUpdate)];
    const vehicleDesc = encStr(1, "urn:vehicle:24"); // VehicleDescriptor.id
    const vehiclePos = encMsg(1, vehicleDesc);
    const entity = [...encStr(1, "e1"), ...encMsg(2, tripUpdate), ...encMsg(3, vehiclePos)];
    const feed = encMsg(2, entity);

    const out = decodeGtfsRt(new Uint8Array(feed));
    expect(out).toHaveLength(1);
    expect(out[0].tripId).toBe("t-123");
    expect(out[0].vehicleLabel).toBe("24"); // ostatni segment etykiety po ":"
    expect(out[0].stopDelays.get(5)).toBe(120);
  });

  it("uszkodzony bufor daje pustą listę, nie rzuca", () => {
    expect(decodeGtfsRt(new Uint8Array([0xff, 0xff, 0xff, 0xff]))).toHaveLength(0);
    expect(decodeGtfsRt(new Uint8Array([]))).toHaveLength(0);
  });

  it("encje bez trip_id są pomijane", () => {
    // entity z samym vehicle (bez trip_update)
    const vehicleDesc = encStr(1, "24");
    const entity = [...encStr(1, "e1"), ...encMsg(3, encMsg(1, vehicleDesc))];
    expect(decodeGtfsRt(new Uint8Array(encMsg(2, entity)))).toHaveLength(0);
  });
});
