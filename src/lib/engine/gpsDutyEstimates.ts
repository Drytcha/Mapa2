import { DateTime } from "luxon";
import { historyApiBase } from "../analyticsHistoryStore";
import {
  estimateDutyFromPositions,
  type GpsDutyEstimate,
  type PositionEvidence,
} from "./gpsDutyMatching";
import type { LiveBusVehicle } from "../types";

const signature = (bus: LiveBusVehicle) =>
  `${bus.routeName.trim().toUpperCase()}|${(bus.rawBrigade ?? bus.brigade).trim()}|${DateTime.fromMillis(bus.timestamp, { zone: "Europe/Warsaw" }).toISODate()}`;

/**
 * Którym wozom przebieg GPS rozstrzyga brygadę.
 *
 * „Brak brygady” przy działającym dopasowaniu GPS jest mylący: user widzi
 * w rozkładzie, że najbliższy kurs linii 12 o 21:38 to 12/02, a karta wozu
 * pokazuje same „brak brygady”. Ten sam wóz ma przy tym trzy kolejne próbki
 * dokładnie na trasie tego kursu — to nie zgadywanie po numerze, to dowód
 * z przebiegu. Dlatego brygada z takiego dowodu trafia do wozu jako
 * `inferred` (oznaczona „~”), ale tylko gdy:
 *  - wóz nie ma brygady z rozkładu ani z kursu (nie nadpisujemy dowodu mocniejszego),
 *  - żaden inny wóz nie ma tego kodu potwierdzonego z rozkładu,
 *  - dokładnie jeden taki wóz wskazuje dany kod (inaczej remis, nie przydział).
 */
function promotedAssignments(
  buses: readonly LiveBusVehicle[],
  candidate: ReadonlyMap<string, GpsDutyEstimate>,
): Map<string, string> {
  const confirmed = new Set(
    buses
      .filter((bus) => bus.dutyStatus === "confirmed" && bus.dutyCode)
      .map((bus) => bus.dutyCode as string),
  );
  const claims = new Map<string, string[]>();
  for (const bus of buses) {
    const e = candidate.get(bus.vehicleId);
    if (!e) continue;
    // `inferred` zostaje bez zmian: brygada dobrana z rozkładu (linia,
    // operator, godzina) jest lepszym dowodem niż hipoteza z przebiegu.
    if (bus.dutyCode) continue;
    if (bus.dutyStatus === "confirmed" || bus.dutyStatus === "inferred") continue;
    if (confirmed.has(e.code)) continue;
    claims.set(e.code, [...(claims.get(e.code) ?? []), bus.vehicleId]);
  }
  const promoted = new Map<string, string>();
  for (const [code, vehicleIds] of claims) {
    // Dwa wozy z tym samym przebiegiem to sprzeczność — nie przypisujemy nikomu.
    if (vehicleIds.length !== 1) continue;
    promoted.set(vehicleIds[0], code);
  }
  return promoted;
}

/** Runs in the background: bounded concurrent requests, cached results, never blocks live GPS. */
export function createGpsDutyUpdater(
  lookup: (bus: LiveBusVehicle, now: number) => Promise<GpsDutyEstimate | null>,
  onReady?: () => void,
) {
  const cache = new Map<
    string,
    { key: string; checked: number; estimate: GpsDutyEstimate | null }
  >();
  const pending = new Set<string>();
  return (buses: readonly LiveBusVehicle[]): LiveBusVehicle[] => {
    const now = Date.now();
    const eligible = buses.filter(
      (bus) =>
        !bus.tripId &&
        !bus.headsign &&
        !bus.upcomingStops.length &&
        /^\d{1,3}$/.test((bus.rawBrigade ?? bus.brigade).trim()) &&
        Math.abs(now - bus.timestamp) <= 120_000,
    );
    for (const bus of eligible) {
      if (pending.size >= 4) break;
      const key = signature(bus);
      const prev = cache.get(bus.vehicleId);
      if (pending.has(bus.vehicleId) || (prev?.key === key && now - prev.checked < 120_000))
        continue;
      pending.add(bus.vehicleId);
      cache.set(bus.vehicleId, {
        key,
        checked: now,
        estimate: prev?.key === key ? prev.estimate : null,
      });
      void lookup(bus, now)
        .then((estimate) => {
          if (cache.get(bus.vehicleId)?.key === key)
            cache.set(bus.vehicleId, { key, checked: Date.now(), estimate });
        })
        .catch(() => {
          /* Offline or insufficient evidence: keep unresolved. */
        })
        .finally(() => {
          pending.delete(bus.vehicleId);
          onReady?.();
        });
    }
    const candidate = new Map<string, GpsDutyEstimate>();
    for (const bus of eligible) {
      const saved = cache.get(bus.vehicleId);
      const e =
        saved?.key === signature(bus) && now - saved.checked < 180_000 ? saved.estimate : null;
      if (e && bus.timestamp - e.latestMs <= 180_000 && bus.timestamp >= e.latestMs - 30_000) {
        const p = e.proximity;
        candidate.set(
          bus.vehicleId,
          p &&
            (now - p.observedMs > 120_000 ||
              p.observedMs > now + 30_000 ||
              bus.timestamp - p.observedMs > 120_000 ||
              p.observedMs > bus.timestamp)
            ? { ...e, proximity: null }
            : e,
        );
      }
    }
    // Z którego dowodu GPS wynika przydział brygady, a nie tylko hipoteza kursu:
    // wóz bez brygady z rozkładu, dla którego przebieg GPS wskazuje dokładnie
    // jeden kurs i to kurs jednej brygady. Ten sam kod nie może przypaść dwóm
    // wozom ani wozowi, którego brygadę rozkład już potwierdził.
    const promoted = promotedAssignments(buses, candidate);
    return buses.map((bus) => {
      const e = candidate.get(bus.vehicleId);
      if (!e) return bus.gpsDutyEstimate ? { ...bus, gpsDutyEstimate: null } : bus;
      // A duty already associated with another vehicle (or another estimate) is a conflict.
      const conflict = buses.some(
        (other) =>
          other.vehicleId !== bus.vehicleId &&
          ((other.dutyStatus === "confirmed" && other.dutyCode === e.code) ||
            candidate.get(other.vehicleId)?.code === e.code),
      );
      const promotedCode = promoted.get(bus.vehicleId);
      if (!conflict && promotedCode) {
        return {
          ...bus,
          dutyCode: promotedCode,
          dutyStatus: "inferred" as const,
          dutySource: "history" as const,
          dutyLine: promotedCode.split("/")[0] ?? null,
          dutyTripStartMs: null,
          dutyNote:
            `Brygada ${promotedCode} z przebiegu GPS: ${e.matchedStops} punktów wozu pokrywa się z rozkładem tego kursu, ` +
            `a wóz nie miał brygady z rozkładu ani z kursu. Źródło: historia pozycji + GTFS (dobrana, nie potwierdzona).`,
          // Kursówka zostaje pusta — historia i statystyki nie dostają brygady
          // wyliczonej z przebiegu, dopóki nie potwierdzi jej rozkład.
          kursowka: "",
          gpsDutyEstimate: e,
        };
      }
      if (conflict) return bus.gpsDutyEstimate ? { ...bus, gpsDutyEstimate: null } : bus;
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
  };
}

let ready: (() => void) | undefined;
export function onGpsDutyEstimateReady(callback: () => void): void {
  ready = callback;
}

const update = createGpsDutyUpdater(
  async (bus, now) => {
    const base = historyApiBase();
    if (!base) return null;
    const date = DateTime.fromMillis(bus.timestamp, { zone: "Europe/Warsaw" }).toISODate();
    if (!date) return null;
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
    if (!response.ok) return null;
    const data = (await response.json()) as {
      records?: PositionEvidence[];
      dbConfigured?: boolean;
    };
    if (!data.dbConfigured || !Array.isArray(data.records)) return null;
    const { ensureGtfsSeeded } = await import("./gtfsStore");
    const store = await ensureGtfsSeeded();
    return estimateDutyFromPositions(store.base, bus, data.records, now);
  },
  () => ready?.(),
);

export function updateGpsDutyEstimates(buses: readonly LiveBusVehicle[]): LiveBusVehicle[] {
  return typeof window === "undefined" || !historyApiBase() ? [...buses] : update(buses);
}
