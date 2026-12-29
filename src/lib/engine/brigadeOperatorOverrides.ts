/**
 * Ręczne oznaczenia „brygada → firma od dnia" (panel brygad).
 *
 * Automatyczne wyznaczanie przewoźnika brygady (`resolveDutyOperator*`
 * w `brigadeVerification.ts`) działa na paczkach GTFS operatorów i jest
 * statyczne między wydaniami rozkładu. Gdy przydział brygady do firmy
 * zmienia się w konkretnym dniu (np. przejęcie kursówki przez ŚKA od
 * 1 stycznia), użytkownik może to oznaczyć tutaj: od podanej daty brygada
 * należy do wybranej firmy, a wcześniejsze dni zostają przy poprzednim
 * (automatycznym) przypisaniu.
 *
 * Model danych: dla każdego kodu brygady (format „20/01") lista zakresów
 * `{ fromDate: "2026-12-01", operator: "ska" }` posortowana po dacie.
 * Obowiązuje zakres z najnowszą datą ≤ dzień zapytania; brak zakresu
 * oznacza „wg automatu" (istniejące reguły GTFS/nadrzędne).
 *
 * Przechowywanie jest dwuwarstwowe, bo oznaczenie ma być widoczne i liczone
 * identycznie przez wszystkich użytkowników:
 *  - warstwa lokalna: localStorage tej przeglądarki (zapis natychmiastowy,
 *    działa też offline i na hostingu statycznym bez API Workera);
 *  - warstwa serwerowa: tabela D1 `brigade_operator_overrides` przez
 *    `GET/POST/DELETE /api/brigade-operator-overrides` (zapis wymaga
 *    zalogowanej sesji służbowej planisty/dyspozytora; odczyt publiczny).
 * Efektywny stan to scalenie obu warstw z pierwszeństwem serwera dla tej
 * samej pary (kod, data) — serwer jest wspólną prawdą dla wszystkich.
 * Po zalogowaniu różnice lokalne są dopisywane na serwer (migracja
 * oznaczeń utworzonych przed współdzieleniem / offline).
 * Zmiana emituje `brigades:operator-overrides-updated`, na który
 * `brigadeVerification` reaguje unieważnieniem cache'y rosterów.
 */
import { getStoredStaffSession } from "@/lib/auth";
import { HISTORY_API_URL } from "@/config/env";
import { emitRuntimeEvent } from "@/lib/core/runtimeHub";
import { formatWarsawDateId, readStorageJson, writeStorageJson } from "@/lib/core/time";
import { formatDutyCode } from "../core/text";
import type { WalbrzychOperatorKey } from "@/lib/types";

export type BrigadeOperatorKey = Extract<WalbrzychOperatorKey, "ska" | "mzuk">;

export interface BrigadeOperatorRange {
  /** Data od której zakres obowiązuje, „YYYY-MM-DD". */
  fromDate: string;
  operator: BrigadeOperatorKey;
}

export interface BrigadeOperatorOverrideEntry extends BrigadeOperatorRange {
  /** Kod brygady w formacie „20/01". */
  brigade: string;
}

/** Mapa kod brygady („20/01") → zakresy posortowane po `fromDate`. */
export type BrigadeOperatorOverrides = Map<string, BrigadeOperatorRange[]>;

const STORAGE_KEY = "mapplaner.brigade-operator-overrides.v1";
const SERVER_REFRESH_MS = 5 * 60_000;
const EMPTY_MAP: BrigadeOperatorOverrides = new Map();

/**
 * Normalizuje datę do klucza „YYYY-MM-DD" z wejść „YYYY-MM-DD" lub
 * „YYYYMMDD" (format dateId aplikacji). Zwraca `null` dla dat nieistniejących
 * (np. 30 lutego) i dowolnych innych śmieci.
 */
export function normalizeOverrideDateKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = String(value).replace(/\D/g, "");
  if (!/^\d{8}$/.test(digits)) return null;
  const year = Number(digits.slice(0, 4));
  const month = Number(digits.slice(4, 6));
  const day = Number(digits.slice(6, 8));
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

/** Dzisiejszy dzień w Warszawie jako klucz „YYYY-MM-DD" (do rozwiązywania bez daty). */
export function todayOverrideDateKey(): string {
  return normalizeOverrideDateKey(formatWarsawDateId(Date.now())) ?? "";
}

function isOperatorKey(value: unknown): value is BrigadeOperatorKey {
  return value === "ska" || value === "mzuk";
}

function sortRanges(ranges: BrigadeOperatorRange[]): BrigadeOperatorRange[] {
  return ranges.sort((a, b) => (a.fromDate < b.fromDate ? -1 : 1));
}

/** Sanitizacja zapisu lokalnego: mapa kod → lista zakresów. */
function sanitizeRecord(parsed: unknown): BrigadeOperatorOverrides {
  const map: BrigadeOperatorOverrides = new Map();
  if (!parsed || typeof parsed !== "object") return map;
  for (const [rawCode, rawRanges] of Object.entries(parsed as Record<string, unknown>)) {
    const code = formatDutyCode(String(rawCode ?? ""), "/");
    if (!code || !Array.isArray(rawRanges)) continue;
    const byDate = new Map<string, BrigadeOperatorKey>();
    for (const raw of rawRanges as Array<Record<string, unknown>>) {
      if (!raw || typeof raw !== "object") continue;
      const fromDate = normalizeOverrideDateKey(
        typeof raw.fromDate === "string" ? raw.fromDate : null,
      );
      if (!fromDate || !isOperatorKey(raw.operator)) continue;
      byDate.set(fromDate, raw.operator);
    }
    if (byDate.size) {
      map.set(
        code,
        sortRanges([...byDate.entries()].map(([fromDate, operator]) => ({ fromDate, operator }))),
      );
    }
  }
  return map;
}

/** Sanitizacja listy z serwera: płaskie wpisy `{ brigade, fromDate, operator }`. */
function sanitizeEntryList(list: unknown): BrigadeOperatorOverrides {
  if (!Array.isArray(list)) return new Map();
  const grouped: Record<string, Array<{ fromDate: unknown; operator: unknown }>> = {};
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const code = formatDutyCode(String(entry.brigade ?? ""), "/");
    if (!code) continue;
    (grouped[code] ??= []).push({ fromDate: entry.fromDate, operator: entry.operator });
  }
  return sanitizeRecord(grouped);
}

function flattenOverrides(map: BrigadeOperatorOverrides): BrigadeOperatorOverrideEntry[] {
  const out: BrigadeOperatorOverrideEntry[] = [];
  for (const [brigade, ranges] of map) {
    for (const range of ranges) out.push({ brigade, ...range });
  }
  return out.sort((a, b) =>
    a.brigade === b.brigade ? (a.fromDate < b.fromDate ? -1 : 1) : a.brigade < b.brigade ? -1 : 1,
  );
}

function overrideMapsEqual(a: BrigadeOperatorOverrides, b: BrigadeOperatorOverrides): boolean {
  return JSON.stringify(flattenOverrides(a)) === JSON.stringify(flattenOverrides(b));
}

/** Scalenie warstw: lokalna jako baza, serwer nadpisuje te same pary (kod, data). */
function mergeOverrideMaps(
  local: BrigadeOperatorOverrides,
  server: BrigadeOperatorOverrides | null,
): BrigadeOperatorOverrides {
  const merged: BrigadeOperatorOverrides = new Map();
  const apply = (source: BrigadeOperatorOverrides) => {
    for (const [code, ranges] of source) {
      const byDate = new Map<string, BrigadeOperatorKey>(
        (merged.get(code) ?? []).map((range) => [range.fromDate, range.operator]),
      );
      for (const range of ranges) byDate.set(range.fromDate, range.operator);
      merged.set(
        code,
        sortRanges([...byDate.entries()].map(([fromDate, operator]) => ({ fromDate, operator }))),
      );
    }
  };
  apply(local);
  if (server) apply(server);
  for (const [code, ranges] of merged) {
    if (!ranges.length) merged.delete(code);
  }
  return merged;
}

let localCache: BrigadeOperatorOverrides | null = null;
let serverCache: BrigadeOperatorOverrides | null = null;
let effectiveCache: BrigadeOperatorOverrides | null = null;

function loadLocalOverrides(): BrigadeOperatorOverrides {
  if (!localCache) {
    localCache = sanitizeRecord(readStorageJson<Record<string, unknown>>(STORAGE_KEY));
  }
  return localCache;
}

/**
 * Efektywne oznaczenia (lokalne ⨯ serwerowe, serwer wygrywa przy tej samej
 * parze kod+data). Do czasu pierwszego pobrania z serwera obowiązuje sama
 * warstwa lokalna.
 */
export function loadBrigadeOperatorOverrides(): BrigadeOperatorOverrides {
  if (!effectiveCache) {
    effectiveCache = mergeOverrideMaps(loadLocalOverrides(), serverCache);
  }
  return effectiveCache;
}

function persistLocal(map: BrigadeOperatorOverrides): void {
  localCache = map;
  effectiveCache = null;
  writeStorageJson(STORAGE_KEY, Object.fromEntries(map));
}

/** Płaska, posortowana lista efektywnych oznaczeń (do UI w panelu brygad). */
export function listBrigadeOperatorOverrides(): BrigadeOperatorOverrideEntry[] {
  return flattenOverrides(loadBrigadeOperatorOverrides());
}

/**
 * Ustawia (albo nadpisuje dla tej samej daty) zakres w warstwie lokalnej:
 * brygada należy do firmy od `fromDate` (włącznie) do następnego zakresu tej
 * brygady albo bez końca. Udostępnienie innym użytkownikom robi wołający
 * przez `pushBrigadeOperatorOverrideToServer` (edytor panelu brygad).
 */
export function setBrigadeOperatorOverride(
  brigade: string,
  operator: BrigadeOperatorKey,
  fromDate: string,
): void {
  const code = formatDutyCode(String(brigade ?? ""), "/");
  if (!code) throw new Error("Podaj numer brygady (np. 20/01).");
  const key = normalizeOverrideDateKey(fromDate);
  if (!key) throw new Error("Podaj poprawną datę obowiązywania (RRRR-MM-DD).");
  const map = new Map(loadLocalOverrides());
  const ranges = (map.get(code) ?? []).filter((r) => r.fromDate !== key);
  ranges.push({ fromDate: key, operator });
  map.set(code, sortRanges(ranges));
  persistLocal(map);
  emitRuntimeEvent("brigades:operator-overrides-updated", { brigade: code });
}

/** Usuwa jeden zakres z warstwy lokalnej (brygada + data). Pozostałe zakresy zostają. */
export function removeBrigadeOperatorOverride(brigade: string, fromDate: string): void {
  const code = formatDutyCode(String(brigade ?? ""), "/");
  const key = normalizeOverrideDateKey(fromDate);
  if (!code || !key) return;
  const map = new Map(loadLocalOverrides());
  const ranges = (map.get(code) ?? []).filter((r) => r.fromDate !== key);
  if (ranges.length) map.set(code, ranges);
  else map.delete(code);
  persistLocal(map);
  emitRuntimeEvent("brigades:operator-overrides-updated", { brigade: code });
}

/**
 * Czyste rozwiązanie zakresu dla dnia `dateKey` („YYYY-MM-DD"): najnowszy
 * zakres z `fromDate ≤ dateKey`. `undefined`, gdy żaden zakres jeszcze nie
 * obowiązuje (wtedy decyduje automatyczne wyznaczanie przewoźnika).
 */
export function resolveFromRanges(
  ranges: readonly BrigadeOperatorRange[] | undefined,
  dateKey: string | null,
): BrigadeOperatorKey | undefined {
  if (!ranges?.length || !dateKey) return undefined;
  let found: BrigadeOperatorKey | undefined;
  for (const range of ranges) {
    if (range.fromDate <= dateKey) found = range.operator;
    else break;
  }
  return found;
}

/**
 * Ręczne oznaczenie dla brygady na dzień `dateId` („YYYYMMDD" albo
 * „YYYY-MM-DD"; bez daty — dziś w Warszawie). `undefined` = brak oznaczenia,
 * wołający przechodzi do automatycznych reguł.
 */
export function resolveBrigadeOperatorOverride(
  blockOrCode: string | null | undefined,
  dateId?: string | null,
): BrigadeOperatorKey | undefined {
  if (!blockOrCode) return undefined;
  const code = formatDutyCode(String(blockOrCode), "/");
  const dateKey = dateId ? normalizeOverrideDateKey(dateId) : todayOverrideDateKey();
  if (!dateKey) return undefined;
  return resolveFromRanges(loadBrigadeOperatorOverrides().get(code), dateKey);
}

/* ------------------------------------------------------------------ */
/* Synchronizacja z serwerem (współdzielone oznaczenia w D1)          */
/* ------------------------------------------------------------------ */

/**
 * Adres API oznaczeń: na buildzie Workera ten sam origin (`/api/…`), na
 * GitHub Pages — origin Workera z `VITE_HISTORY_API_URL` (jak historia).
 * Ścieżkę `/api/history` obcinamy w całości, inaczej powstałoby
 * `/api/history/api/brigade-operator-overrides`.
 */
export function brigadeOverridesApiUrl(): string {
  const raw = HISTORY_API_URL.trim().replace(/\/+$/, "");
  const root =
    raw === "off"
      ? ""
      : raw.endsWith("/api/history")
        ? raw.slice(0, -"/api/history".length)
        : raw.endsWith("/api")
          ? raw.slice(0, -"/api".length)
          : raw;
  return root ? `${root}/api/brigade-operator-overrides` : "/api/brigade-operator-overrides";
}

function staffToken(): string | null {
  try {
    return getStoredStaffSession()?.token ?? null;
  } catch {
    return null;
  }
}

function authHeaders(): Record<string, string> {
  const token = staffToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Przyjmuje listę oznaczeń z serwera jako nową warstwę serwerową.
 * Zwraca `true`, gdy efektywny stan się zmienił (wtedy emitowany jest event
 * unieważniający cache'e rosterów jak przy zmianie lokalnej).
 */
export function setBrigadeOperatorOverridesFromServer(list: unknown): boolean {
  const next = sanitizeEntryList(list);
  const changed = !overrideMapsEqual(serverCache ?? EMPTY_MAP, next);
  serverCache = next;
  if (changed) {
    effectiveCache = null;
    emitRuntimeEvent("brigades:operator-overrides-updated", { brigade: "" });
  }
  return changed;
}

function applyServerResponse(json: unknown): void {
  if (!json || typeof json !== "object") return;
  const overrides = (json as { overrides?: unknown }).overrides;
  if (Array.isArray(overrides)) setBrigadeOperatorOverridesFromServer(overrides);
}

/**
 * Dopisuje jedno oznaczenie na serwerze (wymaga zalogowanej sesji służbowej).
 * Zwraca `true` przy udanym zapisie — edytor pokazuje wtedy informację
 * o udostępnieniu wszystkim użytkownikom; `false` (brak logowania/offline)
 * oznacza, że oznaczenie na razie działa tylko lokalnie.
 */
export async function pushBrigadeOperatorOverrideToServer(entry: {
  brigade: string;
  fromDate: string;
  operator: string;
}): Promise<boolean> {
  const code = formatDutyCode(String(entry.brigade ?? ""), "/");
  const key = normalizeOverrideDateKey(entry.fromDate);
  if (!code || !key || !isOperatorKey(entry.operator) || !staffToken()) return false;
  try {
    const res = await fetch(brigadeOverridesApiUrl(), {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ brigade: code, fromDate: key, operator: entry.operator }),
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return false;
    applyServerResponse(await res.json().catch(() => null));
    return true;
  } catch {
    return false;
  }
}

/** Usuwa jedno oznaczenie z serwera (jak wyżej — tylko dla zalogowanych). */
export async function pushBrigadeOperatorOverrideRemovalToServer(
  brigade: string,
  fromDate: string,
): Promise<boolean> {
  const code = formatDutyCode(String(brigade ?? ""), "/");
  const key = normalizeOverrideDateKey(fromDate);
  if (!code || !key || !staffToken()) return false;
  try {
    const params = new URLSearchParams({ brigade: code, fromDate: key }).toString();
    const res = await fetch(`${brigadeOverridesApiUrl()}?${params}`, {
      method: "DELETE",
      headers: { Accept: "application/json", ...authHeaders() },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return false;
    applyServerResponse(await res.json().catch(() => null));
    return true;
  } catch {
    return false;
  }
}

/**
 * Dopisuje na serwer oznaczenia lokalne, których tam jeszcze nie ma
 * (migracja oznaczeń sprzed współdzielenia albo zapisanych offline).
 * Tylko przy zalogowanej sesji; błędy pojedynczych zapisów są ignorowane.
 */
async function pushMissingLocalOverridesToServer(): Promise<void> {
  if (!staffToken()) return;
  const serverKeys = new Set(
    flattenOverrides(serverCache ?? EMPTY_MAP).map(
      (entry) => `${entry.brigade}|${entry.fromDate}|${entry.operator}`,
    ),
  );
  for (const entry of flattenOverrides(loadLocalOverrides())) {
    if (serverKeys.has(`${entry.brigade}|${entry.fromDate}|${entry.operator}`)) continue;
    await pushBrigadeOperatorOverrideToServer(entry);
  }
}

let serverFetchedAt = 0;
let serverInFlight: Promise<void> | null = null;

/**
 * Pobiera współdzielone oznaczenia z serwera (co najwyżej co 5 minut —
 * ten sam rytm co auto-korekty numerów w `gtfsRt.ts`). Na statycznym
 * hostingu bez API odpowiedź jest błędna i zostaje stan lokalny — nigdy
 * nie blokujemy tym pobierania floty.
 */
export function refreshBrigadeOperatorOverridesFromServer(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - serverFetchedAt < SERVER_REFRESH_MS) return Promise.resolve();
  if (serverInFlight) return serverInFlight;
  serverInFlight = (async () => {
    try {
      const res = await fetch(brigadeOverridesApiUrl(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) {
        const json: unknown = await res.json().catch(() => null);
        const list = Array.isArray(json)
          ? json
          : json && typeof json === "object"
            ? (json as { overrides?: unknown }).overrides
            : undefined;
        if (Array.isArray(list)) {
          setBrigadeOperatorOverridesFromServer(list);
          serverFetchedAt = Date.now();
          await pushMissingLocalOverridesToServer();
        }
      }
    } catch {
      // Brak API (statyczny hosting) — obowiązuje stan lokalny.
    } finally {
      serverInFlight = null;
    }
  })();
  return serverInFlight;
}
