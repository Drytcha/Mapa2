// Własny dekoder protobuf GTFS-RT (varint, wire types) + polling floty. Zero zależności.
// Etapy ① POBRANIE i ② WALIDACJA + ③ WZBOGACENIE (bez brygady — brygada w dutyResolver).
import { fetchWithRetry } from "../core/fetchRetry";
import { runDeduped, bus } from "../core/runtimeHub";
import { POSITIONS_URL, GTFS_RT_URL } from "../../config/env";
import { hasUsableDelay, enrichVehicle } from "./fleetEnrich";
import type { EnrichInput } from "./fleetEnrich";
import type { LiveBusVehicle, LiveTrafficSummary, WalbrzychOperatorKey } from "../types";

export const LIVE_CACHE_TTL_MS = 3000;
export const RT_CACHE_TTL_MS = 8000;

export interface RtEvidence {
  tripId: string;
  vehicleLabel: string;
  stopDelays: Map<number, number>;
  sourceMs: number;
}

// --- Minimalny dekoder protobuf ---
class Reader {
  private pos = 0;
  constructor(private buf: Uint8Array) {}
  varint(): number {
    let result = 0;
    let shift = 0;
    while (this.pos < this.buf.length) {
      const b = this.buf[this.pos++];
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
      if (shift > 63) break;
    }
    return result >>> 0;
  }
  bytes(): Uint8Array {
    const len = this.varint();
    const out = this.buf.slice(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) {
      const l = this.varint();
      this.pos += l;
    } else if (wire === 5) this.pos += 4;
  }
  eof(): boolean {
    return this.pos >= this.buf.length;
  }
  readField(): { field: number; wire: number } | null {
    if (this.eof()) return null;
    const tag = this.varint();
    return { field: tag >> 3, wire: tag & 7 };
  }
}

function decodeString(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** Dekoduje FeedMessage -> dowody RT (tripId per etykieta pojazdu). */
export function decodeGtfsRt(buf: Uint8Array): RtEvidence[] {
  const out: RtEvidence[] = [];
  try {
    const r = new Reader(buf);
    let f: { field: number; wire: number } | null;
    while ((f = r.readField())) {
      if (f.field === 2 && f.wire === 2) {
        const entity = decodeEntity(r.bytes());
        if (entity) out.push(entity);
      } else r.skip(f.wire);
    }
  } catch {
    /* uszkodzony feed — zwracamy to, co udało się */
  }
  return out;
}

function decodeEntity(bytes: Uint8Array): RtEvidence | null {
  // Entity: field 1 = id, field 2 = trip_update, field 3 = vehicle
  let tripId = "";
  let label = "";
  const stopDelays = new Map<number, number>();
  const sourceMs = Date.now();
  try {
    const r = new Reader(bytes);
    let f: { field: number; wire: number } | null;
    while ((f = r.readField())) {
      if (f.field === 2 && f.wire === 2) {
        const tu = decodeTripUpdate(r.bytes());
        tripId = tu.tripId;
        tu.stopDelays.forEach((v, k) => stopDelays.set(k, v));
      } else if (f.field === 3 && f.wire === 2) {
        label = decodeVehicleLabel(r.bytes());
      } else if (f.field === 1 && f.wire === 2) {
        r.bytes(); // id encji
      } else r.skip(f.wire);
    }
  } catch {
    return null;
  }
  if (!tripId) return null;
  return { tripId, vehicleLabel: label, stopDelays, sourceMs };
}

function decodeTripUpdate(bytes: Uint8Array): { tripId: string; stopDelays: Map<number, number> } {
  let tripId = "";
  const stopDelays = new Map<number, number>();
  try {
    const r = new Reader(bytes);
    let f: { field: number; wire: number } | null;
    while ((f = r.readField())) {
      if (f.field === 1 && f.wire === 2) {
        // TripDescriptor: field 1 = trip_id
        const inner = new Reader(r.bytes());
        let g: { field: number; wire: number } | null;
        while ((g = inner.readField())) {
          if (g.field === 1 && g.wire === 2) tripId = decodeString(inner.bytes());
          else inner.skip(g.wire);
        }
      } else if (f.field === 2 && f.wire === 2) {
        // StopTimeUpdate: field 1 = stop_sequence, field 2 = arrival, field 3 = departure
        const inner = new Reader(r.bytes());
        let seq = 0;
        let delay = 0;
        let g: { field: number; wire: number } | null;
        while ((g = inner.readField())) {
          if (g.field === 1 && g.wire === 0) seq = inner.varint();
          else if ((g.field === 2 || g.field === 3) && g.wire === 2) {
            const ev = new Reader(inner.bytes());
            let h: { field: number; wire: number } | null;
            while ((h = ev.readField())) {
              if (h.field === 2 && h.wire === 0)
                delay = ev.varint(); // delay (sint? varint)
              else ev.skip(h.wire);
            }
          } else inner.skip(g.wire);
        }
        if (seq) stopDelays.set(seq, delay);
      } else r.skip(f.wire);
    }
  } catch {
    /* ignore */
  }
  return { tripId, stopDelays };
}

function decodeVehicleLabel(bytes: Uint8Array): string {
  // VehiclePosition: field 1 = vehicle (VehicleDescriptor: 1=id, 2=label)
  let label = "";
  try {
    const r = new Reader(bytes);
    let f: { field: number; wire: number } | null;
    while ((f = r.readField())) {
      if (f.field === 1 && f.wire === 2) {
        const inner = new Reader(r.bytes());
        let g: { field: number; wire: number } | null;
        while ((g = inner.readField())) {
          if (g.field === 1 && g.wire === 2) {
            const id = decodeString(inner.bytes());
            label = id.split(":").pop() || id;
          } else if (g.field === 2 && g.wire === 2) label = decodeString(inner.bytes());
          else inner.skip(g.wire);
        }
      } else r.skip(f.wire);
    }
  } catch {
    /* ignore */
  }
  return label;
}

export function isCurrentRtEvidence(
  ev: RtEvidence,
  positionTimestamp: number,
  tripId: string,
): boolean {
  if (ev.tripId !== tripId) return false;
  return Math.abs(ev.sourceMs - positionTimestamp) <= 120000 && Date.now() - ev.sourceMs <= 120000;
}

// --- Etap ② Walidacja ---
export interface RawFix {
  vehicleId: string;
  routeName: string;
  brigade: string;
  lat: number;
  lon: number;
  timestamp: number;
  delayMs: number | null;
  delayKnown: boolean;
  bearing: number | null;
  headsign: string | null;
  upcomingStops: Array<{
    sequence: number;
    name: string;
    scheduledArrival: number;
    scheduledDeparture: number;
  }>;
  model: string | null;
  raw: unknown;
}

export function validatePosition(raw: Record<string, unknown>, now: number): RawFix | null {
  const vehicle = (raw.vehicle ?? {}) as Record<string, unknown>;
  const vehicleId = String(vehicle.id ?? "").trim();
  if (!vehicleId) return null;
  const loc = raw.location as unknown;
  if (!Array.isArray(loc) || loc.length < 2) return null;
  const lon = Number(loc[0]);
  const lat = Number(loc[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
  if (lat === 0 && lon === 0) return null;
  const timestamp = Number(raw.timestamp);
  if (!Number.isFinite(timestamp)) return null;
  const stale = timestamp < now - 120000 || timestamp > now + 30000;
  const routeName = typeof raw.routeName === "string" ? raw.routeName.trim() : "";
  let brigade = typeof raw.brigade === "string" ? raw.brigade.trim() : "";
  if (brigade === "0" || brigade === "null") brigade = "";
  const delayRaw = raw.delay;
  const delayKnown = !stale && hasUsableDelay(raw as never);
  const delayMs = delayKnown && typeof delayRaw === "number" ? delayRaw : null;
  const bearingRaw = Number(raw.bearing);
  const bearing = Number.isFinite(bearingRaw) ? bearingRaw : null;
  const upcomingRaw = Array.isArray(raw.upcomingStops) ? raw.upcomingStops : [];
  const upcomingStops = upcomingRaw
    .map((s) => {
      const o = s as Record<string, unknown>;
      return {
        sequence: Number(o.sequence || 0),
        name: String(o.name || ""),
        scheduledArrival: Number(o.scheduledArrival || 0),
        scheduledDeparture: Number(o.scheduledDeparture || 0),
      };
    })
    .sort((a, b) => a.sequence - b.sequence);
  return {
    vehicleId,
    routeName,
    brigade,
    lat,
    lon,
    timestamp,
    delayMs,
    delayKnown,
    bearing,
    headsign: typeof raw.headsign === "string" && raw.headsign.trim() ? raw.headsign.trim() : null,
    upcomingStops,
    model: typeof vehicle.model === "string" ? vehicle.model : null,
    raw,
  };
}

// --- Pobranie (etap ①) ---
let lastPositions: { at: number; data: RawFix[] } | null = null;
let lastRt: { at: number; data: RtEvidence[] } | null = null;

export async function fetchPositions(now = Date.now()): Promise<RawFix[]> {
  if (lastPositions && now - lastPositions.at < LIVE_CACHE_TTL_MS) return lastPositions.data;
  return runDeduped("positions", async () => {
    const res = await fetchWithRetry(
      POSITIONS_URL,
      { cache: "no-store" },
      { attempts: 3, baseDelayMs: 300, timeoutMs: 7000 },
    );
    const json = (await res.json()) as { positions?: unknown[] };
    const list = Array.isArray(json.positions) ? json.positions : [];
    const fixes: RawFix[] = [];
    for (const item of list) {
      const fix = validatePosition(item as Record<string, unknown>, now);
      if (fix) fixes.push(fix);
    }
    lastPositions = { at: now, data: fixes };
    return fixes;
  });
}

export async function fetchRtEvidence(now = Date.now()): Promise<RtEvidence[]> {
  if (lastRt && now - lastRt.at < RT_CACHE_TTL_MS) return lastRt.data;
  return runDeduped("gtfs-rt", async () => {
    try {
      const res = await fetchWithRetry(
        GTFS_RT_URL,
        { cache: "no-store" },
        { attempts: 3, baseDelayMs: 350, timeoutMs: 6000 },
      );
      const buf = new Uint8Array(await res.arrayBuffer());
      const data = decodeGtfsRt(buf);
      lastRt = { at: now, data };
      return data;
    } catch {
      return lastRt?.data ?? [];
    }
  });
}

export function buildLiveVehicles(
  fixes: RawFix[],
  rt: RtEvidence[],
  manualOperators: Record<string, WalbrzychOperatorKey>,
): LiveBusVehicle[] {
  const byLabel = new Map<string, RtEvidence>();
  rt.forEach((e) => {
    if (e.vehicleLabel) byLabel.set(e.vehicleLabel, e);
  });
  return fixes.map((fix) => {
    const ev = byLabel.get(fix.vehicleId);
    const tripId = ev && isCurrentRtEvidence(ev, fix.timestamp, ev.tripId) ? ev.tripId : null;
    const delaySeconds = fix.delayMs !== null ? Math.round(fix.delayMs / 1000) : 0;
    const base: EnrichInput = {
      vehicleId: fix.vehicleId,
      routeName: fix.routeName,
      brigade: fix.brigade,
      rawBrigade: fix.brigade,
      dutyCode: null,
      dutyStatus: "unresolved",
      dutyLine: null,
      dutySource: "none",
      kursowka: "",
      tripId,
      lat: fix.lat,
      lon: fix.lon,
      bearing: fix.bearing,
      delaySeconds,
      delayKnown: fix.delayKnown,
      delaySource: fix.delayKnown ? "positions" : null,
      speedKmh: null,
      headsign: fix.headsign,
      timestamp: fix.timestamp,
      upcomingStops: fix.upcomingStops,
      routeColor: "#0d4f3b",
      model: null,
      operatorKey: "other",
      operatorName: "Inny",
      operatorSource: "auto",
    };
    return enrichVehicle(base, manualOperators, fix.model);
  });
}

export function summarizeFleet(vehicles: LiveBusVehicle[], fetchedAt: number): LiveTrafficSummary {
  const known = vehicles.filter((v) => v.delayKnown);
  const delays = known.map((v) => v.delaySeconds);
  const avg = delays.length ? delays.reduce((a, b) => a + b, 0) / delays.length : 0;
  const max = delays.length ? Math.max(...delays) : 0;
  const delayed = known.filter((v) => v.delaySeconds > 60).length;
  const onTime = known.filter((v) => v.delaySeconds <= 60).length;
  const congestionLevel: LiveTrafficSummary["congestionLevel"] =
    avg > 180 ? "wysoki" : avg > 60 ? "umiarkowany" : "niski";
  const breakdown = { mzuk: 0, ska: 0, other: 0 };
  vehicles.forEach((v) => {
    breakdown[v.operatorKey]++;
  });
  return {
    totalVehicles: vehicles.length,
    trackedOnTripCount: vehicles.filter((v) => v.tripId).length,
    avgDelaySeconds: Math.round(avg),
    maxDelaySeconds: max,
    delayedCount: delayed,
    onTimeCount: onTime,
    congestionLevel,
    recommendedPeakPercent:
      congestionLevel === "wysoki" ? 15 : congestionLevel === "umiarkowany" ? 8 : 3,
    operatorBreakdown: breakdown,
    fetchedAt,
  };
}

export function isSameFleetVehicles(a: LiveBusVehicle[], b: LiveBusVehicle[]): boolean {
  if (a.length !== b.length) return false;
  const map = new Map(b.map((v) => [v.vehicleId, v]));
  for (const va of a) {
    const vb = map.get(va.vehicleId);
    if (!vb) return false;
    if (
      va.lat !== vb.lat ||
      va.lon !== vb.lon ||
      va.routeName !== vb.routeName ||
      va.delaySeconds !== vb.delaySeconds ||
      va.tripId !== vb.tripId ||
      va.dutyCode !== vb.dutyCode
    )
      return false;
  }
  return true;
}

export function emitFleet(vehicles: LiveBusVehicle[]): void {
  bus.emit("fleet:updated", vehicles);
  bus.emit("fleet:loading", false);
}
