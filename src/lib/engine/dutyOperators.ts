// Przewoźnik kursówki (MZUK / ŚKA) — jak stara wersja (2f961fc:
// brigadeVerification.resolveDutyOperatorForDate). Źródło: `live-duty-operators.json`
// (generator scripts/build-duty-operators.ts z dwóch paczek „1 - SKA” i „2 - MZUK”;
// klucz: `service_id|numer`, np. „388_SO|15/02”). Ta sama kursówka może mieć
// RÓŻNYCH przewoźników w zależności od typu dnia (15/02: MZUK w dni robocze,
// ŚKA w soboty/niedziele/święta) — dlatego patrzymy na aktywne rozkładu dnia,
// a nie na samą linię.
import type { WalbrzychOperatorKey } from "../types";
import liveDutyOperators from "../../data/live-duty-operators.json";

const OPERATOR_MAP = liveDutyOperators as Record<string, WalbrzychOperatorKey>;

/** Sufiks typu dnia z identyfikatora rozkładu: `388_SO` → `_SO`; brak → undefined. */
export function dutyServiceDaySuffix(serviceId: string | null | undefined): string | undefined {
  if (!serviceId) return undefined;
  return /_[A-Z]{2}$/.exec(serviceId.toUpperCase())?.[0];
}

const WEEKDAY_SERVICE_SUFFIX = "_RS";

/**
 * Operator dla kursówki w danym dniu rozkładowym.
 * Kolejność jak w starej wersji: (1) dokładny klucz `service_id|kod` dla
 * aktywnego rozkładu, (2) ten sam typ dnia (sufiks `_SO`/`_NS`/…) w dowolnym
 * wydaniu, (3) wariant `RS` (dni robocze), (4) dowolny wpis dla kodu,
 * (5) fallback heurystyczny.
 */
export function resolveDutyOperator(
  activeServiceIds: Iterable<string>,
  duty: string,
  fallback: WalbrzychOperatorKey,
): WalbrzychOperatorKey {
  const active = [...activeServiceIds];
  for (const sid of active) {
    const exact = OPERATOR_MAP[`${sid}|${duty}`];
    if (exact) return exact;
  }
  const wanted = active.map(dutyServiceDaySuffix).find(Boolean) ?? WEEKDAY_SERVICE_SUFFIX;
  let weekday: WalbrzychOperatorKey | undefined;
  let first: WalbrzychOperatorKey | undefined;
  for (const [key, op] of Object.entries(OPERATOR_MAP)) {
    const sep = key.indexOf("|");
    if (sep < 0 || key.slice(sep + 1) !== duty) continue;
    const suffix = dutyServiceDaySuffix(key.slice(0, sep));
    if (suffix === wanted) return op;
    if (suffix === WEEKDAY_SERVICE_SUFFIX) weekday ??= op;
    first ??= op;
  }
  return weekday ?? first ?? fallback;
}
