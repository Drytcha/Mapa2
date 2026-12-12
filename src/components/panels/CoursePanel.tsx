import type { LiveBusVehicle, StopDepartureItem } from "../../lib/types";
import { formatClock } from "../../lib/core/time";
import { Button } from "../UI";

export function CoursePanel({
  vehicle,
  departure,
  onClose,
}: {
  vehicle?: LiveBusVehicle;
  departure?: StopDepartureItem;
  onClose: () => void;
}) {
  const stops = vehicle?.upcomingStops ?? [];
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
      {stops.length === 0 ? (
        <p className="text-mini text-slate-400">
          Brak przystanków kursu w feedzie. Pełna lista pojawi się z rozkładu GTFS.
        </p>
      ) : (
        <ol className="flex flex-col gap-1">
          {stops.map((s) => (
            <li key={s.sequence} className="flex justify-between text-mini">
              <span>
                {s.sequence}. {s.name}
              </span>
              <span className="text-slate-400">
                {s.scheduledDeparture ? formatClock(s.scheduledDeparture) : ""}
              </span>
            </li>
          ))}
        </ol>
      )}
      <Button variant="secondary" onClick={onClose}>
        Trasa do przystanku
      </Button>
    </div>
  );
}
