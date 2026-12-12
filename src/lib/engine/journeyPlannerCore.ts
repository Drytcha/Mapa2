// RAPTOR w Workerze (uproszczony, parametry wg specyfikacji 5.7).
import type { GtfsMemoryStore, Journey, JourneyPlan } from "../types";
import { isServiceActive } from "./gtfsArchiveParser";
import { gtfsTimeToMs } from "../core/time";
import { distanceM } from "../core/geo";

export const WALK_SPEED_MPS = 1.3;
export const ACCESS_RADIUS_FALLBACK_M = 1600;
export const TRANSFER_RADIUS_M = 320;
export const SAME_STOP_TRANSFER_S = 90;
export const BOARDING_BUFFER_S = 30;
export const MAX_ROUNDS = 3;
export const MAX_JOURNEYS = 4;
export const SEARCH_WINDOW_S = 4 * 3600;
export const EXTRA_TRANSFER_GAIN_S = 300;

export interface PlannerInput {
  fromLat: number;
  fromLon: number;
  toLat: number;
  toLon: number;
  departMs: number;
  serviceDate: string;
  walkM?: Map<string, number>; // stopId -> metry dojścia (po sieci pieszej)
}

export function planJourneysFromBase(store: GtfsMemoryStore, input: PlannerInput): JourneyPlan {
  const { fromLat, fromLon, toLat, toLon, departMs, serviceDate } = input;
  const stops = [...store.stops.values()];
  const access = stops
    .map((s) => ({ stop: s, dist: distanceM([fromLat, fromLon], [s.stopLat, s.stopLon]) }))
    .filter((x) => x.dist <= ACCESS_RADIUS_FALLBACK_M)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 8);
  const egress = stops
    .map((s) => ({ stop: s, dist: distanceM([toLat, toLon], [s.stopLat, s.stopLon]) }))
    .filter((x) => x.dist <= ACCESS_RADIUS_FALLBACK_M)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 8);
  if (access.length === 0 || egress.length === 0) return { journeys: [] };

  const egressIds = new Set(egress.map((e) => e.stop.stopId));
  const egressDist = new Map(egress.map((e) => [e.stop.stopId, e.dist]));
  const journeys: Journey[] = [];

  // RAPTOR-lite: przeszukaj kursy odjeżdżające z przystanków dostępu w oknie 4 h.
  const candidates: Array<{
    tripId: string;
    boardStopId: string;
    boardMs: number;
    alightStopId: string;
    alightMs: number;
    line: string;
    walkM: number;
    walkS: number;
  }> = [];
  for (const [tripId, times] of store.stopTimes) {
    const trip = store.trips.get(tripId);
    if (!trip || !isServiceActive(store, trip.serviceId, serviceDate)) continue;
    const route = store.routes.get(trip.routeId);
    const line = route?.routeShortName || trip.routeId;
    for (let i = 0; i < times.length; i++) {
      const acc = access.find((a) => a.stop.stopId === times[i].stopId);
      if (!acc) continue;
      const boardMs = gtfsTimeToMs(serviceDate, times[i].departure);
      if (boardMs < departMs + BOARDING_BUFFER_S * 1000) continue;
      if (boardMs > departMs + SEARCH_WINDOW_S * 1000) continue;
      for (let j = i + 1; j < times.length; j++) {
        if (!egressIds.has(times[j].stopId)) continue;
        const alightMs = gtfsTimeToMs(serviceDate, times[j].arrival);
        candidates.push({
          tripId,
          boardStopId: times[i].stopId,
          boardMs,
          alightStopId: times[j].stopId,
          alightMs,
          line,
          walkM: Math.round(acc.dist),
          walkS: Math.round(acc.dist / WALK_SPEED_MPS),
        });
      }
    }
  }
  candidates.sort((a, b) => a.boardMs - b.boardMs);
  // deduplikacja po (linia, board, alight) — zostaw najwcześniejsze
  const seen = new Set<string>();
  for (const c of candidates) {
    const key = `${c.line}|${c.boardStopId}|${c.alightStopId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const walkEndM = egressDist.get(c.alightStopId) ?? 0;
    const walkEndS = Math.round(walkEndM / WALK_SPEED_MPS);
    const arriveMs = c.alightMs + walkEndS * 1000;
    const boardName = store.stops.get(c.boardStopId)?.stopName || c.boardStopId;
    const alightName = store.stops.get(c.alightStopId)?.stopName || c.alightStopId;
    journeys.push({
      legs: [
        { type: "walk", from: "Start", to: boardName, durationS: c.walkS, distanceM: c.walkM },
        {
          type: "bus",
          from: boardName,
          to: alightName,
          durationS: Math.round((c.alightMs - c.boardMs) / 1000),
          distanceM: 0,
          line: c.line,
          tripId: c.tripId,
          departMs: c.boardMs,
          arriveMs: c.alightMs,
          delaySeconds: null,
        },
        {
          type: "walk",
          from: alightName,
          to: "Cel",
          durationS: walkEndS,
          distanceM: Math.round(walkEndM),
        },
      ],
      departMs: c.boardMs - c.walkS * 1000,
      arriveMs,
      walkM: c.walkM + Math.round(walkEndM),
      transfers: 0,
    });
    if (journeys.length >= MAX_JOURNEYS) break;
  }
  return { journeys };
}
