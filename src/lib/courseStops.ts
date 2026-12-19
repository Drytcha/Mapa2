import { foldPolish } from "./core/text";

/** Polish label used in the course panel and in map tooltips. */
export const ON_REQUEST_STOP_LABEL = "Na żądanie";
export const ON_REQUEST_STOP_SHORT_LABEL = "N/Z";
export const ON_REQUEST_STOP_COLOR = "#d97706";

export interface OnRequestStopLike {
  name?: string;
  /** Already resolved by the GTFS course preview. */
  onRequest?: boolean;
  /** Raw GTFS values are accepted here so the same rule works before preview mapping. */
  pickupType?: number;
  dropOffType?: number;
}

/**
 * GTFS uses pickup_type/drop_off_type 2 for arranging through the operator and
 * 3 for coordinating with the driver. Both are request-based service, not a
 * regular scheduled stop. Some feeds only carry the Polish suffix in stop_name.
 */
export function stopNameIndicatesOnRequest(name?: string): boolean {
  if (!name) return false;
  const folded = foldPolish(name);
  return /\bna\s+zadanie\b|\bna\s+zamowienie\b|\bn\s*\/\s*z\b|\bn\s+z\b|\bnz\b|\bn-z\b/.test(
    folded,
  );
}

export function isOnRequestStop(stop: OnRequestStopLike): boolean {
  // A resolved course flag wins over a generic suffix in the stop name.
  if (typeof stop.onRequest === "boolean") return stop.onRequest;
  // Both directions unavailable: this is a pass-through/node, not a request stop.
  if (stop.pickupType === 1 && stop.dropOffType === 1) return false;
  return (
    stop.pickupType === 2 ||
    stop.pickupType === 3 ||
    stop.dropOffType === 2 ||
    stop.dropOffType === 3 ||
    stopNameIndicatesOnRequest(stop.name)
  );
}
