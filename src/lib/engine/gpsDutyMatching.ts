import { DateTime } from "luxon";
import { distanceCoords } from "../core/spatial";
import { parseDutyPair } from "../core/text";
import type { LiveBusVehicle } from "../types";
import type { ParsedArchiveBase } from "./gtfsArchiveParser";

export type PositionEvidence = {
  observedMs: number;
  latitude: number;
  longitude: number;
  line: string;
  brigade: string | null;
};
export type GpsDutyEstimate = {
  code: string;
  tripId: string;
  dayStartMs: number;
  destination: string;
  matchedStops: number;
  latestMs: number;
};

/** Compare recorded positions to timed stop sequences, not the current route prefix.
 * This is a hypothesis, not proof of a stop, departure or vehicle-to-duty assignment. */
export function estimateDutyFromPositions(
  base: ParsedArchiveBase,
  bus: LiveBusVehicle,
  samples: readonly PositionEvidence[],
  now = Date.now(),
): GpsDutyEstimate | null {
  const suffix = String(bus.rawBrigade ?? bus.brigade ?? "").trim();
  if (
    !/^\d{1,3}$/.test(suffix) ||
    !bus.routeName ||
    !Number.isFinite(bus.timestamp) ||
    Math.abs(now - bus.timestamp) > 120_000
  )
    return null;
  const wanted = suffix.padStart(2, "0");
  const points = samples
    .filter(
      (p) =>
        p.line.trim().toUpperCase() === bus.routeName.trim().toUpperCase() &&
        String(p.brigade ?? "")
          .trim()
          .padStart(2, "0") === wanted &&
        Number.isFinite(p.observedMs) &&
        Number.isFinite(p.latitude) &&
        Number.isFinite(p.longitude) &&
        p.observedMs <= bus.timestamp + 30_000 &&
        p.observedMs >= bus.timestamp - 30 * 60_000,
    )
    .sort((a, b) => a.observedMs - b.observedMs);
  if (points.length < 3 || bus.timestamp - points[points.length - 1].observedMs > 150_000)
    return null;
  const reference = DateTime.fromMillis(bus.timestamp, { zone: "Europe/Warsaw" });
  const matches: GpsDutyEstimate[] = [];
  for (const day of [reference.startOf("day"), reference.minus({ days: 1 }).startOf("day")]) {
    const active = base.serviceIdsByDate.get(Number(day.toFormat("yyyyMMdd")));
    if (!active?.size) continue;
    const dayStartMs = day.toMillis();
    for (const trip of base.rawTrips) {
      const duty = parseDutyPair(trip.kursowkaCode);
      if (
        !duty ||
        duty.suffix !== wanted ||
        trip.technicalCode ||
        !active.has(trip.serviceId) ||
        trip.routeShort.trim().toUpperCase() !== bus.routeName.trim().toUpperCase()
      )
        continue;
      if (
        bus.timestamp < dayStartMs + trip.startMinutes * 60_000 - 10 * 60_000 ||
        bus.timestamp > dayStartMs + trip.endMinutes * 60_000 + 15 * 60_000
      )
        continue;
      const stops = [...(base.rawStopTimesByTrip.get(trip.rawTripId) ?? [])].sort(
        (a, b) => a.stopSequence - b.stopSequence,
      );
      let lastMs = -Infinity;
      let count = 0;
      for (const stopTime of stops) {
        const stop = base.stopsById.get(stopTime.stopId);
        if (!stop || !Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) continue;
        const planned = dayStartMs + stopTime.departureMinutes * 60_000;
        const choices = points.filter(
          (p) =>
            p.observedMs > lastMs &&
            Math.abs(p.observedMs - planned) <= 8 * 60_000 &&
            distanceCoords(p.latitude, p.longitude, stop.lat, stop.lon) <= 160,
        );
        if (!choices.length) continue;
        const closest = choices.reduce((a, b) =>
          distanceCoords(a.latitude, a.longitude, stop.lat, stop.lon) <=
          distanceCoords(b.latitude, b.longitude, stop.lat, stop.lon)
            ? a
            : b,
        );
        lastMs = closest.observedMs;
        count++;
      }
      if (count >= 3)
        matches.push({
          code: `${duty.line}/${duty.suffix}`,
          tripId: trip.rawTripId,
          dayStartMs,
          destination: trip.lastStopName || trip.headsign,
          matchedStops: count,
          latestMs: points[points.length - 1].observedMs,
        });
    }
  }
  matches.sort((a, b) => b.matchedStops - a.matchedStops);
  // Even a close runner-up is ambiguous; do not promote a weaker candidate to fact.
  if (!matches.length || (matches[1] && matches[0].matchedStops - matches[1].matchedStops < 2))
    return null;
  return matches[0];
}
