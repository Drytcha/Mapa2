import { NEW_ROUTE_STATUS_LABEL, type NewRouteRecord } from "./newRoutes";
import { cumulativeRouteMeters, pointToSegmentMeters } from "./core/spatial";
import { routeLengthMeters } from "./newRouteGeometry";
import { validPath } from "./routeDrag";
import type { PdfDocumentContext } from "./pdf";
import type { ProfileMetrics, RouteData, RouteLeg, Waypoint } from "./types";

function routeLegsAlongPath(
  path: readonly [number, number][],
  points: NewRouteRecord["points"],
): RouteLeg[] {
  const cumulative = cumulativeRouteMeters(path);
  const total = cumulative[cumulative.length - 1] ?? 0;
  const offsets = [0];
  let searchFromSegment = 0;
  let previousOffset = 0;

  for (let stopIndex = 1; stopIndex < points.length - 1; stopIndex += 1) {
    const stop = points[stopIndex];
    let bestDistance = Number.POSITIVE_INFINITY;
    let bestOffset = previousOffset;
    let bestSegment = searchFromSegment;

    for (let segment = searchFromSegment; segment < path.length - 1; segment += 1) {
      const start = path[segment];
      const end = path[segment + 1];
      const { distance, t } = pointToSegmentMeters(
        stop.lat,
        stop.lon,
        start[0],
        start[1],
        end[0],
        end[1],
      );
      const segmentLength = cumulative[segment + 1] - cumulative[segment];
      const offset = cumulative[segment] + segmentLength * t;
      if (offset + 0.01 < previousOffset || distance >= bestDistance) continue;
      bestDistance = distance;
      bestOffset = offset;
      bestSegment = segment;
    }

    previousOffset = Math.max(previousOffset, Math.min(total, bestOffset));
    offsets.push(previousOffset);
    searchFromSegment = bestSegment;
  }

  offsets.push(total);
  return Array.from({ length: points.length - 1 }, (_, index) => ({
    distance: Math.max(0, offsets[index + 1] - offsets[index]),
    duration: 0,
  }));
}

export interface NewRoutePdfData {
  route: RouteData;
  waypoints: Waypoint[];
  metrics: ProfileMetrics;
  vehicle: string;
  documentContext: PdfDocumentContext;
}

/** Adapts an unapproved route to the shared A4/A3 PDF renderer. */
export function buildNewRoutePdfData(route: NewRouteRecord, path: unknown): NewRoutePdfData | null {
  if (!validPath(path) || path.length < 2 || route.points.length < 2) return null;
  const coords = path.map(([lat, lon]) => [lat, lon] as [number, number]);
  const distance = routeLengthMeters(coords);
  if (!Number.isFinite(distance) || distance <= 0) return null;

  const routeData: RouteData = {
    coords,
    distance,
    duration: 0,
    steps: [],
    legs: routeLegsAlongPath(coords, route.points),
    engine: "demo",
    labels: route.points.map((point) => point.name),
  };
  const waypoints: Waypoint[] = route.points.map((point, index) => ({
    id: `${point.stopId ?? point.name}:${index}`,
    label: point.name,
    short: point.name,
    lat: point.lat,
    lon: point.lon,
    sometimes: point.sometimes,
  }));
  const metrics: ProfileMetrics = {
    id: "new-route",
    name: "Proponowana trasa",
    distance,
    duration: 0,
    restrictions: 0,
    toll: 0,
    automaticDuration: 0,
  };
  const label = route.label || `Linia ${route.line}`;

  return {
    route: routeData,
    waypoints,
    metrics,
    vehicle: "proponowana trasa",
    documentContext: {
      heading: "NOWA TRASA — NIEAUTORYZOWANA",
      routeHeadline: `Linia ${route.line} · ${label}`,
      summary: `${waypoints.length} przystanków · propozycja planisty · nie jest rozkładem jazdy`,
      documentTitle: `Nowa trasa ${route.line} — ${label} (${NEW_ROUTE_STATUS_LABEL})`,
      fileNameStart: `nowa-trasa-${route.line}`,
      fileNameDestination: label,
      stopListHeading: "Przystanki w kolejności przejazdu",
      stopListStyle: "stops",
      routeNote: route.note,
      allowNonRoadRoute: true,
    },
  };
}
