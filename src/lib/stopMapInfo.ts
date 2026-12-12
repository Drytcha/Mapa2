/**
 * Informacje o przystankach na mapie — przeniesione ze starej wersji
 * (2f961fc: src/lib/stopMapInfo.ts), przepięte pod obecny schemat
 * GtfsMemoryStore (bez pickupType i ParsedArchiveBase).
 */
import type { BusStop, GtfsMemoryStore } from "./types";

/** Identyfikatory źródłowe, nie numer stanowiska ani wewnętrzny klucz ikony. */
export function stopSourceIds(stop: BusStop): string[] {
  const source = stop.gtfsIds?.length
    ? stop.gtfsIds
    : stop.gtfsId
      ? [stop.gtfsId]
      : stop.snapshotIds?.length
        ? stop.snapshotIds
        : [stop.id];
  return [...new Set(source.map(String).filter(Boolean))];
}

export function stopMapLabel(stop: BusStop): string {
  return `${stop.name} (${stopSourceIds(stop).join(", ")})`;
}

/** OSM direction: bearing in degrees clockwise from north or a cardinal direction. */
export function explicitStopBearing(value?: string): number | null {
  if (!value) return null;
  const input = value.trim().toUpperCase();
  const directions: Record<string, number> = {
    N: 0,
    NE: 45,
    E: 90,
    SE: 135,
    S: 180,
    SW: 225,
    W: 270,
    NW: 315,
  };
  if (Object.prototype.hasOwnProperty.call(directions, input)) return directions[input];
  if (!/^\d+(?:\.\d+)?°?$/.test(input)) return null;
  const number = Number(input.replace("°", ""));
  return number >= 0 && number < 360 ? number : null;
}

function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number | null {
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null;
  const lat = (Math.PI * lat1) / 180;
  const next = (Math.PI * lat2) / 180;
  const dLon = (Math.PI * (lon2 - lon1)) / 180;
  const x = Math.sin(dLon) * Math.cos(next);
  const y = Math.cos(lat) * Math.sin(next) - Math.sin(lat) * Math.cos(next) * Math.cos(dLon);
  if (Math.hypot(x, y) < 0.000003) return null; // less than ~19 m: unreliable
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}

/**
 * Only show an approximate arrow if all known GTFS outgoing directions agree.
 * Obecny schemat stop_times nie ma pickupType (jak stary parser) — nie
 * filtrujemy odjazdów; geometria i tak wymaga zgodności wszystkich kierunków.
 */
export function buildStopDirectionIndex(
  store: Pick<GtfsMemoryStore, "stops" | "stopTimes">,
): Map<string, number> {
  const vectors = new Map<string, Map<string, number>>();
  for (const list of store.stopTimes.values()) {
    for (let i = 0; i < list.length - 1; i++) {
      const current = list[i];
      const a = store.stops.get(current.stopId);
      const b = store.stops.get(list[i + 1].stopId);
      if (!a || !b) continue;
      const choices = vectors.get(current.stopId) ?? new Map<string, number>();
      if (choices.has(list[i + 1].stopId)) continue;
      const direction = bearing(a.stopLat, a.stopLon, b.stopLat, b.stopLon);
      if (direction === null) continue;
      choices.set(list[i + 1].stopId, direction);
      vectors.set(current.stopId, choices);
    }
  }
  const result = new Map<string, number>();
  for (const [id, choices] of vectors) {
    const angles = [...choices.values()];
    const x = angles.reduce((sum, a) => sum + Math.sin((a * Math.PI) / 180), 0);
    const y = angles.reduce((sum, a) => sum + Math.cos((a * Math.PI) / 180), 0);
    const mean = ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
    if (angles.every((a) => Math.abs(((a - mean + 540) % 360) - 180) <= 45))
      result.set(id, Math.round(mean) % 360);
  }
  return result;
}

export function getStopBearing(
  stop: BusStop,
  index: ReadonlyMap<string, number>,
  positions?: GtfsMemoryStore["stops"],
): number | null {
  const explicit = explicitStopBearing(stop.direction);
  if (explicit !== null) return explicit;
  const ids = stopSourceIds(stop);
  if (
    positions &&
    ids.some((id) => {
      const p = positions.get(id);
      if (!p) return true;
      const dy = (p.stopLat - stop.lat) * 111_000;
      const dx = (p.stopLon - stop.lon) * 111_000 * Math.cos((stop.lat * Math.PI) / 180);
      return !Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 80;
    })
  )
    return null;
  const values = ids.map((id) => index.get(id));
  if (!values.length || values.some((v) => v === undefined)) return null;
  const angles = values as number[];
  const x = angles.reduce((s, a) => s + Math.sin((a * Math.PI) / 180), 0),
    y = angles.reduce((s, a) => s + Math.cos((a * Math.PI) / 180), 0);
  const mean = ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
  return angles.every((a) => Math.abs(((a - mean + 540) % 360) - 180) <= 45)
    ? Math.round(mean) % 360
    : null;
}

const indexCache = new WeakMap<GtfsMemoryStore, Map<string, number>>();
export function cachedStopDirectionIndex(store: GtfsMemoryStore): Map<string, number> {
  let index = indexCache.get(store);
  if (!index) {
    index = buildStopDirectionIndex(store);
    indexCache.set(store, index);
  }
  return index;
}
