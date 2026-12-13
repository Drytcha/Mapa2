// Klient Workera GTFS — jak stara wersja (2f961fc: gtfsWorkerClient.ts),
// zakres tylko „prepare” (parse + roster). Fallback: null → main thread.
import type { GtfsMemoryStore } from "../types";
import type { DutyCandidate } from "./dutyResolver";
import type { GtfsWorkerRequest, GtfsWorkerResponse } from "./gtfsWorker";

export interface PreparedGtfs {
  store: GtfsMemoryStore;
  roster: DutyCandidate[];
}

let workerInstance: Worker | null = null;
let workerDisabled = false;
let nextRequestId = 1;

export function isGtfsWorkerAvailable(): boolean {
  return !workerDisabled && typeof window !== "undefined" && typeof Worker !== "undefined";
}

function getOrCreateWorker(): Worker | null {
  if (!isGtfsWorkerAvailable()) return null;
  if (workerInstance) return workerInstance;
  try {
    const worker = new Worker(new URL("./gtfsWorker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("error", () => {
      workerDisabled = true;
      workerInstance = null;
    });
    workerInstance = worker;
    return worker;
  } catch {
    workerDisabled = true;
    return null;
  }
}

/**
 * Parse archiwum + budowa rostera w Workerze. Zwraca null, gdy Worker jest
 * niedostępny (testy Node, stary browser) — wtedy wołający robi to samodzielnie
 * na main threadzie.
 */
export function prepareGtfsViaWorker(
  zipBytes: Uint8Array,
  serviceDate: string,
): Promise<PreparedGtfs | null> {
  const worker = getOrCreateWorker();
  if (!worker) return Promise.resolve(null);
  const id = nextRequestId++;
  return new Promise<PreparedGtfs | null>((resolve, reject) => {
    const onMessage = (event: MessageEvent<GtfsWorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.id !== id) return;
      worker.removeEventListener("message", onMessage);
      if (msg.type === "result") resolve({ store: msg.store, roster: msg.roster });
      else reject(new Error(msg.message));
    };
    worker.addEventListener("message", onMessage);
    const request: GtfsWorkerRequest = { id, type: "prepare", zipBytes, serviceDate };
    try {
      worker.postMessage(request);
    } catch (e) {
      worker.removeEventListener("message", onMessage);
      reject(e instanceof Error ? e : new Error("Nie udało się uruchomić Workera GTFS."));
    }
  });
}
