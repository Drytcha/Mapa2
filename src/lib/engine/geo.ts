// OSRM routing pojazdów + pieszy, Nominatim (kolejka 1 req/s), Overpass.
import { ENV } from "../../config/env";
import { fetchWithRetry } from "../core/fetchRetry";
import type { RouteData, RouteStep } from "../types";
import { LruTtlCache } from "../core/runtimeHub";
import { idbGetKv, idbSetKv } from "../core/storage";

const geoCache = new LruTtlCache<string, unknown>(300);
let lastGeoAt = 0;
async function withGeocodingSlot<T>(fn: () => Promise<T>): Promise<T> {
  const wait = Math.max(0, 1000 - (Date.now() - lastGeoAt));
  if (wait) await new Promise((r) => setTimeout(r, wait));
  lastGeoAt = Date.now();
  return fn();
}

export async function geocode(
  query: string,
): Promise<Array<{ label: string; lat: number; lon: number }>> {
  const key = `geo:${query.toLowerCase()}`;
  const cached = geoCache.get(key) as
    | Array<{ label: string; lat: number; lon: number }>
    | undefined;
  if (cached) return cached;
  const idb = await idbGetKv<{
    at: number;
    data: Array<{ label: string; lat: number; lon: number }>;
  }>(key);
  if (idb && Date.now() - idb.at < 7 * 24 * 3600 * 1000) {
    geoCache.set(key, idb.data, 7 * 24 * 3600 * 1000);
    return idb.data;
  }
  const url = `${ENV.nominatimUrl}/search?format=jsonv2&q=${encodeURIComponent(query + ", Wałbrzych")}&limit=8&addressdetails=1&accept-language=pl`;
  const res = await withGeocodingSlot(() =>
    fetchWithRetry(url, {}, { attempts: 2, timeoutMs: 8000 }),
  );
  const json = (await res.json()) as Array<{ display_name: string; lat: string; lon: string }>;
  const out = json.map((j) => ({ label: j.display_name, lat: Number(j.lat), lon: Number(j.lon) }));
  geoCache.set(key, out, 7 * 24 * 3600 * 1000);
  await idbSetKv(key, { at: Date.now(), data: out });
  return out;
}

export async function reverseGeocode(lat: number, lon: number): Promise<string> {
  const url = `${ENV.nominatimUrl}/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=pl`;
  const res = await withGeocodingSlot(() =>
    fetchWithRetry(url, {}, { attempts: 2, timeoutMs: 8000 }),
  );
  const json = (await res.json()) as { display_name?: string };
  return json.display_name || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

export async function routeOsrm(
  points: Array<[number, number]>,
  profile = "driving",
): Promise<RouteData> {
  if (points.length < 2)
    return { coords: points, distance: 0, duration: 0, steps: [], engine: "demo", labels: [] };
  const coordsParam = points.map(([lat, lon]) => `${lon},${lat}`).join(";");
  const url = `${ENV.osrmUrl}/route/v1/${profile}/${coordsParam}?overview=full&geometries=geojson&steps=true&alternatives=false`;
  try {
    const res = await fetchWithRetry(url, {}, { attempts: 2, timeoutMs: 10000 });
    const json = (await res.json()) as {
      code: string;
      routes?: Array<{
        distance: number;
        duration: number;
        geometry: { coordinates: Array<[number, number]> };
        legs: Array<{
          steps: Array<{
            maneuver: { type: string; modifier?: string };
            name: string;
            distance: number;
            duration: number;
          }>;
        }>;
      }>;
    };
    if (json.code !== "Ok" || !json.routes?.[0]) throw new Error("Brak trasy OSRM");
    const r = json.routes[0];
    const steps: RouteStep[] = [];
    r.legs.forEach((leg, legIdx) => {
      leg.steps.forEach((s) => {
        steps.push({
          instruction: polishInstruction(s.maneuver.type, s.maneuver.modifier, s.name),
          distance: s.distance,
          duration: s.duration,
          maneuver: s.maneuver.type,
          modifier: s.maneuver.modifier,
          leg: legIdx,
        });
      });
    });
    return {
      coords: r.geometry.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]),
      distance: r.distance,
      duration: r.duration,
      steps,
      engine: "osrm",
      labels: [],
    };
  } catch {
    // Fallback demo: łagodna łamana z szacunkiem czasu
    const distance = points.reduce(
      (acc, p, i) =>
        i === 0 ? 0 : acc + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) * 111000,
      0,
    );
    return {
      coords: points,
      distance,
      duration: distance / 8,
      steps: [],
      engine: "demo",
      labels: [],
      warnings: ["Schemat / demonstracja — brak połączenia z OSRM."],
    };
  }
}

export async function routeWalking(points: Array<[number, number]>): Promise<RouteData> {
  if (points.length < 2)
    return { coords: points, distance: 0, duration: 0, steps: [], engine: "demo", labels: [] };
  const coordsParam = points.map(([lat, lon]) => `${lon},${lat}`).join(";");
  const url = `${ENV.walkingOsrmUrl}/route/v1/foot/${coordsParam}?overview=full&geometries=geojson&steps=true`;
  try {
    const res = await fetchWithRetry(url, {}, { attempts: 2, timeoutMs: 10000 });
    const json = (await res.json()) as {
      code: string;
      routes?: Array<{
        distance: number;
        duration: number;
        geometry: { coordinates: Array<[number, number]> };
      }>;
    };
    if (json.code !== "Ok" || !json.routes?.[0]) throw new Error("Brak trasy pieszej");
    const r = json.routes[0];
    return {
      coords: r.geometry.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]),
      distance: r.distance,
      duration: r.duration,
      steps: [],
      engine: "osrm",
      labels: [],
    };
  } catch {
    const distance = points.reduce(
      (acc, p, i) =>
        i === 0 ? 0 : acc + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) * 111000,
      0,
    );
    return {
      coords: points,
      distance,
      duration: distance / 1.3,
      steps: [],
      engine: "demo",
      labels: [],
      warnings: ["Schemat / demonstracja — dojście w linii prostej."],
    };
  }
}

export function polishInstruction(
  type: string,
  modifier: string | undefined,
  name: string,
): string {
  const street = name ? ` w ${name}` : "";
  switch (type) {
    case "depart":
      return `Start${street}`;
    case "arrive":
      return "Dotarłeś do celu";
    case "turn":
      if (modifier === "left") return `Skręć w lewo${street}`;
      if (modifier === "right") return `Skręć w prawo${street}`;
      if (modifier === "straight") return `Jedź prosto${street}`;
      return `Zmień kierunek${street}`;
    case "continue":
      return `Kontynuuj${street}`;
    case "merge":
      return `Włącz się do ruchu${street}`;
    case "fork":
      return `Na rozjeździe${street}`;
    case "roundabout":
      return `Na rondzie${street}`;
    default:
      return `Jedź${street}`;
  }
}

function p2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "—";
  if (meters < 1000) return `${Math.round(meters)} m`;
  const value = meters / 1000;
  return `${value.toLocaleString("pl-PL", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  })} km`;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${p2(Math.floor(total / 3600))}h ${p2(Math.floor((total % 3600) / 60))}m ${p2(total % 60)}s`;
}

export function estimateToll(distanceKm: number, weightT: number): number {
  const rate = weightT <= 12 ? 0.26 : weightT <= 18 ? 0.48 : 0.72;
  return Math.round(distanceKm * rate * 100) / 100;
}
