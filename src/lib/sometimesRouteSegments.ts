import { cumulativeRouteMeters, pointToSegmentMeters } from "./core/spatial";
import { routeStops } from "./routePointModel";

/** Vivid green for the complete standard route on light map tiles. */
export const MAIN_ROUTE_COLOR = "#16803c";

/** Muted accent for route sections served only on selected runs. */
export const SOMETIMES_ROUTE_COLOR = "#65a30d";
/** Secondary geometry stays behind the standard route and is never more opaque. */
export const SOMETIMES_ROUTE_OPACITY = 0.8;

export interface RouteServiceStop {
  lat: number;
  lon: number;
  sometimes?: boolean;
  /** Geometry-only routing anchors must not affect stop offsets or numbering. */
  isStop?: boolean;
}

export interface RouteServiceSegment {
  path: [number, number][];
  /** This section includes a stop that is served only on some runs. */
  sometimes: boolean;
}

/**
 * Projects ordered stops onto a route without allowing their offsets to move
 * backwards. The first and last stops anchor the whole route, matching the
 * route legs used in the new-route PDF.
 */
export function routeStopOffsets(
  path: readonly [number, number][],
  stops: readonly RouteServiceStop[],
): number[] {
  const serviceStops = routeStops(stops);
  if (!serviceStops.length) return [];
  if (serviceStops.length === 1 || path.length < 2) return serviceStops.map(() => 0);

  const cumulative = cumulativeRouteMeters(path);
  const total = cumulative[cumulative.length - 1] ?? 0;
  const offsets = new Array<number>(serviceStops.length).fill(0);
  offsets[offsets.length - 1] = total;

  let searchFromSegment = 0;
  let previousOffset = 0;
  for (let stopIndex = 1; stopIndex < serviceStops.length - 1; stopIndex += 1) {
    const stop = serviceStops[stopIndex];
    let bestDistance = Number.POSITIVE_INFINITY;
    let bestOffset = previousOffset;
    let bestSegment = searchFromSegment;

    if (Number.isFinite(stop.lat) && Number.isFinite(stop.lon)) {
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
    }

    previousOffset = Math.max(previousOffset, Math.min(total, bestOffset));
    offsets[stopIndex] = previousOffset;
    searchFromSegment = bestSegment;
  }

  return offsets;
}

function pointAtOffset(
  path: readonly [number, number][],
  cumulative: readonly number[],
  offset: number,
): [number, number] {
  const total = cumulative[cumulative.length - 1] ?? 0;
  if (offset <= 0) return [path[0][0], path[0][1]];
  if (offset >= total) {
    const last = path[path.length - 1];
    return [last[0], last[1]];
  }

  for (let segment = 1; segment < path.length; segment += 1) {
    const segmentEnd = cumulative[segment];
    if (segmentEnd + 0.001 < offset) continue;
    const segmentStart = cumulative[segment - 1];
    const segmentLength = segmentEnd - segmentStart;
    if (segmentLength <= 0.001) continue;
    const ratio = Math.max(0, Math.min(1, (offset - segmentStart) / segmentLength));
    const start = path[segment - 1];
    const end = path[segment];
    return [start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio];
  }

  const last = path[path.length - 1];
  return [last[0], last[1]];
}

function slicePathByOffsets(
  path: readonly [number, number][],
  cumulative: readonly number[],
  startOffset: number,
  endOffset: number,
): [number, number][] {
  const output: [number, number][] = [pointAtOffset(path, cumulative, startOffset)];
  for (let index = 1; index < path.length - 1; index += 1) {
    const offset = cumulative[index];
    if (offset > startOffset + 0.001 && offset < endOffset - 0.001) {
      const point = path[index];
      output.push([point[0], point[1]]);
    }
  }
  output.push(pointAtOffset(path, cumulative, endOffset));
  return output;
}

/**
 * Splits a route at its ordered stops and marks the legs that enter, leave, or
 * pass through a `sometimes` stop. Consecutive additional legs are joined so
 * they render as one continuous underlay in both Leaflet and the PDF canvas.
 * Renderers still paint the complete standard path afterwards: the selected-
 * course variant must not replace or interrupt the standard route.
 */
export function splitRouteBySometimesStops(
  path: readonly [number, number][],
  stops: readonly RouteServiceStop[],
): RouteServiceSegment[] {
  const fullPath = path.map(([lat, lon]) => [lat, lon] as [number, number]);
  // Via anchors belong to the OSRM geometry, not to the stop sequence. They
  // must not break a continuous sometimes section between stops 6 and 11.
  const serviceStops = stops.filter((stop) => stop.isStop !== false);
  if (
    path.length < 2 ||
    serviceStops.length < 2 ||
    !serviceStops.some((stop) => stop.sometimes === true)
  ) {
    return [{ path: fullPath, sometimes: false }];
  }

  const cumulative = cumulativeRouteMeters(path);
  const total = cumulative[cumulative.length - 1] ?? 0;
  if (total <= 0) return [{ path: fullPath, sometimes: false }];

  const offsets = routeStopOffsets(path, serviceStops);
  const segments: RouteServiceSegment[] = [];
  for (let index = 0; index < serviceStops.length - 1; index += 1) {
    const startOffset = Math.max(0, Math.min(total, offsets[index] ?? 0));
    const endOffset = Math.max(startOffset, Math.min(total, offsets[index + 1] ?? total));
    if (endOffset - startOffset <= 0.001) continue;

    const segmentPath = slicePathByOffsets(path, cumulative, startOffset, endOffset);
    if (segmentPath.length < 2) continue;
    const sometimes =
      serviceStops[index].sometimes === true || serviceStops[index + 1].sometimes === true;
    const previous = segments[segments.length - 1];
    if (previous?.sometimes === sometimes) {
      previous.path.push(...segmentPath.slice(1));
    } else {
      segments.push({ path: segmentPath, sometimes });
    }
  }

  return segments.length ? segments : [{ path: fullPath, sometimes: false }];
}
