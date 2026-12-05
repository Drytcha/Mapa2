import { DateTime } from "luxon";
import { historyApiBase } from "../analyticsHistoryStore";
import {
  estimateDutyFromPositions,
  type GpsDutyEstimate,
  type PositionEvidence,
} from "./gpsDutyMatching";
import type { LiveBusVehicle } from "../types";

const cache = new Map<string, { key: string; checked: number; estimate: GpsDutyEstimate | null }>();
const pending = new Set<string>();
const signature = (bus: LiveBusVehicle) =>
  `${bus.routeName.trim().toUpperCase()}|${(bus.rawBrigade ?? bus.brigade).trim()}|${DateTime.fromMillis(bus.timestamp, { zone: "Europe/Warsaw" }).toISODate()}`;

/** Runs in the background: bounded concurrent requests, cached results, never blocks live GPS. */
export function updateGpsDutyEstimates(buses: readonly LiveBusVehicle[]): LiveBusVehicle[] {
  if (typeof window === "undefined") return [...buses];
  const now = Date.now();
  const eligible = buses.filter(
    (bus) =>
      !bus.tripId &&
      !bus.headsign &&
      !bus.upcomingStops.length &&
      /^\d{1,3}$/.test((bus.rawBrigade ?? bus.brigade).trim()) &&
      Math.abs(now - bus.timestamp) <= 120_000,
  );
  const base = historyApiBase();
  for (const bus of eligible) {
    if (!base || pending.size >= 4) break;
    const key = signature(bus);
    const prev = cache.get(bus.vehicleId);
    if (pending.has(bus.vehicleId) || (prev?.key === key && now - prev.checked < 120_000)) continue;
    pending.add(bus.vehicleId);
    cache.set(bus.vehicleId, {
      key,
      checked: now,
      estimate: prev?.key === key ? prev.estimate : null,
    });
    void (async () => {
      try {
        const date = DateTime.fromMillis(bus.timestamp, { zone: "Europe/Warsaw" }).toISODate();
        if (!date) return;
        const query = new URLSearchParams({
          vehicle: bus.vehicleId,
          date,
          fromMs: String(Math.max(0, bus.timestamp - 30 * 60_000)),
          compact: "1",
        });
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 10_000);
        let response: Response;
        try {
          response = await fetch(`${base}/positions?${query}`, { signal: controller.signal });
        } finally {
          window.clearTimeout(timeout);
        }
        if (!response.ok) return;
        const data = (await response.json()) as {
          records?: PositionEvidence[];
          dbConfigured?: boolean;
        };
        if (!data.dbConfigured || !Array.isArray(data.records)) return;
        const { ensureGtfsSeeded } = await import("./gtfsStore");
        const store = await ensureGtfsSeeded();
        const estimate = estimateDutyFromPositions(store.base, bus, data.records, now);
        if (cache.get(bus.vehicleId)?.key === key)
          cache.set(bus.vehicleId, { key, checked: Date.now(), estimate });
      } catch {
        /* Offline or insufficient evidence: keep unresolved. */
      } finally {
        pending.delete(bus.vehicleId);
      }
    })();
  }
  const candidate = new Map<string, GpsDutyEstimate>();
  for (const bus of eligible) {
    const saved = cache.get(bus.vehicleId);
    const e =
      saved?.key === signature(bus) && now - saved.checked < 180_000 ? saved.estimate : null;
    if (e && bus.timestamp - e.latestMs <= 180_000 && bus.timestamp >= e.latestMs - 30_000)
      candidate.set(bus.vehicleId, e);
  }
  return buses.map((bus) => {
    const e = candidate.get(bus.vehicleId);
    if (!e) return bus;
    // A duty already associated with another vehicle (or another estimate) is a conflict.
    const conflict = buses.some(
      (other) =>
        other.vehicleId !== bus.vehicleId &&
        ((other.dutyStatus === "confirmed" && other.dutyCode === e.code) ||
          candidate.get(other.vehicleId)?.code === e.code),
    );
    if (conflict) return bus;
    if (bus.dutyStatus === "confirmed" && bus.dutyCode !== e.code) {
      return {
        ...bus,
        dutyCode: null,
        kursowka: "",
        dutyStatus: "unresolved" as const,
        dutySource: "none" as const,
        dutyLine: null,
        dutyNote:
          "Przebieg GPS wskazuje inną brygadę niż wcześniejsze dopasowanie; wymaga weryfikacji.",
        gpsDutyEstimate: e,
      };
    }
    return { ...bus, gpsDutyEstimate: e };
  });
}
