import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchPositions,
  fetchRtEvidence,
  buildLiveVehicles,
  summarizeFleet,
  isSameFleetVehicles,
} from "../../lib/engine/gtfsRt";
import {
  resolveFleetDuties,
  saveVehicleMemory,
  loadVehicleMemory,
  buildDutyRoster,
} from "../../lib/engine/dutyResolver";
import { operatorForLine } from "../../lib/engine/dutyRoster";
import { ensureGtfsSeeded, getGtfsStore } from "../../lib/engine/gtfsStore";
import { bus, setFleetDemand, fleetIntervalMs, onFleetDemand } from "../../lib/core/runtimeHub";
import { serviceDateId } from "../../lib/core/time";
import type { LiveBusVehicle, LiveTrafficSummary, WalbrzychOperatorKey } from "../types";

export function useLiveFleetState(selectedVehicleId: string | null) {
  const [vehicles, setVehicles] = useState<LiveBusVehicle[]>([]);
  const [summary, setSummary] = useState<LiveTrafficSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchAt, setLastFetchAt] = useState<number | null>(null);
  const [operatorFilter, setOperatorFilter] = useState<Record<WalbrzychOperatorKey, boolean>>(
    () => {
      try {
        const raw = localStorage.getItem("mapa2.fleet-operators.v1");
        if (raw) return JSON.parse(raw) as Record<WalbrzychOperatorKey, boolean>;
      } catch {
        /* ignore */
      }
      return { mzuk: true, ska: true, other: false };
    },
  );
  const vehiclesRef = useRef<LiveBusVehicle[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedRef = useRef(false);

  const poll = useCallback(async () => {
    if (stoppedRef.current) return;
    try {
      setLoading(true);
      const now = Date.now();
      const [fixes, rt] = await Promise.all([fetchPositions(now), fetchRtEvidence(now)]);
      const manual: Record<string, WalbrzychOperatorKey> = (() => {
        try {
          return JSON.parse(localStorage.getItem("mapplaner.operator-overrides.v1") || "{}");
        } catch {
          return {};
        }
      })();
      let built = buildLiveVehicles(fixes, rt, manual);
      // Etapy ④-⑥: brygady wyłącznie z resolvera
      const store = getGtfsStore() ?? (await ensureGtfsSeeded());
      if (store) {
        const serviceDate = serviceDateId(now);
        built = resolveFleetDuties({
          vehicles: built,
          roster: [],
          store,
          serviceDate,
          memory: loadVehicleMemory(),
        });
        // roster budowany leniwie wewnątrz resolvera przez buildDutyRoster — tu podajemy pusty,
        // więc dowody trip/schedule działają po zbudowaniu rostera w getDutyCatalog; fallback:
        // jeśli roster pusty, spróbuj zbudować z GTFS
        if (built.every((v) => v.dutyStatus === "unresolved")) {
          const roster = buildDutyRoster(store, serviceDate, operatorForLine);
          if (roster.length) {
            built = resolveFleetDuties({
              vehicles: buildLiveVehicles(fixes, rt, manual),
              roster,
              store,
              serviceDate,
              memory: loadVehicleMemory(),
            });
          }
        }
        saveVehicleMemory(built);
      }
      if (!isSameFleetVehicles(vehiclesRef.current, built)) {
        vehiclesRef.current = built;
        setVehicles(built);
        setSummary(summarizeFleet(built, now));
        bus.emit("fleet:updated", built);
      }
      setLastFetchAt(now);
      setError(null);
    } catch (e) {
      // Błędy sieci fetch() to TypeError "Failed to fetch" — po polsku, bez technikaliów.
      const raw = e instanceof Error ? e.message : "";
      const network = e instanceof TypeError || /fetch|network|load fail/i.test(raw);
      setError(
        network
          ? "Brak połączenia z serwerem GPS — dane mogą być nieaktualne."
          : raw || "Nie udało się pobrać pozycji GPS.",
      );
    } finally {
      setLoading(false);
      if (!stoppedRef.current) {
        const interval = fleetIntervalMs();
        if (interval !== null) timerRef.current = setTimeout(poll, interval);
      }
    }
  }, []);

  useEffect(() => {
    stoppedRef.current = false;
    void poll();
    const onVis = () => {
      if (document.hidden) setFleetDemand("hidden");
      else {
        setFleetDemand(selectedVehicleId ? "fast" : "slow");
        void poll();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    const off = onFleetDemand(() => {
      /* interwał czytany w poll */
    });
    return () => {
      stoppedRef.current = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      document.removeEventListener("visibilitychange", onVis);
      off();
    };
  }, [poll, selectedVehicleId]);

  useEffect(() => {
    setFleetDemand(selectedVehicleId ? "fast" : "slow");
  }, [selectedVehicleId]);

  const visibleVehicles = vehicles.filter((v) => operatorFilter[v.operatorKey] !== false);
  return {
    vehicles: visibleVehicles,
    allVehicles: vehicles,
    summary,
    loading,
    error,
    lastFetchAt,
    operatorFilter,
    setOperatorFilter,
    refresh: poll,
  };
}
