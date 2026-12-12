import type { LiveBusVehicle } from "../../lib/types";
import { formatDelay, delayColor, formatClock } from "../../lib/core/time";
import { dutyLabel } from "../../lib/engine/dutyResolver";
import { Pill, Button } from "../UI";
import { Share2, Navigation } from "lucide-react";

export function BusCard({
  vehicle,
  onClose,
  onShowCourse,
}: {
  vehicle: LiveBusVehicle;
  onClose: () => void;
  onShowCourse: (v: LiveBusVehicle) => void;
}) {
  const delayText = vehicle.delayKnown ? formatDelay(vehicle.delaySeconds) : "brak danych";
  const delayC = vehicle.delayKnown ? delayColor(vehicle.delaySeconds) : "#94a3b8";
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-lg2 font-bold" style={{ color: vehicle.routeColor }}>
            Linia {vehicle.routeName || "—"}
          </p>
          <p className="text-mini text-slate-400">
            Wóz {vehicle.vehicleId}
            {vehicle.model ? ` · ${vehicle.model}` : ""} · {vehicle.operatorName}
          </p>
        </div>
        <Button variant="ghost" onClick={onClose} aria-label="Zamknij kartę autobusu">
          ✕
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Pill>
          <span style={{ color: delayC }}>Opóźnienie: {delayText}</span>
        </Pill>
        <Pill>Kierunek: {vehicle.headsign || "—"}</Pill>
        <Pill>
          Prędkość: {vehicle.speedKmh !== null ? `${Math.round(vehicle.speedKmh)} km/h` : "—"}
        </Pill>
        <Pill>Pozycja: {formatClock(vehicle.timestamp)}</Pill>
      </div>
      <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
        <p className="text-body font-medium">Kursówka / brygada</p>
        <p className="text-body">{dutyLabel(vehicle)}</p>
        {vehicle.dutyNote && <p className="mt-1 text-mini text-slate-400">{vehicle.dutyNote}</p>}
        {vehicle.dutyStatus === "inferred" && (
          <p className="mt-1 text-tiny text-amber-300">
            Hipoteza z przebiegu GPS — nie trafia do kursówki ani historii.
          </p>
        )}
        {vehicle.dutyStatus === "unresolved" && (
          <p className="mt-1 text-tiny text-slate-400">
            Brak potwierdzenia — nie sklejam linii z sygnałem.
          </p>
        )}
      </div>
      <div>
        <p className="text-mini font-medium text-slate-300">Przebieg kursu (następne przystanki)</p>
        {vehicle.upcomingStops.length === 0 ? (
          <p className="text-mini text-slate-400">Brak danych o przystankach.</p>
        ) : (
          <ol className="mt-1 flex flex-col gap-1">
            {vehicle.upcomingStops.slice(0, 8).map((s) => (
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
      </div>
      <div className="flex gap-2">
        <Button onClick={() => onShowCourse(vehicle)}>
          <Navigation size={16} /> Przebieg kursu
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            const url = `${location.origin}${location.pathname}?woz=${encodeURIComponent(vehicle.vehicleId)}`;
            void navigator.clipboard?.writeText(url).catch(() => undefined);
          }}
        >
          <Share2 size={16} /> Udostępnij
        </Button>
      </div>
    </div>
  );
}
