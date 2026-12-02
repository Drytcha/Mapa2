/**
 * Wbudowane (offline) dane pomocnicze Wałbrzycha — jeden punkt wejścia.
 *
 * Wszystkie pliki JSON z `src/data` są statycznymi migawkami OSM/operatora.
 * Wcześniej trafiały do bundla przez zwykły `import ... from "…json"`, więc
 * Rollup wrzucał je do wspólnego chunku `transit-data` i każdy użytkownik
 * pobierał ~170 kB JSON-u (gzip ~34 kB) jeszcze przed pierwszym rysowaniem mapy.
 *
 * Teraz moduły domenowe używają tego leniwego rejestru:
 *  - dane pobierają się raz na sesję, dopiero gdy dana funkcja ich potrzebuje,
 *  - wynik trafia do pamięci (a nie do ponownego fetcha),
 *  - błąd sieci nie wysadza modułu — zwracamy `null` i kod schodzi do Overpass.
 *
 * `line-route-overrides.json` celowo tu nie trafia: publikowanie edycji tras
 * ma własny, wersjonowany przepływ w `engine/lineRouteOverrides.ts`.
 */

import type { LatLng } from "../routeEditorGeometry";

export interface OfficialStopRow {
  id: number;
  name: string;
  symbol: string;
  lat: number;
  lon: number;
  lines?: string[];
  zone?: string;
}

export interface SignalNodeRow {
  id?: number | string;
  lat?: number;
  lon?: number;
}

export interface TurnaroundRow {
  id: string;
  kind: "roundabout" | "crossing";
  arms: number;
  lat: number;
  lon: number;
}

export interface DutySnapshotPattern {
  id: string;
  label: string;
  sourceDate: string;
  signature: string;
  dates: string[];
  duties: Record<
    string,
    {
      operator?: "ska" | "mzuk" | "other";
      servedLines: string[];
      /** Minutes from the service-day midnight, per line actually driven. */
      windows: Record<string, [number, number][]>;
    }
  >;
}

export interface DutySnapshotFile {
  version: number;
  generatedAt: string;
  zone: string;
  feed: { from: string; to: string };
  routes: string[];
  dutyOperators?: Record<string, "ska" | "mzuk">;
  patterns: DutySnapshotPattern[];
  /**
   * Korekty przewoźnika nałożone na podział z paczek „1 - SKA” / „2 - MZUK”
   * (`src/data/duty-operator-overrides.json`, nakłada je
   * `scripts/build-duty-operators.ts`; np. zgłoszenie dyspozytora). Informacyjne —
   * aplikacja czyta wyłącznie `dutyOperators` i `patterns[].duties[].operator`,
   * które korekta zmienia w tej samej edycji.
   */
  manualCorrections?: Array<{
    /** Kursówka z myślnikiem, np. `15-02`. */
    duty: string;
    /** Wariant dni (`service_id`) dotknięty korektą, np. `387_RS`. */
    serviceId?: string;
    operator: "ska" | "mzuk";
    /** Przewoźnik z paczek przed korektą; `null` = klucza nie było w paczkach. */
    before?: "ska" | "mzuk" | null;
    /** Dla których wariantów dni obowiązuje, np. „RS (dni robocze)”. */
    dayType?: string;
    at: string;
    reason: string;
  }>;
}

/* -------------------------------------------------------------------------- */
/*  Lazy JSON loader                                                          */
/* -------------------------------------------------------------------------- */

type Loader<K extends string> = Record<K, () => Promise<unknown>>;

const loaded = new Map<string, unknown>();
const pending = new Map<string, Promise<unknown>>();

function loadOnce<T>(key: string, load: () => Promise<unknown>): Promise<T | null> {
  if (loaded.has(key)) return Promise.resolve(loaded.get(key) as T);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight as Promise<T | null>;
  const task = load()
    .then((mod) => {
      const value = (mod as { default?: unknown }).default ?? mod;
      loaded.set(key, value);
      return value as T;
    })
    .catch(() => null)
    .finally(() => {
      pending.delete(key);
    });
  pending.set(key, task);
  return task as Promise<T | null>;
}

/** Synchroniczny odczyt — `null` dopóki dane nie zostały wczytane. */
export function peekBuiltInData<T>(key: BuiltInDataKey): T | null {
  return (loaded.get(key) as T | undefined) ?? null;
}

export type BuiltInDataKey = "officialStops" | "signals" | "turnarounds" | "dutySnapshot";

const LOADERS: Loader<BuiltInDataKey> = {
  officialStops: () => import("@/data/walbrzych-official-stops.json"),
  signals: () => import("@/data/walbrzych-signals.json"),
  turnarounds: () => import("@/data/walbrzych-turnarounds.json"),
  dutySnapshot: () => import("@/data/live-duty-snapshot.json"),
};

/** Wczytuje (raz) wybrany plik; `null` gdy sieć/parse zawiodą. */
export function loadBuiltInData<K extends BuiltInDataKey>(
  key: K,
): Promise<
  K extends "officialStops"
    ? OfficialStopRow[]
    : K extends "signals"
      ? SignalNodeRow[]
      : K extends "turnarounds"
        ? TurnaroundRow[]
        : DutySnapshotFile | null
> {
  return loadOnce(key, LOADERS[key]) as never;
}

/**
 * Startuje pobieranie danych w tle, ale nie blokuje wywołującego.
 * Użyteczne tuż po pierwszym renderze: mapa dostaje podkład szybciej,
 * a migawki przystanków/sygnałów są gotowe, gdy użytkownik je otworzy.
 */
export function prefetchBuiltInData(keys: BuiltInDataKey[]): void {
  for (const key of keys) void loadBuiltInData(key);
}

/** Wspólny helper do liczenia zasięgu tras (dla modułów sygnałów/zawracania). */
export type Coords = readonly LatLng[];
