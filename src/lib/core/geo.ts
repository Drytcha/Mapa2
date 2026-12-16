// Geometria: odległości, interpolacja, naprawa dziur kształtu.
export function distanceM(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = ((b[1] - a[1]) * Math.PI) / 180;
  const lat1 = (a[0] * Math.PI) / 180;
  const lat2 = (b[0] * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function distanceCoords(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return distanceM([lat1, lon1], [lat2, lon2]);
}
export function bearingDeg(a: [number, number], b: [number, number]): number {
  const y = Math.sin(((b[1] - a[1]) * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180);
  const x =
    Math.cos((a[0] * Math.PI) / 180) * Math.sin((b[0] * Math.PI) / 180) -
    Math.sin((a[0] * Math.PI) / 180) *
      Math.cos((b[0] * Math.PI) / 180) *
      Math.cos(((b[1] - a[1]) * Math.PI) / 180);
  return (Math.atan2(y, x) * 180) / Math.PI;
}
export function pathLengthM(coords: Array<[number, number]>): number {
  let s = 0;
  for (let i = 1; i < coords.length; i++) s += distanceM(coords[i - 1], coords[i]);
  return s;
}
export function pointAtProgress(
  coords: Array<[number, number]>,
  progress: number,
): [number, number] {
  if (coords.length === 0) return [0, 0];
  if (coords.length === 1) return coords[0];
  const total = pathLengthM(coords);
  if (total === 0) return coords[0];
  let target = Math.min(1, Math.max(0, progress)) * total;
  for (let i = 1; i < coords.length; i++) {
    const seg = distanceM(coords[i - 1], coords[i]);
    if (target <= seg) {
      const t = seg === 0 ? 0 : target / seg;
      return [
        coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
        coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
      ];
    }
    target -= seg;
  }
  return coords[coords.length - 1];
}
/** Naprawa dziur: wstawia punkty pośrednie, gdy skok > 250 m. */
export function repairShapeGaps(coords: Array<[number, number]>): Array<[number, number]> {
  if (coords.length < 2) return coords;
  const out: Array<[number, number]> = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const cur = coords[i];
    const d = distanceM(prev, cur);
    if (d > 250) {
      const steps = Math.ceil(d / 200);
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        out.push([prev[0] + (cur[0] - prev[0]) * t, prev[1] + (cur[1] - prev[1]) * t]);
      }
    }
    out.push(cur);
  }
  return out;
}
export function nearestIndex(coords: Array<[number, number]>, lat: number, lon: number): number {
  let best = 0;
  let bestD = Infinity;
  coords.forEach((c, i) => {
    const d = distanceM(c, [lat, lon]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/**
 * Indeks segmentu (i, i+1), do którego punkt jest najbliżej — do wstawiania
 * wierzchołka po kliknięciu na linię. Rzut equirectangular na płaszczyznę
 * wokół punktu (miasto = małe odległości, błąd pomijalny).
 */
export function nearestSegmentIndex(
  coords: Array<[number, number]>,
  lat: number,
  lon: number,
): number {
  if (coords.length < 2) return 0;
  const kx = Math.cos((lat * Math.PI) / 180) * 111320;
  const ky = 110540;
  const px = 0;
  const py = 0;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = (coords[i][1] - lon) * kx;
    const ay = (coords[i][0] - lat) * ky;
    const bx = (coords[i + 1][1] - lon) * kx;
    const by = (coords[i + 1][0] - lat) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const d = (cx - px) * (cx - px) + (cy - py) * (cy - py);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Douglas-Peucker: upraszczanie ścieżki z tolerancją w metrach. */
function douglasPeucker(
  coords: Array<[number, number]>,
  toleranceM: number,
): Array<[number, number]> {
  if (coords.length <= 2) return coords;
  // Rzut na płaszczyznę lokalną (m) wokół średniej ścieżki.
  let lat0 = 0;
  let lon0 = 0;
  for (const c of coords) {
    lat0 += c[0];
    lon0 += c[1];
  }
  lat0 /= coords.length;
  lon0 /= coords.length;
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320;
  const ky = 110540;
  const pts = coords.map((c) => [(c[1] - lon0) * kx, (c[0] - lat0) * ky] as [number, number]);

  const keep = new Uint8Array(coords.length);
  keep[0] = 1;
  keep[coords.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, coords.length - 1]];
  while (stack.length) {
    const seg = stack.pop()!;
    const [s, e] = seg;
    let maxD = -1;
    let maxI = -1;
    const [ax, ay] = pts[s];
    const [bx, by] = pts[e];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    for (let i = s + 1; i < e; i++) {
      const [px, py] = pts[i];
      let d: number;
      if (len2 === 0) {
        d = Math.hypot(px - ax, py - ay);
      } else {
        let t = ((px - ax) * dx + (py - ay) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      }
      if (d > maxD) {
        maxD = d;
        maxI = i;
      }
    }
    if (maxD > toleranceM && maxI > 0) {
      keep[maxI] = 1;
      stack.push([s, maxI], [maxI, e]);
    }
  }
  const out: Array<[number, number]> = [];
  for (let i = 0; i < coords.length; i++) if (keep[i]) out.push(coords[i]);
  return out;
}

/**
 * Decymowanie do trybu edycji: binary-search DP do ≤ maxW vertices
 * (odchylki < ~tolerancja, w praktyce <5 m) — przy <maxW bez zmian.
 */
export function simplifyForEditing(
  coords: Array<[number, number]>,
  maxW = 120,
): Array<[number, number]> {
  if (coords.length <= maxW) return coords;
  // Binary-search najmniejszej tolerancji dającej ≤ maxW (tolerancja rośnie →
  // punktów mniej; szukamy minimum, żeby nie rozmywać bardziej niż trzeba).
  let lo = 0;
  let hi = 500; // m — górny próg dla najdłuższych kształtów
  let best = douglasPeucker(coords, hi);
  if (best.length > maxW) return best; // patologiczny kształt — best effort
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const out = douglasPeucker(coords, mid);
    if (out.length > maxW) lo = mid;
    else {
      hi = mid;
      best = out;
    }
  }
  return best;
}
