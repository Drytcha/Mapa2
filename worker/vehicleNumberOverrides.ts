/**
 * Ręczne korekty numerów taborowych: numer raportowany przez feed GPS
 * (zbiorkom.live / GTFS-RT) → prawdziwy numer fizycznego wozu (myBus/SIP).
 *
 * Powód: zewnętrzny dostawca GPS pozamieniał nadajniki między wozami,
 * więc feed pokazuje zamienione numery. Auto-cross-check SIP
 * (mybusCrosscheck.ts) nie naprawia tego sam, bo Worker nie łączy się
 * z rozklad.walbrzych.eu (telemetria /api/mybus-status: same timeouty).
 * Planista wpisuje więc znane zamiany ręcznie (panel „Przewoźnik wozów"),
 * a one trafiają do D1 (`vehicle_number_overrides`) i działają dla
 * wszystkich użytkowników przez GET /api/vehicle-corrections — ręczne
 * oznaczenie wygrywa ze statyczną mapą w kodzie, bo to planista jest
 * źródłem prawdy o numerach widzianych w myBus.
 *
 * Czysta walidacja — handlery HTTP: worker/index.ts.
 */
import { normalizeFleetId } from "./mybusCrosscheck";

export interface VehicleNumberOverrideInput {
  feedNumber: string;
  trueNumber: string;
}

export interface VehicleNumberOverrideRow extends VehicleNumberOverrideInput {
  createdMs: number;
  updatedMs: number;
}

/** Normalizacja numeru wpisanego przez planistę („0352”/„#352”/352 → „352”). */
export function normalizeVehicleNumberInput(value: unknown): string | null {
  return normalizeFleetId(value);
}

/**
 * Parsowanie ciała POST /api/vehicle-number-overrides. Akceptowane pola:
 * feedNumber (też feedId) i trueNumber (też physicalId) — liczby lub ciągi.
 * Odrzuca puste/błędne wartości oraz równe numery (feed = prawdziwy numer
 * oznaczałby korektę bez treści).
 */
export function parseVehicleNumberOverrideInput(body: unknown): VehicleNumberOverrideInput | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const feedNumber = normalizeFleetId(record.feedNumber ?? record.feedId);
  const trueNumber = normalizeFleetId(record.trueNumber ?? record.physicalId);
  if (!feedNumber || !trueNumber || feedNumber === trueNumber) return null;
  return { feedNumber, trueNumber };
}
