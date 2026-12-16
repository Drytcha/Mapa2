import routeOverridesFile from "../src/data/line-route-overrides.json";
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
/**
 * Minimalne przesunięcie wozu między dwoma tickami, przy którym wolno zamknąć
 * poprzedni przystanek **kursu szacowanego** (`estimated:*`). W tym trybie numer
 * przystanku bierze się z planu, więc postój na pętli z przesuwającym się planem
 * dawał „przejazd” z dwuminutowym opóźnieniem, choć wóz stał. Dla kursów z feedu
 * kolejność przychodzi z zewnątrz i jest dowodem sama w sobie — tam ten warunek
 * nie obowiązuje (postój 90 s przy jednym przystanku to nadal jeden przejazd).
 */
export const MIN_MOVE_M = 30;
/** Tolerancja planu: przystanek o planie dalszym niż to nie pasuje do próbki. */
const SCHEDULE_TOLERANCE_MS = 60 * 60_000;

/**
 * Najdłuższy postój, który jest jeszcze „obsługą przystanku”. Autobus na pętli
 * stoi tam i 40 minut (przerwa kierowcy), a wtedy `dwell` z poprzedniego ticku
 * dawał 3540 s i opóźnienie +48 min z planu, który dawno się skończył. Dłuższy
 * postój to przerwa, nie przejazd — moment przyjazdu jest nieznany.
 */
const MAX_DWELL_MS = 15 * 60_000;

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
 * Geometria linii, jeśli jest znana (plik `src/data/line-route-overrides.json`,
 * ten sam, z którego korzysta edytor tras i mapa). Linia 30 ma tam pełną trasę
 * (177 punktów, 47 z 49 przystanków w promieniu 60 m), więc kolejność przystanków
 * liczymy **wzdłuż rzeczywistej trasy**, a nie po prostej od startu.
 */
interface RouteOverride {
  lineShort: string;
  path: number[][];
}
// JSON z pliku ma `path: number[][]` (para współrzędnych bez typu krotki).
const routeOverrides = (
  routeOverridesFile as unknown as { overrides: Record<string, RouteOverride> }
).overrides;

const routeCache = new Map<string, RouteOverride[]>();

export function lineRoutes(line: string): RouteOverride[] {
  const wanted = line.trim().toUpperCase();
  if (!wanted) return [];
  const cached = routeCache.get(wanted);
  if (cached) return cached;
  const routes = Object.values(routeOverrides ?? {}).filter(
    (route) => route.lineShort?.trim().toUpperCase() === wanted && Array.isArray(route.path),
  );
  routeCache.set(wanted, routes);
  return routes;
}

/** Rzut punktu na łamaną trasy: numer odcinka i odległość wzdłuż trasy (w metrach). */
export function projectOnPath(
  path: readonly number[][],
  point: { lat: number; lon: number },
): { alongM: number; distanceM: number } | null {
  if (path.length < 2) return null;
  const metresPerDegLat = 111_320;
  const metresPerDegLon = 111_320 * Math.cos((point.lat * Math.PI) / 180);
  let along = 0;
  let best = { alongM: 0, distanceM: Number.POSITIVE_INFINITY };
  for (let i = 0; i < path.length - 1; i += 1) {
    const [aLat, aLon] = path[i];
    const [bLat, bLon] = path[i + 1];
    // Lokalny układ metryczny wokół punktu — wystarcza dla odległości miejskich.
    const ax = (aLon - point.lon) * metresPerDegLon;
    const ay = (aLat - point.lat) * metresPerDegLat;
    const bx = (bLon - point.lon) * metresPerDegLon;
    const by = (bLat - point.lat) * metresPerDegLat;
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSq));
    const closest = Math.hypot(ax + t * dx, ay + t * dy);
    if (closest < best.distanceM) {
      best = { alongM: along + t * Math.sqrt(lengthSq), distanceM: closest };
    }
    along += Math.sqrt(lengthSq);
  }
  return best;
}

/** Punkt trasy oddalony o `alongM` metrów od jej początku (do porównania azymutów). */
function pointAlongPath(
  path: readonly number[][],
  alongM: number,
): { lat: number; lon: number } | null {
  if (path.length < 2 || alongM < 0) return null;
  let travelled = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const [aLat, aLon] = path[i];
    const [bLat, bLon] = path[i + 1];
    const segment = distanceCoords(aLat, aLon, bLat, bLon);
    if (travelled + segment >= alongM) {
      const t = segment === 0 ? 0 : (alongM - travelled) / segment;
      return { lat: aLat + (bLat - aLat) * t, lon: aLon + (bLon - aLon) * t };
    }
    travelled += segment;
  }
  return null;
}

/** Różnica azymutów w stopniach (0–180). */
function angleDiff(a: number, b: number): number {
  const diff = Math.abs(((((a - b) % 360) + 540) % 360) - 180);
  return diff;
}

/**
 * Kolejność i plan przystanków linii bez rozkładu.
 *
 * Linia 30 to nowe połączenie: w paczce GTFS nie ma jeszcze `stop_times`, a
 * źródło pozycji nie podaje ani kursu, ani listy nadchodzących przystanków.
 * Zostaje geometria trasy (plik `line-route-overrides.json`): przystanki leżą
 * **wzdłuż łamanej**, więc kolejność to odległość wzdłuż trasy, a plan — podział
 * czasu kursu proporcjonalnie do tej odległości. Wcześniejsza wersja rzutowała
 * przystanki na jedną prostą od startu; na trasie, która skręca o 90°, gubiła
 * 36 z 49 przystanków. Teraz w planie jest 47 (dwa odrzucone są 78 m od osi).
 *
 * To **szacunek**, ale policzalny: przy prędkości 15–30 km/h błąd planu jest
 * mniejszy niż rozdzielczość „opóźnienia” w minutach, a `tripId` kursu jest
 * oznaczony jako `estimated:<linia>:<start>`, więc nie udaje rozkładu.
 *
 * `startMs` to pierwsza obserwacja kursu, `endMs` — przewidywany koniec.
 * Zwracamy `null`, gdy trasa jest nieznana albo kierunek jest nieoznaczony.
 */
export function estimateLineSchedule(
  line: string,
  from: { lat: number; lon: number },
  startMs: number,
  endMs: number,
  /**
   * Kierunek jazdy z feedu (stopnie, 0 = północ). Linia 30 ma trasę w kształcie
   * pętli: dwa przystanki tej samej linii leżą 100 m od wozu, więc „najbliższy
   * początek trasy” nie mówi, w którą stronę jedzie. Azymut mówi.
   */
  bearing?: number | null,
): LineStop[] | null {
  const stops = lineStops(line);
  if (stops.length < 2 || !Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  if (endMs - startMs < 60_000) return null;

  /*
   * Wybór kierunku: trasa (jeśli jest znana) jest przypięta do pary
   * „pierwszy → ostatni przystanek”. Bierzemy tę, której początek leży najbliżej
   * pierwszej pozycji wozu — bez tego plan mógłby iść w przeciwną stronę.
   * Gdy trasy nie ma w pliku, zostaje dawny kierunek „do najdalszego przystanku”.
   */
  let path: readonly number[][] | null = null;
  let bestDistanceM = Number.POSITIVE_INFINITY;
  for (const route of lineRoutes(line)) {
    // Odległość od **całej łamanej**, nie od jej pierwszego punktu: linia 30
    // jest pętlą, więc wóz w środku trasy stoi 16 m od jej odcinka, ale 10 km
    // od punktu startowego. Wcześniejszy wybór po początku brał zły kierunek.
    const projection = projectOnPath(route.path, from);
    if (!projection) continue;
    if (projection.distanceM < bestDistanceM) {
      bestDistanceM = projection.distanceM;
      path = route.path;
    }
  }
  // Trasa „obok” wozu (np. inny wariant linii) nie jest dowodem kierunku.
  if (path && bestDistanceM > 1_500) path = null;
  if (path && typeof bearing === "number" && Number.isFinite(bearing)) {
    const own = projectOnPath(path, from);
    if (own) {
      // Azymut wozu vs azymut trasy w miejscu, gdzie wóz jest. Przy jeździe
      // „w drugą stronę” różnica jest bliska 180°, więc odwracamy trasę.
      const ahead = pointAlongPath(path, own.alongM + 60);
      if (ahead) {
        const routeBearing =
          (Math.atan2(ahead.lon - from.lon, ahead.lat - from.lat) * 180) / Math.PI;
        if (angleDiff(routeBearing, bearing) > 90) path = [...path].reverse();
      }
    }
  }

  const ordered: Array<{ stop: LineStop; alongM: number }> = [];
  if (path) {
    for (const stop of stops) {
      const projection = projectOnPath(path, stop);
      // Przystanek poza trasą (inny wariant, inna linia w nazwie) nie jest na niej.
      if (!projection || projection.distanceM > 120) continue;
      ordered.push({ stop, alongM: projection.alongM });
    }
    ordered.sort((a, b) => a.alongM - b.alongM);
    /*
     * Wóz mógł wjechać na trasę w środku (np. po przerwie): odcinamy przystanki
     * wyraźnie „za” nim, zostawiając 300 m zapasu na pozycję GPS.
     */
    const own = projectOnPath(path, from);
    if (own) {
      const startIndex = ordered.findIndex((entry) => entry.alongM >= own.alongM - 300);
      if (startIndex > 0) ordered.splice(0, startIndex);
    }
    /*
     * Koniec trasy za ostatnim przystankiem (zjazd do zajezdni) nie należy do
     * kursu — plan kończy się na ostatnim przystanku, który obsługuje linia.
     */
  } else {
    // Dawny wariant: prosta od wozu do najdalszego przystanku.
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
    for (const stop of stops) {
      const dy = stop.lat - from.lat;
      const dx = stop.lon - from.lon;
      const along = dy * Math.cos(heading) + dx * Math.sin(heading);
      const cross = Math.abs(dx * Math.cos(heading) - dy * Math.sin(heading));
      const offAxisM =
        cross *
        Math.hypot(
          111_320 * Math.cos(heading),
          111_320 * Math.cos((from.lat * Math.PI) / 180) * Math.sin(heading),
        );
      if (along >= -0.0005 && offAxisM <= 700) ordered.push({ stop, alongM: along * 111_320 });
    }
    ordered.sort((a, b) => a.alongM - b.alongM);
  }
  if (ordered.length < 2) return null;

  /*
   * Ten sam słupek bywa w źródle dwa razy, pod dwiema nazwami („Wałbrzyska -
   * szpital” i „Wałbrzyska - końcowy” stoją w tym samym miejscu). GPS ich nie
   * rozróżni — 25 m promienia nie rozdzieli 0 m — więc w planie to jeden postój.
   */
  const unique: typeof ordered = [];
  for (const entry of ordered) {
    const duplicate = unique.some(
      (kept) =>
        foldStopKey(kept.stop.name) === foldStopKey(entry.stop.name) ||
        distanceCoords(kept.stop.lat, kept.stop.lon, entry.stop.lat, entry.stop.lon) < 60,
    );
    if (!duplicate) unique.push(entry);
  }
  if (unique.length < 2) return null;

  const total = unique[unique.length - 1].alongM - unique[0].alongM;
  if (total <= 0) return null;
  const span = endMs - startMs;
  return unique.map(({ stop, alongM }) => ({
    name: stop.name,
    lat: stop.lat,
    lon: stop.lon,
    scheduledMs: Math.round(startMs + ((alongM - unique[0].alongM) / total) * span),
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

  /*
   * Kurs szacowany: kolejność pochodzi z planu, nie z feedu, więc rosnąć może
   * także wtedy, gdy wóz stoi (plan „przesuwa się” pod nim). Bez ruchu nie ma
   * dowodu przejazdu — zapisujemy stan, ale nie tworzymy zdarzenia.
   */
  if (
    sample.tripId?.startsWith("estimated:") &&
    distanceCoords(previous.lat, previous.lon, lat, lon) < MIN_MOVE_M
  ) {
    return { visit: null, progress: { ...progress, nearSinceMs: progress.nearSinceMs } };
  }

  // Kolejność wzrosła i wóz się przemieścił → poprzedni przystanek został minięty.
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
  } else if (
    previous.nearSinceMs !== null &&
    previousPoint &&
    sample.observedMs - previous.nearSinceMs <= MAX_DWELL_MS
  ) {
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
