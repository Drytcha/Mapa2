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

interface IndexedStop {
  /** Nazwa w postaci ze źródła — kierunek kursu pokazujemy tak, jak widzi go pasażer. */
  name: string;
  lat: number;
  lon: number;
  lines: string[];
}

let stopIndex: Map<string, IndexedStop[]> | null = null;

/**
 * Snapshot w repo (`walbrzych-official-stops.json`) powstał 19.11.2026, a linia 30
 * (Wałbrzych – Świebodzice) kursuje od 1.12.2026 — więc nowszych linii w nim nie ma.
 * Bez współrzędnych nie da się policzyć odległości, więc przejazd zostawał bez
 * czasu (`arrived_ms = NULL`). Dlatego indeks uzupełniamy listą przystanków ze
 * źródła (`/stops`), tym razem z numerami linii, które obsługuje.
 */
export function mergeFeedStops(
  rows: ReadonlyArray<{
    name: string;
    lat: number;
    lon: number;
    lines?: readonly string[];
  }>,
): number {
  const index = getStopIndex();
  let added = 0;
  for (const row of rows) {
    if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon) || !row.name?.trim()) continue;
    const key = foldStopKey(row.name);
    const lines = (row.lines ?? []).map((line) => line.trim().toUpperCase()).filter(Boolean);
    const group = index.get(key) ?? [];
    const existing = group.find(
      (stop) => Math.abs(stop.lat - row.lat) < 1e-5 && Math.abs(stop.lon - row.lon) < 1e-5,
    );
    if (existing) {
      for (const line of lines) if (!existing.lines.includes(line)) existing.lines.push(line);
      continue;
    }
    group.push({ name: row.name.trim(), lat: row.lat, lon: row.lon, lines });
    index.set(key, group);
    added += 1;
  }
  if (added) lineStopCache.clear();
  return added;
}

function getStopIndex() {
  if (stopIndex) return stopIndex;
  const index = new Map<string, IndexedStop[]>();
  for (const stop of officialStops) {
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) continue;
    const key = foldStopKey(stop.name);
    const group = index.get(key) ?? [];
    group.push({
      name: stop.name.trim(),
      lat: stop.lat,
      lon: stop.lon,
      lines: (stop.lines ?? []).map((line) => line.trim().toUpperCase()),
    });
    index.set(key, group);
  }
  stopIndex = index;
  return index;
}

/** Tylko do testów: przywraca stan z samego snapshotu. */
export function resetStopIndexForTest(): void {
  stopIndex = null;
  lineStopCache.clear();
}

export interface LineStop {
  name: string;
  lat: number;
  lon: number;
  /**
   * Planowy czas odjazdu z tego przystanku dla obserwowanego kursu — liczony
   * z `startMs` (początek kursu) i geometrii, nie z rozkładu. `null`, gdy nie ma
   * z czego go policzyć (brak `startMs` albo za mało przystanków na linii).
   */
  scheduledMs?: number | null;
}

const lineStopCache = new Map<string, LineStop[]>();

/**
 * Wszystkie przystanki obsługiwane przez linię (z nazwami), w tym te dopisane
 * ze źródła przez `mergeFeedStops()`. Linia 30 nie ma w `positions` ani
 * `headsign`, ani `upcomingStops`, więc kierunek i pierwszy/ostatni przystanek
 * kursu trzeba wyprowadzić właśnie z tej listy.
 */
export function lineStops(line: string): LineStop[] {
  const wanted = line.trim().toUpperCase();
  if (!wanted) return [];
  const cached = lineStopCache.get(wanted);
  if (cached) return cached;
  const stops: LineStop[] = [];
  for (const group of getStopIndex().values()) {
    for (const stop of group) {
      if (stop.lines.length && !stop.lines.includes(wanted)) continue;
      stops.push({ name: stop.name, lat: stop.lat, lon: stop.lon });
    }
  }
  lineStopCache.set(wanted, stops);
  return stops;
}

/**
 * Kolejność i plan przystanków linii bez rozkładu.
 *
 * Linia 30 to nowe połączenie: w paczce GTFS nie ma jeszcze `stop_times`, a
 * źródło pozycji nie podaje ani kursu, ani listy nadchodzących przystanków.
 * Zostaje geometria: przystanki linii leżą wzdłuż trasy, więc rzutowanie ich na
 * kierunek jazdy daje kolejność, a podział czasu kursu proporcjonalnie do
 * odległości — plan. To **szacunek**, ale policzalny i sprawdzalny: przy
 * prędkości 15–30 km/h błąd planu jest mniejszy niż rozdzielczość „opóźnienia”
 * w minutach, a zapis oznacza metodę jako `estimated` zamiast udawać rozkład.
 *
 * `startMs` to pierwszy fix wozu na tej linii w tym kursie (początek obserwacji),
 * a `endMs` — ostatni. Zwracamy `null`, gdy kierunek jest nieoznaczony (wszystkie
 * przystanki w jednym punkcie) albo trasa jest krótsza niż 200 m.
 */
export function estimateLineSchedule(
  line: string,
  from: { lat: number; lon: number },
  startMs: number,
  endMs: number,
): LineStop[] | null {
  const stops = lineStops(line);
  if (stops.length < 2 || !Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  if (endMs - startMs < 60_000) return null;
  // Kierunek: od pozycji startowej do najdalszego przystanku (koniec trasy).
  let farthest = stops[0];
  let bestDistance = -1;
  for (const stop of stops) {
    const distance = distanceCoords(from.lat, from.lon, stop.lat, stop.lon);
    if (distance > bestDistance) {
      bestDistance = distance;
      farthest = stop;
    }
  }
  if (bestDistance < 200) return null;
  const heading = Math.atan2(farthest.lon - from.lon, farthest.lat - from.lat);
  /*
   * Rzut na kierunek jazdy daje kolejność, ale sam w sobie wpuszcza przystanki
   * **obok** trasy: linia 30 łączy dwa miasta, więc przystanki innych linii
   * leżące w tym samym pasie (ale np. 3 km w bok) mają podobne „wzdłuż”.
   * Dlatego odrzucamy wszystko, co jest dalej niż `LINE_CORRIDOR_M` od osi
   * przejazdu — trasa ma być pasem, nie połową województwa.
   */
  const metresPerDegLat = 111_320;
  const metresPerDegLon = 111_320 * Math.cos((from.lat * Math.PI) / 180);
  const LINE_CORRIDOR_M = 700;
  const projected = stops
    .map((stop) => {
      const dy = stop.lat - from.lat;
      const dx = stop.lon - from.lon;
      const along = dy * Math.cos(heading) + dx * Math.sin(heading);
      // Składowa prostopadła do kierunku jazdy — odległość od osi trasy.
      const cross = Math.abs(dx * Math.cos(heading) - dy * Math.sin(heading));
      const offAxisM =
        cross *
        Math.hypot(metresPerDegLat * Math.cos(heading), metresPerDegLon * Math.sin(heading));
      return { stop, along, offAxisM };
    })
    .filter((entry) => entry.along >= -0.0005 && entry.offAxisM <= LINE_CORRIDOR_M)
    .sort((a, b) => a.along - b.along);
  if (projected.length < 2) return null;
  /*
   * Ten sam przystanek bywa w źródle dwa razy („Armii Krajowej -Dworzec Miasto"
   * i „Armii Krajowej - Dworzec Miasto" — 60 m różnicy). W planie to jeden
   * postój, inaczej kurs miałby dwa razy ten sam przystanek pod rząd i liczył
   * podwójne opóźnienie. Sklejamy po złożonej nazwie w promieniu 250 m.
   */
  const unique: typeof projected = [];
  for (const entry of projected) {
    // Ten sam słupek bywa opisany dwiema nazwami („szpital" i „końcowy" w jednym
    // miejscu), a GPS i tak ich nie rozróżni — 25 m promienia nie rozdzieli 0 m.
    const duplicate = unique.some(
      (kept) =>
        foldStopKey(kept.stop.name) === foldStopKey(entry.stop.name) ||
        distanceCoords(kept.stop.lat, kept.stop.lon, entry.stop.lat, entry.stop.lon) < 60,
    );
    if (!duplicate) unique.push(entry);
  }
  if (unique.length < 2) return null;
  const total = unique[unique.length - 1].along - unique[0].along;
  if (total <= 0) return null;
  const span = endMs - startMs;
  return unique.map(({ stop, along }) => ({
    name: stop.name,
    lat: stop.lat,
    lon: stop.lon,
    scheduledMs: Math.round(startMs + ((along - unique[0].along) / total) * span),
  }));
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
  const wanted = line.trim().toUpperCase();
  const candidates = (getStopIndex().get(foldStopKey(stopName)) ?? []).filter(
    (stop) => !stop.lines.length || stop.lines.includes(wanted),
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
