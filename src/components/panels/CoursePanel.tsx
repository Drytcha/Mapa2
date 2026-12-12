import { useEffect, useState } from "react";
import type { LiveBusVehicle, StopDepartureItem } from "../../lib/types";
import {
  ensureGtfsSeeded,
  getGtfsStore,
  getTripStops,
  type VehicleTripStop,
} from "../../lib/engine/gtfsStore";
import { mergeVehicleProgress } from "../../lib/liveBusProgress";
import { serviceDateId } from "../../lib/core/time";
import { Button } from "../UI";
import { CourseRun } from "./CourseRun";

/**
 * Schemat przystanków kursu — pełny przebieg od pierwszego do końcowego
 * przystanku (stary widok „Jak jedzie”). Dla odjazdu: sam rozkład GTFS;
 * dla autobusu: rozkład + postęp GPS (przebyte wyszarzone, wóz na osi).
 */
export function CoursePanel({
  vehicle,
  departure,
  onClose,
}: {
  vehicle?: LiveBusVehicle;
  departure?: StopDepartureItem;
  onClose: () => void;
}) {
  const [stops, setStops] = useState<VehicleTripStop[]>([]);
  const [complete, setComplete] = useState(false);
  const [estimated, setEstimated] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void ensureGtfsSeeded().then((storeRaw) => {
      if (cancelled) return;
      const store = storeRaw ?? getGtfsStore();
      if (departure) {
        // Podgląd odjazdu: pełny rozkład kursu, bez markera GPS.
        const tripStops = store
          ? getTripStops(store, departure.tripId, departure.serviceDateId)
          : null;
        setStops(tripStops ?? []);
        setComplete(Boolean(tripStops));
        setEstimated(true);
        setLoading(false);
        return;
      }
      if (vehicle) {
        const serviceDate = vehicle.tripServiceDate || serviceDateId(Date.now());
        const tripStops =
          vehicle.tripId && store ? getTripStops(store, vehicle.tripId, serviceDate) : null;
        if (tripStops) {
          setStops(mergeVehicleProgress(tripStops, vehicle));
          setComplete(true);
        } else {
          // Brak dopasowania do paczki: tylko znane przystanki GPS — bez zmyślania trasy.
          setStops(
            (vehicle.upcomingStops ?? []).map((s) => ({
              sequence: s.sequence,
              name: s.name,
              scheduledArrival: s.scheduledArrival,
              scheduledDeparture: s.scheduledDeparture,
              passed: false,
            })),
          );
          setComplete(false);
        }
        setEstimated(false);
        setLoading(false);
        return;
      }
      setStops([]);
      setComplete(false);
      setEstimated(false);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [vehicle, departure]);

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-start justify-between">
        <p className="text-lg2 font-bold">Przebieg kursu</p>
        <Button variant="ghost" onClick={onClose} aria-label="Zamknij przebieg kursu">
          ✕
        </Button>
      </div>
      {vehicle && (
        <p className="text-mini text-slate-400">
          Linia {vehicle.routeName} · wóz {vehicle.vehicleId} · {vehicle.headsign || ""}
        </p>
      )}
      {departure && (
        <p className="text-mini text-slate-400">
          Linia {departure.routeShort} · {departure.headsign} · {departure.clock}
        </p>
      )}
      {!vehicle && !departure ? (
        <p className="text-mini text-slate-400">
          Wybierz autobus na mapie lub odjazd z przystanku, aby zobaczyć schemat przystanków.
        </p>
      ) : (
        <CourseRun
          stops={stops}
          complete={complete}
          loading={loading}
          estimated={estimated}
          delaySeconds={vehicle?.delaySeconds ?? 0}
          isRealtime={Boolean(vehicle?.delayKnown)}
          emptyLabel="Brak przystanków kursu w rozkładzie GTFS."
        />
      )}
      <Button variant="secondary" onClick={onClose}>
        Zamknij
      </Button>
    </div>
  );
}
