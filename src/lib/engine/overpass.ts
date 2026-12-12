// Overpass: sygnalizacje świetlne i wiadukty w bbox — cache RAM (LruTtl) + IDB (7/30 dni).
import { fetchWithRetry } from "../core/fetchRetry";
import { getCachedTrafficSignals, setCachedTrafficSignals } from "../core/storage";
import { LruTtlCache } from "../core/runtimeHub";
import { ENV } from "../../config/env";
import type { TrafficSignalIntersection } from "../types";
import seedSignalsJson from "../../data/walbrzych-signals.json";

export interface OverpassBbox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

export const SIGNAL_TTL_MS = 7 * 24 * 3600 * 1000;
export const BRIDGE_TTL_MS = 30 * 24 * 3600 * 1000;

const KUMI_URL = "https://overpass.kumi.systems/api/interpreter";
const memCache = new LruTtlCache<string, unknown>(50);

export function bboxKey(b: OverpassBbox): string {
  return `${b.minLon.toFixed(4)},${b.minLat.toFixed(4)},${b.maxLon.toFixed(4)},${b.maxLat.toFixed(4)}`;
}

/** Overpass bbox: (S,W,N,E). */
export function bboxString(b: OverpassBbox): string {
  return `${b.minLat},${b.minLon},${b.maxLat},${b.maxLon}`;
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
}

async function queryOverpass(query: string, signal?: AbortSignal): Promise<OverpassElement[]> {
  const body = `data=${encodeURIComponent(query)}`;
  const urls = [ENV.overpassUrl, KUMI_URL].filter((u, i, a) => a.indexOf(u) === i);
  let lastError: unknown = null;
  for (const url of urls) {
    try {
      const res = await fetchWithRetry(
        url,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
          cache: "no-store",
        },
        { attempts: 2, timeoutMs: 30000, signal },
      );
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const json = (await res.json()) as { elements?: OverpassElement[] };
      return json.elements ?? [];
    } catch (e) {
      lastError = e; // próbuj drugi host
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Overpass niedostępny");
}

interface CachedSignals {
  at: number;
  signals: TrafficSignalIntersection[];
}

/**
 * Zapas z lokalnego zrzutu OSM (src/data/walbrzych-signals.json —78 węzłów,
 * przeniesionego ze starego projektu). Używany, gdy Overpass niedostępny —
 * dzięki temu warstwa sygnalizacji działa też offline/w podglądzie bez sieci.
 */
export function seedTrafficSignals(bbox: OverpassBbox): TrafficSignalIntersection[] {
  const nodes = seedSignalsJson as Array<{
    type: string;
    id: number;
    lat: number;
    lon: number;
    tags?: { highway?: string };
  }>;
  return nodes
    .filter(
      (n) =>
        n.type === "node" &&
        n.tags?.highway === "traffic_signals" &&
        n.lat >= bbox.minLat &&
        n.lat <= bbox.maxLat &&
        n.lon >= bbox.minLon &&
        n.lon <= bbox.maxLon,
    )
    .map((n) => ({ id: `signal:${n.id}`, lat: n.lat, lon: n.lon, routeOffsetMeters: 0 }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Sygnalizacje w bbox (highway=traffic_signals). Przy błędzie/pustym wyniku — zrzut lokalny. */
export async function fetchTrafficSignals(
  bbox: OverpassBbox,
  signal?: AbortSignal,
): Promise<TrafficSignalIntersection[]> {
  const key = bboxKey(bbox);
  const mem = memCache.get(key) as CachedSignals | undefined;
  if (mem && Date.now() - mem.at < SIGNAL_TTL_MS) return mem.signals;

  const stored = (await getCachedTrafficSignals(`signals:${key}`)) as CachedSignals | null;
  if (stored && Date.now() - stored.at < SIGNAL_TTL_MS) {
    memCache.set(key, stored, SIGNAL_TTL_MS);
    return stored.signals;
  }

  try {
    const query = `[out:json][timeout:25];node[highway=traffic_signals](${bboxString(bbox)});out body;`;
    const elements = await queryOverpass(query, signal);
    const signals: TrafficSignalIntersection[] = elements
      .filter((e) => typeof e.lat === "number" && typeof e.lon === "number")
      .map((e) => ({
        id: `signal:${e.id}`,
        lat: e.lat as number,
        lon: e.lon as number,
        routeOffsetMeters: 0,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
    if (!signals.length) return seedTrafficSignals(bbox); // Overpass OK, ale pusto — zapas OSM
    const payload: CachedSignals = { at: Date.now(), signals };
    memCache.set(key, payload, SIGNAL_TTL_MS);
    await setCachedTrafficSignals(`signals:${key}`, payload).catch(() => undefined);
    return signals;
  } catch {
    const stale = (await getCachedTrafficSignals(`signals:${key}`)) as CachedSignals | null;
    if (stale?.signals.length) return stale.signals;
    return seedTrafficSignals(bbox); // brak sieci/Overpass — lokalny zrzut OSM
  }
}

export interface BridgePoint {
  id: string;
  lat: number;
  lon: number;
  kind: string;
}

interface CachedBridges {
  at: number;
  bridges: BridgePoint[];
}

/** Wiadukty/estakady w bbox (way + relation) — baza pod ograniczenia wysokości. */
export async function fetchBridges(
  bbox: OverpassBbox,
  signal?: AbortSignal,
): Promise<BridgePoint[]> {
  const key = bboxKey(bbox);
  const mem = memCache.get(`b:${key}`) as CachedBridges | undefined;
  if (mem && Date.now() - mem.at < BRIDGE_TTL_MS) return mem.bridges;

  const stored = (await getCachedTrafficSignals(`bridges:${key}`)) as CachedBridges | null;
  if (stored && Date.now() - stored.at < BRIDGE_TTL_MS) {
    memCache.set(`b:${key}`, stored, BRIDGE_TTL_MS);
    return stored.bridges;
  }

  try {
    const query =
      `[out:json][timeout:25];` +
      `(way[bridge](${bboxString(bbox)});relation[bridge](${bboxString(bbox)}););out body center;`;
    const elements = await queryOverpass(query, signal);
    const bridges: BridgePoint[] = elements
      .map((e) => {
        const lat = e.lat ?? (e as { center?: { lat: number } }).center?.lat;
        const lon = e.lon ?? (e as { center?: { lon: number } }).center?.lon;
        if (typeof lat !== "number" || typeof lon !== "number") return null;
        return {
          id: `bridge:${e.id}`,
          lat,
          lon,
          kind: e.tags?.bridge ?? "yes",
        } satisfies BridgePoint;
      })
      .filter((b): b is BridgePoint => b !== null)
      .sort((a, b) => a.id.localeCompare(b.id));
    const payload: CachedBridges = { at: Date.now(), bridges };
    memCache.set(`b:${key}`, payload, BRIDGE_TTL_MS);
    await setCachedTrafficSignals(`bridges:${key}`, payload).catch(() => undefined);
    return bridges;
  } catch {
    const stale = (await getCachedTrafficSignals(`bridges:${key}`)) as CachedBridges | null;
    return stale?.bridges ?? [];
  }
}

/** Najbliższa sygnalizacja do punktu (do liczenia opóźnień sygnałowych na trasie). */
export function nearestSignal(
  signals: TrafficSignalIntersection[],
  lat: number,
  lon: number,
): TrafficSignalIntersection | null {
  let best: TrafficSignalIntersection | null = null;
  let bestD = Infinity;
  for (const s of signals) {
    const dLat = (s.lat - lat) * 111320;
    const dLon = (s.lon - lon) * 111320 * Math.cos((lat * Math.PI) / 180);
    const d = Math.hypot(dLat, dLon);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}
