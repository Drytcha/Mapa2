import { liveStopDeviation } from "./liveStopDeviation";
import { distanceCoords } from "../core/spatial";
import { forecastNextStop, type ForecastGeometry } from "../routeForecast";
import type { LiveBusVehicle } from "../types";
import type { VehicleTripStop } from "./gtfsStore";

type Entry = {
  key: string;
  checked: number;
  geometry: ForecastGeometry | null;
  stops: VehicleTripStop[];
  sourceStart?: { lat: number; lon: number; atMs: number } | null;
  scheduledLayover?: { atMs: number; lat: number; lon: number } | null;
  fixMs?: number;
  prediction?: LiveBusVehicle["modelForecast"];
  attemptFixMs?: number;
  attemptDirection?: number | null;
};
const MAX_PENDING = 4;
const CACHE_MS = 60_000;
const RETRY_MS = 25_000;
const STORAGE_KEY = "mapa2-fleet-forecast-v1";
const STORAGE_LIMIT = 2_000_000;
type ForecastStorage = Pick<Storage, "getItem" | "setItem">;

function validGeometry(value: unknown): value is ForecastGeometry {
  if (!value || typeof value !== "object") return false;
  const g = value as ForecastGeometry;
  return (
    typeof g.tripId === "string" &&
    Number.isFinite(g.dayStartMs) &&
    typeof g.estimatedTrip === "boolean" &&
    Array.isArray(g.path) &&
    g.path.length >= 2 &&
    g.path.length <= 20_000 &&
    g.path.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) &&
    Array.isArray(g.stops) &&
    g.stops.length > 0 &&
    g.stops.length <= 500 &&
    g.stops.every(
      (s) => s && [s.sequence, s.lat, s.lon, s.arrivalMs, s.departureMs].every(Number.isFinite),
    )
  );
}

/** Do not reuse a match across a trip, service day, duty, or reported next stop change. */
function identity(bus: LiveBusVehicle): string {
  return JSON.stringify([
    bus.routeName,
    bus.rawBrigade ?? bus.brigade,
    bus.tripId,
    bus.tripServiceDate,
    bus.dutyCode,
    bus.dutyStatus,
    bus.headsign,
    bus.gpsDutyEstimate?.tripId,
    bus.gpsDutyEstimate?.dayStartMs,
    bus.upcomingStops[0]?.name,
    bus.upcomingStops[1]?.name,
    bus.upcomingStops[1]?.sequence,
    bus.upcomingStops[1]?.scheduledDeparture,
    bus.upcomingStops[0]?.sequence,
    bus.upcomingStops[0]?.scheduledDeparture,
  ]);
}

function movingDirection(bus: LiveBusVehicle): number | null {
  return typeof bus.speedKmh === "number" &&
    bus.speedKmh >= 8 &&
    bus.speedKmh <= 80 &&
    typeof bus.bearing === "number" &&
    Number.isFinite(bus.bearing)
    ? ((bus.bearing % 360) + 360) % 360
    : null;
}

/** Background geometry lookups are bounded and never block GPS or write history. */
export function createFleetForecastUpdater(
  lookup: (bus: LiveBusVehicle) => Promise<{
    forecastGeometry?: ForecastGeometry | null;
    stops: VehicleTripStop[];
    sourceStart?: { lat: number; lon: number; atMs: number } | null;
    scheduledLayover?: { atMs: number } | null;
  }>,
  onReady?: () => void,
  getStorage?: () => ForecastStorage | undefined,
) {
  const cache = new Map<string, Entry>();
  const pending = new Set<string>();
  let loaded = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const load = (now: number) => {
    if (loaded) return;
    loaded = true;
    try {
      const raw = getStorage?.()?.getItem(STORAGE_KEY);
      if (!raw || raw.length > STORAGE_LIMIT) return;
      const items: unknown = JSON.parse(raw);
      if (!Array.isArray(items) || items.length > 500) return;
      for (const item of items) {
        if (!Array.isArray(item) || typeof item[0] !== "string" || !item[1]) continue;
        const e = item[1] as Entry;
        if (
          typeof e.key !== "string" ||
          !Number.isFinite(e.checked) ||
          e.checked > now ||
          now - e.checked >= CACHE_MS ||
          !validGeometry(e.geometry) ||
          !Array.isArray(e.stops) ||
          e.stops.length > 500 ||
          !e.stops.every(
            (s) =>
              s &&
              Number.isFinite(s.sequence) &&
              typeof s.passed === "boolean" &&
              (s.progressUnknown === undefined || typeof s.progressUnknown === "boolean"),
          )
        )
          continue;
        cache.set(item[0], {
          key: e.key,
          checked: e.checked,
          geometry: e.geometry,
          stops: e.stops,
        });
      }
    } catch {
      /* Storage may be unavailable or corrupt. */
    }
  };
  const save = () => {
    if (!getStorage || saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      try {
        const now = Date.now();
        const items = [...cache]
          .filter(([, e]) => e.geometry && now - e.checked < CACHE_MS && e.checked <= now)
          .map(([id, e]) => [
            id,
            { key: e.key, checked: e.checked, geometry: e.geometry, stops: e.stops },
          ]);
        let raw = JSON.stringify(items);
        while (raw.length > STORAGE_LIMIT && items.length) {
          items.shift();
          raw = JSON.stringify(items);
        }
        getStorage()?.setItem(STORAGE_KEY, raw);
      } catch {
        /* Quota or privacy settings must not block the map. */
      }
    }, 500);
  };
  return (buses: readonly LiveBusVehicle[], now = Date.now()): LiveBusVehicle[] => {
    load(now);
    const results: LiveBusVehicle[] = [];
    for (const bus of buses) {
      const key = identity(bus);
      let entry = cache.get(bus.vehicleId);
      const fresh = bus.timestamp >= now - 90_000 && bus.timestamp <= now + 30_000;
      const direction = movingDirection(bus);
      const eligible =
        bus.delayKnown === false ||
        (Number.isFinite(bus.delaySeconds) && bus.delaySeconds < -60) ||
        bus.upcomingStops[0]?.sequence === 0;
      // A failed match without reliable direction should not hide a later moving fix.
      const changedDirection =
        entry &&
        !entry.geometry &&
        bus.timestamp > (entry.attemptFixMs ?? Infinity) &&
        direction !== null &&
        (entry.attemptDirection == null ||
          Math.abs(((direction - entry.attemptDirection + 540) % 360) - 180) >= 45);
      if (
        eligible &&
        fresh &&
        !pending.has(bus.vehicleId) &&
        pending.size < MAX_PENDING &&
        (!entry ||
          entry.key !== key ||
          changedDirection ||
          now - entry.checked >= (entry.geometry ? CACHE_MS : RETRY_MS))
      ) {
        pending.add(bus.vehicleId);
        // Record the attempt before starting to avoid repeated lookups on failures.
        entry = {
          key,
          checked: now,
          geometry: null,
          stops: [],
          attemptFixMs: bus.timestamp,
          attemptDirection: direction,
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
              sourceStart: trip.sourceStart ?? null,
              scheduledLayover: trip.scheduledLayover
                ? { atMs: trip.scheduledLayover.atMs, lat: bus.lat, lon: bus.lon }
                : null,
              attemptFixMs: bus.timestamp,
              attemptDirection: direction,
            });
            save();
          })
          .catch(() => {
            /* next retry; unknown remains unknown */
          })
          .finally(() => {
            pending.delete(bus.vehicleId);
            onReady?.();
          });
      }
      entry = cache.get(bus.vehicleId);
      let prediction: LiveBusVehicle["modelForecast"] = null;
      let departure: LiveBusVehicle["modelDeparture"] = null;
      let liveProximity: LiveBusVehicle["liveGpsProximity"] = null;
      if (eligible && fresh && entry?.key === key && now - entry.checked < CACHE_MS) {
        const firstGeometry = entry.geometry?.stops[0];
        const first =
          entry.sourceStart ??
          (firstGeometry
            ? { lat: firstGeometry.lat, lon: firstGeometry.lon, atMs: firstGeometry.departureMs }
            : null);
        const layover = entry.scheduledLayover;
        if (
          layover &&
          Number.isFinite(layover.atMs) &&
          layover.atMs > now &&
          layover.atMs <= now + 120 * 60_000 &&
          (bus.speedKmh == null || (Number.isFinite(bus.speedKmh) && bus.speedKmh <= 5)) &&
          distanceCoords(bus.lat, bus.lon, layover.lat, layover.lon) <= 50
        ) {
          departure = {
            atMs: layover.atMs,
            gpsMs: bus.timestamp,
            remainingMinutes: Math.ceil((layover.atMs - now) / 60_000),
          };
        }
        // Near the first stop before the matched trip starts: show its scheduled
        // departure, not an apparent large early-running delay. Proximity alone
        // does not prove the bus is stopped or that it will actually depart.
        if (
          !departure &&
          first &&
          first.atMs > now &&
          first.atMs <= now + 30 * 60_000 &&
          (bus.speedKmh == null || (Number.isFinite(bus.speedKmh) && bus.speedKmh <= 5)) &&
          distanceCoords(bus.lat, bus.lon, first.lat, first.lon) <= 80
        ) {
          departure = {
            atMs: first.atMs,
            gpsMs: bus.timestamp,
            remainingMinutes: Math.ceil((first.atMs - now) / 60_000),
          };
          entry.fixMs = undefined;
          entry.prediction = null;
        }
        if (!departure && entry.geometry && bus.delayKnown === false)
          liveProximity = liveStopDeviation(bus, entry.geometry, now);
        if (
          !departure &&
          entry.geometry &&
          bus.delayKnown === false &&
          entry.fixMs !== bus.timestamp
        ) {
          const forecast = forecastNextStop(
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
        prediction = departure || bus.delayKnown !== false ? null : (entry.prediction ?? null);
      }
      results.push(
        prediction ||
          departure ||
          liveProximity ||
          bus.modelForecast ||
          bus.modelDeparture ||
          bus.liveGpsProximity
          ? {
              ...bus,
              modelForecast: prediction,
              modelDeparture: departure,
              liveGpsProximity: liveProximity,
            }
          : bus,
      );
    }
    if (cache.size > 500) {
      const active = new Set(buses.map((bus) => bus.vehicleId));
      for (const id of cache.keys()) if (!active.has(id)) cache.delete(id);
    }
    return results;
  };
}

const update = createFleetForecastUpdater(
  async (bus) => {
    const { getVehicleTripStops, getTerminalDeparture, getScheduledLayovers } =
      await import("./gtfsStore");

    const sourceStart =
      bus.upcomingStops[0]?.sequence === 0
        ? (await import("./officialStops"))
            .loadOfficialStopsAsync()
            .then(async (stops) => (await import("./sourceDeparture")).sourceFirstStop(bus, stops))
        : Promise.resolve(null);
    const layover =
      bus.dutyStatus === "confirmed" && bus.dutyCode
        ? Promise.all([getTerminalDeparture(bus), getScheduledLayovers([bus])])
            .then(([matched, planned]) => matched ?? planned.get(bus.vehicleId) ?? null)
            .catch(() => null)
        : Promise.resolve(null);
    const [trip, start, scheduledLayover] = await Promise.all([
      getVehicleTripStops(bus),
      sourceStart,
      layover,
    ]);
    return { ...trip, sourceStart: start, scheduledLayover };
  },
  () => {
    forecastReady?.();
  },
  () => (typeof window === "undefined" ? undefined : window.localStorage),
);

let forecastReady: (() => void) | undefined;

export function onFleetForecastReady(callback: () => void): void {
  forecastReady = callback;
}

export function updateFleetForecasts(
  buses: readonly LiveBusVehicle[],
  now = Date.now(),
): LiveBusVehicle[] {
  return typeof window === "undefined" ? [...buses] : update(buses, now);
}
