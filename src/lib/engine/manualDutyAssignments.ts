import { summariseBrigade } from "@/lib/brigadeMetrics";
import { dedupeLines } from "@/lib/core/text";
import { computeWorkSpans, type BrigadeItem, type BrigadeTripView } from "./brigades";

/** Ręczny szkic wyłącznie dla konkretnego dnia i niezmienionego kursu. */
export interface ManualDutyAssignment {
  tripId: string;
  lineId: string;
  startMs: number;
  endMs: number;
  firstStopId: string;
  lastStopId: string;
  duty: string;
}

export function manualAssignment(trip: BrigadeTripView, duty: string): ManualDutyAssignment {
  return {
    tripId: trip.id,
    lineId: trip.lineId,
    startMs: trip.startMs,
    endMs: trip.endMs,
    firstStopId: trip.firstStop.id,
    lastStopId: trip.lastStop.id,
    duty,
  };
}

export function applyManualAssignments(
  items: readonly BrigadeItem[],
  assignments: readonly ManualDutyAssignment[],
) {
  const result = items.map((item) => ({ ...item, trips: [...item.trips] }));
  const rejected: ManualDutyAssignment[] = [];
  const applied: ManualDutyAssignment[] = [];
  for (const assignment of assignments) {
    const matches = result.flatMap((item) =>
      item.unassigned
        ? item.trips.filter((trip) => trip.id === assignment.tripId).map((trip) => ({ item, trip }))
        : [],
    );
    const target = result.find((item) => !item.unassigned && item.number === assignment.duty);
    const occurrences = result.reduce(
      (count, item) => count + item.trips.filter((trip) => trip.id === assignment.tripId).length,
      0,
    );
    if (matches.length !== 1 || occurrences !== 1 || !target) {
      rejected.push(assignment);
      continue;
    }
    const { item, trip } = matches[0];
    if (
      trip.lineId !== assignment.lineId ||
      trip.startMs !== assignment.startMs ||
      trip.endMs !== assignment.endMs ||
      trip.firstStop.id !== assignment.firstStopId ||
      trip.lastStop.id !== assignment.lastStopId ||
      !Number.isFinite(trip.startMs) ||
      !Number.isFinite(trip.endMs) ||
      trip.endMs <= trip.startMs ||
      target.trips.some(
        (other) =>
          other.id === trip.id || (trip.startMs < other.endMs && other.startMs < trip.endMs),
      )
    ) {
      rejected.push(assignment);
      continue;
    }
    item.trips = item.trips.filter((candidate) => candidate !== trip);
    target.trips.push({ ...trip, manualAssignment: true });
    applied.push(assignment);
  }
  for (const item of result) {
    item.trips.sort(
      (a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id),
    );
    item.tripCount = item.trips.length;
    item.times = item.trips.map((trip) => [trip.startMs, trip.endMs]);
    item.lineIds = dedupeLines(item.trips.map((trip) => trip.lineId));
    item.workSpans = computeWorkSpans(item.times);
    item.metrics = summariseBrigade(item.trips);
  }
  return {
    items: result.filter((item) => !item.unassigned || item.trips.length > 0),
    applied,
    rejected,
  };
}

const key = (dateId: string) => `mapa2.manual-duty.v1.${dateId}`;
export function loadManualAssignments(
  storage: Pick<Storage, "getItem"> | null,
  dateId: string,
): ManualDutyAssignment[] {
  try {
    const data: unknown = JSON.parse(storage?.getItem(key(dateId)) ?? "[]");
    if (!Array.isArray(data)) return [];
    return data.filter(
      (a): a is ManualDutyAssignment =>
        a &&
        typeof a.tripId === "string" &&
        typeof a.lineId === "string" &&
        typeof a.duty === "string" &&
        typeof a.firstStopId === "string" &&
        typeof a.lastStopId === "string" &&
        Number.isFinite(a.startMs) &&
        Number.isFinite(a.endMs),
    );
  } catch {
    return [];
  }
}
export function saveManualAssignments(
  storage: Pick<Storage, "setItem"> | null,
  dateId: string,
  assignments: readonly ManualDutyAssignment[],
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(key(dateId), JSON.stringify(assignments));
    return true;
  } catch {
    return false;
  }
}
export function manualDutyStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
