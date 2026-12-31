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
 * `{ fromDate: "2026-12-01", operator: "ska", dayType: "SO" }` posortowana
 * po dacie. Obowiązuje zakres z najnowszą datą ≤ dzień zapytania; brak zakresu
 * oznacza „wg automatu" (istniejące reguły GTFS/nadrzędne).
 *
 * Oprócz oznaczeń pojedynczych brygad jest **reguła domyślna** („reszta brygad
 * od dnia należy do firmy", `BRIGADE_DEFAULT_RULE_KEY`): od podanej daty
 * wszystkie brygady, które nie mają własnego oznaczenia, liczą się jako wybrana
 * firma — niezależnie od tego, co mówią paczki GTFS. To odpowiada sytuacji
 * „od 1.01.2027 MZUK jeździ tylko tym, co mu oznaczyłem, a resztę przejmuje
 * ŚKA": oznaczasz brygady MZUK, ustawiasz regułę domyślną na ŚKA od tej daty.
 * Kolejność pierwszeństwa: oznaczenie brygady → reguła domyślna → automat GTFS.
 *
 * Zakres dnia (`dayType`) jest konieczny, bo ta sama numeracja brygad ma
 * innych przewoźników w dni robocze, soboty i niedziele/święta (sufiksy
 * usług GTFS `_RS`/`_SO`/`_NS`/`_NH`): oznaczenie zapisane np. z sobotniego
 * widoku panelu dotyczy tylko sobót, dopóki nie wybrano inaczej. Wartości:
 *  - `"RS"` — dni robocze,
 *  - `"SO"` — soboty,
 *  - `"NS"` — niedziele i święta (usługi `_NS` i `_NH` — niedziela handlowa),
 *  - `"all"` — wszystkie dni (domyślnie dla oznaczeń sprzed zakresu dni).
 * Przy tej samej dacie zakres szczegółowy (RS/SO/NS) wygrywa z `"all"`.
 * Resolver wyznacza typ dnia zapytania z sufiksu usługi, gdy jest dostępny
 * (dokładnie tak, jak automat), a ostatecznie z dnia tygodnia daty.
 *
 * Przechowywanie jest dwuwarstwowe, bo oznaczenie ma być widoczne i liczone
 * identycznie przez wszystkich użytkowników:
 *  - warstwa lokalna: localStorage tej przeglądarki (zapis natychmiastowy,
 *    działa też offline i na hostingu statycznym bez API Workera);
 *  - warstwa serwerowa: tabela D1 `brigade_operator_overrides` przez
 *    `GET/POST/DELETE /api/brigade-operator-overrides` (zapis wymaga
 *    zalogowanej sesji służbowej planisty/dyspozytora; odczyt publiczny).
 * Efektywny stan to scalenie obu warstw z pierwszeństwem serwera dla tej
 * samej pary (kod, data, zakres dnia) — serwer jest wspólną prawdą dla
 * wszystkich. Po zalogowaniu różnice lokalne są dopisywane na serwer
 * (migracja oznaczeń utworzonych przed współdzieleniem / offline).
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

/** Typ dnia usługi GTFS: roboczy / sobota / niedziela+święta (`_NS` i `_NH`). */
export type BrigadeDayType = "RS" | "SO" | "NS";

/** Zakres dni oznaczenia: konkretny typ dnia albo wszystkie dni. */
export type BrigadeOverrideScope = BrigadeDayType | "all";

export interface BrigadeOperatorRange {
  /** Data od której zakres obowiązuje, „YYYY-MM-DD". */
  fromDate: string;
  operator: BrigadeOperatorKey;
  /** Zakres dni: `"RS"`/`"SO"`/`"NS"` albo `"all"` (wszystkie). */
  dayType: BrigadeOverrideScope;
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
 * Rezerwowany „kod brygady" dla reguły domyślnej („reszta brygad od dnia").
 * Mieści się w tym samym modelu danych co oznaczenia brygad (osobny klucz
 * w localStorage i osobny wiersz `brigade_code = "*"` w D1), dzięki czemu
 * reguła jest współdzielona między użytkownikami bez zmian w schemacie
 * serwera i API. Nie jest prawdziwą brygadą: `formatDutyCode("*", "/")`
 * zostawia ją bez zmian, a resolver oznaczeń nigdy nie pyta o ten kod.
 */
export const BRIGADE_DEFAULT_RULE_KEY = "*";

export function isBrigadeOverrideScope(value: unknown): value is BrigadeOverrideScope {
  return value === "all" || value === "RS" || value === "SO" || value === "NS";
}

/**
 * Typ dnia z daty „YYYY-MM-DD" (dzień tygodnia samej daty kalendarzowej —
 * identyczny w Warszawie i UTC): sob. → `"SO"`, niedz. → `"NS"`, reszta → `"RS"`.
 * Święta wypadające w tygodniu daje tylko przybliżenie (faktyczną usługę
 * znają paczki GTFS — resolwery preferują sufiks usługi, gdy jest dostępny).
 */
export function dayTypeForDateKey(dateKey: string | null | undefined): BrigadeDayType | null {
  if (!dateKey) return null;
  if (!normalizeOverrideDateKey(dateKey)) return null;
  const [year, month, day] = dateKey.split("-").map(Number);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (dow === 6) return "SO";
  if (dow === 0) return "NS";
  return "RS";
}

/**
 * Typ dnia z sufiksu identyfikatora rozkładu (`388_SO` → `"SO"`, `_NH` też
 * niedziela → `"NS"`). `null`, gdy sufiks nieznany — wtedy wołający spada
 * do typu z daty.
 */
export function dayTypeForServiceId(serviceId: string | null | undefined): BrigadeDayType | null {
  if (!serviceId) return null;
  const suffix = /_(RS|SO|NS|NH)$/i.exec(serviceId.trim())?.[1]?.toUpperCase();
  if (suffix === "RS") return "RS";
  if (suffix === "SO") return "SO";
  if (suffix === "NS" || suffix === "NH") return "NS";
  return null;
}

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
  return ranges.sort((a, b) =>
    a.fromDate < b.fromDate ? -1 : a.fromDate > b.fromDate ? 1 : a.dayType < b.dayType ? -1 : 1,
  );
}

function rangeKey(range: BrigadeOperatorRange): string {
  return `${range.fromDate}|${range.dayType}`;
}

/** Sanitizacja zapisu lokalnego: mapa kod → lista zakresów (brak `dayType` = `"all"`). */
function sanitizeRecord(parsed: unknown): BrigadeOperatorOverrides {
  const map: BrigadeOperatorOverrides = new Map();
  if (!parsed || typeof parsed !== "object") return map;
  for (const [rawCode, rawRanges] of Object.entries(parsed as Record<string, unknown>)) {
    const code = formatDutyCode(String(rawCode ?? ""), "/");
    if (!code || !Array.isArray(rawRanges)) continue;
    const byKey = new Map<string, BrigadeOperatorRange>();
    for (const raw of rawRanges as Array<Record<string, unknown>>) {
      if (!raw || typeof raw !== "object") continue;
      const fromDate = normalizeOverrideDateKey(
        typeof raw.fromDate === "string" ? raw.fromDate : null,
      );
      if (!fromDate || !isOperatorKey(raw.operator)) continue;
      const dayType: BrigadeOverrideScope = isBrigadeOverrideScope(raw.dayType)
        ? raw.dayType
        : "all";
      const range: BrigadeOperatorRange = { fromDate, operator: raw.operator, dayType };
      byKey.set(rangeKey(range), range);
    }
    if (byKey.size) map.set(code, sortRanges([...byKey.values()]));
  }
  return map;
}

/** Sanitizacja listy z serwera: płaskie wpisy `{ brigade, fromDate, operator, dayType? }`. */
function sanitizeEntryList(list: unknown): BrigadeOperatorOverrides {
  if (!Array.isArray(list)) return new Map();
  const grouped: Record<string, Array<Record<string, unknown>>> = {};
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const code = formatDutyCode(String(entry.brigade ?? ""), "/");
    if (!code) continue;
    (grouped[code] ??= []).push(entry);
  }
  return sanitizeRecord(grouped);
}

function flattenOverrides(map: BrigadeOperatorOverrides): BrigadeOperatorOverrideEntry[] {
  const out: BrigadeOperatorOverrideEntry[] = [];
  for (const [brigade, ranges] of map) {
    for (const range of ranges) out.push({ brigade, ...range });
  }
  return out.sort((a, b) =>
    a.brigade === b.brigade
      ? a.fromDate < b.fromDate
        ? -1
        : a.fromDate > b.fromDate
          ? 1
          : a.dayType < b.dayType
            ? -1
            : 1
      : a.brigade < b.brigade
        ? -1
        : 1,
  );
}

function overrideMapsEqual(a: BrigadeOperatorOverrides, b: BrigadeOperatorOverrides): boolean {
  return JSON.stringify(flattenOverrides(a)) === JSON.stringify(flattenOverrides(b));
}

/** Scalenie warstw: lokalna jako baza, serwer nadpisuje te same pary (kod, data, zakres). */
function mergeOverrideMaps(
  local: BrigadeOperatorOverrides,
  server: BrigadeOperatorOverrides | null,
): BrigadeOperatorOverrides {
  const merged: BrigadeOperatorOverrides = new Map();
  const apply = (source: BrigadeOperatorOverrides) => {
    for (const [code, ranges] of source) {
      const byKey = new Map<string, BrigadeOperatorRange>(
        (merged.get(code) ?? []).map((range) => [rangeKey(range), range]),
      );
      for (const range of ranges) byKey.set(rangeKey(range), range);
      merged.set(code, sortRanges([...byKey.values()]));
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
 * trójce kod+data+zakres). Do czasu pierwszego pobrania z serwera
 * obowiązuje sama warstwa lokalna.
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
  // Reguła domyślna („reszta brygad") ma własną listę: `listBrigadeOperatorDefaults`.
  return flattenOverrides(loadBrigadeOperatorOverrides()).filter(
    (entry) => entry.brigade !== BRIGADE_DEFAULT_RULE_KEY,
  );
}

/**
 * Ustawia (albo nadpisuje dla tej samej daty i zakresu dni) zakres w warstwie
 * lokalnej: brygada należy do firmy od `fromDate` (włącznie) do następnego
 * zakresu tej brygady albo bez końca. Udostępnienie innym użytkownikom robi
 * wołający przez `pushBrigadeOperatorOverrideToServer` (UI panelu brygad).
 */
export function setBrigadeOperatorOverride(
  brigade: string,
  operator: BrigadeOperatorKey,
  fromDate: string,
  dayType: BrigadeOverrideScope = "all",
): void {
  const code = formatDutyCode(String(brigade ?? ""), "/");
  if (!code) throw new Error("Podaj numer brygady (np. 20/01).");
  const key = normalizeOverrideDateKey(fromDate);
  if (!key) throw new Error("Podaj poprawną datę obowiązywania (RRRR-MM-DD).");
  if (!isBrigadeOverrideScope(dayType)) {
    throw new Error("Nieprawidłowy zakres dni (robocze/sobota/niedziela/wszystkie).");
  }
  const map = new Map(loadLocalOverrides());
  const ranges = (map.get(code) ?? []).filter(
    (r) => !(r.fromDate === key && r.dayType === dayType),
  );
  ranges.push({ fromDate: key, operator, dayType });
  map.set(code, sortRanges(ranges));
  persistLocal(map);
  emitRuntimeEvent("brigades:operator-overrides-updated", { brigade: code });
}

/** Usuwa jeden zakres z warstwy lokalnej (brygada + data + zakres dni). Pozostałe zostają. */
export function removeBrigadeOperatorOverride(
  brigade: string,
  fromDate: string,
  dayType: BrigadeOverrideScope = "all",
): void {
  const code = formatDutyCode(String(brigade ?? ""), "/");
  const key = normalizeOverrideDateKey(fromDate);
  if (!code || !key || !isBrigadeOverrideScope(dayType)) return;
  const map = new Map(loadLocalOverrides());
  const ranges = (map.get(code) ?? []).filter(
    (r) => !(r.fromDate === key && r.dayType === dayType),
  );
  if (ranges.length) map.set(code, ranges);
  else map.delete(code);
  persistLocal(map);
  emitRuntimeEvent("brigades:operator-overrides-updated", { brigade: code });
}

/**
 * Czyste rozwiązanie zakresu dla dnia `dateKey` („YYYY-MM-DD") i typu dnia:
 * najnowszy zakres z `fromDate ≤ dateKey`, którego zakres dni pasuje
 * (`"all"` albo równy typowi). Przy tej samej dacie zakres szczegółowy
 * wygrywa z `"all"`. Bez podanego typu dnia jest on wyznaczany z daty.
 * `undefined`, gdy żaden zakres nie obowiązuje (wtedy automat GTFS).
 */
function pickRange(
  ranges: readonly BrigadeOperatorRange[] | undefined,
  dateKey: string | null,
  dayType?: BrigadeDayType | null,
): { fromDate: string; operator: BrigadeOperatorKey } | undefined {
  if (!ranges?.length || !dateKey) return undefined;
  const type = dayType ?? dayTypeForDateKey(dateKey);
  let best: { fromDate: string; specificity: number; operator: BrigadeOperatorKey } | undefined;
  for (const range of ranges) {
    if (range.fromDate > dateKey) continue;
    const specificity = range.dayType === "all" ? 0 : 1;
    if (specificity === 1 && type && range.dayType !== type) continue;
    if (
      !best ||
      range.fromDate > best.fromDate ||
      (range.fromDate === best.fromDate && specificity > best.specificity)
    ) {
      best = { fromDate: range.fromDate, specificity, operator: range.operator };
    }
  }
  return best ? { fromDate: best.fromDate, operator: best.operator } : undefined;
}

export function resolveFromRanges(
  ranges: readonly BrigadeOperatorRange[] | undefined,
  dateKey: string | null,
  dayType?: BrigadeDayType | null,
): BrigadeOperatorKey | undefined {
  return pickRange(ranges, dateKey, dayType)?.operator;
}

/**
 * Ręczne oznaczenie dla brygady na dzień `dateId` („YYYYMMDD" albo
 * „YYYY-MM-DD"; bez daty — dziś w Warszawie). Gdy znany jest typ dnia
 * zapytania (np. z sufiksu usługi), należy go przekazać — inaczej jest
 * wyznaczany z dnia tygodnia daty. `undefined` = brak oznaczenia, wołający
 * przechodzi do automatycznych reguł.
 */
export function resolveBrigadeOperatorOverride(
  blockOrCode: string | null | undefined,
  dateId?: string | null,
  dayType?: BrigadeDayType | null,
): BrigadeOperatorKey | undefined {
  if (!blockOrCode) return undefined;
  const code = formatDutyCode(String(blockOrCode), "/");
  const dateKey = dateId ? normalizeOverrideDateKey(dateId) : todayOverrideDateKey();
  if (!dateKey) return undefined;
  return resolveFromRanges(
    loadBrigadeOperatorOverrides().get(code),
    dateKey,
    dayType ?? dayTypeForDateKey(dateKey),
  );
}

/* ------------------------------------------------------------------ */
/* Reguła domyślna: „reszta brygad → firma od dnia"                    */
/* ------------------------------------------------------------------ */

function normalizeDefaultRuleInput(
  fromDate: string,
  dayType: BrigadeOverrideScope,
): { key: string; dayType: BrigadeOverrideScope } {
  const key = normalizeOverrideDateKey(fromDate);
  if (!key) throw new Error("Podaj poprawną datę obowiązywania (RRRR-MM-DD).");
  if (!isBrigadeOverrideScope(dayType)) {
    throw new Error("Nieprawidłowy zakres dni (robocze/sobota/niedziela/wszystkie).");
  }
  return { key, dayType };
}

/**
 * Ustawia (albo nadpisuje dla tej samej daty i zakresu dni) regułę domyślną
 * w warstwie lokalnej: od `fromDate` wszystkie brygady **bez własnego
 * oznaczenia** należą do `operator`. Własne oznaczenia brygad mają
 * pierwszeństwo, a dni przed `fromDate` zostają przy automacie GTFS.
 * Udostępnienie innym użytkownikom robi wołający przez
 * `pushBrigadeOperatorOverrideToServer({ brigade: BRIGADE_DEFAULT_RULE_KEY, … })`.
 */
export function setBrigadeOperatorDefault(
  operator: BrigadeOperatorKey,
  fromDate: string,
  dayType: BrigadeOverrideScope = "all",
): void {
  if (!isOperatorKey(operator)) throw new Error("Nieprawidłowa firma (ska/mzuk).");
  const { key } = normalizeDefaultRuleInput(fromDate, dayType);
  const map = new Map(loadLocalOverrides());
  const ranges = (map.get(BRIGADE_DEFAULT_RULE_KEY) ?? []).filter(
    (range) => !(range.fromDate === key && range.dayType === dayType),
  );
  ranges.push({ fromDate: key, operator, dayType });
  map.set(BRIGADE_DEFAULT_RULE_KEY, sortRanges(ranges));
  persistLocal(map);
  emitRuntimeEvent("brigades:operator-overrides-updated", { brigade: BRIGADE_DEFAULT_RULE_KEY });
}

/** Usuwa jeden zakres reguły domyślnej (data + zakres dni); pozostałe zostają. */
export function removeBrigadeOperatorDefault(
  fromDate: string,
  dayType: BrigadeOverrideScope = "all",
): void {
  const key = normalizeOverrideDateKey(fromDate);
  if (!key || !isBrigadeOverrideScope(dayType)) return;
  const map = new Map(loadLocalOverrides());
  const ranges = (map.get(BRIGADE_DEFAULT_RULE_KEY) ?? []).filter(
    (range) => !(range.fromDate === key && range.dayType === dayType),
  );
  if (ranges.length) map.set(BRIGADE_DEFAULT_RULE_KEY, ranges);
  else map.delete(BRIGADE_DEFAULT_RULE_KEY);
  persistLocal(map);
  emitRuntimeEvent("brigades:operator-overrides-updated", { brigade: BRIGADE_DEFAULT_RULE_KEY });
}

/** Zakresy reguły domyślnej (posortowane po dacie) — do listy w panelu brygad. */
export function listBrigadeOperatorDefaults(): BrigadeOperatorRange[] {
  return [...(loadBrigadeOperatorOverrides().get(BRIGADE_DEFAULT_RULE_KEY) ?? [])];
}

/**
 * Obowiązująca reguła domyślna dla dnia `dateId`: firma i data, od której
 * zakres obowiązuje (do pokazania w UI). `null` = brak reguły tego dnia.
 */
export function describeBrigadeOperatorDefault(
  dateId?: string | null,
  dayType?: BrigadeDayType | null,
): { operator: BrigadeOperatorKey; fromDate: string } | null {
  const dateKey = dateId ? normalizeOverrideDateKey(dateId) : todayOverrideDateKey();
  if (!dateKey) return null;
  return (
    pickRange(loadBrigadeOperatorOverrides().get(BRIGADE_DEFAULT_RULE_KEY), dateKey, dayType) ??
    null
  );
}

/**
 * Firma z reguły domyślnej dla dnia `dateId` (bez daty — dziś w Warszawie).
 * `undefined` = brak reguły obowiązującej tego dnia (wtedy automat GTFS).
 */
export function resolveBrigadeOperatorDefault(
  dateId?: string | null,
  dayType?: BrigadeDayType | null,
): BrigadeOperatorKey | undefined {
  return describeBrigadeOperatorDefault(dateId, dayType)?.operator;
}

/**
 * Firma brygady wg reguł użytkownika na dzień `dateId`: oznaczenie brygady,
 * a gdy go nie ma — reguła domyślna. `undefined` = brak obu (automat GTFS).
 * To jest jedno miejsce pierwszeństwa „oznaczenie → reszta brygad → GTFS",
 * z którego korzystają `resolveDutyOperator*` (`brigadeVerification`) oraz
 * liczenie brygad (`brigades.ts`).
 */
export function resolveBrigadeOperatorRule(
  blockOrCode: string | null | undefined,
  dateId?: string | null,
  dayType?: BrigadeDayType | null,
): BrigadeOperatorKey | undefined {
  return (
    resolveBrigadeOperatorOverride(blockOrCode, dateId, dayType) ??
    resolveBrigadeOperatorDefault(dateId, dayType)
  );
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
 * Zwraca `true` przy udanym zapisie — UI pokazuje wtedy informację
 * o udostępnieniu wszystkim użytkownikom; `false` (brak logowania/offline)
 * oznacza, że oznaczenie na razie działa tylko lokalnie.
 */
export async function pushBrigadeOperatorOverrideToServer(entry: {
  brigade: string;
  fromDate: string;
  operator: string;
  dayType?: string;
}): Promise<boolean> {
  const code = formatDutyCode(String(entry.brigade ?? ""), "/");
  const key = normalizeOverrideDateKey(entry.fromDate);
  const dayType: BrigadeOverrideScope = isBrigadeOverrideScope(entry.dayType)
    ? entry.dayType
    : "all";
  if (!code || !key || !isOperatorKey(entry.operator) || !staffToken()) return false;
  try {
    const res = await fetch(brigadeOverridesApiUrl(), {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ brigade: code, fromDate: key, operator: entry.operator, dayType }),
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
  dayType: BrigadeOverrideScope = "all",
): Promise<boolean> {
  const code = formatDutyCode(String(brigade ?? ""), "/");
  const key = normalizeOverrideDateKey(fromDate);
  if (!code || !key || !isBrigadeOverrideScope(dayType) || !staffToken()) return false;
  try {
    const params = new URLSearchParams({ brigade: code, fromDate: key, dayType }).toString();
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
      (entry) => `${entry.brigade}|${entry.fromDate}|${entry.operator}|${entry.dayType}`,
    ),
  );
  for (const entry of flattenOverrides(loadLocalOverrides())) {
    if (serverKeys.has(`${entry.brigade}|${entry.fromDate}|${entry.operator}|${entry.dayType}`)) {
      continue;
    }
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
