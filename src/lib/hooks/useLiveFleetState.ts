import { mergePositions, GPS_EXPIRE_MS } from "../fleetFreshness";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getLatestFleetSnapshot,
  isSameFleetVehicles,
  onRuntimeEvent,
  setFleetDemand,
  triggerFleetRefresh,
  type LiveFleetSnapshot,
} from "@/lib/core/runtimeHub";
import { isPlannerOnlyLine } from "@/lib/core/text";
import { startLiveTransport } from "@/lib/engine/liveTransport";
import type { LiveBusVehicle, LiveTrafficSummary } from "@/lib/types";
import { readStorageJson, writeStorageJson } from "@/lib/core/time";
import {
  DEFAULT_OPERATORS,
  isOperatorSelection,
  type OperatorSelection,
} from "@/lib/fleetOperators";

function computeTrafficSignature(traffic: LiveTrafficSummary | null): string {
  if (!traffic) return "null";
  return [
    traffic.totalVehicles,
    traffic.trackedOnTripCount,
    traffic.avgDelaySeconds,
    traffic.maxDelaySeconds,
    traffic.delayedCount,
    traffic.onTimeCount,
    traffic.congestionLevel,
    traffic.recommendedPeakPercent,
    traffic.operatorBreakdown.mzuk,
    traffic.operatorBreakdown.ska,
  ].join("|");
}

export function useLiveFleetState({
  isPlanner,
  showLiveBuses,
  tripOpen,
  kursowkiOpen,
  hasSelectedStop,
}: {
  isPlanner: boolean;
  showLiveBuses: boolean;
  tripOpen: boolean;
  kursowkiOpen: boolean;
  hasSelectedStop: boolean;
}) {
  const [liveVehicles, setLiveVehicles] = useState<LiveBusVehicle[]>([]);
  const [liveTraffic, setLiveTraffic] = useState<LiveTrafficSummary | null>(null);
  const [operatorFilter, setOperatorFilter] = useState<OperatorSelection>(() => {
    const saved = readStorageJson("mapa2.fleet-operators.v1");
    return isOperatorSelection(saved) ? saved : { ...DEFAULT_OPERATORS };
  });
  useEffect(() => {
    writeStorageJson("mapa2.fleet-operators.v1", operatorFilter);
  }, [operatorFilter]);
  const [selectedLiveBus, setSelectedLiveBus] = useState<LiveBusVehicle | null>(null);
  // Źródło bieżącego snapshotu (zbiorkom albo ODT) — chip „Źródło pozycji” w HUDzie.
  const [liveSource, setLiveSource] = useState<string | null>(null);

  const fetchLiveBuses = useCallback(async (force = false) => {
    await triggerFleetRefresh(force);
  }, []);

  useEffect(() => {
    let lastVehicles: LiveBusVehicle[] = [];
    let lastTrafficSig = "";

    const applySnapshot = (snapshot: LiveFleetSnapshot) => {
      // Przed wczesnymi returnami: przełączenie źródła bez zmiany floty też
      // ma być widoczne. Ta sama wartość = React pomija rerender.
      setLiveSource(snapshot.source);
      const nextTrafficSig = computeTrafficSignature(snapshot.traffic);
      if (nextTrafficSig !== lastTrafficSig) {
        lastTrafficSig = nextTrafficSig;
        setLiveTraffic(snapshot.traffic);
      }

      // Porównanie pole-po-polu zamiast składania sygnatury stringa.
      if (isSameFleetVehicles(lastVehicles, snapshot.vehicles)) return;
      lastVehicles = snapshot.vehicles;

      setLiveVehicles((prev) => mergePositions(prev, snapshot.vehicles, Date.now()));
      setSelectedLiveBus((prev) =>
        prev ? (snapshot.vehicles.find((v) => v.vehicleId === prev.vehicleId) ?? prev) : null,
      );
    };

    const initial = getLatestFleetSnapshot();
    if (initial) {
      applySnapshot(initial);
    }
    return onRuntimeEvent("fleet:updated", ({ snapshot }) => {
      applySnapshot(snapshot);
    });
  }, []);

  useEffect(() => {
    if (!liveVehicles.length) return;
    const deadline = Math.min(
      ...liveVehicles.map(
        (v) => v.timestamp + (Date.now() - v.timestamp < 60_000 ? 60_000 : GPS_EXPIRE_MS),
      ),
    );
    const id = window.setTimeout(
      () => {
        const now = Date.now();
        setLiveVehicles((prev) => mergePositions(prev, [], now));
        setSelectedLiveBus((prev) => (prev && now - prev.timestamp >= GPS_EXPIRE_MS ? null : prev));
      },
      Math.max(100, deadline - Date.now()),
    );
    return () => window.clearTimeout(id);
  }, [liveVehicles]);
  const hasSelectedLiveBus = Boolean(selectedLiveBus);
  const liveDemandActive = showLiveBuses || tripOpen || kursowkiOpen || hasSelectedStop;

  // WebSocket livetransport startuje dopiero gdy flota faktycznie jest potrzebna
  // (ten sam warunek co odpytywanie HTTP). Idempotentny; pauza przy ukrytej
  // karcie i reconnecty (2 s → 20 s, max 10) są w środku klienta.
  useEffect(() => {
    if (!liveDemandActive) return;
    startLiveTransport();
  }, [liveDemandActive]);

  useEffect(() => {
    return setFleetDemand("workspace", {
      active: liveDemandActive,
      fast: hasSelectedLiveBus,
    });
  }, [liveDemandActive, hasSelectedLiveBus]);

  const availableLiveBuses = useMemo(
    () => (isPlanner ? liveVehicles : liveVehicles.filter((v) => !isPlannerOnlyLine(v.routeName))),
    [liveVehicles, isPlanner],
  );
  const visibleLiveBuses = useMemo(
    () =>
      availableLiveBuses.filter((v) => v.operatorKey !== "other" && operatorFilter[v.operatorKey]),
    [availableLiveBuses, operatorFilter],
  );

  return {
    liveVehicles,
    liveTraffic,
    operatorFilter,
    setOperatorFilter,
    selectedLiveBus,
    setSelectedLiveBus,
    fetchLiveBuses,
    visibleLiveBuses,
    availableLiveBuses,
    hasLiveBuses: liveVehicles.length > 0,
    liveSource,
  };
}
