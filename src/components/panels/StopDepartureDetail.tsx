import { MapPinned, X } from "lucide-react";
import { formatDelay, formatVehicleNumber } from "../../lib/delay";
import type { DepartureDirection } from "../../lib/departureGroups";
import type { StopDepartureItem } from "../../lib/types";
import { formatClock } from "../../lib/core/time";

export interface DepartureEntry {
  departure: StopDepartureItem;
  direction: DepartureDirection;
}

/**
 * Szczegóły jednego odjazdu (GPS, wóz, przewoźnik, przebieg kursu).
 * Przeniesione ze starej wersji (2f961fc), styl pod obecny motyw ciemny.
 */
export default function StopDepartureDetail({
  line,
  entry,
  directionCount,
  onClose,
  onPreviewCourse,
}: {
  line: string;
  entry: DepartureEntry;
  directionCount: number;
  onClose: () => void;
  onPreviewCourse?: (departure: StopDepartureItem) => void;
}) {
  const { departure, direction } = entry;
  return (
    <div
      className="mt-2 border-l-2 border-emerald-500 bg-emerald-600/10 py-1.5 pl-2 pr-1 text-2sm leading-relaxed"
      role="region"
      aria-label="Szczegóły odjazdu"
    >
      <div className="flex items-start justify-between gap-1">
        <p className="font-bold text-slate-100">
          {departure.clock}
          {direction.suffix}
          {" → "}
          {direction.legendText ?? direction.label}
          {direction.main && directionCount > 1 && (
            <span className="ml-1 rounded bg-white/10 px-1 py-0.5 text-tiny font-bold text-slate-400 ring-1 ring-white/10">
              kierunek główny
            </span>
          )}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij szczegóły odjazdu"
          className="grid h-6 w-6 shrink-0 place-items-center rounded hover:bg-white/10"
        >
          <X size={12} />
        </button>
      </div>
      {direction.legendText && <p className="text-slate-300">Kierunek: {direction.label}</p>}
      {departure.isRealtime ? (
        <p className="text-emerald-400">
          GPS: {formatDelay(departure.delaySeconds)} · odjazd{" "}
          {formatClock(departure.atMs + departure.delaySeconds * 1000)}
        </p>
      ) : (
        <p className="text-slate-400">
          Według rozkładu; brak pomiaru GPS dla tego odjazdu.
          {departure.vehicleId
            ? " Wóz jest widoczny na GPS, ale nie udało się dopasować jego pozycji do tego kursu i przystanku."
            : " Nie oznacza to braku pozycji GPS pojazdów na mapie."}
        </p>
      )}
      {departure.vehicleId ? (
        <p className="text-slate-300">
          Wóz {formatVehicleNumber(departure.vehicleId)} {departure.operatorName}
        </p>
      ) : departure.operatorName ? (
        <p className="text-slate-300">Przewoźnik: {departure.operatorName}</p>
      ) : null}
      {departure.kursowka && (
        <p className="text-slate-300">
          Brygada: <span className="font-bold text-emerald-400">{departure.kursowka}</span>
          {departure.operatorKey === "mzuk"
            ? " · MZUK"
            : departure.operatorKey === "ska"
              ? " · ŚKA"
              : ""}
        </p>
      )}
      {onPreviewCourse && departure.canPreviewCourse !== false && (
        <button
          type="button"
          data-testid="preview-departure-course"
          aria-label={`Pokaż przebieg kursu linii ${line} z ${departure.clock}`}
          onClick={() => onPreviewCourse(departure)}
          className="mt-1.5 flex h-7 w-full items-center justify-center gap-1.5 rounded-[8px] bg-emerald-600 px-2 text-mini font-extrabold text-white transition-colors hover:bg-emerald-500"
        >
          <MapPinned size={13} />
          Pokaż przebieg kursu na mapie
        </button>
      )}
    </div>
  );
}
