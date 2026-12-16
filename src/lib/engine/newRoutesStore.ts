// Zamknięta baza NOWYCH tras (5.11) — odrębnie od GTFS i nadpisań
// przebiegów (5.9/5.10). Własny klucz localStorage (wzór mapplaner.*),
// czyste CRUD + testy w node (stub localStorage).
import type { NewRoute, NewRouteStop } from "../types";

const KEY = "mapplaner.newRoutes.v1";

export type { NewRoute, NewRouteStop };

/** Nowy unikalny id trasy (`nr:` — nie koliduje z edit:/shape id). */
export function newRouteId(): string {
  return `nr:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function read(): NewRoute[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is NewRoute =>
        Boolean(r) &&
        typeof (r as NewRoute).id === "string" &&
        typeof (r as NewRoute).name === "string",
    );
  } catch {
    return [];
  }
}

function write(list: NewRoute[]): void {
  localStorage.setItem(KEY, JSON.stringify(list));
}

/** Lista tras (kolejność wstawienia). */
export function loadNewRoutes(): NewRoute[] {
  return read();
}

/** Zapis całej listy (load → modyfikacja → saveNewRoutes w panelu). */
export function saveNewRoutes(list: NewRoute[]): void {
  write(list);
}

export function getNewRoute(id: string): NewRoute | null {
  return read().find((r) => r.id === id) ?? null;
}

/** Utwórz lub nadpisz trasę (po id) — zawsze odświeża updatedAt. */
export function upsertNewRoute(route: NewRoute): NewRoute {
  const list = read();
  const next: NewRoute = { ...route, updatedAt: new Date().toISOString() };
  const idx = list.findIndex((r) => r.id === route.id);
  if (idx >= 0) list[idx] = next;
  else list.push(next);
  write(list);
  return next;
}

export function deleteNewRoute(id: string): number {
  const list = read();
  const next = list.filter((r) => r.id !== id);
  if (next.length === list.length) return 0;
  write(next);
  return 1;
}

/** Walidacja przed zapisem: nazwa + ≥2 przystanki + przebieg ≥2 pkt. */
export function validateNewRoute(route: {
  name: string;
  stops: NewRouteStop[];
  path: Array<[number, number]>;
}): string | null {
  if (!route.name.trim()) return "Podaj nazwę trasy.";
  if (route.stops.length < 2) return "Trasa musi mieć co najmniej 2 przystanki.";
  if (route.path.length < 2) return "Narysuj przebieg trasy (min. 2 punkty).";
  return null;
}
