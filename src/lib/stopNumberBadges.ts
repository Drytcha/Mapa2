export interface StopBadgeScreenPoint {
  x: number;
  y: number;
}

export type StopBadgeOffset = [number, number];

const BADGE_SIZE_PX = 22;
const BADGE_GAP_PX = 4;
const BADGE_SPACING_PX = BADGE_SIZE_PX + BADGE_GAP_PX;
const DIRECTIONS: readonly StopBadgeOffset[] = [
  [1, 0],
  [-1, 0],
  [0, -1],
  [0, 1],
  [1, -1],
  [-1, -1],
  [1, 1],
  [-1, 1],
];

/**
 * Moves only stop-number badges whose 22 px boxes would overlap. The earliest
 * stop keeps its original position; later labels fan out in a stable spiral.
 */
export function getStopNumberBadgeOffsets(
  points: readonly StopBadgeScreenPoint[],
): StopBadgeOffset[] {
  const occupied: StopBadgeScreenPoint[] = [];
  const offsets: StopBadgeOffset[] = [];

  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      offsets.push([0, 0]);
      continue;
    }

    let chosen: StopBadgeOffset | null = null;
    for (let ring = 0; ring <= points.length && !chosen; ring += 1) {
      const candidates =
        ring === 0
          ? ([[0, 0]] as StopBadgeOffset[])
          : DIRECTIONS.map(([x, y]): StopBadgeOffset => [
              x * ring * BADGE_SPACING_PX,
              y * ring * BADGE_SPACING_PX,
            ]);

      for (const offset of candidates) {
        const candidate = { x: point.x + offset[0], y: point.y + offset[1] };
        const overlaps = occupied.some(
          (other) =>
            Math.abs(candidate.x - other.x) < BADGE_SPACING_PX &&
            Math.abs(candidate.y - other.y) < BADGE_SPACING_PX,
        );
        if (!overlaps) {
          chosen = offset;
          occupied.push(candidate);
          break;
        }
      }
    }

    const offset: StopBadgeOffset = chosen ?? [0, 0];
    if (!chosen) occupied.push({ x: point.x, y: point.y });
    offsets.push(offset);
  }

  return offsets;
}
