// Audyt jakości trasy i diff rozkładu (5.10) — czyste funkcje + CSV.
import type {
  RouteQualityIssue,
  ScheduleDiffResult,
  ScheduleTripSnapshot,
  LineScheduleDiff,
} from "../types";
import { distanceM, bearingDeg } from "../core/geo";

export interface AuditStop {
  name: string;
  lat: number;
  lon: number;
}

const OFF_ROUTE_M = 150;
const STRAIGHT_JUMP_M = 400;
const ZIGZAG_DEG = 120;
const ZIGZAG_MAX_SEG_M = 80;
const LENGTH_MISMATCH_RATIO = 0.35;

function pointToSegmentM(
  pLat: number,
  pLon: number,
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
): number {
  // Płaskie współrzędne lokalne (wystarczy dla odcinków <1 km).
  const kx = 111320 * Math.cos((pLat * Math.PI) / 180);
  const ky = 111320;
  const px = pLon * kx;
  const py = pLat * ky;
  const ax = aLon * kx;
  const ay = aLat * ky;
  const bx = bLon * kx;
  const by = bLat * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distanceToPathM(lat: number, lon: number, path: Array<[number, number]>): number {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const d = pointToSegmentM(lat, lon, path[i - 1][0], path[i - 1][1], path[i][0], path[i][1]);
    if (d < best) best = d;
  }
  return best;
}

/**
 * 5 klas błędów: brak kształtu, przystanek poza trasą, skok prostej,
 * ostry zygzak, rozjazd długości. Każdy problem z lokalizacją do „napraw w edytorze”.
 */
export function routeQualityAudit(input: {
  stops: AuditStop[];
  path: Array<[number, number]>;
  expectedLengthKm?: number;
}): RouteQualityIssue[] {
  const issues: RouteQualityIssue[] = [];
  const { stops, path } = input;

  if (path.length < 2) {
    issues.push({
      kind: "missing-shape",
      message: "Brak kształtu trasy — narysuj lub wczytaj geometrię w edytorze.",
      lat: stops[0]?.lat ?? 50.7714,
      lon: stops[0]?.lon ?? 16.2843,
      severity: "error",
    });
    return issues;
  }

  for (const s of stops) {
    const d = distanceToPathM(s.lat, s.lon, path);
    if (d > OFF_ROUTE_M) {
      issues.push({
        kind: "stop-off-route",
        message: `Przystanek „${s.name}” leży ${Math.round(d)} m od trasy — popraw wierzchołek lub przenieś przystanek.`,
        lat: s.lat,
        lon: s.lon,
        severity: "error",
      });
    }
  }

  for (let i = 1; i < path.length; i++) {
    const d = distanceM(path[i - 1], path[i]);
    if (d > STRAIGHT_JUMP_M) {
      const midLat = (path[i - 1][0] + path[i][0]) / 2;
      const midLon = (path[i - 1][1] + path[i][1]) / 2;
      issues.push({
        kind: "straight-jump",
        message: `Skok ${Math.round(d)} m bez punktów pośrednich (odcinek ${i}) — dodaj wierzchołki w edytorze.`,
        lat: midLat,
        lon: midLon,
        severity: "error",
      });
    }
    if (i >= 2 && d <= ZIGZAG_MAX_SEG_M) {
      const prevD = distanceM(path[i - 2], path[i - 1]);
      if (prevD <= ZIGZAG_MAX_SEG_M && prevD > 1 && d > 1) {
        const b1 = bearingDeg(path[i - 2], path[i - 1]);
        const b2 = bearingDeg(path[i - 1], path[i]);
        let turn = Math.abs(b2 - b1) % 360;
        if (turn > 180) turn = 360 - turn;
        if (turn > ZIGZAG_DEG) {
          issues.push({
            kind: "sharp-zigzag",
            message: `Ostry zwrot ~${Math.round(turn)}° przy punkcie ${i - 1} — sprawdź, czy trasa nie zygzakuje.`,
            lat: path[i - 1][0],
            lon: path[i - 1][1],
            severity: "warning",
          });
        }
      }
    }
  }

  let lenM = 0;
  for (let i = 1; i < path.length; i++) lenM += distanceM(path[i - 1], path[i]);
  if (input.expectedLengthKm && input.expectedLengthKm > 0) {
    const expectedM = input.expectedLengthKm * 1000;
    const ratio = Math.abs(lenM - expectedM) / expectedM;
    if (ratio > LENGTH_MISMATCH_RATIO) {
      issues.push({
        kind: "length-mismatch",
        message: `Długość trasy ${Math.round(lenM / 100)} dm vs rozkład ${Math.round((input.expectedLengthKm ?? 0) * 100)} dm (${Math.round(ratio * 100)}% rozjazdu).`,
        lat: path[0][0],
        lon: path[0][1],
        severity: "warning",
      });
    }
  }

  return issues;
}

/** Diff rozkładu: dodane/usunięte/zmienione/kursy bez zmian (klucz = trip_id, próg 60 s). */
export function scheduleDiff(
  baseline: ScheduleTripSnapshot[],
  current: ScheduleTripSnapshot[],
): ScheduleDiffResult {
  const baseById = new Map(baseline.map((t) => [t.tripId, t]));
  const curById = new Map(current.map((t) => [t.tripId, t]));
  const lines = new Map<string, LineScheduleDiff>();

  const row = (line: string): LineScheduleDiff => {
    let r = lines.get(line);
    if (!r) {
      r = { line, added: 0, removed: 0, changed: 0, unchanged: 0 };
      lines.set(line, r);
    }
    return r;
  };

  for (const [id, cur] of curById) {
    const base = baseById.get(id);
    if (!base) {
      row(cur.line).added++;
    } else if (
      Math.abs(base.startMs - cur.startMs) > 60000 ||
      Math.abs(base.endMs - cur.endMs) > 60000
    ) {
      row(cur.line).changed++;
    } else {
      row(cur.line).unchanged++;
    }
  }
  for (const [id, base] of baseById) {
    if (!curById.has(id)) row(base.line).removed++;
  }

  const sorted = [...lines.values()].sort((a, b) =>
    a.line.localeCompare(b.line, "pl", { numeric: true }),
  );
  return {
    lines: sorted,
    totalAdded: sorted.reduce((s, l) => s + l.added, 0),
    totalRemoved: sorted.reduce((s, l) => s + l.removed, 0),
    totalChanged: sorted.reduce((s, l) => s + l.changed, 0),
  };
}

export function buildScheduleDiffCsv(result: ScheduleDiffResult): string {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const rows: Array<Array<string | number>> = [
    ["Linia", "Dodane", "Usunięte", "Zmienione", "Bez zmian"],
    ...result.lines.map((l) => [l.line, l.added, l.removed, l.changed, l.unchanged]),
    [
      "RAZEM",
      result.totalAdded,
      result.totalRemoved,
      result.totalChanged,
      result.lines.reduce((s, l) => s + l.unchanged, 0),
    ],
  ];
  return "\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
}
