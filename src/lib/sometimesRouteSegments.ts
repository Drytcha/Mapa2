import { cumulativeRouteMeters, distanceCoords, pointToSegmentMeters } from "./core/spatial";
import { routeStops } from "./routePointModel";

/** Vivid green for the complete standard route on light map tiles. */
export const MAIN_ROUTE_COLOR = "#16803c";
/** High-contrast lime for the standard route on dark/satellite map tiles. */
export const MAIN_ROUTE_COLOR_DARK = "#d7f36e";

/**
 * Distinct amber/orange accent for route sections served only on selected runs.
 * Chosen for strong visual separation from green, including color-blind users.
 */
export const SOMETIMES_ROUTE_COLOR = "#d97706";
/** High-contrast amber for variant branches on dark/satellite map tiles. */
export const SOMETIMES_ROUTE_COLOR_DARK = "#fbbf24";
/** Variant branch stroke opacity (stays slightly softer than the solid main line). */
export const SOMETIMES_ROUTE_OPACITY = 0.88;
/** Leaflet SVG dash pattern for variant branches. */
export const VARIANT_ROUTE_DASH_ARRAY = "8 6";
/** Canvas 2D dash pattern for variant branches in PDF export. */
export const VARIANT_ROUTE_DASH_CANVAS: readonly [number, number] = [8, 6];
/** Stroke width for variant branches on the interactive map. */
export const VARIANT_ROUTE_WEIGHT = 3.5;
/** Stroke width for variant branches in the PDF renderer. */
export const VARIANT_ROUTE_WEIGHT_PDF = 3;

/** Tolerance (m) for treating a branch vertex as still running along the main route. */
export const OVERLAP_SNAP_TOLERANCE_M = 12;
/** Minimum trimmed branch length (m) below which no separate branch polyline is drawn. */
export const MIN_BRANCH_LENGTH_M = 20;
/** Max distance (m) between split and merge points to classify as a single-junction pocket/loop. */
export const JUNCTION_CLUSTER_TOLERANCE_M = 20;
/** Max outbound-vs-inbound separation (m) to collapse a pocket branch into a single line. */
export const LOOP_SEPARATION_TOLERANCE_M = 25;
/** Minimum branch length (m) before direction arrows are drawn along a variant branch. */
export const VARIANT_ARROW_MIN_LENGTH_M = 150;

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

/** A maximal contiguous run of `sometimes === true` real stops forming one variant branch. */
export interface VariantStopGroup<T extends RouteServiceStop = RouteServiceStop> {
  id: string;
  /** Zero-based indices in the filtered real-stop list (`routeStops`). */
  startStopIndex: number;
  endStopIndex: number;
  /** Preceding fixed stop index in `routeStops`, or `null` when variant starts at stop 0. */
  prevFixedStopIndex: number | null;
  /** Following fixed stop index in `routeStops`, or `null` when variant ends at the last stop. */
  nextFixedStopIndex: number | null;
  /** The `sometimes` stops belonging to this branch. */
  stops: T[];
  /** Ordered routing sequence: `[prevFixed?, ...stops, nextFixed?]`. */
  routingStops: T[];
  /** Indices in `routeStops` corresponding 1:1 with `routingStops`. */
  routingStopIndices: number[];
}

/** Serializable geometry for one variant branch. */
export interface VariantBranchPath {
  id: string;
  startStopIndex: number;
  endStopIndex: number;
  prevFixedStopIndex: number | null;
  nextFixedStopIndex: number | null;
  /** Trimmed branch polyline anchored at split/merge points on the main route. */
  path: [number, number][];
  /** Optional full un-trimmed polyline `[prevFixed?, ...variant, nextFixed?]`. */
  rawPath?: [number, number][];
  /** Point where this branch leaves the main route (when anchored at start). */
  splitPoint?: [number, number];
  /** Point where this branch rejoins the main route (when anchored at end). */
  mergePoint?: [number, number];
  /** True when this branch was snapped to roads via OSRM. */
  snapped?: boolean;
  /** True when the variant lies completely on the main route (highlight stop marker only). */
  overlapsMainOnly?: boolean;
  /** True when an out-and-back pocket was collapsed to a single line. */
  collapsedOutAndBack?: boolean;
}

export interface GroupedSometimesBranches<T extends RouteServiceStop = RouteServiceStop> {
  fixedStops: T[];
  fixedStopIndices: number[];
  branches: VariantStopGroup<T>[];
  /** True when fewer than 2 fixed stops remain so no independent base line can be built. */
  allVariant: boolean;
}

function isValidCoordPair(point: unknown): point is [number, number] {
  return (
    Array.isArray(point) &&
    point.length >= 2 &&
    typeof point[0] === "number" &&
    typeof point[1] === "number" &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1]) &&
    Math.abs(point[0]) <= 90 &&
    Math.abs(point[1]) <= 180
  );
}

function clonePath(path: readonly (readonly [number, number])[]): [number, number][] {
  return path.map(([lat, lon]) => [lat, lon]);
}

export function polylineMeters(path: readonly (readonly [number, number])[]): number {
  if (path.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    total += distanceCoords(path[i - 1][0], path[i - 1][1], path[i][0], path[i][1]);
  }
  return total;
}

/** Sums lengths of all drawable variant branches (skipping main-only overlaps). */
export function totalVariantLengthMeters(
  branches: readonly VariantBranchPath[] | undefined,
): number {
  if (!branches?.length) return 0;
  let total = 0;
  for (const branch of branches) {
    if (branch.overlapsMainOnly || branch.path.length < 2) continue;
    total += polylineMeters(branch.path);
  }
  return total;
}

/**
 * Splits real stops into the base fixed stops and maximal contiguous runs of
 * `sometimes === true` stops. Geometry-only anchors (`isStop === false`) are
 * ignored so they never split a variant branch or change stop indices.
 */
export function groupSometimesStopBranches<T extends RouteServiceStop>(
  points: readonly T[],
): GroupedSometimesBranches<T> {
  const serviceStops = routeStops(points);
  const fixedStops: T[] = [];
  const fixedStopIndices: number[] = [];
  const branches: VariantStopGroup<T>[] = [];

  for (let index = 0; index < serviceStops.length; index += 1) {
    if (serviceStops[index].sometimes !== true) {
      fixedStops.push(serviceStops[index]);
      fixedStopIndices.push(index);
    }
  }

  let cursor = 0;
  while (cursor < serviceStops.length) {
    if (serviceStops[cursor].sometimes !== true) {
      cursor += 1;
      continue;
    }
    const startStopIndex = cursor;
    while (cursor < serviceStops.length && serviceStops[cursor].sometimes === true) {
      cursor += 1;
    }
    const endStopIndex = cursor - 1;
    const prevFixedStopIndex =
      startStopIndex > 0 && serviceStops[startStopIndex - 1].sometimes !== true
        ? startStopIndex - 1
        : null;
    const nextFixedStopIndex =
      endStopIndex < serviceStops.length - 1 && serviceStops[endStopIndex + 1].sometimes !== true
        ? endStopIndex + 1
        : null;
    const stops = serviceStops.slice(startStopIndex, endStopIndex + 1);
    const routingStops: T[] = [];
    const routingStopIndices: number[] = [];
    if (prevFixedStopIndex !== null) {
      routingStops.push(serviceStops[prevFixedStopIndex]);
      routingStopIndices.push(prevFixedStopIndex);
    }
    for (let i = startStopIndex; i <= endStopIndex; i += 1) {
      routingStops.push(serviceStops[i]);
      routingStopIndices.push(i);
    }
    if (nextFixedStopIndex !== null) {
      routingStops.push(serviceStops[nextFixedStopIndex]);
      routingStopIndices.push(nextFixedStopIndex);
    }
    branches.push({
      id: `variant-${startStopIndex}-${endStopIndex}`,
      startStopIndex,
      endStopIndex,
      prevFixedStopIndex,
      nextFixedStopIndex,
      stops,
      routingStops,
      routingStopIndices,
    });
  }

  return {
    fixedStops,
    fixedStopIndices,
    branches,
    allVariant: branches.length > 0 && fixedStops.length <= 1,
  };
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

interface ProjectedPoint {
  distance: number;
  offset: number;
  point: [number, number];
}

function projectPointOntoPath(
  target: readonly [number, number],
  path: readonly [number, number][],
  cumulative: readonly number[],
  offsetRange?: readonly [number, number],
): ProjectedPoint {
  const total = cumulative[cumulative.length - 1] ?? 0;
  const minOffset = offsetRange ? Math.max(0, Math.min(total, offsetRange[0])) : 0;
  const maxOffset = offsetRange ? Math.max(minOffset, Math.min(total, offsetRange[1])) : total;

  let best: ProjectedPoint = {
    distance: Number.POSITIVE_INFINITY,
    offset: minOffset,
    point: pointAtOffset(path, cumulative, minOffset),
  };

  for (let segment = 0; segment < path.length - 1; segment += 1) {
    const segStartOffset = cumulative[segment];
    const segEndOffset = cumulative[segment + 1];
    if (segEndOffset + 0.01 < minOffset || segStartOffset - 0.01 > maxOffset) continue;

    const start = path[segment];
    const end = path[segment + 1];
    const { distance: rawDist, t } = pointToSegmentMeters(
      target[0],
      target[1],
      start[0],
      start[1],
      end[0],
      end[1],
    );
    const segLen = segEndOffset - segStartOffset;
    const rawOffset = segStartOffset + segLen * t;
    const clampedOffset = Math.max(minOffset, Math.min(maxOffset, rawOffset));
    const point: [number, number] =
      Math.abs(clampedOffset - rawOffset) <= 0.001
        ? [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t]
        : pointAtOffset(path, cumulative, clampedOffset);
    const distance =
      Math.abs(clampedOffset - rawOffset) <= 0.001
        ? rawDist
        : distanceCoords(target[0], target[1], point[0], point[1]);

    if (distance < best.distance) {
      best = { distance, offset: clampedOffset, point };
    }
  }

  return best;
}

function minDistanceToPolyline(
  target: readonly [number, number],
  path: readonly [number, number][],
): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < path.length - 1; i += 1) {
    const d = pointToSegmentMeters(
      target[0],
      target[1],
      path[i][0],
      path[i][1],
      path[i + 1][0],
      path[i + 1][1],
    ).distance;
    if (d < best) best = d;
  }
  return best;
}

/**
 * Collapses a single-junction out-and-back pocket into one clean line when the
 * outbound and inbound legs lie within `loopSeparationMeters` of each other.
 * Loops around blocks (separation > threshold) retain both legs.
 */
export function collapseOutAndBackBranch(
  branchPath: readonly [number, number][],
  loopSeparationMeters = LOOP_SEPARATION_TOLERANCE_M,
): { path: [number, number][]; collapsedOutAndBack: boolean } {
  if (branchPath.length < 3) {
    return { path: clonePath(branchPath), collapsedOutAndBack: false };
  }
  const junction = branchPath[0];
  let apexIndex = 0;
  let maxDistFromJunction = -1;
  for (let i = 1; i < branchPath.length - 1; i += 1) {
    const dist = distanceCoords(junction[0], junction[1], branchPath[i][0], branchPath[i][1]);
    if (dist > maxDistFromJunction) {
      maxDistFromJunction = dist;
      apexIndex = i;
    }
  }
  if (apexIndex <= 0 || apexIndex >= branchPath.length - 1) {
    return { path: clonePath(branchPath), collapsedOutAndBack: false };
  }

  const outbound = branchPath.slice(0, apexIndex + 1);
  const inbound = branchPath.slice(apexIndex);
  if (outbound.length < 2 || inbound.length < 2) {
    return { path: clonePath(branchPath), collapsedOutAndBack: false };
  }

  let maxSeparation = 0;
  for (const point of inbound) {
    const d = minDistanceToPolyline(point, outbound);
    if (d > maxSeparation) maxSeparation = d;
  }
  for (const point of outbound) {
    const d = minDistanceToPolyline(point, inbound);
    if (d > maxSeparation) maxSeparation = d;
  }

  if (maxSeparation <= loopSeparationMeters) {
    return { path: clonePath(outbound), collapsedOutAndBack: true };
  }
  return { path: clonePath(branchPath), collapsedOutAndBack: false };
}

export interface TrimBranchOptions {
  hasStartAnchor?: boolean;
  hasEndAnchor?: boolean;
  overlapToleranceMeters?: number;
  minBranchLengthMeters?: number;
  junctionClusterMeters?: number;
  loopSeparationMeters?: number;
  /** Optional `[minOffset, maxOffset]` along `mainPath` to avoid jumping across loops. */
  searchRangeOffsets?: readonly [number, number];
}

export interface TrimmedBranchResult {
  path: [number, number][];
  splitPoint?: [number, number];
  mergePoint?: [number, number];
  overlapsMainOnly: boolean;
  collapsedOutAndBack: boolean;
}

/**
 * Trims the shared prefix/suffix of a variant branch where it overlaps the base
 * main route so the branch leaves and rejoins cleanly at road junctions.
 */
export function trimBranchOverlapWithMain(
  branchPath: readonly [number, number][],
  mainPath: readonly [number, number][],
  options: TrimBranchOptions = {},
): TrimmedBranchResult {
  const {
    hasStartAnchor = true,
    hasEndAnchor = true,
    overlapToleranceMeters = OVERLAP_SNAP_TOLERANCE_M,
    minBranchLengthMeters = MIN_BRANCH_LENGTH_M,
    junctionClusterMeters = JUNCTION_CLUSTER_TOLERANCE_M,
    loopSeparationMeters = LOOP_SEPARATION_TOLERANCE_M,
    searchRangeOffsets,
  } = options;

  const clean = clonePath(branchPath);
  if (clean.length < 2) {
    return { path: [], overlapsMainOnly: true, collapsedOutAndBack: false };
  }
  if (mainPath.length < 2) {
    return {
      path: clean,
      overlapsMainOnly: false,
      collapsedOutAndBack: false,
    };
  }

  const mainCum = cumulativeRouteMeters(mainPath);
  const projections = clean.map((pt) =>
    projectPointOntoPath(pt, mainPath, mainCum, searchRangeOffsets),
  );

  // If the entire branch lies within the main-route corridor, highlight only its stop markers.
  const maxDeviation = projections.reduce((max, proj) => Math.max(max, proj.distance), 0);
  if (hasStartAnchor && hasEndAnchor && maxDeviation <= overlapToleranceMeters) {
    return { path: [], overlapsMainOnly: true, collapsedOutAndBack: false };
  }

  let trimStart = 0;
  let splitPoint: [number, number] | undefined;
  if (hasStartAnchor) {
    while (
      trimStart < clean.length - 1 &&
      projections[trimStart].distance <= overlapToleranceMeters
    ) {
      trimStart += 1;
    }
    // Anchor at the last vertex that was still on the main route.
    const anchorIndex = Math.max(0, trimStart - 1);
    splitPoint = projections[anchorIndex].point;
    trimStart = anchorIndex;
  }

  let trimEnd = clean.length - 1;
  let mergePoint: [number, number] | undefined;
  if (hasEndAnchor) {
    while (trimEnd > trimStart && projections[trimEnd].distance <= overlapToleranceMeters) {
      trimEnd -= 1;
    }
    // Anchor at the first vertex returning onto the main route.
    const anchorIndex = Math.min(clean.length - 1, trimEnd + 1);
    mergePoint = projections[anchorIndex].point;
    trimEnd = anchorIndex;
  }

  // Handle tail branches whose only connection to the main route is at the opposite end.
  if (!hasStartAnchor && hasEndAnchor && maxDeviation <= overlapToleranceMeters) {
    return { path: [], overlapsMainOnly: true, collapsedOutAndBack: false };
  }
  if (hasStartAnchor && !hasEndAnchor && maxDeviation <= overlapToleranceMeters) {
    return { path: [], overlapsMainOnly: true, collapsedOutAndBack: false };
  }

  const sliced: [number, number][] = [];
  if (splitPoint) sliced.push(splitPoint);
  const bodyStart = splitPoint ? trimStart + 1 : trimStart;
  const bodyEnd = mergePoint ? trimEnd - 1 : trimEnd;
  for (let i = bodyStart; i <= bodyEnd; i += 1) {
    const prev = sliced[sliced.length - 1];
    const pt = clean[i];
    if (!prev || distanceCoords(prev[0], prev[1], pt[0], pt[1]) > 0.25) {
      sliced.push(pt);
    }
  }
  if (mergePoint) {
    const prev = sliced[sliced.length - 1];
    if (!prev || distanceCoords(prev[0], prev[1], mergePoint[0], mergePoint[1]) > 0.25) {
      sliced.push(mergePoint);
    }
  }

  if (sliced.length < 2 || polylineMeters(sliced) < minBranchLengthMeters) {
    return {
      path: [],
      splitPoint,
      mergePoint,
      overlapsMainOnly: true,
      collapsedOutAndBack: false,
    };
  }

  // Single-junction pocket or loop detection (P3: C).
  let finalPath = sliced;
  let collapsedOutAndBack = false;
  if (
    splitPoint &&
    mergePoint &&
    distanceCoords(splitPoint[0], splitPoint[1], mergePoint[0], mergePoint[1]) <=
      junctionClusterMeters
  ) {
    const collapsed = collapseOutAndBackBranch(sliced, loopSeparationMeters);
    finalPath = collapsed.path;
    collapsedOutAndBack = collapsed.collapsedOutAndBack;
  }

  if (finalPath.length < 2 || polylineMeters(finalPath) < minBranchLengthMeters) {
    return {
      path: [],
      splitPoint,
      mergePoint,
      overlapsMainOnly: true,
      collapsedOutAndBack,
    };
  }

  return {
    path: finalPath,
    splitPoint,
    mergePoint,
    overlapsMainOnly: false,
    collapsedOutAndBack,
  };
}

/**
 * Computes the search offset window on `mainPath` for a branch anchored between
 * `prevFixedStopIndex` and `nextFixedStopIndex` in the full real-stop array.
 */
export function mainOffsetRangeForBranch(
  mainPath: readonly [number, number][],
  fixedStops: readonly RouteServiceStop[],
  fixedStopIndices: readonly number[],
  branch: VariantStopGroup,
): [number, number] | undefined {
  if (mainPath.length < 2 || fixedStops.length < 2) return undefined;
  const offsets = routeStopOffsets(mainPath, fixedStops);
  const total = cumulativeRouteMeters(mainPath).at(-1) ?? 0;
  const prevPos =
    branch.prevFixedStopIndex !== null ? fixedStopIndices.indexOf(branch.prevFixedStopIndex) : -1;
  const nextPos =
    branch.nextFixedStopIndex !== null ? fixedStopIndices.indexOf(branch.nextFixedStopIndex) : -1;
  const startOffset = prevPos >= 0 ? (offsets[prevPos] ?? 0) : 0;
  const endOffset = nextPos >= 0 ? (offsets[nextPos] ?? total) : total;
  if (endOffset >= startOffset) return [startOffset, endOffset];
  return [0, total];
}

/**
 * Derives trimmed fallback variant branches from an existing single combined path
 * (for legacy saved routes without stored `variantPaths` or offline previews).
 */
export function deriveFallbackVariantBranches(
  fullPath: readonly [number, number][],
  stops: readonly RouteServiceStop[],
  mainPath?: readonly [number, number][],
): VariantBranchPath[] {
  const serviceStops = routeStops(stops);
  const grouped = groupSometimesStopBranches(serviceStops);
  if (!grouped.branches.length || fullPath.length < 2) return [];

  const cumulative = cumulativeRouteMeters(fullPath);
  const total = cumulative[cumulative.length - 1] ?? 0;
  if (total <= 0) return [];
  const offsets = routeStopOffsets(fullPath, serviceStops);

  return grouped.branches.map((branch) => {
    const startIdx = branch.routingStopIndices[0] ?? branch.startStopIndex;
    const endIdx =
      branch.routingStopIndices[branch.routingStopIndices.length - 1] ?? branch.endStopIndex;
    const startOffset = Math.max(0, Math.min(total, offsets[startIdx] ?? 0));
    const endOffset = Math.max(startOffset, Math.min(total, offsets[endIdx] ?? total));
    const rawPath = slicePathByOffsets(fullPath, cumulative, startOffset, endOffset);

    if (grouped.allVariant || !mainPath || mainPath.length < 2) {
      return {
        id: branch.id,
        startStopIndex: branch.startStopIndex,
        endStopIndex: branch.endStopIndex,
        prevFixedStopIndex: branch.prevFixedStopIndex,
        nextFixedStopIndex: branch.nextFixedStopIndex,
        path: rawPath,
        rawPath,
        snapped: false,
        overlapsMainOnly: false,
      };
    }

    const searchRangeOffsets = mainOffsetRangeForBranch(
      mainPath,
      grouped.fixedStops,
      grouped.fixedStopIndices,
      branch,
    );
    const trimmed = trimBranchOverlapWithMain(rawPath, mainPath, {
      hasStartAnchor: branch.prevFixedStopIndex !== null,
      hasEndAnchor: branch.nextFixedStopIndex !== null,
      searchRangeOffsets,
    });

    return {
      id: branch.id,
      startStopIndex: branch.startStopIndex,
      endStopIndex: branch.endStopIndex,
      prevFixedStopIndex: branch.prevFixedStopIndex,
      nextFixedStopIndex: branch.nextFixedStopIndex,
      path: trimmed.path,
      rawPath,
      splitPoint: trimmed.splitPoint,
      mergePoint: trimmed.mergePoint,
      snapped: false,
      overlapsMainOnly: trimmed.overlapsMainOnly,
      collapsedOutAndBack: trimmed.collapsedOutAndBack,
    };
  });
}

/** Validates and normalizes serialized `variantPaths` (shared between client and Worker). */
export function sanitizeVariantPaths(raw: unknown, stopCount: number): VariantBranchPath[] {
  if (!Array.isArray(raw) || stopCount < 2) return [];
  const out: VariantBranchPath[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const startStopIndex = Number(entry.startStopIndex);
    const endStopIndex = Number(entry.endStopIndex);
    if (
      !Number.isInteger(startStopIndex) ||
      !Number.isInteger(endStopIndex) ||
      startStopIndex < 0 ||
      endStopIndex < startStopIndex ||
      endStopIndex >= stopCount
    ) {
      continue;
    }
    const prevRaw = entry.prevFixedStopIndex;
    const nextRaw = entry.nextFixedStopIndex;
    const prevFixedStopIndex =
      prevRaw === null || prevRaw === undefined
        ? null
        : Number.isInteger(Number(prevRaw)) &&
            Number(prevRaw) >= 0 &&
            Number(prevRaw) < startStopIndex
          ? Number(prevRaw)
          : null;
    const nextFixedStopIndex =
      nextRaw === null || nextRaw === undefined
        ? null
        : Number.isInteger(Number(nextRaw)) &&
            Number(nextRaw) > endStopIndex &&
            Number(nextRaw) < stopCount
          ? Number(nextRaw)
          : null;

    const cleanCoords = (value: unknown): [number, number][] | undefined => {
      if (!Array.isArray(value) || value.length > 20000) return undefined;
      const valid = value
        .filter(isValidCoordPair)
        .map(([lat, lon]): [number, number] => [
          Math.round(lat * 1e6) / 1e6,
          Math.round(lon * 1e6) / 1e6,
        ]);
      return valid.length ? valid : undefined;
    };

    const overlapsMainOnly = entry.overlapsMainOnly === true;
    const path = cleanCoords(entry.path) ?? [];
    if (!overlapsMainOnly && path.length < 2) continue;

    const rawPath = cleanCoords(entry.rawPath);
    const splitPoint = isValidCoordPair(entry.splitPoint)
      ? ([
          Math.round(entry.splitPoint[0] * 1e6) / 1e6,
          Math.round(entry.splitPoint[1] * 1e6) / 1e6,
        ] as [number, number])
      : undefined;
    const mergePoint = isValidCoordPair(entry.mergePoint)
      ? ([
          Math.round(entry.mergePoint[0] * 1e6) / 1e6,
          Math.round(entry.mergePoint[1] * 1e6) / 1e6,
        ] as [number, number])
      : undefined;

    out.push({
      id:
        typeof entry.id === "string" && entry.id.trim()
          ? entry.id.trim().slice(0, 64)
          : `variant-${startStopIndex}-${endStopIndex}`,
      startStopIndex,
      endStopIndex,
      prevFixedStopIndex,
      nextFixedStopIndex,
      path: overlapsMainOnly ? [] : path,
      ...(rawPath && rawPath.length >= 2 ? { rawPath } : {}),
      ...(splitPoint ? { splitPoint } : {}),
      ...(mergePoint ? { mergePoint } : {}),
      ...(typeof entry.snapped === "boolean" ? { snapped: entry.snapped } : {}),
      ...(overlapsMainOnly ? { overlapsMainOnly: true } : {}),
      ...(entry.collapsedOutAndBack === true ? { collapsedOutAndBack: true } : {}),
    });
    if (out.length >= 50) break;
  }
  return out;
}

/**
 * Legacy helper kept for compatibility: splits a single route polyline at its
 * ordered stops and marks legs touching a `sometimes` stop.
 */
export function splitRouteBySometimesStops(
  path: readonly [number, number][],
  stops: readonly RouteServiceStop[],
): RouteServiceSegment[] {
  const fullPath = clonePath(path);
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
