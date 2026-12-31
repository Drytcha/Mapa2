/**
 * Czysta logika oznaczeń „brygada → firma od dnia" po stronie Workera:
 * kanoniczny kod brygady, normalizacja daty i walidacja zapisu z API
 * (`POST /api/brigade-operator-overrides`).
 *
 * Reguły muszą dawać identyczny wynik jak frontend
 * (`formatDutyCode(.., "/")` i `normalizeOverrideDateKey` w
 * `src/lib/engine/brigadeOperatorOverrides.ts`), bo ten sam kod brygady
 * jest kluczem zapisu w D1 i lookupu w przeglądarce. Worker nie importuje
 * modułów aplikacji (jak w przypadku `VEHICLE_ID_CORRECTIONS`), więc
 * implementacja jest tu zdublowana — przy zmianie reguł zaktualizować obie.
 */

export type BrigadeOperatorKey = "ska" | "mzuk";

/**
 * Zarezerwowany „kod brygady" dla reguły domyślnej „reszta brygad od dnia"
 * (frontend: `BRIGADE_DEFAULT_RULE_KEY`). Trzymamy ją w tej samej tabeli
 * i za tym samym API co oznaczenia pojedynczych brygad, bo schemat D1 i
 * walidacja są wspólne — `formatBrigadeSlashCode` przepuszcza ją bez zmian
 * (nie wygląda jak „NN/NN", więc nie jest prawdziwą brygadą).
 */
export const DEFAULT_RULE_BRIGADE_CODE = "*";

/** Zakres dni oznaczenia: typ dnia usługi albo wszystkie dni (lustro frontendu). */
export type BrigadeOverrideScope = "all" | "RS" | "SO" | "NS";

export function isOverrideScope(value: unknown): value is BrigadeOverrideScope {
  return value === "all" || value === "RS" || value === "SO" || value === "NS";
}

/**
 * Kanoniczny kod brygady w formacie „NN/NN" — lustro `formatDutyCode(.., "/")`
 * z `src/lib/core/text.ts` (w tym gałęzi „clean as-is" bez separatora).
 * Zwraca `null` dla pustych/za długich wejść.
 */
export function formatBrigadeSlashCode(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const clean = String(value).trim().toUpperCase().replace(/\s+/g, "");
  if (!clean || clean.length > 32) return null;
  const match = clean.match(/^([A-Z0-9]+)[/:\\-](\d{1,3})$/);
  if (match) return `${match[1]}/${match[2].padStart(2, "0")}`;
  return clean;
}

/**
 * Normalizuje datę do klucza „YYYY-MM-DD" z wejść „YYYY-MM-DD" lub „YYYYMMDD".
 * Zwraca `null` dla dat nieistniejących (np. 30 lutego) i dowolnych śmieci —
 * lustro `normalizeOverrideDateKey` z frontendu.
 */
export function normalizeOverrideDateKey(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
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

export function isBrigadeOperatorKey(value: unknown): value is BrigadeOperatorKey {
  return value === "ska" || value === "mzuk";
}

export interface BrigadeOperatorOverrideInput {
  brigade: string;
  fromDate: string;
  operator: BrigadeOperatorKey;
  dayType: BrigadeOverrideScope;
}

/** Walidacja ciała `POST /api/brigade-operator-overrides`. `null` = odrzuć (400). */
export function parseOverrideInput(body: unknown): BrigadeOperatorOverrideInput | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const brigade = formatBrigadeSlashCode(record.brigade);
  const fromDate = normalizeOverrideDateKey(record.fromDate);
  if (!brigade || !fromDate || !isBrigadeOperatorKey(record.operator)) return null;
  if (record.dayType !== undefined && !isOverrideScope(record.dayType)) return null;
  return {
    brigade,
    fromDate,
    operator: record.operator,
    dayType: isOverrideScope(record.dayType) ? record.dayType : "all",
  };
}
