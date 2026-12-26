/**
 * Shared persistence & resolution layer for Planner-edited bus line routes.
 *
 * Visibility for everyone ("widoczność u wszystkich") works across all environments:
 *  1. Bundled `src/data/line-route-overrides.json` is baked into every build (offline-ready).
 *  2. On load, every user (traveler & planner) refreshes the latest published JSON from
 *     either the local dev API (`/api/line-route-overrides`) or the public repository file
 *     on GitHub (`Drytcha/Mapa2` `main/src/data/line-route-overrides.json`), cached in IndexedDB.
 *  3. Planner edits save immediately to IndexedDB (and auto-write to disk when running on the
 *     dev server), and can be published globally to GitHub with one click (fine-grained PAT) or
 *     exported/imported as `line-route-overrides.json`.
 */

import { ROUTE_OVERRIDES_URL } from "../../config/env";
import { reportDiagnostic } from "../core/diagnostics";
import { emitRuntimeEvent, runDeduped } from "../core/runtimeHub";
import { foldStopKey } from "../core/text";
import {
  isValidLatLng,
  sanitizePath,
  sliceCorridorForTrip,
  type LatLng,
} from "../routeEditorGeometry";
import { idbGetKv, idbSetKv } from "./storage";

export const DEFAULT_GITHUB_OWNER = "Drytcha";
export const DEFAULT_GITHUB_REPO = "Mapa2";
export const DEFAULT_GITHUB_BRANCH = "main";
export const DEFAULT_OVERRIDES_REPO_PATH = "src/data/line-route-overrides.json";

const LOCAL_DIFF_KV_KEY = "line_route_overrides_local_diff_v1";
const REMOTE_CACHE_KV_KEY = "line_route_overrides_remote_cache_v1";
const GITHUB_CONFIG_STORAGE_KEY = "mapplaner.githubPublish.v1";
/** Token publikacji żyje tylko w `sessionStorage` (patrz `saveGitHubPublishConfig`). */
const GITHUB_TOKEN_STORAGE_KEY = "mapplaner.githubPublish.token.v1";
const DEV_API_ENDPOINT = "/api/line-route-overrides";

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
  path: LatLng[];
  note?: string;
  updatedAt: string;
}

export interface LineRouteOverridesFile {
  version: 1;
  updatedAt: string;
  overrides: Record<string, LineRouteOverride>;
}

interface LocalDiffState {
  /** Locally saved overrides not yet published to the shared file (or matching it). */
  saved: Record<string, LineRouteOverride>;
  /** Keys explicitly reverted to GTFS locally, awaiting publication. */
  deleted: string[];
}

interface RemoteCacheRecord {
  fetchedAt: number;
  source: "dev-api" | "github-raw" | "github-api" | "custom";
  file: LineRouteOverridesFile;
  /** ETag odpowiedzi, z której pochodzi `file` (warunkowe GET przy kolejnym odświeżeniu). */
  etag?: string;
}

/**
 * Świeżość cache'a zdalnego pliku w tle: plik korekt zmienia się rzadko
 * (publikacja przez planistę), a pobieranie go przy każdym starcie kosztuje
 * ~315 kB i czas. Wersja z cache'a jest używana do 6 h bez sieci; jawne
 * „Odśwież” (`forceFresh`) i tak omija TTL.
 */
export const REMOTE_OVERRIDES_TTL_MS = 6 * 3600_000;

export type OverrideSyncStatus = "none" | "published" | "local-modified" | "local-deleted";

export interface GitHubPublishConfig {
  owner: string;
  repo: string;
  branch: string;
  path: string;
  token: string;
}

export interface PublishResult {
  mode: "dev-api" | "github";
  commitUrl?: string;
  publishedCount: number;
  updatedAt: string;
}

export interface LineRouteOverridesSummary {
  revision: number;
  totalActive: number;
  publishedCount: number;
  pendingLocalCount: number;
  pendingDeleteCount: number;
  devApiAvailable: boolean;
  remoteSource: "bundled" | "dev-api" | "github-raw" | "github-api" | "custom";
  remoteUpdatedAt: string | null;
  lastRemoteFetchAt: number | null;
}

export function normalizeLineShort(lineShort: string): string {
  return lineShort.trim().toUpperCase();
}

export function makeOverrideKey(lineShort: string, variantKey: string): string {
  return `${normalizeLineShort(lineShort)}::${variantKey.trim()}`;
}

export function makeDirectionVariantKey(directionId: number): string {
  return `__DIR_${Math.trunc(directionId)}__`;
}

export function isDirectionOverride(
  override: Pick<LineRouteOverride, "scope" | "variantKey">,
): boolean {
  return override.scope === "direction" || override.variantKey.startsWith("__DIR_");
}

export function sanitizeOverrideEntry(raw: unknown): LineRouteOverride | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const lineShort = typeof obj.lineShort === "string" ? normalizeLineShort(obj.lineShort) : "";
  const variantKey = typeof obj.variantKey === "string" ? obj.variantKey.trim() : "";
  if (!lineShort || !variantKey) return null;

  const rawPath = Array.isArray(obj.path) ? obj.path : [];
  const validPairs = rawPath.filter(isValidLatLng);
  const path = sanitizePath(validPairs);
  if (path.length < 2) return null;

  const directionId =
    typeof obj.directionId === "number" && Number.isFinite(obj.directionId)
      ? Math.trunc(obj.directionId)
      : 0;

  const scope: OverrideScope | undefined =
    obj.scope === "direction" || variantKey.startsWith("__DIR_")
      ? "direction"
      : obj.scope === "variant"
        ? "variant"
        : undefined;

  return {
    lineShort,
    variantKey,
    ...(scope ? { scope } : {}),
    directionId,
    firstStopId:
      typeof obj.firstStopId === "string" && obj.firstStopId.trim()
        ? obj.firstStopId.trim()
        : undefined,
    firstStopName: typeof obj.firstStopName === "string" ? obj.firstStopName.trim() : "",
    lastStopId:
      typeof obj.lastStopId === "string" && obj.lastStopId.trim()
        ? obj.lastStopId.trim()
        : undefined,
    lastStopName: typeof obj.lastStopName === "string" ? obj.lastStopName.trim() : "",
    path,
    note:
      typeof obj.note === "string" && obj.note.trim() ? obj.note.trim().slice(0, 240) : undefined,
    updatedAt:
      typeof obj.updatedAt === "string" && obj.updatedAt.trim()
        ? obj.updatedAt.trim()
        : new Date().toISOString(),
  };
}

export function parseOverridesFile(raw: unknown): LineRouteOverridesFile | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const rawMap = obj.overrides;
  if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return null;

  const overrides: Record<string, LineRouteOverride> = {};
  for (const [k, value] of Object.entries(rawMap as Record<string, unknown>)) {
    const clean = sanitizeOverrideEntry(value);
    if (!clean) continue;
    const key = makeOverrideKey(clean.lineShort, clean.variantKey);
    overrides[key || k] = clean;
  }

  return {
    version: 1,
    updatedAt:
      typeof obj.updatedAt === "string" && obj.updatedAt.trim()
        ? obj.updatedAt.trim()
        : new Date(0).toISOString(),
    overrides,
  };
}

function emptyFile(): LineRouteOverridesFile {
  return {
    version: 1,
    updatedAt: new Date(0).toISOString(),
    overrides: {},
  };
}

let bundledFile: LineRouteOverridesFile = emptyFile();
let bundledLoaded = false;

function tryLoadBundledSyncInNode(): void {
  if (typeof window !== "undefined" || bundledLoaded) return;
  const nodeProc = (
    globalThis as {
      process?: {
        cwd?: () => string;
        getBuiltinModule?: (id: string) => {
          readFileSync?: (p: string, enc: string) => string;
        };
      };
    }
  ).process;
  const fsMod = nodeProc?.getBuiltinModule?.("node:fs");
  if (!fsMod?.readFileSync || !nodeProc?.cwd) return;
  try {
    const rawText = fsMod.readFileSync(
      `${nodeProc.cwd()}/src/data/line-route-overrides.json`,
      "utf8",
    );
    bundledFile = parseOverridesFile(JSON.parse(rawText)) ?? emptyFile();
    bundledLoaded = true;
  } catch {
    /* Fallback to async import */
  }
}

tryLoadBundledSyncInNode();

async function ensureBundledOverridesChunk(): Promise<void> {
  if (bundledLoaded) return;
  bundledLoaded = true;
  try {
    const mod = await import("@/data/line-route-overrides.json");
    const raw = (mod as { default?: unknown }).default ?? mod;
    bundledFile = parseOverridesFile(raw) ?? emptyFile();
  } catch {
    bundledFile = emptyFile();
  }
}

let remoteFile: LineRouteOverridesFile | null = null;
let remoteSource: LineRouteOverridesSummary["remoteSource"] = "bundled";
let lastRemoteFetchAt: number | null = null;
let remoteCacheEtag: string | null = null;
let devApiAvailable = false;
let localDiff: LocalDiffState = { saved: {}, deleted: [] };
let mergedMap = new Map<string, LineRouteOverride>();
let revision = 0;
let initialized = false;
/**
 * Pełny widok korekt wstrzyknięty z wątku głównego (Web Worker).
 *
 * Worker nie ma własnej kopii `line-route-overrides.json` — 219 kB JSON-a
 * pobieranego i parsowanego drugi raz tylko po to, żeby skrócić trasy kursów
 * w planerze. Wątek główny wysyła gotową mapę razem z `revision`.
 */
let injectedBase: Map<string, LineRouteOverride> | null = null;

function basePublishedMap(): Map<string, LineRouteOverride> {
  if (injectedBase) return new Map(injectedBase);
  const out = new Map<string, LineRouteOverride>();
  const source =
    remoteFile &&
    (Date.parse(remoteFile.updatedAt) >= Date.parse(bundledFile.updatedAt) ||
      Object.keys(remoteFile.overrides).length > 0)
      ? remoteFile
      : bundledFile;
  for (const [key, value] of Object.entries(source.overrides)) {
    out.set(key, value);
  }
  return out;
}

function rebuildMerged(emit = true): void {
  const next = basePublishedMap();
  const deletedSet = new Set(localDiff.deleted);
  for (const key of deletedSet) {
    next.delete(key);
  }
  for (const [key, value] of Object.entries(localDiff.saved)) {
    next.set(key, value);
  }
  mergedMap = next;
  revision += 1;
  if (emit) {
    emitRuntimeEvent("routes:overrides-updated", { revision });
  }
}

// W przeglądarce dociągamy wbudowany plik korekt tras w osobnym chunku po starcie,
// żeby nie blokować pierwszego renderowania 634 KB danych JSON.
if (typeof window !== "undefined") {
  const schedule =
    (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback ??
    ((cb: () => void) => window.setTimeout(cb, 120));
  schedule(() => {
    void initLineRouteOverrides().catch((error) => {
      reportDiagnostic("warn", "route-overrides", error, "init");
    });
  });
} else if (bundledLoaded) {
  rebuildMerged(false);
}

export function getOverridesRevision(): number {
  return revision;
}

export interface OverridesWorkerOverlay {
  revision: number;
  saved: Record<string, LineRouteOverride>;
  deleted: string[];
  /**
   * Scalony widok (wbudowany plik + zdalna publikacja + lokalne zmiany).
   * Wysyłany do Workera, żeby nie importował drugi raz 219 kB JSON-a.
   */
  base?: Record<string, LineRouteOverride>;
}

export function exportOverridesOverlay(): OverridesWorkerOverlay {
  return {
    revision,
    saved: localDiff.saved,
    deleted: localDiff.deleted,
    base: Object.fromEntries(mergedMap),
  };
}

export function applyOverridesOverlay(overlay: OverridesWorkerOverlay): void {
  if (overlay.base) {
    injectedBase = new Map(Object.entries(overlay.base));
  }
  localDiff = {
    saved: overlay.saved ?? {},
    deleted: overlay.deleted ?? [],
  };
  rebuildMerged(false);
}

export function getLineRouteOverride(
  lineShort: string,
  variantKey: string,
): LineRouteOverride | null {
  return mergedMap.get(makeOverrideKey(lineShort, variantKey)) ?? null;
}

export function getDirectionOverride(
  lineShort: string,
  directionId: number,
): LineRouteOverride | null {
  return mergedMap.get(makeOverrideKey(lineShort, makeDirectionVariantKey(directionId))) ?? null;
}

export function getDirectionOverrideStatus(
  lineShort: string,
  directionId: number,
): OverrideSyncStatus {
  return getOverrideStatus(lineShort, makeDirectionVariantKey(directionId));
}

export function listDirectionOverridesForLine(lineShort: string): LineRouteOverride[] {
  const line = normalizeLineShort(lineShort);
  if (!line || mergedMap.size === 0) return [];
  const out: LineRouteOverride[] = [];
  for (const override of mergedMap.values()) {
    if (override.lineShort === line && isDirectionOverride(override)) {
      out.push(override);
    }
  }
  out.sort((a, b) => a.directionId - b.directionId);
  return out;
}

export function listLineRouteOverrides(): LineRouteOverride[] {
  return [...mergedMap.values()].sort(
    (a, b) =>
      a.lineShort.localeCompare(b.lineShort, "pl", { numeric: true }) ||
      a.directionId - b.directionId ||
      a.lastStopName.localeCompare(b.lastStopName, "pl"),
  );
}

export function getOverrideStatus(lineShort: string, variantKey: string): OverrideSyncStatus {
  const key = makeOverrideKey(lineShort, variantKey);
  if (localDiff.saved[key]) return "local-modified";
  if (localDiff.deleted.includes(key)) return "local-deleted";
  const published = basePublishedMap();
  if (published.has(key)) return "published";
  return "none";
}

export function getOverridesSummary(): LineRouteOverridesSummary {
  const published = basePublishedMap();
  const pendingDeleteCount = localDiff.deleted.filter((key) => published.has(key)).length;
  return {
    revision,
    totalActive: mergedMap.size,
    publishedCount: published.size,
    pendingLocalCount: Object.keys(localDiff.saved).length,
    pendingDeleteCount,
    devApiAvailable,
    remoteSource,
    remoteUpdatedAt: (remoteFile ?? bundledFile).updatedAt || null,
    lastRemoteFetchAt,
  };
}

/**
 * Resolves the best matching saved route override for a GTFS trip or variant.
 * Matches in priority order:
 *  1. Exact variant `(lineShort, shapeId)` key
 *  2. Exact variant `(lineShort, firstStopId>lastStopId)` key
 *  3. Semantic variant fallback `(lineShort, directionId, firstStop, lastStop)`
 *  4. Shared direction-wide corridor (`scope: "direction"`): automatically scores every
 *     direction corridor of this line against `tripStops` (distinguishing outbound vs
 *     return geometrically even without relying solely on `direction_id`) and slices it
 *     cleanly between the trip's first and last stop while rejecting divergent branches.
 */
export function findLineRouteOverride(params: {
  lineShort: string;
  shapeId?: string | null;
  firstStopId?: string | null;
  lastStopId?: string | null;
  firstStopName?: string | null;
  lastStopName?: string | null;
  directionId?: number;
  tripStops?: ReadonlyArray<{ lat: number; lon: number }>;
}): {
  override: LineRouteOverride;
  exactVariantMatch: boolean;
  matchScope: OverrideScope;
  slicedPath?: LatLng[];
} | null {
  if (mergedMap.size === 0) return null;
  const line = normalizeLineShort(params.lineShort);
  if (!line) return null;

  if (params.shapeId) {
    const byShape = mergedMap.get(makeOverrideKey(line, params.shapeId));
    if (byShape && !isDirectionOverride(byShape)) {
      const sameFirst =
        !byShape.firstStopId || !params.firstStopId || byShape.firstStopId === params.firstStopId;
      const sameLast =
        !byShape.lastStopId || !params.lastStopId || byShape.lastStopId === params.lastStopId;
      return {
        override: byShape,
        exactVariantMatch: sameFirst && sameLast,
        matchScope: "variant",
      };
    }
  }

  if (params.firstStopId && params.lastStopId) {
    const stopPairKey = `${params.firstStopId}>${params.lastStopId}`;
    const byPair = mergedMap.get(makeOverrideKey(line, stopPairKey));
    if (byPair && !isDirectionOverride(byPair)) {
      return { override: byPair, exactVariantMatch: true, matchScope: "variant" };
    }
  }

  const wantedFirstName = params.firstStopName ? foldStopKey(params.firstStopName) : "";
  const wantedLastName = params.lastStopName ? foldStopKey(params.lastStopName) : "";

  for (const override of mergedMap.values()) {
    if (override.lineShort !== line || isDirectionOverride(override)) continue;
    if (params.directionId !== undefined && override.directionId !== params.directionId) {
      continue;
    }
    if (
      params.firstStopId &&
      params.lastStopId &&
      override.firstStopId === params.firstStopId &&
      override.lastStopId === params.lastStopId
    ) {
      return { override, exactVariantMatch: true, matchScope: "variant" };
    }
    if (
      wantedFirstName &&
      wantedLastName &&
      override.firstStopName &&
      override.lastStopName &&
      foldStopKey(override.firstStopName) === wantedFirstName &&
      foldStopKey(override.lastStopName) === wantedLastName
    ) {
      return { override, exactVariantMatch: true, matchScope: "variant" };
    }
  }

  // 4. Shared direction-wide corridor matching (automatic outbound vs return detection).
  const dirOverrides = listDirectionOverridesForLine(line);
  if (dirOverrides.length === 0) return null;

  if (params.tripStops && params.tripStops.length >= 2) {
    let best: {
      override: LineRouteOverride;
      score: number;
      slicedPath: LatLng[];
    } | null = null;

    for (const dirOverride of dirOverrides) {
      const { match, path } = sliceCorridorForTrip(dirOverride.path, params.tripStops);
      if (!match.matched || !path || path.length < 2) continue;
      // Geometric forward-order progression dominates (+1000); matching GTFS directionId
      // is only a gentle tiebreaker (+15) for symmetric edge cases.
      const dirTiebreak =
        params.directionId !== undefined && dirOverride.directionId === params.directionId ? 15 : 0;
      const totalScore = match.score + dirTiebreak;
      if (!best || totalScore > best.score) {
        best = { override: dirOverride, score: totalScore, slicedPath: path };
      }
    }

    if (best) {
      return {
        override: best.override,
        exactVariantMatch: true,
        matchScope: "direction",
        slicedPath: best.slicedPath,
      };
    }
    return null;
  }

  // Fallback when caller does not supply tripStops (e.g. generic line-direction preview).
  if (params.directionId !== undefined) {
    const byDir = getDirectionOverride(line, params.directionId);
    if (byDir) {
      return {
        override: byDir,
        exactVariantMatch: false,
        matchScope: "direction",
      };
    }
  }

  return null;
}

async function persistLocalDiff(): Promise<void> {
  await idbSetKv(LOCAL_DIFF_KV_KEY, localDiff);
}

function buildEffectiveFile(): LineRouteOverridesFile {
  const overrides: Record<string, LineRouteOverride> = {};
  for (const [key, value] of mergedMap.entries()) {
    overrides[key] = value;
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    overrides,
  };
}

function customRemoteUrl(): string | null {
  return ROUTE_OVERRIDES_URL ?? null;
}

function githubRawUrl(
  cfg: Pick<GitHubPublishConfig, "owner" | "repo" | "branch" | "path">,
): string {
  return `https://raw.githubusercontent.com/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/${encodeURIComponent(cfg.branch)}/${cfg.path}?t=${Date.now()}`;
}

function githubApiContentsUrl(
  cfg: Pick<GitHubPublishConfig, "owner" | "repo" | "branch" | "path">,
  includeRef = true,
): string {
  const base = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${cfg.path}`;
  return includeRef ? `${base}?ref=${encodeURIComponent(cfg.branch)}` : base;
}

export function githubWebEditUrl(
  cfg: Pick<GitHubPublishConfig, "owner" | "repo" | "branch" | "path"> = loadGitHubPublishConfig(),
): string {
  return `https://github.com/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/edit/${encodeURIComponent(cfg.branch)}/${cfg.path}`;
}

function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(clean, "base64").toString("utf8");
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function encodeBase64Utf8(text: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(text, "utf8").toString("base64");
  }
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Limit czasu dla pojedynczego wywołania GitHub API.
 *
 * Bez niego „Publikuj” na słabym łączu wisiałoby w nieskończoność: `fetch`
 * czeka domyślnie bez końca, a użytkownik nie dostaje ani sukcesu, ani błędu.
 */
const GITHUB_TIMEOUT_MS = 15_000;

/**
 * `AbortSignal.timeout` zamiast ręcznego `AbortController` + `setTimeout`:
 * platforma sama rozłącza żądanie, nie trzeba pamiętać o `clearTimeout`
 * w `finally`. Sygnał jest też łączony z `init.signal`, gdy wywołujący
 * ma własne anulowanie (np. zamknięcie okna dialogowego).
 */
function githubSignal(init?: RequestInit): AbortSignal {
  const timeout = AbortSignal.timeout(GITHUB_TIMEOUT_MS);
  return init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
}

/**
 * `fetch` do GitHub z limitem czasu i komunikatem po polsku.
 *
 * `onTimeout` jest funkcją, nie stringiem, żeby komunikat mówił, *który* krok
 * się nie udał (odczyt vs zapis) i co zrobić z lokalnymi zmianami.
 */
async function fetchWithGithubTimeout(
  url: string,
  init: RequestInit,
  onTimeout: () => string,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: githubSignal(init) });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(onTimeout());
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Publikacja została anulowana.");
    }
    // Błąd sieci (offline/CORS) — `fetch` rzuca TypeError bez statusu.
    throw new Error(
      "Nie udało się połączyć z GitHub. Sprawdź połączenie z internetem i spróbuj ponownie.",
    );
  }
}

async function fetchJsonWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = 7_000,
): Promise<{ ok: boolean; status: number; json: unknown | null; etag: string | null }> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    const res = await fetch(url, { ...init, signal, cache: "no-store" });
    const etag = res.headers.get("etag");
    // 304 = warunkowe GET z `If-None-Match` potwierdziło, że cache jest aktualny.
    if (res.status === 304) return { ok: false, status: 304, json: null, etag };
    if (!res.ok) return { ok: false, status: res.status, json: null, etag };
    const ct = res.headers.get("content-type") ?? "";
    const text = await res.text();
    if (!text.trim().startsWith("{") && !ct.includes("json")) {
      return { ok: false, status: res.status, json: null, etag };
    }
    return { ok: true, status: res.status, json: JSON.parse(text), etag };
  } catch (error) {
    // Timeout/CORS to normalny stan offline — zapisujemy tylko do diagnostyki.
    reportDiagnostic("warn", "route-overrides", error, url);
    return { ok: false, status: 0, json: null, etag: null };
  }
}

async function tryWriteDevApi(file: LineRouteOverridesFile): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const res = await fetch(DEV_API_ENDPOINT, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(file, null, 2),
    });
    if (res.ok) {
      devApiAvailable = true;
      return true;
    }
  } catch (error) {
    /* Static build or offline — fall through cleanly. */
    reportDiagnostic("warn", "route-overrides", error, "dev-api PUT");
  }
  return false;
}

/**
 * Loads local IndexedDB edits + cached remote overrides, then refreshes the latest
 * shared overrides file in the background so every user sees published route edits.
 */
export async function initLineRouteOverrides(): Promise<void> {
  if (initialized) return;
  initialized = true;

  await runDeduped("lineRouteOverrides:init", async () => {
    const [, storedLocal, storedRemote] = await Promise.all([
      ensureBundledOverridesChunk(),
      idbGetKv<LocalDiffState>(LOCAL_DIFF_KV_KEY),
      idbGetKv<RemoteCacheRecord>(REMOTE_CACHE_KV_KEY),
    ]);

    if (storedLocal && typeof storedLocal === "object") {
      const cleanSaved: Record<string, LineRouteOverride> = {};
      for (const [k, raw] of Object.entries(storedLocal.saved ?? {})) {
        const clean = sanitizeOverrideEntry(raw);
        if (clean) cleanSaved[makeOverrideKey(clean.lineShort, clean.variantKey) || k] = clean;
      }
      localDiff = {
        saved: cleanSaved,
        deleted: Array.isArray(storedLocal.deleted)
          ? storedLocal.deleted.filter((k): k is string => typeof k === "string")
          : [],
      };
    }

    if (storedRemote?.file) {
      const parsed = parseOverridesFile(storedRemote.file);
      if (parsed) {
        remoteFile = parsed;
        remoteSource = storedRemote.source;
        lastRemoteFetchAt = storedRemote.fetchedAt;
        remoteCacheEtag = storedRemote.etag ?? null;
      }
    }

    rebuildMerged(true);

    if (typeof window !== "undefined") {
      void refreshRemoteLineRouteOverrides(false);
    }
  });
}

/**
 * Fetches the latest shared `line-route-overrides.json` visible to all users.
 * Priority: local dev API -> custom `VITE_ROUTE_OVERRIDES_URL` -> GitHub raw / API.
 */
export async function refreshRemoteLineRouteOverrides(
  forceFresh = true,
): Promise<{ ok: boolean; source: LineRouteOverridesSummary["remoteSource"]; count: number }> {
  if (typeof window === "undefined") {
    return { ok: false, source: remoteSource, count: mergedMap.size };
  }

  // Tło (start aplikacji) nie pobiera pliku, który mamy świeży w cache'u:
  // ani pełnego GET-a, ani zapytań kaskadowych. Jawne odświeżenie omija TTL.
  if (
    !forceFresh &&
    lastRemoteFetchAt !== null &&
    Date.now() - lastRemoteFetchAt < REMOTE_OVERRIDES_TTL_MS &&
    remoteFile
  ) {
    return { ok: true, source: remoteSource, count: Object.keys(remoteFile.overrides).length };
  }

  return runDeduped(`lineRouteOverrides:refresh:${forceFresh ? "fresh" : "bg"}`, async () => {
    const cfg = loadGitHubPublishConfig();

    const persistRemote = async (
      source: RemoteCacheRecord["source"],
      file: LineRouteOverridesFile,
      etag: string | null,
    ) => {
      lastRemoteFetchAt = Date.now();
      remoteCacheEtag = etag;
      await idbSetKv<RemoteCacheRecord>(REMOTE_CACHE_KV_KEY, {
        fetchedAt: lastRemoteFetchAt,
        source,
        file,
        ...(etag ? { etag } : {}),
      });
    };

    // 1. Local dev server middleware (present during `npm run dev` or custom backend)
    const devRes = await fetchJsonWithTimeout(DEV_API_ENDPOINT, undefined, 2_500);
    if (devRes.ok) {
      const parsed = parseOverridesFile(devRes.json);
      if (parsed) {
        devApiAvailable = true;
        remoteFile = parsed;
        remoteSource = "dev-api";
        await persistRemote("dev-api", parsed, devRes.etag);
        rebuildMerged(true);
        return { ok: true, source: "dev-api", count: Object.keys(parsed.overrides).length };
      }
    }

    // 2. Optional custom URL override
    const customUrl = customRemoteUrl();
    if (customUrl) {
      const customHeaders =
        remoteSource === "custom" && remoteCacheEtag
          ? { headers: { "If-None-Match": remoteCacheEtag } }
          : undefined;
      const res = await fetchJsonWithTimeout(customUrl, customHeaders);
      if (res.status === 304 && remoteFile && remoteSource === "custom") {
        await persistRemote("custom", remoteFile, remoteCacheEtag);
        return { ok: true, source: "custom", count: Object.keys(remoteFile.overrides).length };
      }
      const parsed = res.ok ? parseOverridesFile(res.json) : null;
      if (parsed) {
        remoteFile = parsed;
        remoteSource = "custom";
        await persistRemote("custom", parsed, res.etag);
        rebuildMerged(true);
        return { ok: true, source: "custom", count: Object.keys(parsed.overrides).length };
      }
    }

    // 3. GitHub API (zero CDN lag when refreshing explicitly or token is configured)
    if (forceFresh || cfg.token) {
      const headers: Record<string, string> = {
        Accept: "application/vnd.github+json",
      };
      if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
      const apiRes = await fetchJsonWithTimeout(githubApiContentsUrl(cfg, true), { headers });
      if (apiRes.ok && apiRes.json && typeof apiRes.json === "object") {
        const body = apiRes.json as { content?: string };
        if (typeof body.content === "string") {
          try {
            const parsed = parseOverridesFile(JSON.parse(decodeBase64Utf8(body.content)));
            if (parsed) {
              remoteFile = parsed;
              remoteSource = "github-api";
              // ETag API zależy od uwierzytelnienia — zapisujemy tylko anonimowy.
              await persistRemote("github-api", parsed, cfg.token ? null : apiRes.etag);
              rebuildMerged(true);
              return {
                ok: true,
                source: "github-api",
                count: Object.keys(parsed.overrides).length,
              };
            }
          } catch {
            /* Fall back to raw.githubusercontent.com */
          }
        }
      }
    }

    // 4. GitHub Raw (public, CORS-enabled, no rate-limit for anonymous visitors)
    const rawHeaders =
      remoteSource === "github-raw" && remoteCacheEtag
        ? { headers: { "If-None-Match": remoteCacheEtag } }
        : undefined;
    const rawRes = await fetchJsonWithTimeout(githubRawUrl(cfg), rawHeaders);
    if (rawRes.status === 304 && remoteFile && remoteSource === "github-raw") {
      await persistRemote("github-raw", remoteFile, remoteCacheEtag);
      return {
        ok: true,
        source: "github-raw",
        count: Object.keys(remoteFile.overrides).length,
      };
    }
    const parsedRaw = rawRes.ok ? parseOverridesFile(rawRes.json) : null;
    if (parsedRaw) {
      remoteFile = parsedRaw;
      remoteSource = "github-raw";
      await persistRemote("github-raw", parsedRaw, rawRes.etag);
      rebuildMerged(true);
      return {
        ok: true,
        source: "github-raw",
        count: Object.keys(parsedRaw.overrides).length,
      };
    }

    return { ok: false, source: remoteSource, count: mergedMap.size };
  });
}

/**
 * Saves an edited line variant route locally and, if running on the dev server,
 * writes it immediately to `src/data/line-route-overrides.json`.
 */
export async function saveLineRouteOverride(
  input: Omit<LineRouteOverride, "updatedAt"> & { updatedAt?: string },
): Promise<{ override: LineRouteOverride; syncedToDevServer: boolean }> {
  const clean = sanitizeOverrideEntry({
    ...input,
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  });
  if (!clean) {
    throw new Error("Trasa musi zawierać co najmniej 2 poprawne punkty.");
  }

  const key = makeOverrideKey(clean.lineShort, clean.variantKey);
  localDiff = {
    saved: { ...localDiff.saved, [key]: clean },
    deleted: localDiff.deleted.filter((item) => item !== key),
  };

  rebuildMerged(true);

  const file = buildEffectiveFile();
  const syncedToDevServer = await tryWriteDevApi(file);
  if (syncedToDevServer) {
    remoteFile = file;
    remoteSource = "dev-api";
    lastRemoteFetchAt = Date.now();
    remoteCacheEtag = null;
    localDiff = { saved: {}, deleted: [] };
    await idbSetKv<RemoteCacheRecord>(REMOTE_CACHE_KV_KEY, {
      fetchedAt: lastRemoteFetchAt,
      source: "dev-api",
      file,
    });
    rebuildMerged(true);
  }

  await persistLocalDiff();
  return { override: clean, syncedToDevServer };
}

/**
 * Reverts a single variant back to original GTFS geometry.
 */
export async function deleteLineRouteOverride(
  lineShort: string,
  variantKey: string,
): Promise<{ syncedToDevServer: boolean }> {
  const key = makeOverrideKey(lineShort, variantKey);
  const nextSaved = { ...localDiff.saved };
  delete nextSaved[key];
  const published = basePublishedMap();
  const nextDeleted = published.has(key)
    ? [...new Set([...localDiff.deleted, key])]
    : localDiff.deleted.filter((item) => item !== key);

  localDiff = { saved: nextSaved, deleted: nextDeleted };
  rebuildMerged(true);

  const file = buildEffectiveFile();
  const syncedToDevServer = await tryWriteDevApi(file);
  if (syncedToDevServer) {
    remoteFile = file;
    remoteSource = "dev-api";
    lastRemoteFetchAt = Date.now();
    remoteCacheEtag = null;
    localDiff = { saved: {}, deleted: [] };
    await idbSetKv<RemoteCacheRecord>(REMOTE_CACHE_KV_KEY, {
      fetchedAt: lastRemoteFetchAt,
      source: "dev-api",
      file,
    });
    rebuildMerged(true);
  }

  await persistLocalDiff();
  return { syncedToDevServer };
}

/**
 * Publishes all active route overrides directly to `src/data/line-route-overrides.json`
 * in GitHub (`Drytcha/Mapa2`), making them immediately visible for all users.
 */
export async function publishLineRouteOverridesToGitHub(
  config: GitHubPublishConfig,
  commitMessage?: string,
): Promise<PublishResult> {
  const owner = config.owner.trim() || DEFAULT_GITHUB_OWNER;
  const repo = config.repo.trim() || DEFAULT_GITHUB_REPO;
  const branch = config.branch.trim() || DEFAULT_GITHUB_BRANCH;
  const path = config.path.trim() || DEFAULT_OVERRIDES_REPO_PATH;
  const token = config.token.trim();

  if (!token) {
    throw new Error("Podaj token GitHub (Fine-grained PAT z dostępem Contents: Read and write).");
  }

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  // 1. Fetch current remote SHA and remote overrides to merge cleanly without clobbering.
  const getUrl = githubApiContentsUrl({ owner, repo, branch, path }, true);
  let sha: string | undefined;
  let remoteOverrides: Record<string, LineRouteOverride> = {};

  const getRes = await fetchWithGithubTimeout(
    getUrl,
    { headers, cache: "no-store" },
    () => "Odczyt pliku z GitHub przekroczył limit czasu. Sprawdź połączenie i spróbuj ponownie.",
  );
  if (getRes.ok) {
    const data = (await getRes.json()) as { sha?: string; content?: string };
    sha = data.sha;
    if (typeof data.content === "string") {
      try {
        const parsed = parseOverridesFile(JSON.parse(decodeBase64Utf8(data.content)));
        if (parsed) remoteOverrides = { ...parsed.overrides };
      } catch {
        /* If remote JSON was malformed, overwrite cleanly with valid structure. */
      }
    }
  } else if (getRes.status !== 404) {
    const errText = await getRes.text().catch(() => "");
    if (getRes.status === 401 || getRes.status === 403) {
      throw new Error(
        "Brak uprawnień GitHub (401/403). Sprawdź, czy token ma uprawnienie „Contents: Read and write” dla tego repozytorium.",
      );
    }
    throw new Error(
      `Nie udało się odczytać pliku z GitHub (HTTP ${getRes.status}): ${errText.slice(0, 140)}`,
    );
  }

  // 2. Apply current local changes/deletions on top of latest remote state.
  const mergedOverrides: Record<string, LineRouteOverride> = { ...remoteOverrides };
  for (const deletedKey of localDiff.deleted) {
    delete mergedOverrides[deletedKey];
  }
  for (const [key, value] of Object.entries(localDiff.saved)) {
    mergedOverrides[key] = value;
  }
  // Ensure anything currently active in mergedMap (e.g. imported JSON) is also included.
  for (const [key, value] of mergedMap.entries()) {
    mergedOverrides[key] = value;
  }

  const nextFile: LineRouteOverridesFile = {
    version: 1,
    updatedAt: new Date().toISOString(),
    overrides: mergedOverrides,
  };

  const jsonBody = `${JSON.stringify(nextFile, null, 2)}\n`;
  const linesTouched = [
    ...new Set([
      ...Object.values(localDiff.saved).map((o) => o.lineShort),
      ...localDiff.deleted.map((k) => k.split("::")[0]),
    ]),
  ].sort();

  const message =
    commitMessage?.trim() ||
    (linesTouched.length
      ? `chore(routes): aktualizacja przebiegu linii ${linesTouched.join(", ")} (Planista)`
      : "chore(routes): aktualizacja przebiegu tras linii (Planista)");

  // 3. Commit updated JSON file to GitHub.
  const putUrl = githubApiContentsUrl({ owner, repo, branch, path }, false);
  const putRes = await fetchWithGithubTimeout(
    putUrl,
    {
      method: "PUT",
      headers,
      body: JSON.stringify({
        message,
        content: encodeBase64Utf8(jsonBody),
        branch,
        ...(sha ? { sha } : {}),
      }),
    },
    () =>
      "Publikacja na GitHub przekroczyła limit czasu. Zmiany lokalne są zapisane — spróbuj ponownie.",
  );

  if (!putRes.ok) {
    const errData = (await putRes.json().catch(() => null)) as { message?: string } | null;
    if (putRes.status === 401 || putRes.status === 403) {
      throw new Error(
        "Token GitHub nie ma prawa zapisu (Contents: Read and write) dla repozytorium " +
          `${owner}/${repo}.`,
      );
    }
    if (putRes.status === 409) {
      throw new Error("Konflikt wersji pliku na GitHub. Spróbuj ponownie za chwilę.");
    }
    throw new Error(
      `Publikacja na GitHub nie powiodła się (HTTP ${putRes.status})${errData?.message ? `: ${errData.message}` : ""}.`,
    );
  }

  const putJson = (await putRes.json()) as { commit?: { html_url?: string } };

  remoteFile = nextFile;
  remoteSource = "github-api";
  lastRemoteFetchAt = Date.now();
  remoteCacheEtag = null;
  localDiff = { saved: {}, deleted: [] };

  await Promise.all([
    persistLocalDiff(),
    idbSetKv<RemoteCacheRecord>(REMOTE_CACHE_KV_KEY, {
      fetchedAt: lastRemoteFetchAt,
      source: "github-api",
      file: nextFile,
    }),
  ]);
  rebuildMerged(true);

  return {
    mode: "github",
    commitUrl: putJson.commit?.html_url,
    publishedCount: Object.keys(nextFile.overrides).length,
    updatedAt: nextFile.updatedAt,
  };
}

export function exportLineRouteOverridesJson(): string {
  return `${JSON.stringify(buildEffectiveFile(), null, 2)}\n`;
}

export async function importLineRouteOverridesJson(
  rawJsonText: string,
): Promise<{ importedCount: number; syncedToDevServer: boolean }> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJsonText);
  } catch {
    throw new Error("Plik nie jest poprawnym dokumentem JSON.");
  }

  const parsed = parseOverridesFile(parsedJson);
  if (!parsed) {
    throw new Error("Nieprawidłowy format pliku line-route-overrides.json.");
  }

  const entries = Object.entries(parsed.overrides);
  const nextSaved = { ...localDiff.saved };
  const importedKeys = new Set<string>();
  for (const [key, value] of entries) {
    nextSaved[key] = value;
    importedKeys.add(key);
  }

  localDiff = {
    saved: nextSaved,
    deleted: localDiff.deleted.filter((key) => !importedKeys.has(key)),
  };
  rebuildMerged(true);

  const file = buildEffectiveFile();
  const syncedToDevServer = await tryWriteDevApi(file);
  if (syncedToDevServer) {
    remoteFile = file;
    remoteSource = "dev-api";
    lastRemoteFetchAt = Date.now();
    remoteCacheEtag = null;
    localDiff = { saved: {}, deleted: [] };
    await idbSetKv<RemoteCacheRecord>(REMOTE_CACHE_KV_KEY, {
      fetchedAt: lastRemoteFetchAt,
      source: "dev-api",
      file,
    });
    rebuildMerged(true);
  }

  await persistLocalDiff();
  return { importedCount: entries.length, syncedToDevServer };
}

export function loadGitHubPublishConfig(): GitHubPublishConfig {
  const defaults: GitHubPublishConfig = {
    owner: DEFAULT_GITHUB_OWNER,
    repo: DEFAULT_GITHUB_REPO,
    branch: DEFAULT_GITHUB_BRANCH,
    path: DEFAULT_OVERRIDES_REPO_PATH,
    token: "",
  };
  let token = "";
  if (typeof sessionStorage !== "undefined") {
    try {
      token = sessionStorage.getItem(GITHUB_TOKEN_STORAGE_KEY)?.trim() || "";
    } catch {
      /* Optional storage */
    }
  }
  if (typeof localStorage === "undefined") return { ...defaults, token };
  try {
    const raw = localStorage.getItem(GITHUB_CONFIG_STORAGE_KEY);
    if (!raw) return { ...defaults, token };
    const parsed = JSON.parse(raw) as Partial<GitHubPublishConfig>;
    return {
      owner: parsed.owner?.trim() || defaults.owner,
      repo: parsed.repo?.trim() || defaults.repo,
      branch: parsed.branch?.trim() || defaults.branch,
      path: parsed.path?.trim() || defaults.path,
      // Starsze wersje zapisywały token obok konfiguracji — nadal go honorujemy,
      // ale przy najbliższym zapisie zostanie przeniesiony do `sessionStorage`.
      token: token || parsed.token?.trim() || "",
    };
  } catch {
    return { ...defaults, token };
  }
}

function oldTokenInLocalStorage(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    const raw = localStorage.getItem(GITHUB_CONFIG_STORAGE_KEY);
    if (!raw) return false;
    return "token" in (JSON.parse(raw) as Record<string, unknown>);
  } catch {
    return false;
  }
}

/**
 * Adres repozytorium jest publiczny i może zostać w `localStorage`.
 * Token NIE — trzymamy go wyłącznie w `sessionStorage`, żeby skradziony XSS-em
 * albo pozostawiona otwarta karta nie dawały trwałego zapisu do repozytorium.
 * Po zamknięciu karty token znika i trzeba go wkleić ponownie.
 */
export function saveGitHubPublishConfig(config: GitHubPublishConfig): void {
  const token = config.token.trim();
  if (typeof sessionStorage !== "undefined") {
    try {
      if (token) sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, token);
      else sessionStorage.removeItem(GITHUB_TOKEN_STORAGE_KEY);
    } catch {
      /* Optional storage */
    }
  }
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      GITHUB_CONFIG_STORAGE_KEY,
      JSON.stringify({
        owner: config.owner.trim() || DEFAULT_GITHUB_OWNER,
        repo: config.repo.trim() || DEFAULT_GITHUB_REPO,
        branch: config.branch.trim() || DEFAULT_GITHUB_BRANCH,
        path: config.path.trim() || DEFAULT_OVERRIDES_REPO_PATH,
      }),
    );
    // Sprzątamy token zapisany przez starsze wersje aplikacji.
    if (oldTokenInLocalStorage()) {
      const raw = localStorage.getItem(GITHUB_CONFIG_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && "token" in parsed) delete parsed.token;
      localStorage.setItem(GITHUB_CONFIG_STORAGE_KEY, JSON.stringify(parsed ?? {}));
    }
  } catch {
    /* Optional storage */
  }
}

export function clearGitHubPublishToken(): void {
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.removeItem(GITHUB_TOKEN_STORAGE_KEY);
    } catch {
      /* Optional storage */
    }
  }
  const cfg = loadGitHubPublishConfig();
  saveGitHubPublishConfig({ ...cfg, token: "" });
}

/** Test-only reset helper so unit tests start from a clean override state. */
export function resetLineRouteOverridesForTests(): void {
  remoteFile = null;
  remoteSource = "bundled";
  lastRemoteFetchAt = null;
  remoteCacheEtag = null;
  devApiAvailable = false;
  localDiff = { saved: {}, deleted: [] };
  initialized = false;
  injectedBase = null;
  rebuildMerged(false);
}
