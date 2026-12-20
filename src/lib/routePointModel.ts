/**
 * Shared distinction between a real stop and a geometry-only routing anchor.
 *
 * Older saved routes do not have the flag. They are stops by default; new via
 * points are written with `isStop: false` and can never enter stop lists.
 */
export interface RoutePointIdentity {
  isStop?: boolean;
}

export function isRouteStop(point: RoutePointIdentity): boolean {
  return point.isStop !== false;
}

/** Returns only real stops, preserving their original order. */
export function routeStops<T extends object>(points: readonly T[]): T[] {
  return points.filter((point) => isRouteStop(point as RoutePointIdentity));
}

/** Returns geometry-only anchors, preserving their original order. */
export function routeVias<T extends object>(points: readonly T[]): T[] {
  return points.filter((point) => !isRouteStop(point as RoutePointIdentity));
}

/**
 * Maps an index in the complete routing array to a zero-based real-stop index.
 * Geometry anchors and invalid raw indices deliberately return `undefined`.
 */
export function routeStopIndexAt<T extends object>(
  points: readonly T[],
  rawIndex: number,
): number | undefined {
  if (!Number.isInteger(rawIndex) || rawIndex < 0 || rawIndex >= points.length) {
    return undefined;
  }
  if (!isRouteStop(points[rawIndex] as RoutePointIdentity)) return undefined;
  return routeStops(points.slice(0, rawIndex)).length;
}

/** Reorders real stops in a raw routing array without moving geometry anchors. */
export function routeWithStopOrder<T extends object>(
  points: readonly T[],
  nextStops: readonly T[],
): T[] {
  if (nextStops.length !== routeStops(points).length) return [...points];
  let stopIndex = 0;
  return points.map((point) =>
    isRouteStop(point as RoutePointIdentity) ? (nextStops[stopIndex++] ?? point) : point,
  );
}

/**
 * Inserts or replaces a real stop while leaving edge geometry anchors in place.
 * Internal embedded anchors should normally be normalized into `viaPoints` first.
 */
export function placeRouteStop<T extends object>(
  points: readonly T[],
  item: T,
  action: string,
): T[] {
  const next = [...points];
  const stopIndexes = points.flatMap((point, index) =>
    isRouteStop(point as RoutePointIdentity) ? [index] : [],
  );
  const first = stopIndexes[0];
  const last = stopIndexes[stopIndexes.length - 1];
  if (action === "start") {
    if (first === undefined) next.push(item);
    else next[first] = item;
  } else if (action === "end") {
    if (last === undefined) next.push(item);
    else next[last] = item;
  } else if (action === "prepend") {
    next.splice(first ?? next.length, 0, item);
  } else if (action.startsWith("after:")) {
    const stopIndex = Number(action.slice(6));
    const sourceIndex = stopIndexes[stopIndex];
    next.splice(sourceIndex === undefined ? next.length : sourceIndex + 1, 0, item);
  } else {
    next.splice(last === undefined ? next.length : last + 1, 0, item);
  }
  return next;
}
