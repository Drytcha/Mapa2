// Web Worker: ciężka praca GTFS poza main thread — jak stara wersja
// (2f961fc: src/lib/engine/gtfsWorker.ts). Rozpakowanie ZIP-a, parsowanie CSV
// i budowa rostera brygad potrafią trwać setki ms do kilku sekund na pełnym
// feedzie; na main threadzie mapa i panel „zamierają” przy starcie.
import type { GtfsMemoryStore } from "../types";
import { parseGtfsArchive } from "./gtfsArchiveParser";
import { buildDutyRoster, type DutyCandidate } from "./dutyResolver";
import { operatorForLine } from "./dutyRoster";

export type GtfsWorkerRequest = {
  id: number;
  type: "prepare";
  zipBytes: Uint8Array;
  serviceDate: string;
};

export type GtfsWorkerResponse =
  | {
      id: number;
      type: "result";
      store: GtfsMemoryStore;
      roster: DutyCandidate[];
    }
  | { id: number; type: "error"; message: string };

function handle(msg: GtfsWorkerRequest): GtfsWorkerResponse {
  try {
    const store = parseGtfsArchive(msg.zipBytes);
    const roster = buildDutyRoster(store, msg.serviceDate, operatorForLine);
    return { id: msg.id, type: "result", store, roster };
  } catch (e) {
    return {
      id: msg.id,
      type: "error",
      message: e instanceof Error ? e.message : "Nie udało się przetworzyć archiwum GTFS.",
    };
  }
}

self.onmessage = (event: MessageEvent<GtfsWorkerRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== "prepare") return;
  const response = handle(msg);
  (self as unknown as Worker).postMessage(response);
};
