import { elapsedAtProgress } from "./schedule";
import { routeStops } from "./routePointModel";
import type { ProfileMetrics, RouteData, RouteLeg, Waypoint } from "./types";

export interface WaypointProgress {
  point: Waypoint;
  distance: number | null;
  duration: number | null;
}

function routeLegs(route: RouteData, count: number): RouteLeg[] | null {
  const valid = (leg: RouteLeg) =>
    Number.isFinite(leg.distance) &&
    leg.distance >= 0 &&
    Number.isFinite(leg.duration) &&
    leg.duration >= 0;
  if (route.legs?.length === count && route.legs.every(valid)) return route.legs;

  const groups = new Map<number, RouteLeg>();
  for (const step of route.steps) {
    if (!Number.isInteger(step.leg) || step.leg < 0 || step.leg >= count || !valid(step)) continue;
    const total = groups.get(step.leg) ?? { distance: 0, duration: 0 };
    total.distance += step.distance;
    total.duration += step.duration;
    groups.set(step.leg, total);
  }
  if (groups.size !== count) return null;
  return Array.from({ length: count }, (_, index) => groups.get(index)!);
}

function sumLegs(legs: readonly RouteLeg[]): RouteLeg {
  return legs.reduce(
    (total, leg) => ({
      distance: total.distance + leg.distance,
      duration: total.duration + leg.duration,
    }),
    { distance: 0, duration: 0 },
  );
}

/**
 * OSRM legs follow the complete routing array, including geometry-only anchors.
 * Aggregate those legs between consecutive real stops before calculating progress.
 */
function legsForStops(
  route: RouteData,
  routingPoints: readonly Waypoint[],
  stops: readonly Waypoint[],
): RouteLeg[] | null {
  const stopLegCount = stops.length - 1;
  const routingLegCount = routingPoints.length - 1;
  if (routingLegCount === stopLegCount) return routeLegs(route, stopLegCount);

  const routingLegs = routeLegs(route, routingLegCount);
  if (routingLegs) {
    const stopIndexes = routingPoints.flatMap((point, index) =>
      point.isStop === false ? [] : [index],
    );
    const aggregated: RouteLeg[] = [];
    for (let index = 0; index < stopIndexes.length - 1; index += 1) {
      const start = stopIndexes[index];
      const end = stopIndexes[index + 1];
      if (end <= start || end - start > routingLegs.length) return null;
      aggregated.push(sumLegs(routingLegs.slice(start, end)));
    }
    return aggregated.length === stopLegCount ? aggregated : null;
  }

  // A caller may already have supplied stop-to-stop legs (the new-route PDF
  // adapter does this), even though its input also contains geometry anchors.
  return routeLegs(route, stopLegCount);
}

/** Cumulative road metrics preserve route order, including loops and repeated coordinates. */
export function waypointProgress(
  route: RouteData,
  points: Waypoint[],
  metrics: ProfileMetrics,
): WaypointProgress[] {
  const stops = routeStops(points);
  if (!stops.length) return [];
  const legs = legsForStops(route, points, stops);
  const distanceTotal = legs?.reduce((sum, leg) => sum + leg.distance, 0) ?? 0;
  const durationTotal = legs?.reduce((sum, leg) => sum + leg.duration, 0) ?? 0;
  let distance = 0;
  let duration = 0;

  return stops.map((point, index) => {
    if (index === 0) return { point, distance: 0, duration: 0 };
    if (index === stops.length - 1) {
      return { point, distance: metrics.distance, duration: metrics.duration };
    }
    if (!legs || (distanceTotal === 0 && metrics.distance > 0)) {
      return { point, distance: null, duration: null };
    }
    distance += legs[index - 1].distance;
    duration += legs[index - 1].duration;
    const distanceFraction = distanceTotal > 0 ? distance / distanceTotal : 0;
    const fraction =
      metrics.customSpeed !== undefined || durationTotal === 0
        ? distanceFraction
        : duration / durationTotal;
    return {
      point,
      distance: distanceFraction * metrics.distance,
      duration: metrics.journey
        ? elapsedAtProgress(metrics.journey, fraction)
        : Math.round(fraction * metrics.duration),
    };
  });
}

export function printKilometres(metres: number | null): string {
  return metres === null
    ? "--"
    : `${(metres / 1000).toLocaleString("pl-PL", {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      })} km`;
}
