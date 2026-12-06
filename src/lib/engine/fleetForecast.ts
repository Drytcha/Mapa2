import { forecastRoute, type ForecastGeometry } from "../routeForecast";
import type { LiveBusVehicle } from "../types";
import type { VehicleTripStop } from "./gtfsStore";

type Entry = {
  key: string;
  checked: number;
  geometry: ForecastGeometry | null;
  stops: VehicleTripStop[];
  fixMs?: number;
  prediction?: LiveBusVehicle["modelForecast"];
};
const MAX_PENDING = 4;
const CACHE_MS = 60_000;
const RETRY_MS = 25_000;

/** Do not reuse a match across a trip, service day, duty, or reported next stop change. */
function identity(bus: LiveBusVehicle): string {
  return JSON.stringify([
    bus.routeName,
    bus.rawBrigade ?? bus.brigade,
    bus.tripId,
    bus.tripServiceDate,
    bus.dutyCode,
    bus.dutyStatus,
    bus.gpsDutyEstimate?.tripId,
    bus.gpsDutyEstimate?.dayStartMs,
    bus.upcomingStops[0]?.sequence,
    bus.upcomingStops[0]?.scheduledDeparture,
  ]);
}

/** Background geometry lookups are bounded and never block GPS or write history. */
export function createFleetForecastUpdater(
  lookup: (
    bus: LiveBusVehicle,
  ) => Promise<{ forecastGeometry?: ForecastGeometry | null; stops: VehicleTripStop[] }>,
) {
  const cache = new Map<string, Entry>();
  const pending = new Set<string>();
  return (buses: readonly LiveBusVehicle[], now = Date.now()): LiveBusVehicle[] => {
    const results: LiveBusVehicle[] = [];
    for (const bus of buses) {
      const key = identity(bus);
      let entry = cache.get(bus.vehicleId);
      const fresh = bus.timestamp >= now - 90_000 && bus.timestamp <= now + 30_000;
      if (
        bus.delayKnown === false &&
        fresh &&
        !pending.has(bus.vehicleId) &&
        pending.size < MAX_PENDING &&
        (!entry ||
          entry.key !== key ||
          now - entry.checked >= (entry.geometry ? CACHE_MS : RETRY_MS))
      ) {
        pending.add(bus.vehicleId);
        // Record the attempt before starting to avoid repeated lookups on failures.
        entry = {
          key,
          checked: now,
          geometry: entry?.key === key ? entry.geometry : null,
          stops: entry?.key === key ? entry.stops : [],
        };
        cache.set(bus.vehicleId, entry);
        void lookup(bus)
          .then((trip) => {
            if (cache.get(bus.vehicleId)?.key !== key) return;
            cache.set(bus.vehicleId, {
              key,
              checked: Date.now(),
              geometry: trip.forecastGeometry ?? null,
              stops: trip.stops,
            });
          })
          .catch(() => {
            /* next retry; unknown remains unknown */
          })
          .finally(() => {
            pending.delete(bus.vehicleId);
          });
      }
      entry = cache.get(bus.vehicleId);
      let prediction: LiveBusVehicle["modelForecast"] = null;
      if (
        bus.delayKnown === false &&
        fresh &&
        entry?.key === key &&
        entry.geometry &&
        now - entry.checked < CACHE_MS
      ) {
        if (entry.fixMs !== bus.timestamp) {
          const forecast = forecastRoute(
            entry.geometry,
            {
              lat: bus.lat,
              lon: bus.lon,
              timestamp: bus.timestamp,
              speedKmh: bus.speedKmh,
              bearing: bus.bearing,
            },
            now,
          );
          const next = forecast?.stops[0];
          const expected = entry.stops.find((stop) => !stop.passed && !stop.progressUnknown);
          const scheduled = entry.geometry.stops.find((stop) => stop.sequence === next?.sequence);
          entry.prediction =
            next && scheduled && (!expected || expected.sequence === next.sequence)
              ? {
                  delaySeconds: Math.round(
                    (next.predictedDeparture - scheduled.departureMs) / 1000,
                  ),
                  gpsMs: bus.timestamp,
                  stopSequence: next.sequence,
                  estimatedTrip: entry.geometry.estimatedTrip,
                }
              : null;
          entry.fixMs = bus.timestamp;
        }
        prediction = entry.prediction ?? null;
      }
      results.push(prediction ? { ...bus, modelForecast: prediction } : bus);
    }
    if (cache.size > 500) {
      const active = new Set(buses.map((bus) => bus.vehicleId));
      for (const id of cache.keys()) if (!active.has(id)) cache.delete(id);
    }
    return results;
  };
}

const update = createFleetForecastUpdater(async (bus) => {
  const { getVehicleTripStops } = await import("./gtfsStore");
  return getVehicleTripStops(bus);
});

export function updateFleetForecasts(
  buses: readonly LiveBusVehicle[],
  now = Date.now(),
): LiveBusVehicle[] {
  return typeof window === "undefined" ? [...buses] : update(buses, now);
}
