import { NEW_ROUTE_STATUS_LABEL, type NewRouteRecord } from "./newRoutes";
import { routeStopOffsets } from "./sometimesRouteSegments";
import { routeLengthMeters } from "./newRouteGeometry";
import { validPath } from "./routeDrag";
import { routeStops } from "./routePointModel";
import type { PdfDocumentContext } from "./pdf";
import type { ProfileMetrics, RouteData, RouteLeg, Waypoint } from "./types";

function routeLegsAlongPath(
  path: readonly [number, number][],
  points: NewRouteRecord["points"],
): RouteLeg[] {
  const offsets = routeStopOffsets(path, points);
  return Array.from({ length: Math.max(0, points.length - 1) }, (_, index) => ({
    distance: Math.max(0, (offsets[index + 1] ?? 0) - (offsets[index] ?? 0)),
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
export function buildNewRoutePdfData(
  route: NewRouteRecord,
  path: unknown,
  qrCodeText?: string,
): NewRoutePdfData | null {
  if (!validPath(path) || path.length < 2) return null;
  const stops = routeStops(route.points);
  if (stops.length < 2) return null;
  const coords = path.map(([lat, lon]) => [lat, lon] as [number, number]);
  const distance = routeLengthMeters(coords);
  if (!Number.isFinite(distance) || distance <= 0) return null;

  const routeData: RouteData = {
    coords,
    distance,
    duration: 0,
    steps: [],
    legs: routeLegsAlongPath(coords, stops),
    engine: "demo",
    labels: stops.map((point) => point.name),
  };
  const waypoints: Waypoint[] = stops.map((point, index) => ({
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
  const normalizedQrCodeText = qrCodeText?.trim();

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
      ...(normalizedQrCodeText ? { qrCodeText: normalizedQrCodeText } : {}),
      allowNonRoadRoute: true,
    },
  };
}
