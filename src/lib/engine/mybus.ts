// mybus — własny system monitorowania autobusów w Wałbrzychu.
// Apka rozmawia WYŁĄCZNIE z naszym API (Worker: /api/mybus/*); przeglądarka
// nie łączy się z żadnym zewnętrznym serwisem pozycji. Kolektor po stronie
// Workera zbiera zbiorkom → D1 → tu: parsowanie, świeżość, mapping do RawFix.
import { ENV } from "../../config/env";
import { fetchWithRetry } from "../core/fetchRetry";
import type { RawFix } from "./gtfsRt";

export interface MybusVehicle {
  id: string;
  line: string;
  direction: string;
  destination: string;
  brigade: string;
  lat: number;
  lon: number;
  bearing: number | null;
  delayMs: number | null;
  speedKmh: number | null;
  lastPositionMs: number;
  lastSeenMs: number;
  source: string;
}

export interface MybusSnapshot {
  status: "idle" | "loading" | "ok" | "error";
  vehicles: MybusVehicle[];
  updatedAt: number | null;
  error: string | null;
}

export const MYBUS_FRESH_MS = 5 * 60 * 1000;

export function mybusVehiclesUrl(base: string = ENV.historyApiUrl): string {
  return `${base.replace(/\/+$/, "")}/api/mybus/vehicles`;
}

/** Czysty parser payloadu API mybus — filtruje nieświeże i uszkodzone wiersze. */
export function parseMybusPayload(payload: unknown, now: number): MybusVehicle[] {
  if (!payload || typeof payload !== "object") return [];
  const arr = (payload as { vehicles?: unknown }).vehicles;
  if (!Array.isArray(arr)) return [];
  const out: MybusVehicle[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const id = String(r.id ?? "").trim();
    const lat = Number(r.lat);
    const lon = Number(r.lon);
    const lastPositionMs = Number(r.lastPositionMs);
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(lastPositionMs))
      continue;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180 || (lat === 0 && lon === 0)) continue;
    if (lastPositionMs < now - MYBUS_FRESH_MS || lastPositionMs > now + 30000) continue;
    const num = (v: unknown): number | null =>
      v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
    out.push({
      id,
      line: String(r.line ?? "").trim(),
      direction: String(r.direction ?? "").trim(),
      destination: String(r.destination ?? "").trim(),
      brigade: String(r.brigade ?? "").trim(),
      lat,
      lon,
      bearing: num(r.bearing),
      delayMs: num(r.delayMs),
      speedKmh: num(r.speedKmh),
      lastPositionMs,
      lastSeenMs: num(r.lastSeenMs) ?? lastPositionMs,
      source: String(r.source ?? "mybus"),
    });
  }
  return out;
}

export async function fetchMybusVehicles(): Promise<MybusVehicle[]> {
  const res = await fetchWithRetry(
    mybusVehiclesUrl(),
    { headers: { Accept: "application/json" } },
    { attempts: 2, timeoutMs: 5000 },
  );
  if (!res.ok) throw new Error(`Mybus HTTP ${res.status}`);
  return parseMybusPayload(await res.json(), Date.now());
}

export function mybusToRawFix(v: MybusVehicle): RawFix {
  return {
    vehicleId: v.id,
    routeName: v.line,
    brigade: v.brigade,
    lat: v.lat,
    lon: v.lon,
    timestamp: v.lastPositionMs,
    delayMs: v.delayMs,
    delayKnown: v.delayMs !== null,
    bearing: v.bearing,
    headsign: v.destination || null,
    upcomingStops: [],
    model: null,
    speedKmh: v.speedKmh,
    raw: v,
  };
}
