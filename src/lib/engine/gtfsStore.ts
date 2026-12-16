// Magazyn rozkładu: seed -> parse -> IndexedDB (gtfs_parsed_*), statusy, zapytania.
import type {
  GtfsMemoryStore,
  GtfsLineItem,
  StopDepartureItem,
  BusStop,
  ScheduleTripSnapshot,
} from "../types";
import { parseGtfsArchive, isServiceActive } from "./gtfsArchiveParser";
import { idbGetKv, idbSetKv } from "../core/storage";
import { GTFS_PRIMARY_URL, GTFS_FALLBACK_URL } from "../../config/env";
import { fetchWithRetry } from "../core/fetchRetry";
import { gtfsTimeToMs, formatClock, serviceDateId } from "../core/time";
import { routeColorFor } from "./fleetEnrich";
import { isTechnicalLine, dutyCodeForTrip, setDutyRosterCache } from "./dutyResolver";
import { prepareGtfsViaWorker } from "./gtfsWorkerClient";
import { operatorForLine } from "./dutyRoster";
import { loadTripShapeOverrides, loadShapeEdits } from "./routeEditorCore";

/**
 * Efektywny shape kursu: nadpisanie z modułu „Poprawa trasy”
 * (tripId → shapeId) albo oryginał z GTFS.
 */
function effShapeId(
  store: GtfsMemoryStore,
  tripId: string,
  trip: { shapeId?: string | null },
): string | null {
  const overrides = loadTripShapeOverrides();
  const overridden = overrides[tripId];
  if (overridden && store.shapes.has(overridden)) return overridden;
  return trip.shapeId || null;
}

/**
 * Wstrzyknięcie edytowanych przebiegów („Poprawa trasy” — drag na mapie)
 * do store.shapes: id „edit:…” → współrzędne. Idempotentne (zawsze set);
 * wołane po wczytaniu GTFS — PO serialize, żeby cache IDB nie zapamiętywał
 * edycji — oraz po zapisie edycji i po adopt/import.
 */
export function applyShapeEdits(store: GtfsMemoryStore): void {
  const edits = loadShapeEdits();
  for (const [id, coords] of Object.entries(edits)) {
    if (!Array.isArray(coords) || coords.length < 2) continue;
    store.shapes.set(
      id,
      coords.map(([lat, lon], i) => ({ lat, lon, seq: i })),
    );
  }
}

export const DUTY_SCHEMA_VERSION = "walbrzych-full-v1-own-roster";
const ARCHIVE_MAX_AGE_MS = 12 * 3600 * 1000;
const ARCHIVE_KV = "gtfs_archive_v1";
const PARSED_KV = `gtfs_parsed_${DUTY_SCHEMA_VERSION}`;

let memory: GtfsMemoryStore | null = null;
let status: "idle" | "loading" | "ready" | "error" = "idle";
const statusListeners = new Set<(s: typeof status) => void>();
export function onGtfsStatus(fn: (s: typeof status) => void): () => void {
  statusListeners.add(fn);
  fn(status);
  return () => statusListeners.delete(fn);
}
function setStatus(s: typeof status): void {
  status = s;
  statusListeners.forEach((f) => f(s));
}
export function getGtfsStore(): GtfsMemoryStore | null {
  return memory;
}
export function isGtfsReady(): boolean {
  return memory !== null;
}

function serialize(store: GtfsMemoryStore): unknown {
  return {
    routes: [...store.routes.entries()],
    trips: [...store.trips.entries()],
    stops: [...store.stops.entries()],
    stopTimes: [...store.stopTimes.entries()],
    calendar: [...store.calendar.entries()],
    calendarDates: [...store.calendarDates.entries()].map(([k, v]) => [k, [...v.entries()]]),
    shapes: [...store.shapes.entries()],
    feedInfo: store.feedInfo,
    agency: [...store.agency.entries()],
  };
}
function deserialize(data: unknown): GtfsMemoryStore {
  const d = data as Record<string, unknown>;
  const routes = new Map(d.routes as Array<[string, unknown]>);
  const trips = new Map(d.trips as Array<[string, unknown]>);
  const stops = new Map(d.stops as Array<[string, unknown]>);
  const stopTimes = new Map(d.stopTimes as Array<[string, unknown]>);
  const calendar = new Map(d.calendar as Array<[string, unknown]>);
  const cdRaw = d.calendarDates as Array<[string, Array<[string, number]>]>;
  const calendarDates = new Map(
    cdRaw.map(([k, v]) => [k, new Map(v)] as [string, Map<string, number>]),
  );
  const shapes = new Map(d.shapes as Array<[string, unknown]>);
  const agency = new Map(d.agency as Array<[string, string]>);
  const store = {
    routes,
    trips,
    stops,
    stopTimes,
    calendar,
    calendarDates,
    shapes,
    feedInfo: (d.feedInfo as GtfsMemoryStore["feedInfo"]) ?? null,
    agency,
  };
  return store as unknown as GtfsMemoryStore;
}

export async function ensureGtfsSeeded(): Promise<GtfsMemoryStore | null> {
  if (memory) {
    applyShapeEdits(memory);
    return memory;
  }
  setStatus("loading");
  try {
    const cached = await idbGetKv<{ at: number; data: unknown }>(PARSED_KV);
    if (cached && Date.now() - cached.at < ARCHIVE_MAX_AGE_MS) {
      memory = deserialize(cached.data);
      applyShapeEdits(memory);
      setStatus("ready");
      return memory;
    }
    const archive = await idbGetKv<{ at: number; bytes: number[] }>(ARCHIVE_KV);
    let bytes: Uint8Array | null =
      archive && Date.now() - archive.at < ARCHIVE_MAX_AGE_MS
        ? new Uint8Array(archive.bytes)
        : null;
    if (!bytes) {
      bytes = await downloadGtfs();
      if (bytes) await idbSetKv(ARCHIVE_KV, { at: Date.now(), bytes: [...bytes] });
    }
    if (!bytes) {
      // Brak sieci: użyj wygasłej kopii zamiast zerować rozkład (lepsze niż brak danych).
      if (archive) bytes = new Uint8Array(archive.bytes);
      else if (cached) {
        memory = deserialize(cached.data);
        applyShapeEdits(memory);
        setStatus("ready");
        return memory;
      }
    }
    if (!bytes) {
      setStatus("error");
      return null;
    }
    // Parse + roster w Workerze (jak stara wersja) — na main threadzie te
    // setki milisekund „zamrażają” mapę przy starcie.
    const serviceDate = serviceDateId(Date.now());
    try {
      const prepared = await prepareGtfsViaWorker(bytes, serviceDate);
      if (prepared) {
        memory = prepared.store;
        setDutyRosterCache(memory, serviceDate, prepared.roster);
      } else {
        memory = parseGtfsArchive(bytes);
      }
    } catch {
      memory = parseGtfsArchive(bytes);
    }
    await idbSetKv(PARSED_KV, { at: Date.now(), data: serialize(memory) });
    // Wstrzyknięcie PO serialize: cache IDB ma oryginały, edycje żyją tylko
    // w store (zmiana edycji → natychmiast widoczna bez przeładowania cache).
    applyShapeEdits(memory);
    setStatus("ready");
    return memory;
  } catch {
    setStatus("error");
    return null;
  }
}

async function downloadGtfs(): Promise<Uint8Array | null> {
  // Kolejność: lokalna paczka (scripts/fetch-gtfs.sh) -> oficjalny full -> fallback.
  const localUrl = `${import.meta.env.BASE_URL}gtfs/gtfs-full.zip`;
  for (const url of [localUrl, GTFS_PRIMARY_URL, GTFS_FALLBACK_URL]) {
    try {
      const res = await fetchWithRetry(
        url,
        { cache: "no-store" },
        { attempts: 2, timeoutMs: 20000 },
      );
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 1000) return new Uint8Array(buf);
    } catch {
      /* próbuj następny */
    }
  }
  return null;
}

/** Zakres dat rozkładowych feedu (calendar + calendar_dates) — do nawigacji po dniach. */
export function getFeedDateRange(store: GtfsMemoryStore): { min: string; max: string } | null {
  let min = "";
  let max = "";
  const put = (d: string): void => {
    if (!/^\d{8}$/.test(d)) return;
    if (!min || d < min) min = d;
    if (!d || d > max) max = d;
  };
  for (const c of store.calendar.values()) {
    put(c.startDate);
    put(c.endDate);
  }
  for (const dates of store.calendarDates.values()) {
    for (const d of dates.keys()) put(d);
  }
  return min && max ? { min, max } : null;
}

export function getGtfsLines(
  store: GtfsMemoryStore,
  opts?: { includeSeasonal?: boolean },
): GtfsLineItem[] {
  const map = new Map<string, GtfsLineItem>();
  for (const trip of store.trips.values()) {
    const route = store.routes.get(trip.routeId);
    const line = route?.routeShortName || trip.routeId;
    if (isTechnicalLine(line)) continue;
    // Linie sezonowe S1–S4 — poza widokiem użytkownika
    // (wyjątek: „Poprawa trasy” dla planisty — includeSeasonal).
    if (!opts?.includeSeasonal && /^S[1-4]$/i.test(line)) continue;
    const item = map.get(line) ?? { line, color: routeColorFor(line), variants: 0, trips: 0 };
    item.trips++;
    map.set(line, item);
  }
  // warianty = różne shape_id (z uwzględnieniem „Poprawy trasy”)
  const shapesPerLine = new Map<string, Set<string>>();
  for (const [tripId, trip] of store.trips) {
    const route = store.routes.get(trip.routeId);
    const line = route?.routeShortName || trip.routeId;
    const set = shapesPerLine.get(line) ?? new Set();
    const sid = effShapeId(store, tripId, trip);
    if (sid) set.add(sid);
    shapesPerLine.set(line, set);
  }
  shapesPerLine.forEach((set, line) => {
    const it = map.get(line);
    if (it) it.variants = set.size;
  });
  return [...map.values()].sort((a, b) => a.line.localeCompare(b.line, "pl", { numeric: true }));
}

export function getStopDepartures(
  store: GtfsMemoryStore,
  stopId: string,
  serviceDate: string,
  nowMs: number,
  /** Zakres dnia rozkładowego: bez opcji — tylko najbliższe (jak dotąd). */
  opts?: { fromMs?: number; toMs?: number },
): StopDepartureItem[] {
  const out: StopDepartureItem[] = [];
  const ymd = serviceDate.replace(/-/g, "");
  const fromMs = opts?.fromMs ?? nowMs - 3600 * 1000;
  const toMs = opts?.toMs ?? Number.POSITIVE_INFINITY;
  for (const [tripId, times] of store.stopTimes) {
    const idx = times.findIndex((t) => t.stopId === stopId);
    if (idx < 0) continue;
    const trip = store.trips.get(tripId);
    if (!trip) continue;
    if (!isServiceActive(store, trip.serviceId, serviceDate)) continue;
    const route = store.routes.get(trip.routeId);
    const line = route?.routeShortName || trip.routeId;
    if (isTechnicalLine(line)) continue;
    const atMs = gtfsTimeToMs(serviceDate, times[idx].departure);
    if (atMs < fromMs) continue;
    if (atMs > toMs) continue;
    const first = times[0];
    const last = times[times.length - 1];
    const firstStop = store.stops.get(first.stopId)?.stopName || "";
    const lastStop = store.stops.get(last.stopId)?.stopName || "";
    out.push({
      tripId,
      canPreviewCourse: true,
      serviceDateId: ymd,
      kursowkaId: trip.blockId || "",
      kursowka: dutyCodeForTrip(line, trip.serviceId, trip.blockId),
      brigadeSource: "gtfs",
      routeShort: line,
      routeColor: routeColorFor(line),
      routeTextColor: "#ffffff",
      routeLong: route?.routeLongName || "",
      headsign: trip.headsign || lastStop,
      finalStop: lastStop,
      direction: trip.directionId,
      minutes: Math.max(0, Math.round((atMs - nowMs) / 60000)),
      atMs,
      clock: formatClock(atMs),
      dateLabel: serviceDate,
      isRealtime: false,
      delaySeconds: 0,
      vehicleId: null,
      operatorName: null,
      operatorKey: operatorForLine(line, trip.serviceId),
    });
    void firstStop;
  }
  return out.sort((a, b) => a.atMs - b.atMs).slice(0, opts ? 2_000 : 60);
}

/** Przystanek kursu dla schematu przebiegu (stary typ VehicleTripStop). */
export interface VehicleTripStop {
  stopId?: string;
  sequence: number;
  name: string;
  scheduledArrival: number;
  scheduledDeparture: number;
  /** Przystanek już za autobusem (na podstawie numeru przystanku z GPS). */
  passed: boolean;
  predictedDeparture?: number | null;
  predictionSource?: "model" | "gtfs-rt";
  /** Brak kotwicy GPS: pozycja w kursie jest nieznana. */
  progressUnknown?: boolean;
}

/**
 * Pełny rozkład przystanków kursu ze sklejonej paczki GTFS — baza schematu
 * przystanków (przeniesione ze starej wersji). null = brak kursu w magazynie.
 */
export function getTripStops(
  store: GtfsMemoryStore,
  tripId: string,
  serviceDate: string,
): VehicleTripStop[] | null {
  const times = store.stopTimes.get(tripId);
  if (!times || times.length === 0) return null;
  return times.map((t) => ({
    stopId: t.stopId,
    sequence: t.stopSequence,
    name: store.stops.get(t.stopId)?.stopName || t.stopId,
    scheduledArrival: gtfsTimeToMs(serviceDate, t.arrival),
    scheduledDeparture: gtfsTimeToMs(serviceDate, t.departure),
    passed: false,
  }));
}

/**
 * Warianty trasy brygady na mapie — wszystkie shapes.txt jej kursów
 * (jak stary `getBrigadeShapeOverlay` z 2f961fc; bez naprawy luk — brak
 * repairShapeGaps w tej wersji, geometria wyłącznie z paczki).
 */
export interface BrigadeShapeOverlay {
  title: string;
  color: string;
  polylines: Array<[number, number][]>;
  /** Opcjonalne kolory per polyline (np. częstość wariantu trasy linii). */
  polylineColors?: string[];
  stops: Array<{ name: string; lat: number; lon: number }>;
}

export function getBrigadeShapeOverlay(
  store: GtfsMemoryStore,
  title: string,
  color: string,
  tripIds: string[],
): BrigadeShapeOverlay | null {
  if (!tripIds.length) return null;
  const seenShapes = new Set<string>();
  const seenStopChains = new Set<string>();
  const polylines: Array<[number, number][]> = [];
  const stopMap = new Map<string, { name: string; lat: number; lon: number }>();

  for (const tripId of tripIds) {
    const trip = store.trips.get(tripId);
    if (!trip) continue;
    const sts = store.stopTimes.get(tripId) ?? [];
    // Przystanki kursu — ZAWSZE, niezależnie od geometrii shapes (po `continue`
    // przy shape'ach brakowało ich w overlayu: brak kropek i etykiet start/meta).
    for (const st of sts) {
      if (stopMap.has(st.stopId)) continue;
      const stop = store.stops.get(st.stopId);
      if (stop)
        stopMap.set(st.stopId, { name: stop.stopName, lat: stop.stopLat, lon: stop.stopLon });
    }
    const sid = effShapeId(store, tripId, trip);
    if (sid) {
      const shape = store.shapes.get(sid);
      if (shape && shape.length >= 2) {
        const key = `shp:${sid}`;
        if (!seenShapes.has(key)) {
          seenShapes.add(key);
          polylines.push(
            [...shape].sort((a, b) => a.seq - b.seq).map((p) => [p.lat, p.lon] as [number, number]),
          );
        }
        continue;
      }
    }
    // Brak geometrii shapes — łańcuch przystanków kursu (jak w oryginale).
    if (sts.length >= 2) {
      const key = `stp:${sts.map((st) => st.stopId).join(">")}`;
      if (!seenStopChains.has(key)) {
        const path: Array<[number, number]> = [];
        for (const st of sts) {
          const stop = store.stops.get(st.stopId);
          if (stop) path.push([stop.stopLat, stop.stopLon]);
        }
        if (path.length >= 2) {
          seenStopChains.add(key);
          polylines.push(path);
        }
      }
    }
  }

  if (!polylines.length) return null;
  return { title, color, polylines, stops: [...stopMap.values()] };
}

/** Wariant trasy brygady z liczbą kursów, które go używają (do PDF — im
 *  częstszy, tym ciemniejszy ślad na mapie). */
export interface BrigadeShapeVariant {
  path: Array<[number, number]>;
  count: number;
}

export function getBrigadeShapeVariants(
  store: GtfsMemoryStore,
  tripIds: string[],
): BrigadeShapeVariant[] {
  const byKey = new Map<string, BrigadeShapeVariant>();
  const stopChainKey = (sts: Array<{ stopId: string }>): string =>
    `stp:${sts.map((st) => st.stopId).join(">")}`;
  for (const tripId of tripIds) {
    const trip = store.trips.get(tripId);
    if (!trip) continue;
    const sts = store.stopTimes.get(tripId) ?? [];
    let key: string | null = null;
    let path: Array<[number, number]> = [];
    const sid = effShapeId(store, tripId, trip);
    if (sid) {
      const shape = store.shapes.get(sid);
      if (shape && shape.length >= 2) {
        key = `shp:${sid}`;
        path = [...shape]
          .sort((a, b) => a.seq - b.seq)
          .map((p) => [p.lat, p.lon] as [number, number]);
      }
    }
    if (!key) {
      if (sts.length < 2) continue;
      key = stopChainKey(sts);
      for (const st of sts) {
        const stop = store.stops.get(st.stopId);
        if (stop) path.push([stop.stopLat, stop.stopLon]);
      }
      if (path.length < 2) continue;
    }
    const hit = byKey.get(key);
    if (hit) hit.count += 1;
    else byKey.set(key, { path, count: 1 });
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count);
}

/** Dystans kursu w metrach (suma haversine między kolejnymi przystankami). */
export function tripDistanceMeters(store: GtfsMemoryStore, tripId: string): number {
  const sts = store.stopTimes.get(tripId);
  if (!sts || sts.length < 2) return 0;
  const R = 6371000;
  const toRad = (d: number): number => (d * Math.PI) / 180;
  let sum = 0;
  let prev: { lat: number; lon: number } | null = null;
  for (const st of sts) {
    const stop = store.stops.get(st.stopId);
    if (!stop) continue;
    if (prev) {
      const dLat = toRad(stop.stopLat - prev.lat);
      const dLon = toRad(stop.stopLon - prev.lon);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(prev.lat)) * Math.cos(toRad(stop.stopLat)) * Math.sin(dLon / 2) ** 2;
      sum += 2 * R * Math.asin(Math.sqrt(a));
    }
    prev = { lat: stop.stopLat, lon: stop.stopLon };
  }
  return sum;
}

export function getLineRouteGeometry(
  store: GtfsMemoryStore,
  line: string,
): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  for (const [tripId, trip] of store.trips) {
    const route = store.routes.get(trip.routeId);
    if ((route?.routeShortName || trip.routeId) !== line) continue;
    const sid = effShapeId(store, tripId, trip);
    if (sid) {
      const shape = store.shapes.get(sid);
      if (shape) return shape.map((p) => [p.lat, p.lon] as [number, number]);
    }
  }
  return coords;
}

/** Jeden wariant (shape) trasy linii z liczbą kursów, które nim jeżdżą. */
export interface LineVariantShape {
  /** Identyfikator shape'a (do zapisu w „Poprawie trasy”). */
  shapeId: string;
  coords: Array<[number, number]>;
  /** Częstość: ile kursów dnia rozkładowego używa tego shape'a. */
  trips: number;
  /** Kierunek: dominujący headsign wśród kursów tego shape'a. */
  headsign: string;
}

/**
 * Wszystkie warianty geometrii linii posortowane od najczęściej
 * uczęszczanego (główny) do najrzadszego — do rysowania na mapie
 * z kodowaniem częstości kolorem.
 */
export function getLineVariantShapes(store: GtfsMemoryStore, line: string): LineVariantShape[] {
  const shapeStats = new Map<string, { trips: number; signs: Map<string, number> }>();
  for (const [tripId, trip] of store.trips) {
    const route = store.routes.get(trip.routeId);
    if ((route?.routeShortName || trip.routeId) !== line) continue;
    // Shape efektywny („Poprawa trasy” może przenieść kurs na inny wariant).
    const sid = effShapeId(store, tripId, trip);
    if (!sid) continue;
    let st = shapeStats.get(sid);
    if (!st) {
      st = { trips: 0, signs: new Map() };
      shapeStats.set(sid, st);
    }
    st.trips += 1;
    const sign = trip.headsign || "";
    st.signs.set(sign, (st.signs.get(sign) ?? 0) + 1);
  }
  const out: LineVariantShape[] = [];
  for (const [shapeId, st] of shapeStats) {
    const shape = store.shapes.get(shapeId);
    if (!shape || shape.length < 2) continue;
    let headsign = "";
    let best = -1;
    for (const [sign, n] of st.signs) {
      if (n > best) {
        best = n;
        headsign = sign;
      }
    }
    out.push({
      shapeId,
      coords: shape.map((p) => [p.lat, p.lon] as [number, number]),
      trips: st.trips,
      headsign,
    });
  }
  out.sort((a, b) => b.trips - a.trips);
  return out;
}

/** Punkt przystanku na mapie. */
export interface LineStopPoint {
  name: string;
  lat: number;
  lon: number;
}

/**
 * Unikalne przystanki wszystkich kursów linii (oba kierunki) —
 * do kropek na mapie przy rysowaniu trasy linii.
 * (Osobno niż `getLineStops` — tam: kolejność pierwszego kursu, audyt.)
 */
export function getLineStopPoints(store: GtfsMemoryStore, line: string): LineStopPoint[] {
  const seen = new Set<string>();
  const out: LineStopPoint[] = [];
  for (const [tripId, times] of store.stopTimes) {
    const trip = store.trips.get(tripId);
    if (!trip) continue;
    const route = store.routes.get(trip.routeId);
    if ((route?.routeShortName || trip.routeId) !== line) continue;
    for (const t of times) {
      const stop = store.stops.get(t.stopId);
      if (!stop) continue;
      const key = `${stop.stopName}|${stop.stopLat.toFixed(5)}|${stop.stopLon.toFixed(5)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name: stop.stopName, lat: stop.stopLat, lon: stop.stopLon });
    }
  }
  return out;
}

/** Migawka rozkładu (do diffu 5.10): wszystkie kursy aktywnego dnia rozkładowego. */
export function gtfsScheduleSnapshots(
  store: GtfsMemoryStore,
  serviceDate: string,
): ScheduleTripSnapshot[] {
  const out: ScheduleTripSnapshot[] = [];
  for (const [tripId, times] of store.stopTimes) {
    if (times.length === 0) continue;
    const trip = store.trips.get(tripId);
    if (!trip) continue;
    if (!isServiceActive(store, trip.serviceId, serviceDate)) continue;
    const route = store.routes.get(trip.routeId);
    const line = route?.routeShortName || trip.routeId;
    if (isTechnicalLine(line)) continue;
    out.push({
      tripId,
      line,
      startMs: gtfsTimeToMs(serviceDate, times[0].departure),
      endMs: gtfsTimeToMs(serviceDate, times[times.length - 1].arrival),
    });
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/** Przystanki linii (w kolejności pierwszego kursu) — baza audytu jakości trasy. */
export function getLineStops(
  store: GtfsMemoryStore,
  line: string,
): Array<{ name: string; lat: number; lon: number }> {
  for (const [tripId, times] of store.stopTimes) {
    const trip = store.trips.get(tripId);
    if (!trip) continue;
    const route = store.routes.get(trip.routeId);
    if ((route?.routeShortName || trip.routeId) !== line) continue;
    return times.map((t) => {
      const s = store.stops.get(t.stopId);
      return {
        name: s?.stopName || t.stopId,
        lat: s?.stopLat ?? 0,
        lon: s?.stopLon ?? 0,
      };
    });
  }
  return [];
}

/**
 * Przystanki w kolejności kursu JADĄCEGO danym shape'em — do narzędzi
 * edytora przebiegu („Końce do przyst.", „Poprowadź po przystankach OSRM").
 * Pierwszy kurs linii z tym shapeId (effShapeId — uwzględnia nadpisania),
 * sortowany wg stopSequence. Zwraca [] gdy brak danych.
 */
export function getVariantStopPoints(
  store: GtfsMemoryStore,
  line: string,
  shapeId: string,
): LineStopPoint[] {
  for (const [tripId, trip] of store.trips) {
    const route = store.routes.get(trip.routeId);
    if ((route?.routeShortName || trip.routeId) !== line) continue;
    if (effShapeId(store, tripId, trip) !== shapeId) continue;
    const times = store.stopTimes.get(tripId);
    if (!times || times.length < 2) continue;
    const ordered = [...times].sort((a, b) => a.stopSequence - b.stopSequence);
    const out: LineStopPoint[] = [];
    for (const t of ordered) {
      const stop = store.stops.get(t.stopId);
      if (!stop) continue;
      out.push({ name: stop.stopName || t.stopId, lat: stop.stopLat, lon: stop.stopLon });
    }
    if (out.length >= 2) return out;
  }
  return [];
}

export function gtfsStopsToBusStops(store: GtfsMemoryStore): BusStop[] {
  const out: BusStop[] = [];
  for (const s of store.stops.values()) {
    const lines = new Set<string>();
    for (const [tripId, times] of store.stopTimes) {
      if (times.some((t) => t.stopId === s.stopId)) {
        const trip = store.trips.get(tripId);
        const route = trip ? store.routes.get(trip.routeId) : undefined;
        if (route) lines.add(route.routeShortName);
      }
    }
    out.push({
      id: s.stopId,
      name: s.stopName,
      lat: s.stopLat,
      lon: s.stopLon,
      lines: [...lines],
      shelter: false,
      gtfsId: s.stopId,
      source: "timetable",
    });
  }
  return out;
}
