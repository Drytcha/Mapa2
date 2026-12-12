// Tryb offline: autobusy wyliczone z lokalnego rozkładu jazdy (IndexedDB/GTFS),
// gdy serwer GPS jest nieosiągalny. Pozycje są SYMULOWANE (interpolacja między
// przystankami wg rozkładu) — oznaczone `simulated: true`, UI informuje użytkownika.
import type { GtfsMemoryStore, LiveBusVehicle, WalbrzychOperatorKey } from "../types";
import { gtfsTimeToMs, serviceDateId } from "../core/time";
import { isServiceActive } from "./gtfsArchiveParser";
import { isTechnicalLine } from "./dutyResolver";
import { operatorForLine } from "./dutyRoster";
import { routeColorFor } from "./fleetEnrich";

const MAX_BUSES = 60;
/** Przebudowa co najwyżej raz na minutę na daną datę usługi (poll co 4 s). */
const REBUILD_INTERVAL_MS = 60_000;

let cache: { key: string; fleet: LiveBusVehicle[] } | null = null;

function operatorNameFor(key: WalbrzychOperatorKey): string {
  return key === "mzuk" ? "MZUK" : key === "ska" ? "ŚKA" : "Inny";
}

/** Jeden kurs (trip) aktywny w `now` → pojazd na interpolowanej pozycji między przystankami. */
export function buildScheduleFleet(store: GtfsMemoryStore, now: number): LiveBusVehicle[] {
  const serviceDate = serviceDateId(now);
  const out: LiveBusVehicle[] = [];
  for (const [tripId, rawTimes] of store.stopTimes) {
    if (out.length >= MAX_BUSES) break;
    const times = [...rawTimes].sort((a, b) => a.stopSequence - b.stopSequence);
    if (times.length < 2) continue;
    const trip = store.trips.get(tripId);
    if (!trip) continue;
    if (!isServiceActive(store, trip.serviceId, serviceDate)) continue;
    const route = store.routes.get(trip.routeId);
    const line = route?.routeShortName || trip.routeId;
    if (isTechnicalLine(line)) continue;
    const firstDep = gtfsTimeToMs(serviceDate, times[0].departure);
    const lastArr = gtfsTimeToMs(serviceDate, times[times.length - 1].arrival);
    if (now < firstDep || now > lastArr) continue;

    let lat = 0;
    let lon = 0;
    let bearing: number | null = null;
    let placed = false;
    for (let i = 0; i < times.length - 1; i++) {
      const a = times[i];
      const b = times[i + 1];
      const aMs = gtfsTimeToMs(serviceDate, a.departure);
      const bMs = gtfsTimeToMs(serviceDate, b.arrival);
      if (now < aMs || now > bMs) continue;
      const sa = store.stops.get(a.stopId);
      const sb = store.stops.get(b.stopId);
      if (!sa || !sb) break;
      const frac = bMs > aMs ? (now - aMs) / (bMs - aMs) : 0;
      lat = sa.stopLat + (sb.stopLat - sa.stopLat) * frac;
      lon = sa.stopLon + (sb.stopLon - sa.stopLon) * frac;
      const dLat = sb.stopLat - sa.stopLat;
      const dLon = (sb.stopLon - sa.stopLon) * Math.cos((lat * Math.PI) / 180);
      bearing = (Math.atan2(dLon, dLat) * 180) / Math.PI;
      placed = true;
      break;
    }
    if (!placed) continue; // przerwa między kursami (postój) — nie pokazujemy

    const operatorKey = operatorForLine(line, trip.serviceId);
    out.push({
      vehicleId: `R-${tripId}`,
      model: null,
      operatorKey,
      operatorName: operatorNameFor(operatorKey),
      operatorSource: "auto",
      routeName: line,
      routeColor: routeColorFor(line),
      brigade: trip.blockId || "",
      rawBrigade: trip.blockId || "",
      kursowka: "",
      tripId,
      lat,
      lon,
      bearing,
      delaySeconds: 0,
      delayKnown: false,
      delaySource: null,
      speedKmh: null,
      headsign: trip.headsign || null,
      timestamp: now,
      upcomingStops: [],
      simulated: true,
    });
  }
  return out;
}

/** Wariant z cache (minutowy) — bezpieczny do pollingu. */
export function buildScheduleFleetCached(store: GtfsMemoryStore, now: number): LiveBusVehicle[] {
  const serviceDate = serviceDateId(now);
  const bucket = Math.floor(now / REBUILD_INTERVAL_MS);
  const key = `${serviceDate}:${bucket}`;
  if (cache && cache.key === key) return cache.fleet;
  const fleet = buildScheduleFleet(store, now);
  cache = { key, fleet };
  return fleet;
}
