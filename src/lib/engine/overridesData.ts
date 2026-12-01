/**
 * Typy i czysta normalizacja pliku z edycjami tras linii.
 *
 * `lineRouteOverrides.ts` jest importowany także przez Web Worker, więc każdy
 * duży statyczny import w nim trafiał do bundla dwa razy (chunk główny + worker).
 * Ten moduł zawiera wyłącznie typy i funkcje bez zależności od DOM/IDB, dzięki
 * czemu oba konteksty mogą go współdzielić bez duplikowania danych.
 */

export type OverrideScope = "variant" | "direction";

export interface LineRouteOverride {
  lineShort: string;
  variantKey: string;
  /**
   * "direction" = shared master corridor for an entire line direction (auto-sliced for
   * all full & shortened trips going that way). "variant" (or omitted) = single variant.
   */
  scope?: OverrideScope;
  directionId: number;
  firstStopId?: string;
  firstStopName: string;
  lastStopId?: string;
  lastStopName: string;
  path: Array<{ lat: number; lon: number }>;
  note?: string;
  updatedAt: string;
}

export interface LineRouteOverridesFile {
  version: 1;
  updatedAt: string;
  overrides: Record<string, LineRouteOverride>;
}

/** Minimalny, wspólny dla wątków format przekazywany do Workera. */
export interface OverridesWorkerOverlay {
  revision: number;
  saved: Record<string, LineRouteOverride>;
  deleted: string[];
}
