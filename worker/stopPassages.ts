import officialStops from "../src/data/walbrzych-official-stops.json";
import { foldStopKey } from "../src/lib/core/text";
import { distanceCoords } from "../src/lib/core/spatial";

/**
 * Wykrywanie faktycznego przejazdu autobusu przez przystanek.
 *
 * Źródło (zbiorkom) nie publikuje zdarzenia „autobus otworzył drzwi”. Publikuje
 * pozycję i listę nadchodzących przystanków. `upcomingStops[0].sequence` jest
 * licznikiem w kursie: jeśli w ticku t był przystanek k, a w ticku t+1 jest już
 * k+1, to wóz **minął k** w przedziale (t, t+1]. To jest dowód, a nie prognoza.
 *
 * Rozróżnienie przyjazdu i odjazdu jest możliwe tylko wtedy, gdy dwa kolejne
 * fixy wypadły blisko tego samego przystanku: pierwszy daje przyjazd, drugi
 * odjazd (`dwell_s`). W przeciwnym razie znamy wyłącznie moment minięcia
 * (jedno zdarzenie), a nie moment zatrzymania się.
 *
 * Zero interpolacji bez dowodu: gdy przerwa między próbkami jest większa niż
 * `MAX_GAP_MS`, czas przejazdu jest nieznany (`arrived_ms = NULL`) i zostaje
 * tylko przedział niepewności.
 */

/** Przerwa większa niż ta oznacza, że nie wolno twierdzić, kiedy nastąpił przejazd. */
export const MAX_GAP_MS = 180_000;
/** Promień uznania fixu za „przy przystanku”. */
export const NEAR_STOP_M = 25;
/** Wyjście poza ten promień kończy postój. */
export const LEFT_STOP_M = 40;
/**
 * Nazwa pochodzi ze źródła, więc odległość służy wyłącznie do wyboru peronu
 * spośród przystanków o tej samej nazwie — nie do odrzucania dalekiego dojazdu.
 * Limit jest tylko zabezpieczeniem przed absurdalnymi współrzędnymi.
 */
const STOP_NAME_MATCH_M = 5_000;
/** Tolerancja planu: przystanek o planie dalszym niż to nie pasuje do próbki. */
const SCHEDULE_TOLERANCE_MS = 60 * 60_000;

export type PassageMethod = "next_advanced" | "jumped" | "coarse" | "dwell";

/** Zapisany stan wozu z poprzedniego ticku (tabela `vehicle_progress`). */
export interface VehicleProgress {
  vehicleId: string;
  tripId: string | null;
  nextSequence: number;
  nextStopName: string;
  scheduledMs: number | null;
  observedMs: number;
  lat: number;
  lon: number;
  /** Pierwszy fix w promieniu 25 m od następnego przystanku; NULL gdy wóz nie stoi. */
  nearSinceMs: number | null;
}

/** Jedna próbka z bieżącego ticku, sprowadzona do pól potrzebnych detektorowi. */
export interface TickSample {
  vehicleId: string;
  line: string;
  tripId: string | null;
  observedMs: number;
  lat: number;
  lon: number;
  nextSequence: number | null;
  nextStopName: string | null;
  scheduledMs: number | null;
}

/** Wykryty przejazd przystanku (tabela `stop_visits`). */
export interface StopVisit {
  vehicleId: string;
  line: string;
  tripId: string;
  stopSequence: number;
  stopName: string;
  scheduledMs: number | null;
  observedMs: number;
  arrivedMs: number | null;
  departedMs: number | null;
  windowFromMs: number;
  windowToMs: number;
  dwellS: number | null;
  method: PassageMethod;
}

interface StopPoint {
  lat: number;
  lon: number;
}

let stopIndex: Map<string, Array<{ lat: number; lon: number; lines: string[] }>> | null = null;

function getStopIndex() {
  if (stopIndex) return stopIndex;
  const index = new Map<string, Array<{ lat: number; lon: number; lines: string[] }>>();
  for (const stop of officialStops) {
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) continue;
    const key = foldStopKey(stop.name);
    const group = index.get(key) ?? [];
    group.push({ lat: stop.lat, lon: stop.lon, lines: stop.lines ?? [] });
    index.set(key, group);
  }
  stopIndex = index;
  return index;
}

/**
 * Współrzędne przystanku o wskazanej nazwie. Przy dwóch peronach o tej samej
 * nazwie wybierany jest ten najbliższy pozycji wozu — a gdy odległości są
 * zbliżone, wynik jest odrzucany, bo pomyłka peronu zafałszowałaby odległość.
 */
export function findStopPoint(
  stopName: string | null,
  line: string,
  lat: number,
  lon: number,
): StopPoint | null {
  if (!stopName) return null;
  const candidates = (getStopIndex().get(foldStopKey(stopName)) ?? []).filter(
    (stop) => !stop.lines.length || stop.lines.some((value) => value.trim().toUpperCase() === line),
  );
  if (!candidates.length) return null;
  const ranked = candidates
    .map((stop) => ({ stop, distance: distanceCoords(lat, lon, stop.lat, stop.lon) }))
    .sort((a, b) => a.distance - b.distance);
  if (ranked[0].distance > STOP_NAME_MATCH_M) return null;
  if (ranked[1] && ranked[1].distance - ranked[0].distance < 20) return null;
  return { lat: ranked[0].stop.lat, lon: ranked[0].stop.lon };
}

function sameTrip(previous: string | null, current: string | null): boolean {
  if (previous === null || current === null) return true;
  return previous === current;
}

function validSample(sample: TickSample): boolean {
  return (
    Boolean(sample.vehicleId) &&
    Boolean(sample.line) &&
    Number.isFinite(sample.observedMs) &&
    Number.isFinite(sample.lat) &&
    Number.isFinite(sample.lon) &&
    sample.nextSequence !== null &&
    Number.isInteger(sample.nextSequence) &&
    sample.nextSequence >= 0
  );
}

/**
 * Jedno przejście detektora: poprzedni stan wozu + bieżąca próbka → ewentualny
 * przejazd i nowy stan. Funkcja jest czysta, więc test nie potrzebuje D1.
 */
export function detectStopVisit(
  previous: VehicleProgress | null,
  sample: TickSample,
): { visit: StopVisit | null; progress: VehicleProgress | null } {
  // Bliźniacze odrzucenie: bez kursu, bez kolejności i bez geometrii nie ma czego wykrywać.
  if (!validSample(sample)) return { visit: null, progress: null };
  const lat = sample.lat;
  const lon = sample.lon;
  const point = findStopPoint(sample.nextStopName, sample.line, lat, lon);
  const near = Boolean(
    point &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    distanceCoords(lat, lon, point.lat, point.lon) <= NEAR_STOP_M,
  );

  const progress: VehicleProgress = {
    vehicleId: sample.vehicleId,
    tripId: sample.tripId,
    nextSequence: sample.nextSequence!,
    nextStopName: sample.nextStopName ?? "",
    scheduledMs: sample.scheduledMs,
    observedMs: sample.observedMs,
    lat,
    lon,
    nearSinceMs: near ? sample.observedMs : null,
  };

  if (!previous) return { visit: null, progress };
  // Nowy kurs (albo inny identyfikator kursu) to nie przejazd przystanku.
  if (!sameTrip(previous.tripId, sample.tripId))
    return { visit: null, progress: { ...progress, nearSinceMs: null } };
  if (sample.nextSequence! <= previous.nextSequence) {
    // Ta sama kolejność: albo stoi przy przystanku, albo jedzie przed nim.
    const keptSince = previous.nearSinceMs ?? progress.nearSinceMs;
    return { visit: null, progress: { ...progress, nearSinceMs: keptSince } };
  }

  // Kolejność wzrosła → poprzedni przystanek został minięty.
  const gap = sample.observedMs - previous.observedMs;
  const jumped = sample.nextSequence! - previous.nextSequence > 1;
  const previousPoint =
    findStopPoint(previous.nextStopName, sample.line, previous.lat, previous.lon) ?? point;

  let arrivedMs: number | null = null;
  let departedMs: number | null = null;
  let dwellS: number | null = null;
  let method: PassageMethod = jumped ? "jumped" : "next_advanced";

  if (gap > MAX_GAP_MS) {
    // Dziura w danych: znamy tylko przedział, nie moment.
    method = "coarse";
  } else if (previous.nearSinceMs !== null && previousPoint) {
    // Wóz stał przy przystanku w poprzednim ticku → mamy przyjazd i odjazd.
    arrivedMs = previous.nearSinceMs;
    departedMs = sample.observedMs;
    dwellS = Math.round((departedMs - arrivedMs) / 1000);
    method = jumped ? "jumped" : "dwell";
  } else if (previousPoint) {
    // Interpolacja po odległości: ułamek drogi przebytej do przystanku.
    const before = distanceCoords(previous.lat, previous.lon, previousPoint.lat, previousPoint.lon);
    const after = distanceCoords(lat, lon, previousPoint.lat, previousPoint.lon);
    const total = before + after;
    const fraction = total > 0 ? Math.min(1, Math.max(0, before / total)) : 0.5;
    arrivedMs = Math.round(previous.observedMs + fraction * gap);
  }

  const visit: StopVisit = {
    vehicleId: sample.vehicleId,
    line: sample.line,
    tripId: sample.tripId ?? `${sample.line}|${previous.nextSequence}`,
    stopSequence: previous.nextSequence,
    stopName: previous.nextStopName || "—",
    scheduledMs:
      previous.scheduledMs !== null &&
      Math.abs(previous.scheduledMs - sample.observedMs) <= SCHEDULE_TOLERANCE_MS
        ? previous.scheduledMs
        : null,
    observedMs: sample.observedMs,
    arrivedMs,
    departedMs,
    windowFromMs: previous.observedMs,
    windowToMs: sample.observedMs,
    dwellS,
    method,
  };
  return { visit, progress: { ...progress, nearSinceMs: null } };
}

/** Opóźnienie przejazdu w minutach; `null` gdy nie znamy czasu albo planu. */
export function passageDelayMinutes(visit: {
  arrivedMs: number | null;
  scheduledMs: number | null;
}): number | null {
  if (visit.arrivedMs === null || visit.scheduledMs === null) return null;
  return Math.round((visit.arrivedMs - visit.scheduledMs) / 60_000);
}

/** Czy stan trzeba zapisać: zmiana przystanku, kursu, postoju albo upływ czasu. */
export function progressChanged(previous: VehicleProgress | null, next: VehicleProgress): boolean {
  if (!previous) return true;
  if (previous.tripId !== next.tripId) return true;
  if (previous.nextSequence !== next.nextSequence) return true;
  if ((previous.nearSinceMs === null) !== (next.nearSinceMs === null)) return true;
  return next.observedMs - previous.observedMs >= 120_000;
}
