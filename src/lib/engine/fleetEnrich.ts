// Etap ③ WZBOGACENIE: operator, model, kolor, opóźnienie, prędkość. Bez sieci, bez brygady.
import type { LiveBusVehicle, WalbrzychOperatorKey } from "../types";
import { distanceCoords } from "../core/geo";

export const WALBRZYCH_ROUTE_COLORS: Record<string, string> = {
  "1": "#c0392b",
  "2": "#0d4f3b",
  "3": "#2471a3",
  "4": "#7d3c98",
  "5": "#b7950b",
  "6": "#117a65",
  "7": "#935116",
  "8": "#1a5276",
  "9": "#6c3483",
  "10": "#196f3d",
  "11": "#922b21",
  "12": "#154360",
  "13": "#7e5109",
  "14": "#4a235a",
  "15": "#0e6655",
  "16": "#784212",
  "17": "#1b4f72",
  "18": "#641e16",
  "19": "#145a32",
  "20": "#512e5f",
  "30": "#5d6d7e",
  S1: "#2e86c1",
  S2: "#2e86c1",
  S3: "#2e86c1",
  S4: "#2e86c1",
};
export function routeColorFor(line: string): string {
  return WALBRZYCH_ROUTE_COLORS[line] || "#0d4f3b";
}

export function resolveOperator(
  vehicleId: string,
  manual: Record<string, WalbrzychOperatorKey>,
): { key: WalbrzychOperatorKey; name: string; source: "auto" | "manual" } {
  if (manual[vehicleId]) {
    const k = manual[vehicleId];
    return { key: k, name: k === "mzuk" ? "MZUK" : k === "ska" ? "ŚKA" : "Inny", source: "manual" };
  }
  const n = Number(vehicleId);
  if (Number.isFinite(n)) {
    if ((n >= 1 && n <= 20) || (n >= 201 && n <= 204))
      return { key: "mzuk", name: "MZUK", source: "auto" };
    if (n >= 300 && n <= 599) return { key: "ska", name: "ŚKA", source: "auto" };
  }
  return { key: "other", name: "Inny", source: "auto" };
}

export function inferVehicleModel(vehicleId: string, feedModel: string | null): string | null {
  if (feedModel && feedModel.trim()) return feedModel.trim();
  const n = Number(vehicleId);
  if (!Number.isFinite(n)) return null;
  if (n >= 1 && n <= 20) return "Autobus MZUK (wodorowy)";
  if (n >= 201 && n <= 204) return "Autobus MZUK";
  if (n >= 300 && n <= 399) return "Autobus ŚKA";
  if (n >= 400 && n <= 499) return "Autobus ŚKA";
  if (n >= 500 && n <= 599) return "Autobus ŚKA";
  return null;
}

/** delay:0 bez headsign/upcomingStops NIE jest pomiarem (linia 30). */
export function hasUsableDelay(pos: {
  delay?: unknown;
  headsign?: unknown;
  upcomingStops?: unknown;
}): boolean {
  if (typeof pos.delay !== "number" || !Number.isFinite(pos.delay)) return false;
  const hasHead = typeof pos.headsign === "string" && pos.headsign.trim().length > 0;
  const hasStops = Array.isArray(pos.upcomingStops) && pos.upcomingStops.length > 0;
  return hasHead || hasStops;
}

interface SpeedFix {
  lat: number;
  lon: number;
  ts: number;
  speed: number | null;
}
const speedHistory = new Map<string, SpeedFix>();
export function trackSpeed(vehicleId: string, lat: number, lon: number, ts: number): number | null {
  const prev = speedHistory.get(vehicleId);
  pruneSpeedHistory(ts);
  if (!prev) {
    speedHistory.set(vehicleId, { lat, lon, ts, speed: null });
    return null;
  }
  const dt = (ts - prev.ts) / 1000;
  if (dt > 180) {
    speedHistory.set(vehicleId, { lat, lon, ts, speed: null });
    return null;
  }
  if (dt < 4) return prev.speed;
  const d = distanceCoords(prev.lat, prev.lon, lat, lon);
  if (d < 6) {
    speedHistory.set(vehicleId, { lat, lon, ts, speed: 0 });
    return 0;
  }
  const instant = Math.min((d / dt) * 3.6, 90);
  const smoothed = prev.speed === null ? instant : 0.35 * prev.speed + 0.65 * instant;
  speedHistory.set(vehicleId, { lat, lon, ts, speed: smoothed });
  return smoothed;
}
function pruneSpeedHistory(now: number): void {
  for (const [k, v] of speedHistory) if (now - v.ts > 10 * 60 * 1000) speedHistory.delete(k);
}
export function resetSpeedHistory(): void {
  speedHistory.clear();
}

export function normalizeRouteColor(raw: unknown): string {
  if (typeof raw !== "string") return "#0d4f3b";
  const s = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s}`;
  return "#0d4f3b";
}

export type EnrichInput = Omit<
  LiveBusVehicle,
  "operatorKey" | "operatorName" | "operatorSource" | "model" | "routeColor" | "speedKmh"
> &
  Partial<
    Pick<
      LiveBusVehicle,
      "operatorKey" | "operatorName" | "operatorSource" | "model" | "routeColor" | "speedKmh"
    >
  >;

export function enrichVehicle(
  base: EnrichInput,
  manualOperators: Record<string, WalbrzychOperatorKey>,
  feedModel: string | null,
): LiveBusVehicle {
  const op = resolveOperator(base.vehicleId, manualOperators);
  const speed =
    trackSpeed(base.vehicleId, base.lat, base.lon, base.timestamp) ?? base.speedKmh ?? null;
  return {
    ...base,
    operatorKey: op.key,
    operatorName: op.name,
    operatorSource: op.source,
    model: inferVehicleModel(base.vehicleId, feedModel),
    routeColor: routeColorFor(base.routeName) || normalizeRouteColor(base.routeColor),
    speedKmh: speed,
  };
}
