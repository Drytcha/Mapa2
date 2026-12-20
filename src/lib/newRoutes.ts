import { validPath, type Adjustment } from "./routeDrag";
import type { NewRouteViaPoint } from "./newRouteGeometry";
import { routeStops } from "./routePointModel";
import { sanitizeVariantPaths, type VariantBranchPath } from "./sometimesRouteSegments";
/**
 * Planer nowych tras — trasy rysowane przez planistę po przystankach.
 *
 * Grupa jest **jedna i nazwana wprost**: „Nowe trasy (nieautoryzowane)”.
 * Status siedzi w danych (`status: "nieautoryzowana"`), a nie tylko w nazwie
 * grupy, żeby żaden widok nie mógł przypadkiem pokazać takiej trasy jako
 * oficjalnej. Autoryzacja to osobny, świadomy krok — nie efekt uboczny zapisu.
 *
 * Podgląd dostaje każdy z linkiem (albo po zeskanowaniu kodu QR). Zapis wymaga
 * klucza planisty, który nigdy nie trafia do repozytorium.
 */
import { resolveHistoryApiBase } from "./analyticsHistoryStore";
import { idbGetKv, idbSetKv } from "./engine/storage";

export const NEW_ROUTES_GROUP = "Nowe trasy (nieautoryzowane)";
export const NEW_ROUTES_NOTICE = "NOWE TRASY, NIEAUTORYZOWANE";
export const NEW_ROUTE_STATUS = "nieautoryzowana";
export const NEW_ROUTE_STATUS_LABEL = "Nowa trasa — nieautoryzowana";
export const MAX_NEW_ROUTE_VIA_POINTS = 200;

/** Punkt trasy = przystanek z bazy (nazwa jest obowiązkowa). */
export interface NewRoutePoint {
  name: string;
  lat: number;
  lon: number;
  stopId?: string | null;
  /** Obsługiwany tylko na wybranych kursach. */
  sometimes?: boolean;
  /** False only for a geometry-only routing anchor; legacy stops omit it. */
  isStop?: boolean;
}

export interface NewRouteRecord {
  path?: [number, number][];
  /** Independent trimmed polylines for `sometimes` variant stop groups. */
  variantPaths?: VariantBranchPath[];
  /** Non-stop coordinates that OSRM must pass through on their stop leg. */
  viaPoints?: NewRouteViaPoint[];
  slug: string;
  groupName: string;
  line: string;
  label: string;
  note: string;
  status: string;
  points: NewRoutePoint[];
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface NewRouteDraft {
  path?: [number, number][];
  /** Independent trimmed polylines for `sometimes` variant stop groups. */
  variantPaths?: readonly VariantBranchPath[];
  /** Leg-bound OSRM anchors; embedded `isStop:false` points may also be in `points`. */
  viaPoints?: readonly NewRouteViaPoint[];
  slug?: string;
  line: string;
  label?: string;
  note?: string;
  points: readonly NewRoutePoint[];
}

/** Odpowiedź `GET /api/new-routes` (lista) oraz `?slug=` (jedna trasa). */
export interface NewRouteListResult {
  ok: boolean;
  dbConfigured: boolean;
  groupName: string;
  status: string;
  routes: NewRouteRecord[];
}

/*
 * ── Zdarzenia między mapą a panelem ──
 *
 * Panel jest osadzony głęboko w drzewie (`MapInfoSidebar` → widok), a mapa
 * siedzi w rodzeństwie — przekazywanie referencji przez pół aplikacji byłoby
 * trudniejsze do prześledzenia niż jedno nazwane zdarzenie. Nazwy są stałymi,
 * więc literówka w jednym miejscu wyjdzie w typach i w testach, a nie dopiero
 * wtedy, gdy planista nie może dodać przystanku.
 */
export const NEW_ROUTE_POINT_EVENT = "mapa2:new-route-point";
export const NEW_ROUTE_VIA_POINT_EVENT = "mapa2:new-route-via-point";
export type NewRoutePreview = Pick<NewRouteRecord, "line" | "points" | "label"> & {
  path?: [number, number][];
  /** Independent trimmed polylines for `sometimes` variant stop groups. */
  variantPaths?: readonly VariantBranchPath[];
  /** True when <= 1 fixed stop exists and the whole route is variant-only. */
  allVariant?: boolean;
  /** Shown separately from numbered stop markers. */
  viaPoints?: readonly NewRouteViaPoint[];
  /** True when the visible line is only an approximate straight-line draft. */
  estimated?: boolean;
  onAdjust?: (change: Adjustment) => void;
  /** Drag/edit callback for an individual variant branch polyline (P11: B). */
  onAdjustVariant?: (branchId: string, change: Adjustment) => void;
};

export function isNewRouteViaPoint(value: unknown): value is NewRouteViaPoint {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  const lat = Number(entry.lat);
  const lon = Number(entry.lon);
  return (
    Number.isInteger(entry.legIndex) &&
    Number(entry.legIndex) >= 0 &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  );
}

export function sanitizeNewRouteViaPoints(raw: unknown, stopCount: number): NewRouteViaPoint[] {
  if (!Array.isArray(raw) || stopCount < 2) return [];
  const viaPoints: NewRouteViaPoint[] = [];
  for (const item of raw) {
    if (!isNewRouteViaPoint(item)) continue;
    if (item.legIndex >= stopCount - 1) continue;
    viaPoints.push({
      lat: Math.round(Number(item.lat) * 1e6) / 1e6,
      lon: Math.round(Number(item.lon) * 1e6) / 1e6,
      legIndex: item.legIndex,
    });
    if (viaPoints.length >= MAX_NEW_ROUTE_VIA_POINTS) break;
  }
  return viaPoints;
}

export function isNewRoutePoint(value: unknown): value is NewRoutePoint {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.name === "string" &&
    entry.name.trim().length > 0 &&
    Number.isFinite(Number(entry.lat)) &&
    Number.isFinite(Number(entry.lon)) &&
    (entry.sometimes === undefined || typeof entry.sometimes === "boolean") &&
    (entry.isStop === undefined || typeof entry.isStop === "boolean")
  );
}

/** Klucz planisty w `localStorage` — użytkownik wpisuje go raz na urządzeniu. */
const PLANNER_KEY_STORAGE = "mapa2:new-routes:planner-key";

export function readPlannerKey(): string {
  try {
    return localStorage.getItem(PLANNER_KEY_STORAGE)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function writePlannerKey(value: string): void {
  try {
    const trimmed = value.trim();
    if (trimmed) localStorage.setItem(PLANNER_KEY_STORAGE, trimmed);
    else localStorage.removeItem(PLANNER_KEY_STORAGE);
  } catch {
    /* tryb prywatny — klucz zostaje tylko w pamięci wywołującego */
  }
}

/**
 * Bazowy adres API historii/planera. Ten sam Worker obsługuje oba API, więc
 * korzystamy z jednej konfiguracji zamiast dokładać drugą zmienną środowiskową,
 * której nikt by nie ustawił na produkcji.
 */
export function newRoutesApiBase(historyBase?: string | null): string {
  // Bazę liczymy tą samą funkcją co historia: ona zna wyjątki (`self`, `off`,
  // domena Workera, build statyczny na GitHub Pages). Druga, własna reguła
  // rozjechałaby się z nią przy pierwszej zmianie konfiguracji.
  const fallback =
    historyBase !== undefined
      ? (historyBase ?? "")
      : (resolveHistoryApiBase(
          import.meta.env.VITE_HISTORY_API_URL ?? "",
          import.meta.env.VITE_STATIC_PAGES === "1",
          typeof window !== "undefined" ? window.location.hostname : "",
        ) ?? "");
  const raw = (historyBase !== undefined ? (historyBase ?? "") : fallback).trim();
  if (!raw) return "/api/new-routes";
  const base = raw.replace(/\/+$/, "");
  // `VITE_HISTORY_API_URL` wskazuje na `/api/history`; obcinamy CAŁE `/api/history`,
  // inaczej powstaje `/api/api/new-routes`.
  const root = base.endsWith("/api/history")
    ? base.slice(0, -"/api/history".length)
    : base.endsWith("/api")
      ? base.slice(0, -"/api".length)
      : base;
  return `${root}/api/new-routes`;
}

function apiUrl(base: string, query?: Record<string, string>): string {
  if (!query) return base;
  const params = new URLSearchParams(query).toString();
  return params ? `${base}?${params}` : base;
}

function sanitizePoint(raw: unknown): NewRoutePoint | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  const lat = Number(entry.lat);
  const lon = Number(entry.lon);
  const name = typeof entry.name === "string" ? entry.name.trim() : "";
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    name,
    lat,
    lon,
    stopId: typeof entry.stopId === "string" ? entry.stopId : null,
    sometimes: entry.sometimes === true,
    ...(entry.isStop === false ? { isStop: false as const } : {}),
  };
}

/** Normalizacja trasy z API/JSON-a — odrzuca punkty bez nazwy lub współrzędnych. */
export function sanitizeNewRoute(raw: unknown): NewRouteRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  const slug = typeof entry.slug === "string" ? entry.slug.trim() : "";
  if (!slug) return null;
  const points = Array.isArray(entry.points)
    ? entry.points.map(sanitizePoint).filter((point): point is NewRoutePoint => point !== null)
    : [];
  const line = typeof entry.line === "string" ? entry.line.trim() : "";
  const stopCount = routeStops(points).length;
  const variantPaths = sanitizeVariantPaths(entry.variantPaths, stopCount);
  return {
    slug,
    groupName:
      typeof entry.groupName === "string" && entry.groupName.trim()
        ? entry.groupName.trim()
        : NEW_ROUTES_GROUP,
    line,
    label: typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : line,
    note: typeof entry.note === "string" ? entry.note : "",
    // Nie ufamy statusowi z zewnątrz: trasa spoza listy autoryzowanych jest
    // nieautoryzowana, cokolwiek by twierdził payload.
    status: NEW_ROUTE_STATUS,
    points,
    path: validPath(entry.path) ? entry.path : undefined,
    ...(variantPaths.length ? { variantPaths } : {}),
    viaPoints: sanitizeNewRouteViaPoints(entry.viaPoints, stopCount),
    sortOrder: Number.isFinite(Number(entry.sortOrder)) ? Number(entry.sortOrder) : 0,
    createdAt: Number(entry.createdAt ?? 0) || 0,
    updatedAt: Number(entry.updatedAt ?? 0) || 0,
  };
}

export type NewRoutesFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface LoadedNewRoutes {
  routes: NewRouteRecord[];
  /** `false` = nie udało się pobrać listy z serwera (widok musi to powiedzieć). */
  remoteAvailable: boolean;
  /** `false` = Worker nie ma podpiętej bazy (trasy nie są nigdzie zapisane). */
  dbConfigured: boolean;
}

export async function loadNewRoutes(
  base: string,
  fetchImpl: NewRoutesFetch = fetch,
  timeoutMs = 12_000,
): Promise<LoadedNewRoutes> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Lista kafelków nie potrzebuje ciężkiej geometrii wszystkich tras.
    // Pełny zapis (path/via) jest pobierany osobno po `slug`, po wyborze trasy.
    const res = await fetchImpl(apiUrl(base, { summary: "1" }), {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!res.ok) return { routes: [], remoteAvailable: false, dbConfigured: false };
    const payload = (await res.json()) as Partial<NewRouteListResult> & { routes?: unknown };
    const routes = Array.isArray(payload.routes)
      ? payload.routes
          .map(sanitizeNewRoute)
          .filter(
            (route): route is NewRouteRecord =>
              route !== null && routeStops(route.points).length >= 2,
          )
      : [];
    return {
      routes,
      remoteAvailable: true,
      dbConfigured: payload.dbConfigured === true,
    };
  } catch {
    return { routes: [], remoteAvailable: false, dbConfigured: false };
  } finally {
    clearTimeout(timer);
  }
}

export type NewRouteLoad =
  { state: "found"; route: NewRouteRecord } | { state: "missing" } | { state: "unavailable" };

/** Jedna trasa po `slug` — to jest ścieżka użytkownika, który zeskanował QR. */
export async function loadNewRoute(
  base: string,
  slug: string,
  fetchImpl: NewRoutesFetch = fetch,
  timeoutMs = 12_000,
): Promise<NewRouteLoad> {
  if (!isNewRouteSlug(slug)) return { state: "missing" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(apiUrl(base, { slug }), {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (res.status === 404) return { state: "missing" };
    if (!res.ok) return { state: "unavailable" };
    const payload = (await res.json()) as { route?: unknown };
    const route = sanitizeNewRoute(payload.route);
    if (!route || routeStops(route.points).length < 2) return { state: "missing" };
    return { state: "found", route };
  } catch {
    return { state: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

export function isNewRouteSlug(value: unknown): value is string {
  return typeof value === "string" && /^[2-9A-HJKMNP-Z]{6,24}$/.test(value);
}

export type SaveNewRouteResult =
  | { state: "saved"; route: NewRouteRecord }
  | { state: "unauthorized" }
  | { state: "not-configured" }
  | { state: "error"; message: string };

export async function saveNewRoute(
  base: string,
  draft: NewRouteDraft,
  plannerKey: string,
  fetchImpl: NewRoutesFetch = fetch,
): Promise<SaveNewRouteResult> {
  if (!plannerKey.trim()) return { state: "unauthorized" };
  try {
    const res = await fetchImpl(base, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-planner-key": plannerKey.trim(),
      },
      body: JSON.stringify({
        slug: draft.slug,
        groupName: NEW_ROUTES_GROUP,
        line: draft.line,
        label: draft.label,
        note: draft.note ?? "",
        status: NEW_ROUTE_STATUS,
        points: draft.points,
        path: draft.path,
        ...(draft.variantPaths?.length ? { variantPaths: draft.variantPaths } : {}),
        viaPoints: draft.viaPoints ?? [],
      }),
    });
    if (res.status === 401) return { state: "unauthorized" };
    if (res.status === 503) return { state: "not-configured" };
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      return { state: "error", message: payload.error ?? `HTTP ${res.status}` };
    }
    const payload = (await res.json().catch(() => ({}))) as { route?: unknown };
    const route = sanitizeNewRoute(payload.route);
    if (!route) return { state: "error", message: "Serwer nie zwrócił zapisanej trasy" };
    await rememberOwnSlug(route.slug);
    return { state: "saved", route };
  } catch (error) {
    return { state: "error", message: error instanceof Error ? error.message : "Błąd sieci" };
  }
}

export type SaveNewRouteOrderResult =
  | { state: "saved" }
  | { state: "unauthorized" }
  | { state: "not-configured" }
  | { state: "error"; message: string };

/** Zapisuje kolejność kafelków nowych tras dla wszystkich użytkowników. */
export async function saveNewRouteOrder(
  base: string,
  slugs: readonly string[],
  plannerKey: string,
  fetchImpl: NewRoutesFetch = fetch,
): Promise<SaveNewRouteOrderResult> {
  if (!plannerKey.trim()) return { state: "unauthorized" };
  try {
    const res = await fetchImpl(base, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-planner-key": plannerKey.trim(),
      },
      body: JSON.stringify({ action: "reorder", slugs }),
    });
    if (res.status === 401) return { state: "unauthorized" };
    if (res.status === 503) return { state: "not-configured" };
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      return { state: "error", message: payload.error ?? `HTTP ${res.status}` };
    }
    return { state: "saved" };
  } catch (error) {
    return { state: "error", message: error instanceof Error ? error.message : "Błąd sieci" };
  }
}

export type DeleteNewRouteResult =
  | { state: "deleted" }
  | { state: "unauthorized" }
  | { state: "not-configured" }
  | { state: "error"; message: string };

/** Usuwa opublikowaną trasę i unieważnia jej link oraz kod QR. */
export async function deleteNewRoute(
  base: string,
  slug: string,
  plannerKey: string,
  fetchImpl: NewRoutesFetch = fetch,
): Promise<DeleteNewRouteResult> {
  if (!plannerKey.trim()) return { state: "unauthorized" };
  if (!isNewRouteSlug(slug)) return { state: "error", message: "Nieprawidłowy link trasy" };
  try {
    const res = await fetchImpl(apiUrl(base, { slug }), {
      method: "DELETE",
      headers: {
        accept: "application/json",
        "x-planner-key": plannerKey.trim(),
      },
    });
    if (res.status === 401) return { state: "unauthorized" };
    if (res.status === 503) return { state: "not-configured" };
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      return { state: "error", message: payload.error ?? `HTTP ${res.status}` };
    }
    // Usunięcie na serwerze jest już trwałe. Błąd lokalnego magazynu nie może
    // zmienić tego wyniku, dlatego cleanup własnego linku jest najwyżej pomocniczy.
    try {
      await forgetOwnSlug(slug);
    } catch {
      // IndexedDB może być niedostępne w trybie prywatnym.
    }
    return { state: "deleted" };
  } catch (error) {
    return { state: "error", message: error instanceof Error ? error.message : "Błąd sieci" };
  }
}

/**
 * Trasy zapisane z tej przeglądarki. Serwer może być nieosiągalny (albo trasa
 * może zostać usunięta), a planista i tak musi widzieć, co już opublikował.
 * To tylko spis linków — pełna trasa zawsze przychodzi z serwera.
 */
const OWN_SLUGS_KV = "new-routes:own-slugs";

export async function loadOwnSlugs(): Promise<string[]> {
  const stored = await idbGetKv<unknown>(OWN_SLUGS_KV);
  return Array.isArray(stored) ? stored.filter(isNewRouteSlug) : [];
}

async function rememberOwnSlug(slug: string): Promise<void> {
  const current = await loadOwnSlugs();
  if (current.includes(slug)) return;
  await idbSetKv(OWN_SLUGS_KV, [slug, ...current].slice(0, 200));
}

async function forgetOwnSlug(slug: string): Promise<void> {
  const current = await loadOwnSlugs();
  if (!current.includes(slug)) return;
  await idbSetKv(
    OWN_SLUGS_KV,
    current.filter((candidate) => candidate !== slug),
  );
}

/**
 * Link do udostępnienia. GitHub Pages nie ma fallbacku dla dowolnych,
 * dynamicznych ścieżek, więc kierujemy na istniejący plik `/nowe-trasy/` i
 * przekazujemy kod w query stringu. `pages-routes.ts` publikuje ten plik przy
 * buildzie, a Worker nadal obsługuje także starszy format `/nowe-trasy/<slug>`.
 */
export function newRouteSharePath(base: string, slug: string): string {
  const routeList = `${base.replace(/\/+$/, "")}/nowe-trasy/`;
  return `${routeList}?slug=${encodeURIComponent(slug)}`;
}

export function newRouteShareUrl(base: string, slug: string, origin = ""): string {
  return `${origin}${newRouteSharePath(base, slug)}`;
}
