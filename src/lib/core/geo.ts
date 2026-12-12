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
