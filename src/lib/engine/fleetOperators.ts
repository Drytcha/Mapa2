import { emitRuntimeEvent } from "@/lib/core/runtimeHub";
import { readStorageJson, writeStorageJson } from "@/lib/core/time";
import type { WalbrzychOperatorKey } from "@/lib/types";

export const OPERATOR_NAMES: Record<WalbrzychOperatorKey, string> = {
  mzuk: "MZUK Sp. z o.o.",
  ska: "Śląskie Konsorcjum Autobusowe (ŚKA)",
  other: "Inny / nieprzypisany",
};

export type OperatorOverrides = Map<string, WalbrzychOperatorKey>;

/**
 * Korekta numerów taborowych raportowanych przez feed (zgłoszenia 2026-12-29):
 * nadajniki GPS dwóch par wozów są ze sobą zamienione w źródle
 * (zbiorkom.live / GTFS-RT raportuje każdy z nich numerem tego drugiego):
 *  - #26 (MZUK, Mercedes-Benz eCitaro Fuel Cell) ↔ #414 (ŚKA, Mercedes-Benz
 *    O530G C2): „414" jeździ na linii 30 (brygada 30-02, kursówka MZUK),
 *    a „26" na linii C;
 *  - #27 (MZUK eCitaro, aktualnie nie wyjeżdża z bazy) ↔ #352 (ŚKA, Solaris
 *    Urbino 12): nadajnik „27" jeździ w fizycznym #352 na brygadzie 20-01 (ŚKA),
 *    a fizyczna #27 stoi w bazie, więc feed nie raportuje dla niej kursów.
 * Bez korekty aplikacja pokazuje zamienione numery wszędzie, bo wszystkie
 * widoki korzystają z tego samego strumienia floty.
 *
 * Korekta działa przy ingestii (pętla pozycji w `gtfsRt.ts` oraz kolektor
 * Workera — tam identyczna mapa, bo Worker nie importuje modułów Reacta),
 * więc mapa, karta wozu, Kursówki i historia D1 pokazują numer fizycznego
 * wozu. Klucze map GTFS-RT nadal używają numerów z feedu — tam korekta
 * celowo nie dotyka dopasowania po kursie.
 *
 * Wpis usunąć, gdy zajezdnia zamieni nadajniki z powrotem (objawy zamiany:
 * pojazd „414" na linii 30 z nierealnym opóźnieniem −54 min i prognozami
 * przystanków sprzed godziny; „27" MZUK na brygadzie 20-01 ŚKA). Mapa jest
 * jawna i celowo krótka: to korekta danych źródłowych, nie mechanizm ogólny.
 * Kolejne pary dokłada automatycznie cross-check SIP/myBus w Workerze
 * (trwała niezgodność przydziałów), a planista może dopisać zamiany
 * ręcznie w panelu „Przewoźnik wozów" (korekty serwerowe wygrywają
 * z tą mapą) — patrz `setDynamicVehicleCorrections`.
 */
export const VEHICLE_ID_CORRECTIONS: Readonly<Record<string, string>> = {
  "414": "26",
  "26": "414",
  "27": "352",
  "352": "27",
};

/** Numer fizycznego wozu dla numeru raportowanego przez feed. */
/**
 * Korekty z serwera (`GET /api/vehicle-corrections`): auto-korekty
 * cross-checka SIP/myBus (Worker odfiltrowuje je przeciw statycznej,
 * bo przydziały SIP trwale rozmijają się z ID z feedu) oraz ręczne
 * oznaczenia planisty wpisane wg myBus (panel „Przewoźnik wozów") —
 * te drugie wygrywają ze statyczną mapą powyżej, bo planista jest
 * źródłem prawdy o prawdziwych numerach.
 */
let dynamicVehicleCorrections: Record<string, string> = {};

export function setDynamicVehicleCorrections(
  map: Record<string, unknown> | null | undefined,
): void {
  const next: Record<string, string> = {};
  if (map && typeof map === "object") {
    for (const [key, value] of Object.entries(map)) {
      const feedId = String(key ?? "").trim();
      const physicalId = String(value ?? "").trim();
      if (!feedId || !physicalId || feedId === physicalId) continue;
      next[feedId] = physicalId;
    }
  }
  dynamicVehicleCorrections = next;
}

export function correctVehicleId(vehicleId: string): string {
  const clean = String(vehicleId ?? "").trim();
  // Korekty z serwera najpierw: ręczne oznaczenia planisty (myBus) wygrywają
  // ze statyczną mapą; auto-korekty SIP Worker odfiltrował już przeciw niej.
  return dynamicVehicleCorrections[clean] ?? VEHICLE_ID_CORRECTIONS[clean] ?? clean;
}

const OVERRIDES_STORAGE_KEY = "mapplaner.operator-overrides.v1";

/**
 * Automatic assignment by fleet (side) number, based on the published fleet lists:
 *  - MZUK:  01–20 Solaris Urbino 12 hydrogen (dostawa 2024–2025),
 *           21–34 Mercedes-Benz eCitaro fuel cell (14 szt., dostawy od X 2026),
 *           201–206 diesle (201–203 Solaris Urbino 12, 204 Mercedes Conecto LF;
 *           sześć sztuk ex-Mediolan od RAFATEX — 205/206 bez widoczności
 *           w feedzie, ale to nadal wozy MZUK)
 *  - ŚKA:   301–352 Solaris Urbino 12 (339+ IV gen), 401–406 Urbino 18,
 *           407–416 Mercedes O530G C2, 501–503 Urbino 8.9 LE
 *  - ZDKiUM no longer runs vehicles (liquidated 1 Jan 2025).
 */
export function classifyVehicleNumber(
  vehicleId: string,
  model?: string | null,
): WalbrzychOperatorKey {
  // Oba wodorowe typy jeżdżą dla MZUK: Solaris Urbino 12 hydrogen i Mercedes
  // eCitaro fuel cell (napis „fuel cell” bywa bez „hydrogen” w feedzie).
  if (model && /hydrogen|fuel cell/i.test(model)) return "mzuk";
  const num = Number.parseInt(vehicleId, 10);
  if (!Number.isFinite(num)) return "other";
  if (num >= 1 && num <= 34) return "mzuk";
  if (num >= 200 && num <= 299) return "mzuk";
  if (num >= 300 && num <= 599) return "ska";
  return "other";
}

/**
 * Model wozu z numeru taborowego, gdy feed (GTFS-RT / zbiorkom) go nie podaje —
 * dzięki temu karta autobusu pokazuje model dla każdego wozu. Tabela zweryfikowana
 * na fototrans i komunikatach MZUK (stan floty 2026). Liczby spoza listy zwracają
 * `null` — wtedy obowiązuje model z feedu albo etykieta modelu zostaje ukryta.
 */
const VEHICLE_MODEL_RANGES: ReadonlyArray<readonly [number, number, string]> = [
  /*
   * Tylko 01–20 to Solarisy wodorowe (20 szt. z programu NFOŚiGW, dostawa
   * 2024–2025). Wcześniejsza tabela obejmowała tym modelem całe 01–45, ale
   * numery od 21 wzwyż dostały **Mercedes-Benz eCitaro fuel cell** — 14 sztuk
   * z umowy z Daimler Buses z grudnia 2025, dostawy od października 2026,
   * a dwa pierwsze („Jan Matejko” i „Ignacy Paderewski”) wyjechały na linię 30
   * 1 grudnia 2026. Mylenie ich z Solarisem to błąd w karcie każdego wozu 21+.
   *
   * Flota MZUK kończy się na 34 (20 wodorowych + 14 eCitaro; potwierdzenie
   * użytkownika, 2026-12-29) — powyżej 34 nie doliczamy modelu eCitaro na zapas.
   */
  [1, 20, "Solaris Urbino 12 Hydrogen"],
  [21, 34, "Mercedes-Benz eCitaro Fuel Cell"],
  [101, 103, "Solaris Urbino 18"],
  [104, 120, "Solaris Urbino 12"],
  [201, 203, "Solaris Urbino 12"],
  [204, 204, "Mercedes-Benz Conecto LF"],
  // 205–206: diesle MZUK bez widoczności w feedzie (2026-12-29) — przewoźnik
  // wynika z zakresu 200–299 w classifyVehicleNumber(), a modelu nie wpisujemy
  // bez weryfikacji; gdyby kiedykolwiek zgłosiły się w feedzie, jego model
  // i tak miałby pierwszeństwo.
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
  // Etykieta „(wodorowy)” dotyczy obu napędów wodorowych, nie tylko Solarisa.
  const hydrogen = key === "mzuk" && Boolean(model && /hydrogen|fuel cell/i.test(model));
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
