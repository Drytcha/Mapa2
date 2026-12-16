// Edytor tras (5.9): tryby edycji, klucze nadpisań, diff, walidacja, kompaktowanie.
// Czyste funkcje (localStorage tylko przez jawne load/save) — testowalne w node.
import type { LineRouteOverride, LineRouteOverridesFile } from "../types";
import { distanceM } from "../core/geo";
import { sanitizePath } from "./routeEditorGeometry";

export type EditorMode = "vertices" | "draw" | "segment" | "delete" | "box-delete";

export const MAX_OVERRIDE_POINTS = 6000;
export const COMPACT_MAX_POINTS = 6000;

export interface EditBox {
  minLat: number;
  minLon: number;
  maxLat: number;
  maxLon: number;
}

/** Klucz nadpisania: variant:<shape_id> albo direction:<dirId> (nigdy nazwa linii sama). */
export function overrideKey(k: {
  shapeId?: string | null;
  directionId?: number | null;
  lineShort: string;
  variantKey?: string | null;
}): string {
  if (k.shapeId) return `variant:${k.shapeId}`;
  if (k.directionId !== null && k.directionId !== undefined && k.directionId !== 0) {
    return `direction:${k.directionId}`;
  }
  if (k.variantKey) return `variant:${k.variantKey}`;
  return `direction:${k.lineShort}`;
}

/** Ścieżka -> ["lat,lon", ...] z 6 miejscami po przecinku (stabilny zapis JSON). */
export function encodePath(coords: Array<[number, number]>): string[] {
  return coords.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`);
}

export function decodePath(fields: string[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const f of fields) {
    const [a, b] = f.split(",").map(Number);
    if (Number.isFinite(a) && Number.isFinite(b)) out.push([a, b]);
  }
  return out;
}

export function insertVertex(
  coords: Array<[number, number]>,
  index: number,
  lat: number,
  lon: number,
): Array<[number, number]> {
  const out = [...coords];
  const at = Math.max(0, Math.min(out.length, index));
  out.splice(at, 0, [lat, lon]);
  return out;
}

export function moveVertex(
  coords: Array<[number, number]>,
  index: number,
  lat: number,
  lon: number,
): Array<[number, number]> {
  if (index < 0 || index >= coords.length) return coords;
  const out = [...coords];
  out[index] = [lat, lon];
  return out;
}

export function deleteVertex(
  coords: Array<[number, number]>,
  index: number,
): Array<[number, number]> {
  if (coords.length <= 2) return coords; // min. 2 punkty
  if (index < 0 || index >= coords.length) return coords;
  return coords.filter((_, i) => i !== index);
}

/** Usuń odcinek między wierzchołkami [from, to] (inclusive), zostawiając resztę trasy. */
export function deleteSegment(
  coords: Array<[number, number]>,
  from: number,
  to: number,
): Array<[number, number]> {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  if (coords.length <= 2 || a < 0 || b >= coords.length || a === b) return coords;
  const kept = coords.filter((_, i) => i < a || i > b);
  return kept.length >= 2 ? kept : coords;
}

export function deleteInBox(
  coords: Array<[number, number]>,
  box: EditBox,
): Array<[number, number]> {
  const kept = coords.filter(
    ([lat, lon]) => lat < box.minLat || lat > box.maxLat || lon < box.minLon || lon > box.maxLon,
  );
  return kept.length >= 2 ? kept : coords;
}

/** Różnica ścieżek względem oryginału (status nadpisania: lokalna zmiana itd.). */
export function diffPaths(
  original: Array<[number, number]>,
  edited: Array<[number, number]>,
): { added: number; removed: number; changed: number; unchanged: number } {
  const n = Math.min(original.length, edited.length);
  let changed = 0;
  let unchanged = 0;
  for (let i = 0; i < n; i++) {
    const d = distanceM(original[i], edited[i]);
    if (d > 0.5) changed++;
    else unchanged++;
  }
  return {
    added: Math.max(0, edited.length - n),
    removed: Math.max(0, original.length - n),
    changed,
    unchanged,
  };
}

export function pathLengthKm(coords: Array<[number, number]>): number {
  let m = 0;
  for (let i = 1; i < coords.length; i++) m += distanceM(coords[i - 1], coords[i]);
  return m / 1000;
}

/** Kompaktowanie: maks. `max` punktów (co N-ty), zachowując oba krańce. */
export function compactRoute(
  coords: Array<[number, number]>,
  max: number = COMPACT_MAX_POINTS,
): Array<[number, number]> {
  if (coords.length <= max) return coords;
  const step = Math.ceil(coords.length / max);
  const out: Array<[number, number]> = [];
  for (let i = 0; i < coords.length; i += step) out.push(coords[i]);
  const last = coords[coords.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

/** Walidacja nadpisania zgodna z limitem punktów i zakresami geograficznymi. */
export function validateOverride(o: Partial<LineRouteOverride>): string[] {
  const errors: string[] = [];
  if (!o.lineShort || !o.lineShort.trim()) errors.push("Brak oznaczenia linii.");
  if (!o.variantKey || !o.variantKey.trim()) errors.push("Brak klucza wariantu.");
  const path = o.path ?? [];
  if (path.length < 2) errors.push("Trasa musi mieć co najmniej 2 punkty.");
  if (path.length > MAX_OVERRIDE_POINTS)
    errors.push(`Za dużo punktów (${path.length} > ${MAX_OVERRIDE_POINTS}).`);
  for (const [lat, lon] of path) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      errors.push("Niekoncentryczny punkt trasy.");
      break;
    }
    if (lat < 49.0 || lat > 52.0 || lon < 14.0 || lon > 19.0) {
      errors.push(`Punkt poza dopuszczalnym zakresem Polski: ${lat}, ${lon}`);
      break;
    }
    const dec = String(lon).split(".")[1]?.length ?? 0;
    const decLat = String(lat).split(".")[1]?.length ?? 0;
    if (dec > 6 || decLat > 6) {
      errors.push("Współrzędne maksymalnie 6 miejsc po przecinku.");
      break;
    }
  }
  return errors;
}

export function buildOverride(input: {
  lineShort: string;
  shapeId?: string | null;
  directionId?: number | null;
  variantKey?: string | null;
  path: Array<[number, number]>;
  note?: string;
  updatedBy?: string;
  nowIso?: string;
}): LineRouteOverride {
  return {
    lineShort: input.lineShort,
    variantKey: overrideKey(input),
    directionId: input.directionId ?? undefined,
    path: compactRoute(input.path),
    note: input.note,
    updatedAt: input.nowIso ?? new Date().toISOString(),
    updatedBy: input.updatedBy,
  };
}

const OVERRIDES_KEY = "mapplaner.lineOverrides.v1";

export function loadOverridesFile(): LineRouteOverridesFile {
  try {
    const raw = localStorage.getItem(OVERRIDES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LineRouteOverridesFile;
      if (parsed && parsed.version === 1 && parsed.overrides) return parsed;
    }
  } catch {
    /* ignore */
  }
  return { version: 1, updatedAt: new Date().toISOString(), overrides: {} };
}

export function saveOverridesFile(file: LineRouteOverridesFile): void {
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(file));
  // Pole tripShapeOverrides trzymamy też w osobnym kluczu (szybki odczyt
  // przy rysowaniu) — jedno źródło prawdy: plik nadpisań.
  if (file.tripShapeOverrides) {
    saveTripShapeOverrides(file.tripShapeOverrides);
  } else {
    const cur = loadTripShapeOverrides();
    if (Object.keys(cur).length) saveTripShapeOverrides({});
  }
  // Tak samo shapeEdits (edytowane przebiegi) — osobny klucz dla szybkiego
  // wstrzykiwania do store.shapes przy starcie.
  if (file.shapeEdits) {
    saveShapeEdits(file.shapeEdits);
  } else {
    const curEdits = loadShapeEdits();
    if (Object.keys(curEdits).length) saveShapeEdits({});
  }
}

export function upsertOverride(o: LineRouteOverride): LineRouteOverridesFile {
  const file = loadOverridesFile();
  file.overrides[`${o.lineShort}|${o.variantKey}`] = o;
  file.updatedAt = new Date().toISOString();
  saveOverridesFile(file);
  return file;
}

export function removeOverride(lineShort: string, variantKey: string): LineRouteOverridesFile {
  const file = loadOverridesFile();
  delete file.overrides[`${lineShort}|${variantKey}`];
  file.updatedAt = new Date().toISOString();
  saveOverridesFile(file);
  return file;
}

// ---------------------------------------------------------------------------
// Nadpisania TRAS KURSÓW (moduł „Poprawa trasy”): tripId → shapeId.
// Kurs (lub ich zbiór) przenosimy na inny wariant (shape) linii; mapa
// (przebieg kursu, overlay trasy, linie) rysuje wtedy wskazaną trasę.
// ---------------------------------------------------------------------------

const TRIP_OVERRIDES_KEY = "mapplaner.tripShapeOverrides.v1";

/** Cache odczytu (setOverride wywoływane setkami razy przy rysowaniu). */
let tripOvCache: { at: number; map: Record<string, string> } | null = null;
const TRIP_OV_TTL_MS = 600;

export function loadTripShapeOverrides(): Record<string, string> {
  const now = Date.now();
  if (tripOvCache && now - tripOvCache.at < TRIP_OV_TTL_MS) return tripOvCache.map;
  let map: Record<string, string> = {};
  try {
    const raw = localStorage.getItem(TRIP_OVERRIDES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (parsed && typeof parsed === "object") map = parsed;
    }
  } catch {
    /* ignore */
  }
  tripOvCache = { at: now, map };
  return map;
}

function saveTripShapeOverrides(map: Record<string, string>): void {
  localStorage.setItem(TRIP_OVERRIDES_KEY, JSON.stringify(map));
  tripOvCache = { at: Date.now(), map };
}

/** Przenieś kurs na inny shape ("" = przywróć oryginał GTFS). */
export function setTripShapeOverride(tripId: string, shapeId: string): void {
  const map = { ...loadTripShapeOverrides() };
  if (shapeId) map[tripId] = shapeId;
  else delete map[tripId];
  saveTripShapeOverrides(map);
  // Kopię trzymaj w pliku nadpisań — trafia do publikacji (GitHub),
  // dzięki czemu zmiany widać u wszystkich po pobraniu.
  const file = loadOverridesFile();
  const fileMap = { ...(file.tripShapeOverrides ?? {}) };
  if (shapeId) fileMap[tripId] = shapeId;
  else delete fileMap[tripId];
  file.tripShapeOverrides = fileMap;
  file.updatedAt = new Date().toISOString();
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(file));
}

/** Usuń wszystkie nadpisania kursów (np. „Wyczyść dane lokalne” też je czyści). */
export function clearTripShapeOverrides(): void {
  saveTripShapeOverrides({});
  saveShapeEdits({});
  // Wyczyść też pola w pliku — inaczej saveOverridesFile wskrzesiłby je
  // przy kolejnym zapisie (sync klucza z pliku).
  const file = loadOverridesFile();
  delete file.tripShapeOverrides;
  delete file.shapeEdits;
  file.updatedAt = new Date().toISOString();
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(file));
}

// ---------------------------------------------------------------------------
// Edytowane PRZEBIEGI (przesuwanie kształtu na mapie): syntheticId → coords.
// Zapisujemy nowy shape (id „edit:…”) i przypisujemy go kursom przez
// tripShapeOverrides — dzięki temu cała reszta (overlay, warianty, km)
// działa bez zmian, a oryginał GTFS zostaje nietknięty (Przywróć = clear).
// ---------------------------------------------------------------------------

const SHAPE_EDITS_KEY = "mapplaner.shapeEdits.v1";

/** Cache odczytu (jak tripShapeOverrides — TTL 600 ms). */
let shapeEditsCache: { at: number; map: Record<string, Array<[number, number]>> } | null = null;
const SHAPE_EDITS_TTL_MS = 600;

export function loadShapeEdits(): Record<string, Array<[number, number]>> {
  const now = Date.now();
  if (shapeEditsCache && now - shapeEditsCache.at < SHAPE_EDITS_TTL_MS) return shapeEditsCache.map;
  let map: Record<string, Array<[number, number]>> = {};
  try {
    const raw = localStorage.getItem(SHAPE_EDITS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, Array<[number, number]>>;
      if (parsed && typeof parsed === "object") map = parsed;
    }
  } catch {
    /* ignore */
  }
  shapeEditsCache = { at: now, map };
  return map;
}

function saveShapeEdits(map: Record<string, Array<[number, number]>>): void {
  localStorage.setItem(SHAPE_EDITS_KEY, JSON.stringify(map));
  shapeEditsCache = { at: Date.now(), map };
}

/** Nowy unikalny id edytowanego przebiegu (nie koliduje z id GTFS). */
export function newShapeEditId(): string {
  return `edit:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Zapisz edytowany przebieg (zaokrąglenie do 6 miejsc) — klucz shapeEdits
 * + plik nadpisań (publikacja). Zapis wprost, nie przez saveOverridesFile
 * (wzorem setTripShapeOverride), żeby nie ruszać innych pól.
 */
export function setShapeEdit(id: string, coords: Array<[number, number]>): void {
  const rounded = coords.map(
    ([lat, lon]) => [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6] as [number, number],
  );
  const map = { ...loadShapeEdits(), [id]: rounded };
  saveShapeEdits(map);
  const file = loadOverridesFile();
  file.shapeEdits = { ...(file.shapeEdits ?? {}), [id]: rounded };
  file.updatedAt = new Date().toISOString();
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(file));
}

/**
 * Przyjęcie pliku nadpisań (import JSON / pobranie z GitHub) z mergem:
 * nadpisania geometrii — nowszy `updatedAt` wygrywa per klucz;
 * tripShapeOverrides — unia (lokalne nieopublikowane zostają).
 * Zwraca liczbę przyjętych zmian.
 */
export function adoptOverridesFile(remote: LineRouteOverridesFile): number {
  if (remote.version !== 1 || typeof remote.overrides !== "object") return 0;
  const local = loadOverridesFile();
  const overrides = { ...local.overrides };
  let changed = 0;
  for (const [key, ro] of Object.entries(remote.overrides)) {
    const cur = overrides[key];
    if (!cur || (ro.updatedAt && cur.updatedAt && ro.updatedAt > cur.updatedAt)) {
      overrides[key] = ro;
      changed++;
    }
  }
  const tripShapes = { ...(local.tripShapeOverrides ?? {}) };
  for (const [tripId, shapeId] of Object.entries(remote.tripShapeOverrides ?? {})) {
    if (tripShapes[tripId] !== shapeId) {
      tripShapes[tripId] = shapeId;
      changed++;
    }
  }
  // Edytowane przebiegi: unia (lokalne wygrywają przy kolizji id — lokalna
  // edycja jest nowsza niż to, co zdążyło się opublikować).
  const shapeEdits = { ...(local.shapeEdits ?? {}) };
  for (const [editId, coords] of Object.entries(remote.shapeEdits ?? {})) {
    if (!(editId in shapeEdits)) {
      shapeEdits[editId] = coords;
      changed++;
    }
  }
  if (!changed) return 0;
  const file: LineRouteOverridesFile = {
    version: 1,
    updatedAt: new Date().toISOString(),
    overrides,
    tripShapeOverrides: tripShapes,
    shapeEdits: Object.keys(shapeEdits).length ? shapeEdits : undefined,
  };
  saveOverridesFile(file);
  return changed;
}

/**
 * Pobranie opublikowanego pliku nadpisań (raw.githubusercontent — bez tokena).
 * null = brak pliku / brak połączenia.
 */
export async function fetchRemoteOverridesFile(cfg: {
  owner: string;
  repo: string;
  branch: string;
  path: string;
}): Promise<LineRouteOverridesFile | null> {
  try {
    const url = `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${cfg.branch}/${cfg.path}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const parsed = (await res.json()) as LineRouteOverridesFile;
    if (parsed && parsed.version === 1 && typeof parsed.overrides === "object") return parsed;
    return null;
  } catch {
    return null;
  }
}

// ── Sesja edycji przebiegu (5.9) ─────────────────────────────────────────────
// Stan pełnej edycji trasy (tryby + historia + A→B + OSRM). Czyste funkcje
// nad session — historii NIE zapisujemy do localStorage (stary panel też nie).

export type ShapeEditPath = Array<[number, number]>;

export interface ShapeEditStop {
  lat: number;
  lon: number;
  name: string;
}

/** Sesja edycji przebiegu jednego wariantu (nie ma własnego persistu). */
export interface ShapeEditSession {
  /** Ścieżka robocza (edytowana). */
  path: ShapeEditPath;
  /** Oryginał GTFS — tło „Oryginał GTFS w tle". */
  original: ShapeEditPath;
  mode: EditorMode;
  /** Historia cofania (max MAX_EDIT_HISTORY). */
  history: ShapeEditPath[];
  /** Stos ponawiania. */
  future: ShapeEditPath[];
  /** Przyciąganie do dróg (OSRM) — domyślnie włączone. */
  snapToRoads: boolean;
  /** Pokaż oryginał GTFS w tle — domyślnie włączone. */
  showOriginal: boolean;
  segmentStart: number | null;
  segmentEnd: number | null;
  /** Punkty pośrednie rysowane w trybie Fragment A→B. */
  segmentDraft: Array<[number, number]>;
  /** Podgląd zastępowanego fragmentu (prosty lub po OSRM). */
  segmentPreview: ShapeEditPath;
  /** Komunikat „w toku" (OSRM) — null = brak. */
  busy: string | null;
  /** Przystanki wariantu (kolejność kursu) — do narzędzi końców/przystanków. */
  stops: ShapeEditStop[];
}

export const MAX_EDIT_HISTORY = 50;

export function pathsEqual(a: ShapeEditPath, b: ShapeEditPath, tolerance = 1e-6): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i][0] - b[i][0]) > tolerance) return false;
    if (Math.abs(a[i][1] - b[i][1]) > tolerance) return false;
  }
  return true;
}

/**
 * Zapis zmiany ścieżki do historii (jak stary `commitPathChange`):
 * sanitizacja → pomijaj bez zmian → push obecnej na stos → nowa ścieżka,
 * stos `future` wyczyszczony, pojemność MAX_EDIT_HISTORY.
 */
export function commitShapePath(session: ShapeEditSession, next: ShapeEditPath): ShapeEditSession {
  const clean = sanitizePath(next);
  if (pathsEqual(session.path, clean)) return session;
  return {
    ...session,
    path: clean,
    history: [...session.history.slice(-(MAX_EDIT_HISTORY - 1)), session.path],
    future: [],
  };
}

export function undoShapePath(session: ShapeEditSession): ShapeEditSession {
  if (session.history.length === 0) return session;
  const previous = session.history[session.history.length - 1];
  return {
    ...session,
    path: previous,
    history: session.history.slice(0, -1),
    future: [session.path, ...session.future.slice(0, MAX_EDIT_HISTORY - 1)],
  };
}

export function redoShapePath(session: ShapeEditSession): ShapeEditSession {
  if (session.future.length === 0) return session;
  const next = session.future[0];
  return {
    ...session,
    path: next,
    history: [...session.history.slice(-(MAX_EDIT_HISTORY - 1)), session.path],
    future: session.future.slice(1),
  };
}

/** Czyści wybór A→B (draft + podgląd) — przy zmianie trybu / Escape. */
export function resetSegmentSelection(session: ShapeEditSession): ShapeEditSession {
  if (
    session.segmentStart === null &&
    session.segmentEnd === null &&
    session.segmentDraft.length === 0 &&
    session.segmentPreview.length === 0
  ) {
    return session;
  }
  return {
    ...session,
    segmentStart: null,
    segmentEnd: null,
    segmentDraft: [],
    segmentPreview: [],
  };
}
