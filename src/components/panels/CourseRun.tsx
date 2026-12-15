import { useEffect, useRef } from "react";
import { BusFront, CircleDot, Flag, Loader2 } from "lucide-react";
import {
  buildTripProgress,
  describeStopDelta,
  describeForecastDelta,
  TRIP_LEGEND,
  type TripStopRow,
} from "../../lib/liveBusProgress";
import { formatClock } from "../../lib/core/time";
import { cn } from "../../config/classMerge";

/**
 * „Jak jedzie” — schemat przebiegu kursu (stary LiveBusRunPanel, myBus 3.0):
 * wszystkie przystanki od początku do końcowego, przebyte wyszarzone,
 * autobus zaznaczony na osi. Obok godzina z rozkładu i prognoza GPS z różnicą.
 */
export function CourseRun({
  stops,
  complete,
  loading,
  estimated = false,
  delaySeconds,
  isRealtime,
  compact = false,
  focusIndex = null,
  emptyLabel = "Brak danych o przystankach tego kursu.",
}: {
  stops: Parameters<typeof buildTripProgress>[0];
  complete: boolean;
  loading: boolean;
  estimated?: boolean;
  delaySeconds: number;
  isRealtime: boolean;
  /** Mniejsza lista w karcie, aby zostawić więcej miejsca na mapę. */
  compact?: boolean;
  /** Indeks przystanku podświetlonego podczas „jazdy po kursie” (null = brak). */
  focusIndex?: number | null;
  emptyLabel?: string;
}) {
  const rows = buildTripProgress(stops, { delaySeconds, isRealtime, complete, estimated });
  const listRef = useRef<HTMLUListElement>(null);
  // Podczas jazdy po kursie podświetlony przystanek ma pozostać w widoku
  // listy (scroll wyłącznie wewnątrz tej listy — bez przewijania strony).
  useEffect(() => {
    if (focusIndex == null) return;
    const el = listRef.current?.children[focusIndex] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [focusIndex]);
  if (!rows.length) {
    return (
      <p className="py-2 text-mini text-slate-400">
        {loading ? (
          <span className="flex items-center gap-1.5">
            <Loader2 className="h-3 w-3 animate-spin" /> Wczytywanie przebiegu kursu…
          </span>
        ) : (
          emptyLabel
        )}
      </p>
    );
  }
  return (
    <div data-testid="bus-run-panel">
      <div className="flex items-center justify-between gap-2">
        <span className="text-tiny font-extrabold uppercase tracking-[0.14em] text-slate-400">
          Przebieg kursu ({rows.length} przystanków)
        </span>
        {loading && <Loader2 className="h-3 w-3 animate-spin text-slate-400" />}
      </div>
      {estimated && (
        <p className="mt-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-1 text-tiny leading-snug text-amber-300">
          Kurs z rozkładu — bez potwierdzenia GPS.
        </p>
      )}
      {!complete && (
        <p className="mt-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-1 text-tiny leading-snug text-amber-300">
          Nie udało się potwierdzić pełnego kursu — pokazano tylko znane przystanki GPS; trasa
          kończy się na ostatnim z nich.
        </p>
      )}
      <ul
        ref={listRef}
        className={cn("mt-1.5 overflow-y-auto pr-1", compact ? "" : "max-h-[58vh]")}
        aria-label="Przebieg kursu — wszystkie przystanki"
      >
        {rows.map((row, idx) => (
          <TripRow
            key={row.key}
            row={row}
            isLast={row === rows[rows.length - 1]}
            compact={compact}
            focused={focusIndex === idx}
          />
        ))}
      </ul>
      <details
        className="mt-1.5 border-t border-white/10 pt-1 text-2xs text-slate-400"
        open={!compact}
      >
        <summary className="cursor-pointer font-semibold">Legenda i informacje</summary>
        <div
          className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5"
          aria-label="Legenda punktualności"
        >
          {TRIP_LEGEND.map((entry) => (
            <span key={entry.label} className="flex items-center gap-1">
              <span
                aria-hidden="true"
                className="h-1 w-1 shrink-0 rounded-full"
                style={{ background: entry.style.bg }}
              />
              {entry.label}
            </span>
          ))}
          <span className="flex items-center gap-1">
            <span
              aria-hidden="true"
              className="h-1 w-1 shrink-0 rounded-full ring-1 ring-slate-500"
            />
            Tylko rozkład
          </span>
        </div>
        <p className="mt-0.5 text-3xs leading-snug text-slate-500">
          Czasy z rozkładu GTFS; prognoza GPS = rozkład + opóźnienie wozu. Czas polski.
        </p>
      </details>
    </div>
  );
}

function TripRow({
  row,
  isLast,
  compact,
  focused = false,
}: {
  row: TripStopRow;
  isLast: boolean;
  compact: boolean;
  /** Podświetlenie aktywnego przystanku podczas „jazdy po kursie”. */
  focused?: boolean;
}) {
  const passed = row.status === "passed";
  const isCurrent = row.status === "current";
  const isFinal = row.status === "final";
  const isNext = row.status === "next";
  return (
    <li
      data-testid="trip-stop"
      data-status={row.status}
      data-focused={focused ? "1" : undefined}
      className={cn(
        "relative flex items-start gap-1.5 py-[3px] pl-0.5 text-mini",
        passed && "opacity-55",
        focused && "rounded-[6px] bg-emerald-500/15 ring-1 ring-inset ring-emerald-400/50",
      )}
    >
      <span aria-hidden="true" className="relative flex w-3 shrink-0 justify-center self-stretch">
        {!isLast && (
          <span
            className={cn(
              "absolute left-1/2 top-2 h-[calc(100%-2px)] w-px -translate-x-1/2",
              passed ? "bg-white/15" : "bg-emerald-600/40",
            )}
          />
        )}
        {isCurrent ? (
          <BusFront className="relative z-10 mt-px h-3 w-3 rounded-full bg-emerald-600 p-[1.5px] text-white" />
        ) : isFinal ? (
          <Flag className="relative z-10 mt-px h-2.5 w-2.5 text-emerald-300" />
        ) : (
          <CircleDot
            className={cn(
              "relative z-10 mt-px h-2.5 w-2.5 bg-[#0b1220]",
              isNext ? "text-emerald-400" : passed ? "text-slate-500" : "text-emerald-300/60",
            )}
          />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
        <span
          className={cn(
            "min-w-0 break-words font-semibold",
            passed ? "text-slate-400 line-through decoration-slate-600/70" : "text-slate-100",
            (isCurrent || isNext) && "font-extrabold",
          )}
          title={row.name}
        >
          {row.name}
          {isCurrent && (
            <span className="ml-1 rounded bg-emerald-600 px-1 py-[1px] text-3xs font-extrabold uppercase tracking-wide text-white">
              następny
            </span>
          )}
          {isFinal && (
            <span className="ml-1 rounded bg-emerald-600/15 px-1 py-[1px] text-3xs font-extrabold uppercase tracking-wide text-emerald-300">
              końcowy
            </span>
          )}
        </span>
        <span className={cn(compact && "flex flex-wrap items-center gap-x-2")}>
          <span
            className={cn(
              "font-mono text-tiny font-bold tabular-nums",
              passed ? "text-slate-400" : "text-slate-300",
            )}
          >
            Rozkład: {formatClock(row.plannedMs)}
          </span>
          {row.predictedMs !== null && !passed && (
            <span
              className="shrink-0 rounded px-1 font-mono text-tiny font-extrabold tabular-nums"
              style={{ background: row.toneStyle.bg, color: row.toneStyle.fg }}
              title={`${row.predictionSource === "model" ? "GPS" : "GTFS-RT"}: ${formatClock(
                row.predictedMs,
              )} (${describeStopDelta(row.deltaSeconds)})`}
            >
              {row.predictionSource === "model" ? "GPS" : "GTFS-RT"}: {formatClock(row.predictedMs)}{" "}
              · {describeForecastDelta(row.deltaSeconds)}
            </span>
          )}
        </span>
      </span>
    </li>
  );
}
