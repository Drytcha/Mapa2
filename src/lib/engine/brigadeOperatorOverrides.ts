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
 * Zapis: localStorage tej przeglądarki (jak ręczne korekty przewoźnika
 * wozu w `fleetOperators.ts`) — nie jest współdzielony między urządzeniami.
 * Zmiana emituje `brigades:operator-overrides-updated`, na który
 * `brigadeVerification` reaguje unieważnieniem cache'y rosterów.
 */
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

function sanitize(parsed: unknown): BrigadeOperatorOverrides {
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
        [...byDate.entries()]
          .map(([fromDate, operator]) => ({ fromDate, operator }))
          .sort((a, b) => (a.fromDate < b.fromDate ? -1 : 1)),
      );
    }
  }
  return map;
}

let cache: BrigadeOperatorOverrides | null = null;

export function loadBrigadeOperatorOverrides(): BrigadeOperatorOverrides {
  if (!cache) cache = sanitize(readStorageJson<Record<string, unknown>>(STORAGE_KEY));
  return cache;
}

function persist(map: BrigadeOperatorOverrides): void {
  cache = map;
  writeStorageJson(STORAGE_KEY, Object.fromEntries(map));
}

/** Płaska, posortowana lista oznaczeń (do UI w panelu brygad). */
export function listBrigadeOperatorOverrides(): BrigadeOperatorOverrideEntry[] {
  const out: BrigadeOperatorOverrideEntry[] = [];
  for (const [brigade, ranges] of loadBrigadeOperatorOverrides()) {
    for (const range of ranges) out.push({ brigade, ...range });
  }
  return out.sort((a, b) =>
    a.brigade === b.brigade ? (a.fromDate < b.fromDate ? -1 : 1) : a.brigade < b.brigade ? -1 : 1,
  );
}

/**
 * Ustawia (albo nadpisuje dla tej samej daty) zakres: brygada należy do firmy
 * od `fromDate` (włącznie) do następnego zakresu tej brygady albo bez końca.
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
  const map = new Map(loadBrigadeOperatorOverrides());
  const ranges = (map.get(code) ?? []).filter((r) => r.fromDate !== key);
  ranges.push({ fromDate: key, operator });
  ranges.sort((a, b) => (a.fromDate < b.fromDate ? -1 : 1));
  map.set(code, ranges);
  persist(map);
  emitRuntimeEvent("brigades:operator-overrides-updated", { brigade: code });
}

/** Usuwa jeden zakres (brygada + data). Pozostałe zakresy zostają. */
export function removeBrigadeOperatorOverride(brigade: string, fromDate: string): void {
  const code = formatDutyCode(String(brigade ?? ""), "/");
  const key = normalizeOverrideDateKey(fromDate);
  if (!code || !key) return;
  const map = new Map(loadBrigadeOperatorOverrides());
  const ranges = (map.get(code) ?? []).filter((r) => r.fromDate !== key);
  if (ranges.length) map.set(code, ranges);
  else map.delete(code);
  persist(map);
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
