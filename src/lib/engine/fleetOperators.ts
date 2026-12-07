import { emitRuntimeEvent } from "@/lib/core/runtimeHub";
import { readStorageJson, writeStorageJson } from "@/lib/core/time";
import type { WalbrzychOperatorKey } from "@/lib/types";

export const OPERATOR_NAMES: Record<WalbrzychOperatorKey, string> = {
  mzuk: "MZUK Sp. z o.o.",
  ska: "Śląskie Konsorcjum Autobusowe (ŚKA)",
  other: "Inny / nieprzypisany",
};

export type OperatorOverrides = Map<string, WalbrzychOperatorKey>;

const OVERRIDES_STORAGE_KEY = "mapplaner.operator-overrides.v1";

/**
 * Automatic assignment by fleet (side) number, based on the published fleet lists:
 *  - MZUK:  01–45 Solaris Urbino 12 hydrogen (01–20 delivered, 21–45 purchase option),
 *           201–203 Solaris Urbino 12, 204 Mercedes Conecto LF (2025)
 *  - ŚKA:   301–352 Solaris Urbino 12 (339+ IV gen), 401–406 Urbino 18,
 *           407–416 Mercedes O530G C2, 501–503 Urbino 8.9 LE
 *  - ZDKiUM no longer runs vehicles (liquidated 1 Jan 2025).
 */
export function classifyVehicleNumber(
  vehicleId: string,
  model?: string | null,
): WalbrzychOperatorKey {
  if (model?.toLowerCase().includes("hydrogen")) return "mzuk";
  const num = Number.parseInt(vehicleId, 10);
  if (!Number.isFinite(num)) return "other";
  if (num >= 1 && num <= 45) return "mzuk";
  if (num >= 200 && num <= 299) return "mzuk";
  if (num >= 300 && num <= 599) return "ska";
  return "other";
}

/**
 * Model wozu z numeru taborowego, gdy feed (GTFS-RT / zbiorkom) go nie podaje —
 * dzięki temu karta autobusu pokazuje model dla każdego wozu. Tabela zweryfikowana
 * na fototrans (stan floty 2026). Liczby spoza listy (np. nieopublikowane numery
 * eCitaro Fuel Cell) zwracają `null` — wtedy obowiązuje model z feedu albo
 * etykieta modelu zostaje ukryta.
 */
const VEHICLE_MODEL_RANGES: ReadonlyArray<readonly [number, number, string]> = [
  [1, 45, "Solaris Urbino 12 Hydrogen"],
  [101, 103, "Solaris Urbino 18"],
  [104, 120, "Solaris Urbino 12"],
  [201, 203, "Solaris Urbino 12"],
  [204, 204, "Mercedes-Benz Conecto LF"],
  [301, 352, "Solaris Urbino 12"],
  [401, 406, "Solaris Urbino 18"],
  [407, 416, "Mercedes-Benz O530G C2"],
  [501, 503, "Solaris Urbino 8.9 LE"],
];

/** Pojedyncze numery w przedziale 301–352 z innym modelem niż Urbino 12. */
const VEHICLE_MODEL_EXCEPTIONS: Readonly<Record<number, string>> = {
  344: "Mercedes-Benz Conecto",
  345: "Mercedes-Benz Conecto",
  346: "Mercedes-Benz eCitaro",
  347: "Mercedes-Benz Conecto",
  348: "Mercedes-Benz Conecto",
  350: "Güleryüz Ecoline 12LF",
  351: "Güleryüz Ecoline 12LF",
};

/** Model z feedu ma pierwszeństwo; bez niego — numer taborowy z tabeli floty. */
export function inferVehicleModel(vehicleId: string, feedModel?: string | null): string | null {
  const feed = feedModel?.trim();
  if (feed) return feed;
  const num = Number.parseInt(vehicleId, 10);
  if (!Number.isFinite(num)) return null;
  const exception = VEHICLE_MODEL_EXCEPTIONS[num];
  if (exception) return exception;
  for (const [from, to, model] of VEHICLE_MODEL_RANGES) {
    if (num >= from && num <= to) return model;
  }
  return null;
}

export function resolveWalbrzychOperator(
  vehicleId: string,
  model?: string | null,
  overrides?: OperatorOverrides,
): { key: WalbrzychOperatorKey; name: string; source: "auto" | "manual" } {
  const manual = overrides?.get(vehicleId);
  if (manual) return { key: manual, name: OPERATOR_NAMES[manual], source: "manual" };
  const key = classifyVehicleNumber(vehicleId, model);
  const hydrogen = key === "mzuk" && model?.toLowerCase().includes("hydrogen");
  return {
    key,
    name: hydrogen ? `${OPERATOR_NAMES.mzuk} (wodorowy)` : OPERATOR_NAMES[key],
    source: "auto",
  };
}

export function isOperatorKey(value: unknown): value is WalbrzychOperatorKey {
  return value === "mzuk" || value === "ska" || value === "other";
}

let overridesCache: OperatorOverrides | null = null;

export function loadOperatorOverrides(): OperatorOverrides {
  if (overridesCache) return overridesCache;
  const map: OperatorOverrides = new Map();
  const parsed = readStorageJson<Record<string, unknown>>(OVERRIDES_STORAGE_KEY);
  if (parsed && typeof parsed === "object") {
    for (const [vehicleId, opKey] of Object.entries(parsed)) {
      if (isOperatorKey(opKey)) map.set(vehicleId, opKey);
    }
  }
  overridesCache = map;
  return map;
}

export function setOperatorOverride(
  vehicleId: string,
  operatorKey: WalbrzychOperatorKey | null,
): void {
  const cleanId = vehicleId.trim();
  if (!cleanId || cleanId.length > 32) {
    throw new Error("Nieprawidłowy numer pojazdu.");
  }
  if (operatorKey !== null && !isOperatorKey(operatorKey)) {
    throw new Error("Nieprawidłowy przewoźnik.");
  }
  const map = new Map(loadOperatorOverrides());
  if (operatorKey === null) {
    map.delete(cleanId);
  } else {
    map.set(cleanId, operatorKey);
  }
  overridesCache = map;
  writeStorageJson(OVERRIDES_STORAGE_KEY, Object.fromEntries(map));
  emitRuntimeEvent("operators:updated", { vehicleId: cleanId });
}
