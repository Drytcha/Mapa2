import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchPositions,
  fetchRtEvidence,
  buildLiveVehicles,
  summarizeFleet,
  isSameFleetVehicles,
  type RawFix,
} from "../../lib/engine/gtfsRt";
import {
  resolveFleetDuties,
  saveVehicleMemory,
  loadVehicleMemory,
  buildDutyRoster,
} from "../../lib/engine/dutyResolver";
import { operatorForLine } from "../../lib/engine/dutyRoster";
import { ensureGtfsSeeded, getGtfsStore } from "../../lib/engine/gtfsStore";
import {
  startLiveTransport,
  getLiveTransportSnapshot,
  subscribeLiveTransport,
  type LiveTransportSnapshot,
} from "../../lib/engine/liveTransport";
import { bus, setFleetDemand, fleetIntervalMs, onFleetDemand } from "../../lib/core/runtimeHub";
import { serviceDateId } from "../../lib/core/time";
import type { LiveBusVehicle, LiveTrafficSummary, WalbrzychOperatorKey } from "../types";

export function useLiveFleetState(selectedVehicleId: string | null) {
  const [vehicles, setVehicles] = useState<LiveBusVehicle[]>([]);
  const [summary, setSummary] = useState<LiveTrafficSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchAt, setLastFetchAt] = useState<number | null>(null);
  const [liveGps, setLiveGps] = useState<LiveTransportSnapshot>(() => getLiveTransportSnapshot());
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

  const poll = useCallback(async () => {
    if (stoppedRef.current) return;
    try {
      setLoading(true);
      const now = Date.now();
      const [fixes, rt] = await Promise.all([fetchPositions(now), fetchRtEvidence(now)]);
      const ltSnapshot = getLiveTransportSnapshot();
      setLiveGps((prev) =>
        prev.status === ltSnapshot.status &&
        prev.lastMessageAt === ltSnapshot.lastMessageAt &&
        prev.vehicles.length === ltSnapshot.vehicles.length
          ? prev
          : ltSnapshot,
      );
      const manual: Record<string, WalbrzychOperatorKey> = (() => {
        try {
          return JSON.parse(localStorage.getItem("mapplaner.operator-overrides.v1") || "{}");
        } catch {
          return {};
        }
      })();
      // Pozycje GPS z Livetransport (WS): lokalizacja + prędkość + brygada.
      const ltFixes: RawFix[] = ltSnapshot.vehicles.map((v) => ({
        vehicleId: v.vehicleId,
        routeName: v.routeName,
        brigade: v.brigade,
        lat: v.lat,
        lon: v.lon,
        timestamp: v.timestamp,
        delayMs: v.delayMs,
        delayKnown: v.delayMs !== null,
        bearing: v.bearing,
        headsign: v.destination || null,
        upcomingStops: [],
        model: null,
        raw: v,
      }));
      for (const f of ltFixes) {
        if (!manual[f.vehicleId] && f.routeName) {
          manual[f.vehicleId] = operatorForLine(f.routeName, "");
        }
      }
      const seenFixIds = new Set(fixes.map((f) => f.vehicleId));
      const mergedFixes = [...fixes, ...ltFixes.filter((f) => !seenFixIds.has(f.vehicleId))];

      const store = getGtfsStore() ?? (await ensureGtfsSeeded());
      // Nazwa linii dla pojazdów z GTFS-RT, gdy feed nie podaje route_id.
      const routeOfTrip = (tripId: string): string | null => {
        if (!store) return null;
        const t = store.trips.get(tripId);
        if (!t) return null;
        return store.routes.get(t.routeId)?.routeShortName ?? null;
      };
      let built = buildLiveVehicles(mergedFixes, rt, manual, routeOfTrip);
      // Kierunek (headsign) z rozkładu dla pojazdów z samego GTFS-RT.
      if (store) {
        built = built.map((v) => {
          if (v.headsign || !v.tripId) return v;
          const t = store.trips.get(v.tripId);
          return t?.headsign ? { ...v, headsign: t.headsign } : v;
        });
      }
      // Etapy ④-⑥: brygady wyłącznie z resolvera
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
              vehicles: buildLiveVehicles(mergedFixes, rt, manual, routeOfTrip),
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
      //0 pojazdów z GPS = pusta mapa. Żadnych pozycji „wg rozkładu” —
      // użytkownik chce widzieć tylko prawdziwe, aktualne lokalizacje.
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
    startLiveTransport();
    const unsubLive = subscribeLiveTransport(setLiveGps);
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
      unsubLive();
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
    liveGps,
    refresh: poll,
  };
}
