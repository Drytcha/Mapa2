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
import { buildScheduleFleetCached } from "../../lib/engine/offlineFleet";
import { buildDemoFleetFromSeed } from "../../lib/engine/demoFleet";
import { bus, setFleetDemand, fleetIntervalMs, onFleetDemand } from "../../lib/core/runtimeHub";
import { serviceDateId } from "../../lib/core/time";
import type { LiveBusVehicle, LiveTrafficSummary, WalbrzychOperatorKey } from "../types";

export function useLiveFleetState(selectedVehicleId: string | null) {
  const [vehicles, setVehicles] = useState<LiveBusVehicle[]>([]);
  const [summary, setSummary] = useState<LiveTrafficSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchAt, setLastFetchAt] = useState<number | null>(null);
  const [fallbackMode, setFallbackMode] = useState<"schedule" | "demo" | null>(null);
  const [operatorFilter, setOperatorFilter] = useState<Record<WalbrzychOperatorKey, boolean>>(
    () => {
      try {
        const raw = localStorage.getItem("mapa2.fleet-operators.v1");
        if (raw) return JSON.parse(raw) as Record<WalbrzychOperatorKey, boolean>;
      } catch {
        /* ignore */
      }
      // Domyślnie WSZYSTKIE pojazdy widoczne — ukrywanie "Inny" bez UI filtra
      // sprawiało, że autobusy poza zakresem numeracji znikały bez śladu.
      return { mzuk: true, ska: true, other: true };
    },
  );
  const vehiclesRef = useRef<LiveBusVehicle[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedRef = useRef(false);

  // Gdy GPS nieosiągalny (lub pusty) — autobusy z lokalnego rozkładu, wyraźnie oznaczone.
  const applyScheduleFleet = useCallback(async (now: number): Promise<boolean> => {
    try {
      const store = getGtfsStore() ?? (await ensureGtfsSeeded());
      if (!store) return false;
      const serviceDate = serviceDateId(now);
      let built = buildScheduleFleetCached(store, now);
      if (!built.length) return false;
      built = resolveFleetDuties({
        vehicles: built,
        roster: [],
        store,
        serviceDate,
        memory: loadVehicleMemory(),
      });
      if (built.every((v) => v.dutyStatus === "unresolved")) {
        const roster = buildDutyRoster(store, serviceDate, operatorForLine);
        if (roster.length) {
          built = resolveFleetDuties({
            vehicles: buildScheduleFleetCached(store, now),
            roster,
            store,
            serviceDate,
            memory: loadVehicleMemory(),
          });
        }
      }
      vehiclesRef.current = built;
      setVehicles(built);
      setSummary(summarizeFleet(built, now));
      bus.emit("fleet:updated", built);
      setFallbackMode("schedule");
      return true;
    } catch {
      return false;
    }
  }, []);

  // Poz. 3: dane demonstracyjne z oficjalnej migawki przystanków (bez GPS i bez GTFS).
  const applyDemoFleet = (now: number) => {
    const built = buildDemoFleetFromSeed(now);
    if (!built.length) return;
    vehiclesRef.current = built;
    setVehicles(built);
    setSummary(summarizeFleet(built, now));
    bus.emit("fleet:updated", built);
    setFallbackMode("demo");
  };

  // Najpierw rozkład z GTFS, na końcu dane demonstracyjne.
  const applyFallbackChain = useCallback(
    async (now: number) => {
      if (!(await applyScheduleFleet(now))) applyDemoFleet(now);
    },
    [applyScheduleFleet],
  );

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
      if (built.length) {
        setFallbackMode(null);
      } else {
        // GPS odpowiada, ale 0 pojazdów (np. poza godzinami kursowania) → rozkład/demo.
        setFallbackMode(null);
        void applyFallbackChain(now);
      }
    } catch (e) {
      // Błędy sieci fetch() to TypeError "Failed to fetch" — po polsku, bez technikaliów.
      const raw = e instanceof Error ? e.message : "";
      const network = e instanceof TypeError || /fetch|network|load fail/i.test(raw);
      setError(
        network
          ? "Brak połączenia z serwerem GPS — dane mogą być nieaktualne."
          : raw || "Nie udało się pobrać pozycji GPS.",
      );
      void applyFallbackChain(Date.now());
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
    fallbackMode,
    refresh: poll,
  };
}
