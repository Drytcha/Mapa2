// Nawigacja kierowcy po trasie kursu: pozycja GPS → rzut na trasę,
// kolejny przystanek, pozostałe kilometry, ETA i opóźnienie względem rozkładu.
// Współrzędne liczone w przybliżeniu równoodległościowym (equirectangular)
// wokół średniej szerokości trasy — dla skali miasta błąd jest pomijalny.

export interface NavStop {
  name: string;
  lat: number;
  lon: number;
  /** Rozkładowy odjazd z przystanku (ms) — punkt odniesienia opóźnienia. */
  plannedMs: number;
}

export interface DriverNav {
  title: string;
  color: string;
  stops: NavStop[];
  /** Długość trasy (m). */
  totalM: number;
  startMs: number;
  endMs: number;
}

const R = 6371000;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function haversineM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Buduje nawigację z listy przystanków; null gdy za mało punktów. */
export function buildDriverNav(title: string, color: string, stops: NavStop[]): DriverNav | null {
  if (stops.length < 2) return null;
  let totalM = 0;
  for (let i = 1; i < stops.length; i++) {
    totalM += haversineM(stops[i - 1].lat, stops[i - 1].lon, stops[i].lat, stops[i].lon);
  }
  return {
    title,
    color,
    stops,
    totalM,
    startMs: stops[0].plannedMs,
    endMs: stops[stops.length - 1].plannedMs,
  };
}

export interface RouteProjection {
  /** Przebyta droga od startu trasy (m). */
  alongM: number;
  /** Odległość punktu od trasy (m). */
  distM: number;
  pointLat: number;
  pointLon: number;
  /** Indeks następnego przystanku (ostatni, gdy trasa zakończona). */
  nextStopIdx: number;
  /** Droga po trasie do następnego przystanku (m). */
  distToNextM: number;
}

/** Rzut pozycji na trasę — najbliższy punkt na dowolnym segmencie. */
export function projectOnRoute(nav: DriverNav, lat: number, lon: number): RouteProjection {
  const stops = nav.stops;
  const lat0 = stops[0].lat;
  const lon0 = stops[0].lon;
  const kx = Math.cos(rad(lat0)) * R;
  const ky = R;
  const toXY = (s: { lat: number; lon: number }) => ({
    x: rad(s.lon - lon0) * kx,
    y: rad(s.lat - lat0) * ky,
  });
  const p = { x: rad(lon - lon0) * kx, y: rad(lat - lat0) * ky };

  let best = { alongM: 0, distM: Infinity, pointLat: stops[0].lat, pointLon: stops[0].lon };
  let acc = 0;
  for (let i = 1; i < stops.length; i++) {
    const a = toXY(stops[i - 1]);
    const b = toXY(stops[i]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const len = Math.sqrt(len2);
    let t = len2 > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = a.x + t * dx;
    const cy = a.y + t * dy;
    const d = Math.hypot(p.x - cx, p.y - cy);
    if (d < best.distM) {
      best = {
        alongM: acc + t * len,
        distM: d,
        pointLat: stops[i - 1].lat + (stops[i].lat - stops[i - 1].lat) * t,
        pointLon: stops[i - 1].lon + (stops[i].lon - stops[i - 1].lon) * t,
      };
    }
    acc += len;
  }

  // Następny przystanek: pierwszy z przebytą drogą większą niż rzut.
  let nextStopIdx = stops.length - 1;
  let cum = 0;
  for (let i = 1; i < stops.length; i++) {
    cum += haversineM(stops[i - 1].lat, stops[i - 1].lon, stops[i].lat, stops[i].lon);
    if (cum > best.alongM + 0.5) {
      nextStopIdx = i;
      break;
    }
  }
  const nextCum = stops.slice(1).reduce<number[]>((acc2, _s, idx) => {
    acc2.push(
      (acc2[idx - 1] ?? 0) +
        haversineM(stops[idx].lat, stops[idx].lon, stops[idx + 1].lat, stops[idx + 1].lon),
    );
    return acc2;
  }, []);
  const cumAt = (idx: number) => (idx <= 0 ? 0 : nextCum[idx - 1]);
  const distToNextM = Math.max(0, cumAt(nextStopIdx) - best.alongM);

  return { ...best, nextStopIdx, distToNextM };
}

export interface NavStatus extends RouteProjection {
  /** Pozostała droga do końca (m). */
  remainingM: number;
  /** Szacowany czas dojazdu do końca (ms epoch). */
  etaMs: number;
  /** Opóźnienie względem rozkładu w bieżącym punkcie (min, + = później). */
  delayMin: number;
  nextStopName: string;
}

function plannedAt(nav: DriverNav, alongM: number): number {
  // Rozkładowy czas w punkcie trasy — interpolacja między przystankami.
  const stops = nav.stops;
  let acc = 0;
  for (let i = 1; i < stops.length; i++) {
    const seg = haversineM(stops[i - 1].lat, stops[i - 1].lon, stops[i].lat, stops[i].lon);
    if (acc + seg >= alongM || i === stops.length - 1) {
      const t = seg > 0 ? Math.max(0, Math.min(1, (alongM - acc) / seg)) : 0;
      return stops[i - 1].plannedMs + (stops[i].plannedMs - stops[i - 1].plannedMs) * t;
    }
    acc += seg;
  }
  return nav.endMs;
}

/** Status nawigacji dla bieżącej pozycji i czasu. */
export function navStatus(nav: DriverNav, lat: number, lon: number, nowMs: number): NavStatus {
  const proj = projectOnRoute(nav, lat, lon);
  const remainingM = Math.max(0, nav.totalM - proj.alongM);
  // Prędkość ze rozkładu (dystans / czas przejazdu), z sensownym minimum.
  const schedSec = Math.max(60, (nav.endMs - nav.startMs) / 1000);
  const speed = Math.max(2, nav.totalM / schedSec);
  const etaMs = nowMs + (remainingM / speed) * 1000;
  const planned = plannedAt(nav, proj.alongM);
  const delayMin = Math.round((nowMs - planned) / 60000);
  return {
    ...proj,
    remainingM,
    etaMs,
    delayMin,
    nextStopName: nav.stops[proj.nextStopIdx]?.name ?? "",
  };
}
