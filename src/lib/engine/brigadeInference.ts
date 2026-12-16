/**
 * Dopasowanie brygady „próbą i błędem”, gdy rozkład nie rozstrzygnął wozu.
 *
 * Problem (2026-12-08): na żywej mapie bywa wóz bez brygady — nie ma kursu
 * z GTFS-RT, nie ma numeru z rozkładu, a jego okno czasowe pasuje do kilku
 * brygad. `resolveFleetDuties()` zostawiał go wtedy jako `unresolved`
 * („brak brygady”), choć dało się zawęzić kandydatów trzema twardymi filtrami:
 *
 *  1. **linia** — brygada musi w tym dniu obsługiwać linię wozu,
 *  2. **operator** — brygada innego przewoźnika nie może być brygadą tego wozu
 *     (MZUK 01–20/201–204, ŚKA 3xx–5xx),
 *  3. **godzina** — brygada musi mieć w tej chwili kurs albo najwyżej
 *     `MAX_GAP_MINUTES` przerwy; brygada, której okno skończyło się rano,
 *     nie może jechać wieczorem.
 *
 * Reszta to testowanie kandydatów parami (wozy bez brygady × wolne brygady)
 * i przyznanie pary tylko wtedy, gdy jest **jednoznaczna po obu stronach** —
 * dokładnie ten sam warunek, którego używa rozkład (`unambiguousDutyAssignments`).
 * Gdy dwóch wozów walczy o jedną brygadę albo jedna brygada o dwa wozy,
 * nie przypisujemy nic. Zgadywanie byłoby gorsze niż „brak brygady”.
 *
 * Wynik ma status `"inferred"` i własne źródło dowodu, więc UI i historia
 * mogą go pokazać jako **dobrany**, a nie potwierdzony z rozkładu.
 */
import { formatDutyCode } from "../core/text";
import { unambiguousDutyAssignments } from "./dutyAssignment";

const MINUTE = 60_000;

/** Ile minut przerwy brygady nadal znaczy „ta brygada właśnie jeździ”. */
export const MAX_GAP_MINUTES = 45;
/** Tolerancja na opóźnienie wozu względem okna brygady. */
export const WINDOW_SLACK_MS = 20 * MINUTE;
/** Poniżej tylu punktów różnicy dwóch kandydatów to remis, nie dowód. */
export const MIN_SCORE_MARGIN = 15;

export interface InferenceBus {
  vehicleId: string;
  /** Linia wozu (bez spacji, wielkie litery). */
  line: string;
  /** `mzuk` / `ska` / `other` — jak w `LiveBusVehicle.operatorKey`. */
  operatorKey?: string;
  /** Bieżący czas z pozycji GPS wozu (ms). */
  atMs: number;
  /** Rozkładowy start kursu, jeśli znany (GTFS-RT). */
  tripStartMs?: number | null;
  /** Rozkładowy czas następnego przystanku — słabszy dowód, ale nadal czas. */
  scheduledRefMs?: number | null;
  /** Surowy numer podany przez wóz (często licznik, nie brygada). */
  rawBrigade?: string | null;
}

export interface InferenceDuty {
  code: string;
  /** Linia brygady w rozkładzie (np. „11”); pusta, gdy rozkład jej nie podaje. */
  line: string;
  suffix: string;
  operator?: "ska" | "mzuk" | "other";
  servedLines: string[];
  /** Okna kursów brygady jako [start, end] w ms. */
  windows: Array<[number, number]>;
}

export type InferredAssignment = {
  vehicleId: string;
  code: string;
  /** Punkty dowodu — wyżej = lepsze dopasowanie. */
  score: number;
  /** `true`, gdy zgadza się też numer brygady podany przez wóz. */
  suffixMatch: boolean;
  /** Odległość środka okna brygady od czasu wozu (ujemna = wóz przed oknem). */
  minutesOffWindow: number;
};

type Candidate = {
  bus: InferenceBus;
  duty: InferenceDuty;
  score: number;
  suffixMatch: boolean;
  minutesOffWindow: number;
};

/** Kody brygad w jednym zapisie (`5-01` z rozkładu = `5/01` w UI). */
function normalizeCode(code: string): string {
  return formatDutyCode(code, "/").toUpperCase();
}

/**
 * Czy brygada obsługuje linię wozu. Rozkład podaje listę linii brygady —
 * brygady wałbrzyskie jeżdżą wieloliniowo (np. `18/01` obsługuje też linię 11),
 * więc numer brygady nie musi równać się numerowi linii. Dopiero gdy rozkład
 * nie podał żadnej listy, zostaje numer linii brygady.
 */
export function dutyServesLine(duty: InferenceDuty, line: string): boolean {
  const wanted = line.trim().toUpperCase();
  if (duty.servedLines.length)
    return duty.servedLines.some((served) => served.trim().toUpperCase() === wanted);
  return duty.line.trim().toUpperCase() === wanted;
}

/**
 * Czy brygada jeździ o tej godzinie: albo jest w trakcie kursu, albo przerwa
 * między kursami nie przekracza `MAX_GAP_MINUTES`. Brygada, która skończyła
 * rano, wieczorem nie może przejąć wozu.
 */
export function dutyActiveAt(duty: InferenceDuty, atMs: number): boolean {
  if (!duty.windows.length) return true; // brak okien = brak dowodu przeciw
  return duty.windows.some(
    ([start, end]) =>
      atMs >= start - MAX_GAP_MINUTES * MINUTE && atMs <= end + MAX_GAP_MINUTES * MINUTE,
  );
}

/** Najmniejsza odległość czasu wozu od okna brygady (minuty, 0 = w oknie). */
function distanceToWindow(duty: InferenceDuty, atMs: number): number {
  if (!duty.windows.length) return Number.POSITIVE_INFINITY;
  let best = Number.POSITIVE_INFINITY;
  for (const [start, end] of duty.windows) {
    const distance = atMs < start ? start - atMs : atMs > end ? atMs - end : 0;
    if (distance < best) best = distance;
  }
  return best / MINUTE;
}

/** Czy operator wozu i brygady może być ten sam (brak danych po obu stronach = brak dowodu). */
export function operatorCompatible(bus: InferenceBus, duty: InferenceDuty): boolean {
  const dutyOp = duty.operator;
  const busOp = bus.operatorKey;
  if (!dutyOp || dutyOp === "other" || !busOp || busOp === "other") return true;
  return dutyOp === busOp;
}

/**
 * Ocena jednej pary wóz × brygada. Zwraca `null`, gdy para jest niemożliwa —
 * wtedy w ogóle nie wchodzi do losowania.
 */
export function scoreInferencePair(
  bus: InferenceBus,
  duty: InferenceDuty,
  trustedSuffix: string | null,
): Candidate | null {
  const line = bus.line.trim().toUpperCase();
  if (!line || !dutyServesLine(duty, line)) return null;
  if (!operatorCompatible(bus, duty)) return null;
  if (!dutyActiveAt(duty, bus.atMs)) return null;

  const minutesOffWindow = distanceToWindow(duty, bus.atMs);
  if (minutesOffWindow > MAX_GAP_MINUTES) return null;

  const suffixMatch = trustedSuffix !== null && trustedSuffix === duty.suffix;
  // Dowód czasowy: kurs z GTFS-RT jest mocniejszy niż sam następny przystanek.
  let score = 0;
  const start = bus.tripStartMs;
  if (typeof start === "number" && Number.isFinite(start) && duty.windows.length) {
    const nearest = Math.min(...duty.windows.map(([from]) => Math.abs(from - start)));
    if (nearest <= 60_000) score = 100;
    else if (nearest <= 10 * MINUTE) score = 70 - nearest / MINUTE;
  }
  if (
    score === 0 &&
    typeof bus.scheduledRefMs === "number" &&
    Number.isFinite(bus.scheduledRefMs)
  ) {
    score = Math.max(0, 35 - minutesOffWindow);
  }
  // Sama obecność w oknie to najsłabszy dowód, ale wystarcza, gdy nic innego nie ma.
  if (score === 0) score = Math.max(0, 20 - minutesOffWindow);
  if (suffixMatch) score += 45;
  if (duty.line.trim().toUpperCase() === line) score += 5;

  return { bus, duty, score, suffixMatch, minutesOffWindow };
}

/**
 * Wybiera pary wóz ↔ brygada metodą prób i błędów. Wynik jest jednoznaczny po
 * obu stronach i posortowany po `vehicleId`, żeby wywołujący dostał stabilną mapę.
 */
export function inferBrigades(
  buses: readonly InferenceBus[],
  duties: readonly InferenceDuty[],
  options: {
    /** Kody już zajęte przez rozkład — nie wolno ich nikomu dopisać. */
    takenCodes?: Iterable<string>;
    /** Numery z wozu, które dziś się powtarzają (licznik, nie brygada). */
    repeatedSuffixes?: Iterable<string>;
  } = {},
): InferredAssignment[] {
  // Kody brygad występują w dwóch zapisach (`5-01` z rozkładu, `5/01` w UI),
  // więc porównujemy je po normalizacji — inaczej zajęta brygada przechodzi
  // przez filtr i zostaje dopisana drugi raz.
  const taken = new Set([...(options.takenCodes ?? [])].map(normalizeCode));
  const repeated = new Set(options.repeatedSuffixes ?? []);
  const free = duties.filter((duty) => !taken.has(normalizeCode(duty.code)));
  if (!buses.length || !free.length) return [];

  const candidates: Candidate[] = [];
  for (const bus of buses) {
    // Numer z wozu może wskazać brygadę tylko wtedy, gdy dziś się nie powtarza.
    const suffix = inferSuffix(bus, repeated);
    for (const duty of free) {
      const pair = scoreInferencePair(bus, duty, suffix);
      if (pair) candidates.push(pair);
    }
  }

  const chosen = unambiguousDutyAssignments(
    candidates,
    (candidate) => candidate.bus.vehicleId,
    (candidate) => candidate.duty.code,
    (candidate) => candidate.score,
  );
  return chosen
    .map((pair) => ({
      vehicleId: pair.bus.vehicleId,
      code: pair.duty.code,
      score: Math.round(pair.score),
      suffixMatch: pair.suffixMatch,
      minutesOffWindow: Math.round(pair.minutesOffWindow),
    }))
    .sort((a, b) => a.vehicleId.localeCompare(b.vehicleId, "pl", { numeric: true }));
}

/**
 * Ostatnia deska ratunku: **jeden** wóz bez brygady i **jedna** wolna brygada.
 *
 * Realny przypadek (8.12.2026, 20:32): #415 na linii 12 miał w źródle numer
 * 02, ale 12/02 jechał już inny wóz (#313), którego nikt nie dopasował, a 12/01
 * miał potwierdzone #322. Zostawała dokładnie jedna brygada — i to ją trzeba
 * dopisać, zamiast pokazywać „brak brygady”.
 *
 * Warunek bezpieczeństwa: **żaden** inny wóz na tej linii nie może pozostać bez
 * brygady. Jeśli jakikolwiek inny wóz tej linii jest nierozstrzygnięty, ten
 * jeden może należeć właśnie do niego — wtedy nie zgadujemy. Ta sama zasada
 * działa w drugą stronę: jeden wóz i dwie wolne brygady to nadal remis.
 */
export function soleRemainingDuty(
  buses: readonly InferenceBus[],
  duties: readonly InferenceDuty[],
  options: {
    line: string;
    takenCodes?: Iterable<string>;
    /** Wozy tej linii, które rozkład już obsadził (nie liczą się do remisu). */
    settledVehicles?: Iterable<string>;
    repeatedSuffixes?: Iterable<string>;
  },
): InferredAssignment | null {
  const line = options.line.trim().toUpperCase();
  const taken = new Set([...(options.takenCodes ?? [])].map(normalizeCode));
  const settled = new Set(options.settledVehicles ?? []);
  const repeated = new Set(options.repeatedSuffixes ?? []);
  const waiting = buses.filter(
    (bus) => bus.line.trim().toUpperCase() === line && !settled.has(bus.vehicleId),
  );
  // Jeden wóz bez brygady — inaczej nie wiemy, który z nich dostaje wolną brygadę.
  if (waiting.length !== 1) return null;
  const [bus] = waiting;
  const free = duties.filter(
    (duty) => !taken.has(normalizeCode(duty.code)) && dutyActiveAt(duty, bus.atMs),
  );
  // Jedna wolna brygada — dwie znaczą remis.
  if (free.length !== 1) return null;
  const duty = free[0];
  if (!dutyServesLine(duty, line) || !operatorCompatible(bus, duty)) return null;
  const minutesOffWindow = distanceToWindow(duty, bus.atMs);
  if (minutesOffWindow > MAX_GAP_MINUTES) return null;
  const suffix = inferSuffix(bus, repeated);
  return {
    vehicleId: bus.vehicleId,
    code: duty.code,
    score: Math.round(Math.max(0, 20 - minutesOffWindow) + (suffix === duty.suffix ? 45 : 0)),
    suffixMatch: suffix === duty.suffix,
    minutesOffWindow: Math.round(minutesOffWindow),
  };
}

/**
 * Numer brygady z sygnału wozu — tylko wtedy, gdy nie powtarza się dziś na tej
 * linii. Powtórzony numer to licznik wozu, nie brygada (patrz
 * `repeatedSignals()` w `brigadeVerification.ts`).
 */
function inferSuffix(bus: InferenceBus, repeated: Set<string>): string | null {
  const raw = String(bus.rawBrigade ?? "").trim();
  if (!/^\d{1,3}$/.test(raw)) return null;
  const suffix = raw.padStart(2, "0");
  return repeated.has(`${bus.line}|${suffix}`) ? null : suffix;
}
