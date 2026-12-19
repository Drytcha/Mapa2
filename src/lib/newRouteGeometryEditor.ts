import { distanceCoords } from "./core/spatial";
import {
  interleaveRouteViaPoints,
  type NewRouteViaPoint,
  type RoutePoint,
} from "./newRouteGeometry";
import {
  moveVertexInPath,
  pathHasOrderedPoints,
  removeVerticesFromPath,
  simplifyPath,
  type LatLng,
} from "./routeEditorGeometry";

/** The ordered stops and OSRM anchors which must remain on a new-route path. */
export function newRouteGeometryAnchors(
  points: readonly RoutePoint[],
  viaPoints: readonly NewRouteViaPoint[] = [],
): LatLng[] {
  return interleaveRouteViaPoints(points, viaPoints).map(({ lat, lon }) => [lat, lon]);
}

/**
 * Finds the path vertices which represent the ordered routing anchors.
 * OSRM keeps requested waypoints as explicit vertices, so a valid draft can be
 * edited without ever dropping a stop or a via point.
 */
export function findNewRouteGeometryAnchorIndices(
  path: readonly LatLng[],
  anchors: readonly LatLng[],
  toleranceMeters = 2,
): number[] | null {
  if (path.length < 2 || anchors.length < 2) return null;
  const result: number[] = [];
  let cursor = 0;
  for (const anchor of anchors) {
    let bestIndex = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = cursor; index < path.length; index += 1) {
      const distance = distanceCoords(anchor[0], anchor[1], path[index][0], path[index][1]);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    if (bestIndex < 0 || bestDistance > toleranceMeters) return null;
    result.push(bestIndex);
    // Repeated anchors may legitimately share a vertex on a loop.
    cursor = bestIndex;
  }
  return [...new Set(result)];
}

export function isNewRouteGeometryEditable(
  path: readonly LatLng[],
  anchors: readonly LatLng[],
): boolean {
  return (
    path.length >= 2 &&
    anchors.length >= 2 &&
    pathHasOrderedPoints(path, anchors, 2) &&
    findNewRouteGeometryAnchorIndices(path, anchors, 2) !== null
  );
}

export interface NewRouteGeometryChangeResult {
  path: LatLng[];
  removedCount: number;
  /** Number of requested vertices skipped because they are routing anchors. */
  protectedCount: number;
  /** The operation could not be applied safely. */
  blocked: boolean;
}

function unchangedGeometryResult(
  path: readonly LatLng[],
  protectedCount = 0,
  blocked = false,
): NewRouteGeometryChangeResult {
  return { path: [...path], removedCount: 0, protectedCount, blocked };
}

/**
 * Removes selected geometry vertices, never removing a stop/via anchor or an
 * endpoint. The ordered-anchor check is repeated after removal as a guard
 * against malformed or hand-edited drafts.
 */
export function removeNewRouteGeometryVertices(
  path: readonly LatLng[],
  selected: Iterable<number>,
  anchors: readonly LatLng[],
): NewRouteGeometryChangeResult {
  const anchorIndices = findNewRouteGeometryAnchorIndices(path, anchors, 2);
  if (!anchorIndices) return unchangedGeometryResult(path, 0, true);

  const requested = new Set<number>();
  for (const index of selected) {
    if (Number.isInteger(index) && index >= 0 && index < path.length) requested.add(index);
  }
  if (requested.size === 0) return unchangedGeometryResult(path);

  // Endpoints stay fixed even for a malformed draft without usable anchors.
  const protectedIndices = new Set<number>([0, path.length - 1, ...anchorIndices]);
  const protectedCount = [...requested].filter((index) => protectedIndices.has(index)).length;
  const removable = [...requested].filter((index) => !protectedIndices.has(index));
  if (removable.length === 0 || path.length <= 2) {
    return unchangedGeometryResult(path, protectedCount, true);
  }

  const removed = removeVerticesFromPath(path, removable, 2);
  if (
    removed.removedCount === 0 ||
    !pathHasOrderedPoints(removed.nextPoints, anchors, 2) ||
    !findNewRouteGeometryAnchorIndices(removed.nextPoints, anchors, 2)
  ) {
    return unchangedGeometryResult(path, protectedCount, true);
  }
  return {
    path: removed.nextPoints,
    removedCount: removed.removedCount,
    protectedCount,
    blocked: false,
  };
}

/**
 * Simplifies each section between required anchors independently. This is the
 * same Douglas–Peucker tolerance as the GTFS editor, but protected vertices are
 * section boundaries and therefore cannot be removed by the algorithm.
 */
export function simplifyNewRouteGeometry(
  path: readonly LatLng[],
  anchors: readonly LatLng[],
  toleranceMeters = 8,
): NewRouteGeometryChangeResult {
  const anchorIndices = findNewRouteGeometryAnchorIndices(path, anchors, 2);
  if (!anchorIndices) return unchangedGeometryResult(path, 0, true);
  const required = [...new Set([0, path.length - 1, ...anchorIndices])].sort((a, b) => a - b);
  if (required.length < 2 || path.length <= 2) return unchangedGeometryResult(path);

  const simplified: LatLng[] = [];
  for (let index = 0; index < required.length - 1; index += 1) {
    const start = required[index];
    const end = required[index + 1];
    const part = simplifyPath(path.slice(start, end + 1), toleranceMeters);
    simplified.push(...(index === 0 ? part : part.slice(1)));
  }
  if (simplified.length < 2 || !pathHasOrderedPoints(simplified, anchors, 2)) {
    return unchangedGeometryResult(path, 0, true);
  }
  return {
    path: simplified,
    removedCount: path.length - simplified.length,
    protectedCount: anchorIndices.length,
    blocked: false,
  };
}

/** Moves an unprotected vertex without changing the ordered stop/via anchors. */
export function moveNewRouteGeometryVertex(
  path: readonly LatLng[],
  index: number,
  nextCoordinate: LatLng,
  anchors: readonly LatLng[],
): { path: LatLng[]; blocked: boolean } {
  const anchorIndices = findNewRouteGeometryAnchorIndices(path, anchors, 2);
  if (!anchorIndices || index <= 0 || index >= path.length - 1 || anchorIndices.includes(index)) {
    return { path: [...path], blocked: true };
  }
  const moved = moveVertexInPath(path, index, nextCoordinate);
  const movedAnchorIndices = findNewRouteGeometryAnchorIndices(moved, anchors, 2);
  if (
    !pathHasOrderedPoints(moved, anchors, 2) ||
    !movedAnchorIndices ||
    anchorIndices.some((anchorIndex) => !movedAnchorIndices.includes(anchorIndex))
  ) {
    return { path: [...path], blocked: true };
  }
  return { path: moved, blocked: false };
}
