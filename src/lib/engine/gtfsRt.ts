// Własny dekoder protobuf GTFS-RT (varint, wire types) + polling floty. Zero zależności.
// Etapy ① POBRANIE i ② WALIDACJA + ③ WZBOGACENIE (bez brygady — brygada w dutyResolver).
//
// UWAGA SCHEMAT: obsługujemy WERSJE "1.0" i "2.0" oficjalnego gtfs-realtime.proto
// (google/transit: "The current version is 2.0"). zbiorkom.live serwuje nagłówek "2.0".
// Wspólne: FeedEntity { id=1, is_deleted=2, trip_update=3, vehicle=4 },
// TripUpdate { trip=1, stop_time_update=2, vehicle=3, timestamp=4, delay=5 },
// StopTimeUpdate { stop_sequence=1, arrival=2, departure=3 },
// StopTimeEvent { delay=1 (int32), time=2 }, Position { lat=1, lon=2, bearing=3 } (float32),
// VehicleDescriptor { id=1, label=2 }.
// Zmienne między wersjami (rozpoznajemy po FeedHeader.gtfs_realtime_version):
//   VehiclePosition: v1 { vehicle=2, position=3, timestamp=6 } / v2 { position=2, timestamp=5, vehicle=8 }
//   TripDescriptor:  v1 { route_id=2 } / v2 { route_id=5 }
import { fetchWithRetry } from "../core/fetchRetry";
import { runDeduped, bus } from "../core/runtimeHub";
import { POSITIONS_URL, GTFS_RT_URL } from "../../config/env";
import { hasUsableDelay, enrichVehicle } from "./fleetEnrich";
import type { EnrichInput } from "./fleetEnrich";
import type { LiveBusVehicle, LiveTrafficSummary, WalbrzychOperatorKey } from "../types";

export const LIVE_CACHE_TTL_MS = 3000;
export const RT_CACHE_TTL_MS = 8000;
/** Po tym czasie pozycja z RT uznawana jest za nieaktualną (nie pokazujemy autobusu). */
export const RT_POSITION_MAX_AGE_MS = 180_000;

export interface RtEvidence {
  tripId: string;
  vehicleLabel: string;
  stopDelays: Map<number, number>;
  sourceMs: number;
  /** Surowy VehicleDescriptor.id (np. "urn:vehicle:24"). */
  vehicleId?: string;
  lat?: number;
  lon?: number;
  bearing?: number | null;
  /** VehiclePosition.timestamp [ms]. */
  positionMs?: number;
  /** TripDescriptor.route_id (jeśli podany). */
  routeId?: string;
  /** TripUpdate.delay [s] lub pierwsze opóźnienie ze stop_time_update. */
  tripDelaySeconds?: number | null;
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
  /** int32 (protobuf: ujemne wartości jako10-bajtowy varint dopełnienia do 2^64). */
  varintSigned32(): number {
    let result = 0n;
    let shift = 0n;
    while (this.pos < this.buf.length) {
      const b = this.buf[this.pos++];
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7n;
      if (shift > 63n) break;
    }
    return Number(BigInt.asIntN(32, result));
  }
  float32(): number {
    const dv = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 4);
    this.pos += 4;
    return dv.getFloat32(0, true);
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

/** TripDescriptor: trip_id=1; route_id=2 (v1.0) / route_id=5 (v2.0). */
function decodeTripDescriptor(bytes: Uint8Array, v2: boolean): { tripId: string; routeId: string } {
  let tripId = "";
  let routeId = "";
  try {
    const r = new Reader(bytes);
    let g: { field: number; wire: number } | null;
    while ((g = r.readField())) {
      if (g.field === 1 && g.wire === 2) tripId = decodeString(r.bytes());
      else if (g.field === (v2 ? 5 : 2) && g.wire === 2) routeId = decodeString(r.bytes());
      else r.skip(g.wire);
    }
  } catch {
    /* ignore */
  }
  return { tripId, routeId };
}

/** VehicleDescriptor: id=1, label=2. */
function decodeVehicleDescriptor(bytes: Uint8Array): { id: string; label: string } {
  let id = "";
  let label = "";
  try {
    const r = new Reader(bytes);
    let g: { field: number; wire: number } | null;
    while ((g = r.readField())) {
      if (g.field === 1 && g.wire === 2) id = decodeString(r.bytes());
      else if (g.field === 2 && g.wire === 2) label = decodeString(r.bytes());
      else r.skip(g.wire);
    }
  } catch {
    /* ignore */
  }
  return { id, label };
}

/** StopTimeEvent: delay=1 (int32 [s]), time=2 (uint64 [s]). */
function decodeStopTimeEvent(bytes: Uint8Array): { delay: number | null; time: number | null } {
  let delay: number | null = null;
  let time: number | null = null;
  try {
    const r = new Reader(bytes);
    let h: { field: number; wire: number } | null;
    while ((h = r.readField())) {
      if (h.field === 1 && h.wire === 0) delay = r.varintSigned32();
      else if (h.field === 2 && h.wire === 0) time = r.varint();
      else r.skip(h.wire);
    }
  } catch {
    /* ignore */
  }
  return { delay, time };
}

/** StopTimeUpdate: stop_sequence=1, arrival=2, departure=3. */
function decodeStopTimeUpdate(bytes: Uint8Array): { seq: number; delay: number | null } {
  let seq = 0;
  let delay: number | null = null;
  try {
    const r = new Reader(bytes);
    let g: { field: number; wire: number } | null;
    while ((g = r.readField())) {
      if (g.field === 1 && g.wire === 0) seq = r.varint();
      else if (g.field === 2 && g.wire === 2) delay = decodeStopTimeEvent(r.bytes()).delay;
      else if (g.field === 3 && g.wire === 2) {
        const d = decodeStopTimeEvent(r.bytes()).delay;
        if (delay === null) delay = d;
      } else r.skip(g.wire);
    }
  } catch {
    /* ignore */
  }
  return { seq, delay };
}

/** TripUpdate: trip=1, stop_time_update=2, vehicle=3, timestamp=4, delay=5. */
function decodeTripUpdate(
  bytes: Uint8Array,
  v2: boolean,
): {
  tripId: string;
  routeId: string;
  stopDelays: Map<number, number>;
  delay: number | null;
} {
  let tripId = "";
  let routeId = "";
  let delay: number | null = null;
  const stopDelays = new Map<number, number>();
  try {
    const r = new Reader(bytes);
    let f: { field: number; wire: number } | null;
    while ((f = r.readField())) {
      if (f.field === 1 && f.wire === 2) {
        const td = decodeTripDescriptor(r.bytes(), v2);
        if (td.tripId) tripId = td.tripId;
        if (td.routeId) routeId = td.routeId;
      } else if (f.field === 2 && f.wire === 2) {
        const stu = decodeStopTimeUpdate(r.bytes());
        if (stu.seq && stu.delay !== null) stopDelays.set(stu.seq, stu.delay);
      } else if (f.field === 5 && f.wire === 0) {
        delay = r.varintSigned32();
      } else r.skip(f.wire);
    }
  } catch {
    /* ignore */
  }
  return { tripId, routeId, stopDelays, delay };
}

/** Position: latitude=1, longitude=2, bearing=3 (float32). */
function decodePosition(bytes: Uint8Array): {
  lat: number;
  lon: number;
  bearing: number | null;
} {
  let lat = Number.NaN;
  let lon = Number.NaN;
  let bearing: number | null = null;
  try {
    const r = new Reader(bytes);
    let g: { field: number; wire: number } | null;
    while ((g = r.readField())) {
      if (g.field === 1 && g.wire === 5) lat = r.float32();
      else if (g.field === 2 && g.wire === 5) lon = r.float32();
      else if (g.field === 3 && g.wire === 5) bearing = r.float32();
      else r.skip(g.wire);
    }
  } catch {
    /* ignore */
  }
  return { lat, lon, bearing };
}

/**
 * VehiclePosition — pola zależne od wersji schematu:
 *   v1.0: trip=1, vehicle=2, position=3, timestamp=6
 *   v2.0: trip=1, position=2, current_stop_sequence=3, stop_id=7, current_status=4, timestamp=5, vehicle=8
 */
function decodeVehiclePosition(
  bytes: Uint8Array,
  v2: boolean,
): {
  tripId: string;
  routeId: string;
  vehicleId: string;
  label: string;
  lat?: number;
  lon?: number;
  bearing?: number | null;
  positionMs?: number;
} {
  let tripId = "";
  let routeId = "";
  let vehicleId = "";
  let label = "";
  let lat: number | undefined;
  let lon: number | undefined;
  let bearing: number | null = null;
  let positionMs: number | undefined;
  try {
    const r = new Reader(bytes);
    let f: { field: number; wire: number } | null;
    while ((f = r.readField())) {
      if (f.field === 1 && f.wire === 2) {
        const td = decodeTripDescriptor(r.bytes(), v2);
        if (td.tripId) tripId = td.tripId;
        if (td.routeId) routeId = td.routeId;
      } else if ((v2 && f.field === 8) || (!v2 && f.field === 2)) {
        if (f.wire === 2) {
          const vd = decodeVehicleDescriptor(r.bytes());
          if (vd.id) vehicleId = vd.id;
          if (vd.label) label = vd.label;
        } else r.skip(f.wire);
      } else if ((v2 && f.field === 2) || (!v2 && f.field === 3)) {
        if (f.wire === 2) {
          const p = decodePosition(r.bytes());
          if (Number.isFinite(p.lat)) lat = p.lat;
          if (Number.isFinite(p.lon)) lon = p.lon;
          bearing = p.bearing;
        } else r.skip(f.wire);
      } else if ((v2 && f.field === 5) || (!v2 && f.field === 6)) {
        if (f.wire === 0) positionMs = r.varint() * 1000;
        else r.skip(f.wire);
      } else r.skip(f.wire);
    }
  } catch {
    /* ignore */
  }
  return { tripId, routeId, vehicleId, label, lat, lon, bearing, positionMs };
}

/** FeedHeader: gtfs_realtime_version=1 (np. "1.0" / "2.0"). */
function decodeFeedHeaderVersion(bytes: Uint8Array): string {
  try {
    const r = new Reader(bytes);
    let g: { field: number; wire: number } | null;
    while ((g = r.readField())) {
      if (g.field === 1 && g.wire === 2) return decodeString(r.bytes());
      else r.skip(g.wire);
    }
  } catch {
    /* ignore */
  }
  return "";
}

/** Dekoduje FeedMessage -> dowody RT (pozycje, tripId, opóźnienia per etykieta pojazdu). */
export function decodeGtfsRt(buf: Uint8Array): RtEvidence[] {
  const out: RtEvidence[] = [];
  let v2 = false; // wersja schematu z nagłówka; domyślnie "1.0"
  try {
    const r = new Reader(buf);
    let f: { field: number; wire: number } | null;
    while ((f = r.readField())) {
      if (f.field === 1 && f.wire === 2) {
        const version = decodeFeedHeaderVersion(r.bytes());
        v2 = version.startsWith("2");
      } else if (f.field === 2 && f.wire === 2) {
        const entity = decodeEntity(r.bytes(), v2);
        if (entity) out.push(entity);
      } else r.skip(f.wire);
    }
  } catch {
    /* uszkodzony feed — zwracamy to, co udało się */
  }
  return out;
}

function decodeEntity(bytes: Uint8Array, v2: boolean): RtEvidence | null {
  // FeedEntity: id=1, is_deleted=2, trip_update=3, vehicle=4 (oficjalny schemat).
  // Tolerancja: trip_update może też siedzieć na polu2 (wire=2) wariantu starszego.
  let tripId = "";
  let routeId = "";
  let label = "";
  let vehicleIdRaw = "";
  let lat: number | undefined;
  let lon: number | undefined;
  let bearing: number | null = null;
  let positionMs: number | undefined;
  let tripDelay: number | null = null;
  let tripDelaySet = false;
  const stopDelays = new Map<number, number>();
  const sourceMs = Date.now();

  const mergeTrip = (tu: ReturnType<typeof decodeTripUpdate>) => {
    if (tu.tripId) tripId = tu.tripId;
    if (tu.routeId) routeId = tu.routeId;
    tu.stopDelays.forEach((v, k) => stopDelays.set(k, v));
    if (tu.delay !== null) {
      tripDelay = tu.delay;
      tripDelaySet = true;
    }
  };
  const mergeVehicle = (vp: ReturnType<typeof decodeVehiclePosition>) => {
    if (vp.tripId) tripId = tripId || vp.tripId;
    if (vp.routeId) routeId = routeId || vp.routeId;
    if (vp.vehicleId) vehicleIdRaw = vp.vehicleId;
    if (vp.label) label = vp.label;
    if (vp.lat !== undefined) lat = vp.lat;
    if (vp.lon !== undefined) lon = vp.lon;
    if (vp.bearing !== undefined) bearing = vp.bearing;
    if (vp.positionMs !== undefined) positionMs = vp.positionMs;
  };

  try {
    const r = new Reader(bytes);
    let f: { field: number; wire: number } | null;
    while ((f = r.readField())) {
      if (f.field === 1 && f.wire === 2) {
        r.bytes(); // id encji
      } else if (f.field === 2 && f.wire === 0) {
        r.varint(); // is_deleted
      } else if (f.field === 2 && f.wire === 2) {
        mergeTrip(decodeTripUpdate(r.bytes(), v2)); // wariant starszy (pole2)
      } else if (f.field === 3 && f.wire === 2) {
        mergeTrip(decodeTripUpdate(r.bytes(), v2)); // oficjalne: trip_update=3
      } else if (f.field === 4 && f.wire === 2) {
        mergeVehicle(decodeVehiclePosition(r.bytes(), v2)); // oficjalne: vehicle=4
      } else r.skip(f.wire);
    }
  } catch {
    return null;
  }

  if (!tripDelaySet && stopDelays.size) {
    tripDelay = [...stopDelays.entries()].sort((a, b) => a[0] - b[0])[0][1];
  }
  const hasPos = lat !== undefined && lon !== undefined;
  if (!tripId && !hasPos) return null;

  // Etykieta: label → ostatni segment surowego id (np. "urn:vehicle:24" → "24").
  const cleanLabel =
    label.trim() || (vehicleIdRaw ? (vehicleIdRaw.split(":").pop() || vehicleIdRaw).trim() : "");

  return {
    tripId,
    vehicleLabel: cleanLabel,
    stopDelays,
    sourceMs,
    vehicleId: vehicleIdRaw || undefined,
    lat,
    lon,
    bearing,
    positionMs,
    routeId: routeId || undefined,
    tripDelaySeconds: tripDelay,
  };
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
  speedKmh?: number | null;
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

/**
 * Buduje flotę z dwóch źródeł: JSON positions (brygada, headsign, upcomingStops)
 * oraz GTFS-RT vehiclePositions — **RT samodzielnie wystarcza**, gdy JSON zwraca
 * pustą listę (aktualna awaria endpointu positions). `routeOfTrip` uzupełnia nazwę
 * linii z rozkładu, gdy feed RT nie podaje route_id.
 */
export function buildLiveVehicles(
  fixes: RawFix[],
  rt: RtEvidence[],
  manualOperators: Record<string, WalbrzychOperatorKey>,
  routeOfTrip?: (tripId: string) => string | null,
): LiveBusVehicle[] {
  const byLabel = new Map<string, RtEvidence>();
  rt.forEach((e) => {
    if (e.vehicleLabel) byLabel.set(e.vehicleLabel, e);
  });
  const out: LiveBusVehicle[] = [];
  const seen = new Set<string>();

  // 1) Pozycje JSON — źródło podstawowe, gdy dostępne.
  for (const fix of fixes) {
    seen.add(fix.vehicleId);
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
      speedKmh: fix.speedKmh ?? null,
      headsign: fix.headsign,
      timestamp: fix.timestamp,
      upcomingStops: fix.upcomingStops,
      routeColor: "#0d4f3b",
      model: null,
      operatorKey: "other",
      operatorName: "Inny",
      operatorSource: "auto",
    };
    out.push(enrichVehicle(base, manualOperators, fix.model));
  }

  // 2) Pojazdy widoczne TYLKO w GTFS-RT (JSON pusty/niepełny) — pozycja z VehiclePosition.
  for (const ev of rt) {
    const label = ev.vehicleLabel;
    if (!label || seen.has(label)) continue;
    if (ev.lat === undefined || ev.lon === undefined) continue;
    const posMs = ev.positionMs ?? ev.sourceMs;
    if (Date.now() - posMs > RT_POSITION_MAX_AGE_MS) continue; // świeże tylko
    seen.add(label);
    const routeName = ev.routeId || routeOfTrip?.(ev.tripId) || "";
    const delayKnown = ev.tripDelaySeconds !== null && ev.tripDelaySeconds !== undefined;
    const base: EnrichInput = {
      vehicleId: label,
      routeName,
      brigade: "",
      rawBrigade: "",
      dutyCode: null,
      dutyStatus: "unresolved",
      dutyLine: null,
      dutySource: "none",
      kursowka: "",
      tripId: ev.tripId || null,
      lat: ev.lat,
      lon: ev.lon,
      bearing: ev.bearing ?? null,
      delaySeconds: ev.tripDelaySeconds ?? 0,
      delayKnown,
      delaySource: delayKnown ? "trip-update" : null,
      speedKmh: null,
      headsign: null,
      timestamp: posMs,
      upcomingStops: [],
      routeColor: "#0d4f3b",
      model: null,
      operatorKey: "other",
      operatorName: "Inny",
      operatorSource: "auto",
    };
    out.push(enrichVehicle(base, manualOperators, null));
  }
  return out;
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
    maxDelaySeconds: Math.round(max),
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
