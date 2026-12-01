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
import type {
  LiveBusVehicle,
  LiveTrafficSummary,
  WalbrzychOperatorKey,
} from "@/lib/types";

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
  const [liveTraffic, setLiveTraffic] = useState<LiveTrafficSummary | null>(
    null,
  );
  const [operatorFilter, setOperatorFilter] = useState<
    "all" | WalbrzychOperatorKey
  >("all");
  const [selectedLiveBus, setSelectedLiveBus] =
    useState<LiveBusVehicle | null>(null);

  const fetchLiveBuses = useCallback(async (force = false) => {
    await triggerFleetRefresh(force);
  }, []);

  useEffect(() => {
    let lastVehicles: LiveBusVehicle[] = [];
    let lastTrafficSig = "";

    const applySnapshot = (snapshot: LiveFleetSnapshot) => {
      const nextTrafficSig = computeTrafficSignature(snapshot.traffic);
      if (nextTrafficSig !== lastTrafficSig) {
        lastTrafficSig = nextTrafficSig;
        setLiveTraffic(snapshot.traffic);
      }

      // Porównanie pole-po-polu zamiast składania sygnatury stringa.
      if (isSameFleetVehicles(lastVehicles, snapshot.vehicles)) return;
      lastVehicles = snapshot.vehicles;

      setLiveVehicles(snapshot.vehicles);
      setSelectedLiveBus((prev) =>
        prev
          ? snapshot.vehicles.find((v) => v.vehicleId === prev.vehicleId) ??
            prev
          : null,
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

  const hasSelectedLiveBus = Boolean(selectedLiveBus);
  const liveDemandActive =
    showLiveBuses || tripOpen || kursowkiOpen || hasSelectedStop;

  useEffect(() => {
    return setFleetDemand("workspace", {
      active: liveDemandActive,
      fast: hasSelectedLiveBus,
    });
  }, [liveDemandActive, hasSelectedLiveBus]);

  const visibleLiveBuses = useMemo(() => {
    const base = isPlanner
      ? liveVehicles
      : liveVehicles.filter((v) => !isPlannerOnlyLine(v.routeName));
    return operatorFilter === "all" || operatorFilter === "other"
      ? base
      : base.filter((v) => v.operatorKey === operatorFilter);
  }, [liveVehicles, operatorFilter, isPlanner]);

  return {
    liveVehicles,
    liveTraffic,
    operatorFilter,
    setOperatorFilter,
    selectedLiveBus,
    setSelectedLiveBus,
    fetchLiveBuses,
    visibleLiveBuses,
    hasLiveBuses: liveVehicles.length > 0,
  };
}
