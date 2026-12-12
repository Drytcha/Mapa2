// Ostateczny fallback (poz. 3): dane DEMONSTRACYJNE z oficjalnej migawki przystanków,
// gdy ani serwer GPS, ani rozkład GTFS nie są dostępne (np. środowisko bez sieci).
// Autobusy kursują po łańcuchach przystanków wyciągniętych z lokalnego seeda —
// wyraźnie oznaczone (`demo: true`, `simulated: true`), UI informuje, że to nie prawdziwe kursy.
import type { BusStop, LiveBusVehicle, WalbrzychOperatorKey } from "../types";
import { operatorForLine } from "./dutyRoster";
import { routeColorFor } from "./fleetEnrich";
import seedStopsJson from "../../data/walbrzych-official-stops.json";

const SEGMENT_MS = 4 * 60_000; // 4 min na odcinek
const MAX_BUSES = 40;

function hashLine(line: string): number {
  let h = 0;
  for (let i = 0; i < line.length; i++) h = (h * 31 + line.charCodeAt(i)) >>> 0;
  return h;
}

/** Deterministyczny łańcuch: start od zachodniego przystanku, dalej najbliższy sąsiad. */
function nearestNeighborChain(stops: BusStop[]): BusStop[] {
  if (stops.length <= 2) return [...stops];
  const remaining = [...stops];
  remaining.sort((a, b) => a.lon - b.lon || a.lat - b.lat);
  const chain = [remaining.shift()!];
  while (remaining.length) {
    const last = chain[chain.length - 1];
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = (remaining[i].lat - last.lat) ** 2 + (remaining[i].lon - last.lon) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    chain.push(remaining.splice(best, 1)[0]);
  }
  return chain;
}

interface Chain {
  line: string;
  stops: BusStop[];
}

function buildChains(stops: BusStop[]): Chain[] {
  const byLine = new Map<string, BusStop[]>();
  for (const s of stops) {
    for (const line of s.lines ?? []) {
      const key = String(line).trim();
      if (!key) continue;
      const arr = byLine.get(key) ?? [];
      arr.push(s);
      byLine.set(key, arr);
    }
  }
  const chains: Chain[] = [];
  byLine.forEach((arr, line) => {
    if (arr.length >= 2) chains.push({ line, stops: nearestNeighborChain(arr) });
  });
  return chains.sort((a, b) => a.line.localeCompare(b.line, "pl"));
}

/** Jedna linia → 1–2 „autobusy" w ruchu (ping-pong wzdłuż łańcucha). */
export function buildDemoFleet(stops: BusStop[], now: number): LiveBusVehicle[] {
  const out: LiveBusVehicle[] = [];
  for (const chain of buildChains(stops)) {
    if (out.length >= MAX_BUSES) break;
    const segments = chain.stops.length - 1;
    const halfMs = segments * SEGMENT_MS;
    const cycleMs = halfMs * 2;
    const n = chain.stops.length >= 8 ? 2 : 1;
    for (let i = 0; i < n && out.length < MAX_BUSES; i++) {
      const offset = (hashLine(chain.line) * 997 + (i * cycleMs) / n) % cycleMs;
      const phase = (now + offset) % cycleMs;
      const t = phase <= halfMs ? phase / halfMs : (cycleMs - phase) / halfMs; // 0..1
      const pos = t * segments;
      const idx = Math.min(segments - 1, Math.floor(pos));
      const frac = pos - idx;
      const a = chain.stops[idx];
      const b = chain.stops[idx + 1];
      const operatorKey: WalbrzychOperatorKey = operatorForLine(chain.line, "");
      out.push({
        vehicleId: `D-${chain.line}-${i + 1}`,
        model: "Dane demonstracyjne",
        operatorKey,
        operatorName: operatorKey === "mzuk" ? "MZUK" : operatorKey === "ska" ? "ŚKA" : "Inny",
        operatorSource: "auto",
        routeName: chain.line,
        routeColor: routeColorFor(chain.line),
        brigade: "",
        rawBrigade: "",
        kursowka: "",
        tripId: null,
        lat: a.lat + (b.lat - a.lat) * frac,
        lon: a.lon + (b.lon - a.lon) * frac,
        bearing: null,
        delaySeconds: 0,
        delayKnown: false,
        delaySource: null,
        speedKmh: null,
        headsign: chain.stops[chain.stops.length - 1].name,
        timestamp: now,
        upcomingStops: [],
        simulated: true,
        demo: true,
      });
    }
  }
  return out;
}

/** Fallback z seeda (bez parametrów) — używany przez hook, gdy brak GTFS. */
export function buildDemoFleetFromSeed(now: number): LiveBusVehicle[] {
  const stops = (
    seedStopsJson as Array<{ id: number; name: string; lon: number; lat: number; lines: string[] }>
  ).map((s) => ({
    id: String(s.id),
    name: s.name,
    lat: s.lat,
    lon: s.lon,
    lines: s.lines,
    shelter: false,
    source: "snapshot" as const,
  }));
  return buildDemoFleet(stops, now);
}
