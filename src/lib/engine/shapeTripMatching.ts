import { formatWarsawDateId, shiftWarsawDayStart, warsawDayStartMs } from "../core/time";
import { parseDutyPair } from "../core/text";
import { forecastNextStop } from "../routeForecast";
import type { LiveBusVehicle } from "../types";
import type { ParsedArchiveBase, RawTripDetail } from "./gtfsArchiveParser";

const indexes = new WeakMap<ParsedArchiveBase, Map<string, RawTripDetail[]>>();
/**
 * Hypothesis only: unique active same-line/suffix course with a plausible GPS
 * projection. It does not verify or publish the full duty code. Reject collisions.
 */
export function inferTripFromShape(
  base: ParsedArchiveBase,
  bus: LiveBusVehicle,
  now = Date.now(),
): { tripId: string; dayStartMs: number } | null {
  // A verified full duty is stronger than the optional raw vehicle suffix.
  // The feed may omit the suffix or encode the full code instead of a number.
  const confirmedDuty = bus.dutyStatus === "confirmed" ? parseDutyPair(bus.dutyCode ?? "") : null;
  const suffix = confirmedDuty?.suffix ?? String(bus.rawBrigade ?? bus.brigade ?? "").trim();
  if (
    bus.tripId ||
    bus.upcomingStops.length ||
    !/^\d{1,3}$/.test(suffix) ||
    !bus.routeName ||
    !Number.isFinite(bus.timestamp) ||
    bus.timestamp < now - 90_000 ||
    bus.timestamp > now + 30_000 ||
    !base.shapesById.size
  )
    return null;
  const key = `${bus.routeName.trim().toUpperCase()}|${suffix.padStart(2, "0")}`;
  let index = indexes.get(base);
  if (!index) {
    index = new Map();
    for (const trip of base.rawTrips) {
      const duty = parseDutyPair(trip.kursowkaCode);
      if (!duty || trip.technicalCode || !trip.shapeId) continue;
      const k = `${trip.routeShort.trim().toUpperCase()}|${duty.suffix}`;
      const list = index.get(k) ?? [];
      list.push(trip);
      index.set(k, list);
    }
    indexes.set(base, index);
  }
  const candidates = index.get(key) ?? [];
  const refDayStartMs = warsawDayStartMs(bus.timestamp);
  let found: { tripId: string; dayStartMs: number } | null = null;
  for (const start of [refDayStartMs, shiftWarsawDayStart(refDayStartMs, -1)]) {
    const active = base.serviceIdsByDate.get(Number(formatWarsawDateId(start)));
    if (!active?.size) continue;
    for (const trip of candidates) {
      if (
        !active.has(trip.serviceId) ||
        bus.timestamp < start + trip.startMinutes * 60_000 - 30 * 60_000 ||
        bus.timestamp > start + trip.endMinutes * 60_000 + 30 * 60_000
      )
        continue;
      if (bus.dutyStatus === "confirmed" && bus.dutyCode) {
        const observed = confirmedDuty;
        const candidate = parseDutyPair(trip.kursowkaCode);
        if (
          !observed ||
          !candidate ||
          observed.line !== candidate.line ||
          observed.suffix !== candidate.suffix
        )
          continue;
      }
      const path = base.shapesById.get(trip.shapeId!);
      const times = base.rawStopTimesByTrip.get(trip.rawTripId);
      if (!path || !times || times.length < 2) continue;
      const coords = times.map((s) => base.stopsById.get(s.stopId));
      if (!coords.every(Boolean)) continue;
      const result = forecastNextStop(
        {
          tripId: trip.rawTripId,
          dayStartMs: start,
          estimatedTrip: true,
          path,
          stops: times.map((s, i) => ({
            sequence: s.stopSequence,
            lat: coords[i]!.lat,
            lon: coords[i]!.lon,
            arrivalMs: start + s.arrivalMinutes * 60_000,
            departureMs: start + s.departureMinutes * 60_000,
          })),
        },
        {
          lat: bus.lat,
          lon: bus.lon,
          timestamp: bus.timestamp,
          speedKmh: bus.speedKmh,
          bearing: bus.bearing,
        },
        now,
      );
      if (!result) continue;
      if (found && (found.tripId !== trip.rawTripId || found.dayStartMs !== start)) return null;
      found = { tripId: trip.rawTripId, dayStartMs: start };
    }
  }
  return found;
}
