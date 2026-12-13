import { useState } from "react";
import { ChevronDown, ListOrdered, MapPinned, X } from "lucide-react";
import { formatDelay, formatVehicleNumber } from "../../lib/delay";
import type { DepartureDirection } from "../../lib/departureGroups";
import type { StopDepartureItem } from "../../lib/types";
import { formatClock } from "../../lib/core/time";
import { cn } from "../../config/classMerge";

export interface DepartureEntry {
  departure: StopDepartureItem;
  direction: DepartureDirection;
}

/**
 * Szczegóły jednego odjazdu (GPS, wóz, przewoźnik, przebieg kursu).
 * Przeniesione ze starej wersji (2f961fc), styl pod obecny motyw ciemny.
 */
export interface BrigadeCourseRow {
  startMs: number;
  line: string;
  headsign: string;
}

export default function StopDepartureDetail({
  line,
  entry,
  directionCount,
  onClose,
  onPreviewCourse,
  onLoadBrigadeCourses,
}: {
  line: string;
  entry: DepartureEntry;
  directionCount: number;
  onClose: () => void;
  onPreviewCourse?: (departure: StopDepartureItem) => void;
  /** Lista kursów brygady (jak stary podgląd kursówki) — lazy, po kliknięciu. */
  onLoadBrigadeCourses?: (duty: string, dateId: string) => Promise<BrigadeCourseRow[] | null>;
}) {
  const { departure, direction } = entry;
  const [courses, setCourses] = useState<BrigadeCourseRow[] | null>(null);
  const [coursesOpen, setCoursesOpen] = useState(false);
  const [coursesLoading, setCoursesLoading] = useState(false);
  const [coursesError, setCoursesError] = useState(false);

  const toggleCourses = async () => {
    if (coursesOpen) {
      setCoursesOpen(false);
      return;
    }
    setCoursesOpen(true);
    if (courses || coursesLoading || !onLoadBrigadeCourses) return;
    setCoursesLoading(true);
    setCoursesError(false);
    try {
      const rows = await onLoadBrigadeCourses(departure.kursowka, departure.serviceDateId);
      if (rows) setCourses(rows);
      else setCoursesError(true);
    } catch {
      setCoursesError(true);
    } finally {
      setCoursesLoading(false);
    }
  };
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
        <div className="text-slate-300">
          <p>
            Brygada: <span className="font-bold text-emerald-400">{departure.kursowka}</span>
            {departure.operatorKey === "mzuk"
              ? " · MZUK"
              : departure.operatorKey === "ska"
                ? " · ŚKA"
                : ""}
          </p>
          {onLoadBrigadeCourses && (
            <button
              type="button"
              data-testid="brigade-courses-toggle"
              aria-expanded={coursesOpen}
              onClick={() => void toggleCourses()}
              className="mt-0.5 flex items-center gap-1 text-mini font-bold text-emerald-400 underline underline-offset-2 hover:text-emerald-300"
            >
              <ListOrdered size={12} />
              Pokaż kursy brygady
              <ChevronDown
                size={12}
                className={cn("transition-transform", coursesOpen && "rotate-180")}
              />
            </button>
          )}
          {coursesOpen && (
            <div
              className="mt-1 rounded-[8px] border border-white/10 bg-white/5 px-1.5 py-1"
              data-testid="brigade-courses"
            >
              {coursesLoading ? (
                <p className="text-mini text-slate-400">Ładowanie kursów brygady…</p>
              ) : coursesError || !courses ? (
                <p className="text-mini text-slate-400">Nie udało się wczytać kursów brygady.</p>
              ) : courses.length === 0 ? (
                <p className="text-mini text-slate-400">Brak kursów dla tego dnia.</p>
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {courses.map((c, idx) => (
                    <li
                      key={`${c.startMs}-${c.line}-${idx}`}
                      className="flex justify-between gap-2 text-mini"
                    >
                      <span className="truncate">
                        {c.line} → {c.headsign || "—"}
                      </span>
                      <span className="shrink-0 font-mono text-slate-400">
                        {formatClock(c.startMs)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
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
