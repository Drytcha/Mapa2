import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { formatClock, gtfsTimeToMs, warsawDateId } from "../../lib/core/time";
import type { BusStop, StopDepartureItem } from "../../lib/types";
import { cn } from "../../config/classMerge";
import { describeDelay } from "../../lib/delay";
import { ensureGtfsSeeded, getGtfsStore, getStopDepartures } from "../../lib/engine/gtfsStore";
import { getDutyDetail } from "../../lib/engine/dutyRoster";
import { groupDeparturesByLine, type DepartureLineGroup } from "../../lib/departureGroups";
import StopDepartureDetail, { type BrigadeCourseRow } from "./StopDepartureDetail";
import { boardLegend, formatEta, nextDepartures } from "../../lib/stopBoard";

export type { StopDepartureItem };
const today = () => warsawDateId(Date.now());
const EMPTY_DEPARTURES: StopDepartureItem[] = [];

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Początek/koniec dnia rozkładowego w czasie warszawskim (przez GTFS). */
function dayBounds(iso: string): { fromMs: number; toMs: number } {
  return { fromMs: gtfsTimeToMs(iso, 0), toMs: gtfsTimeToMs(iso, 86_400) };
}

interface Props {
  stop: BusStop;
  onPreviewCourse?: (departure: StopDepartureItem) => void;
  className?: string;
  lineFilter?: string | null;
  onLineFilterChange?: (line: string | null) => void;
}

type BrigadeCoursesLoader = (duty: string, dateId: string) => Promise<BrigadeCourseRow[] | null>;

function LineDepartures({
  group,
  now,
  upcomingOnly,
  onPreviewCourse,
  onLoadBrigadeCourses,
}: {
  group: DepartureLineGroup;
  now: number;
  upcomingOnly: boolean;
  onPreviewCourse?: Props["onPreviewCourse"];
  onLoadBrigadeCourses?: BrigadeCoursesLoader;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const entries = group.departures.filter(
    ({ departure: d }) =>
      !upcomingOnly || d.atMs + (d.isRealtime ? d.delaySeconds * 1000 : 0) >= now,
  );
  const detail = entries.find(({ departure: d }) => `${d.tripId}|${d.atMs}` === selected);
  return (
    <section
      className="border-b border-white/10 py-1 last:border-b-0"
      aria-label={`Odjazdy linii ${group.line}`}
    >
      <div className="flex items-start gap-1">
        <span
          className="mt-[3px] grid h-5 min-w-5 shrink-0 place-items-center rounded px-1 font-mono text-mini font-extrabold leading-none tabular-nums"
          style={{ background: group.color, color: group.textColor }}
          title={`Linia ${group.line} · ${entries.length} odjazdów`}
        >
          {group.line}
        </span>
        <div className="min-w-0 flex-1">
          {/* Kolumny w `em`: godziny muszą zmieścić się w rzędzie (6 kolumn
              „04:38” na telefonie). Przy większej skali kolumna rośnie razem
              z tekstem, a siatka zawija do mniejszej liczby kolumn. */}
          {entries.length ? (
            <div
              className="grid grid-cols-[repeat(auto-fill,minmax(4.4em,1fr))] gap-x-0 gap-y-0 text-sm2"
              aria-label={`Godziny odjazdów linii ${group.line}`}
            >
              {entries.map(({ departure: d, direction }) => {
                const key = `${d.tripId}|${d.atMs}`;
                const past = d.atMs + (d.isRealtime ? d.delaySeconds * 1000 : 0) < now;
                const suffix = direction.suffix ? direction.suffix : "";
                const variant = direction.legendText ? ` (${direction.legendText})` : "";
                const label = `Linia ${group.line}, ${d.clock}${suffix}, kierunek ${direction.label}${variant}${direction.main ? " (główny)" : ""}${d.isRealtime ? `, GPS ${describeDelay(d.delaySeconds)}` : ""}`;
                return (
                  <button
                    key={key}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-expanded={key === selected}
                    onClick={() => setSelected(key === selected ? null : key)}
                    data-testid="compact-departure"
                    className={cn(
                      "relative h-[26px] min-w-0 rounded px-0.5 text-center font-mono font-semibold leading-[1.625em] tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-emerald-500",
                      key === selected
                        ? "bg-emerald-600 text-white"
                        : "hover:bg-emerald-600/20 hover:text-emerald-300",
                      key !== selected && (past ? "text-slate-500" : "text-slate-100"),
                    )}
                  >
                    {d.clock}
                    {direction.suffix && <span className="text-tiny">{direction.suffix}</span>}
                    {d.isRealtime && !past && (
                      <span
                        aria-hidden="true"
                        className="absolute right-0 top-0.5 h-1 w-1 rounded-full bg-emerald-500"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="py-0.5 text-mini text-slate-400">Brak kolejnych odjazdów tego dnia.</p>
          )}
          <ul
            className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0 text-tiny leading-tight text-slate-300"
            aria-label={`Oznaczenia kierunków linii ${group.line}`}
          >
            {group.directions.map((direction) => (
              <li
                key={direction.key}
                className="flex min-w-0 flex-wrap items-baseline gap-0.5 leading-snug"
                aria-label={
                  direction.main
                    ? `Kierunek główny: ${direction.label}`
                    : direction.suffix
                      ? `${direction.suffix} → ${direction.legendText ?? direction.label}`
                      : `Kierunek: ${direction.label}`
                }
              >
                {direction.main ? (
                  <>
                    <span className="shrink-0 font-semibold text-slate-400">
                      {group.directions.length > 1 ? "główny:" : "kierunek:"}
                    </span>
                    <b className="break-words font-bold text-slate-100" title={direction.label}>
                      {direction.label}
                    </b>
                    {group.directions.length > 1 && (
                      <span className="text-slate-400">(bez litery)</span>
                    )}
                  </>
                ) : (
                  <>
                    {direction.suffix ? (
                      <b className="shrink-0 font-mono font-bold text-emerald-400">
                        {direction.suffix}
                      </b>
                    ) : (
                      <span className="shrink-0 text-slate-400" aria-hidden="true">
                        •
                      </span>
                    )}
                    <span className="shrink-0 text-slate-400" aria-hidden="true">
                      →
                    </span>
                    <span className="break-words" title={direction.label}>
                      {direction.legendText ?? direction.label}
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
      {detail && (
        <StopDepartureDetail
          line={group.line}
          entry={detail}
          directionCount={group.directions.length}
          onClose={() => setSelected(null)}
          onPreviewCourse={onPreviewCourse}
          onLoadBrigadeCourses={onLoadBrigadeCourses}
        />
      )}
    </section>
  );
}

/**
 * Tablica „Najbliższe odjazdy”: jedna lista ~10 najbliższych kursów wszystkich
 * linii z odliczaniem (jak w starej wersji / myBus 3.0).
 */
export function NextDeparturesBoard({
  groups,
  now,
  onPreviewCourse,
  onLoadBrigadeCourses,
}: {
  groups: readonly DepartureLineGroup[];
  now: number;
  onPreviewCourse?: Props["onPreviewCourse"];
  onLoadBrigadeCourses?: BrigadeCoursesLoader;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const rows = nextDepartures(groups, { nowMs: now });
  if (!rows.length) {
    return (
      <p className="py-3 text-2sm text-slate-400">
        Brak najbliższych odjazdów — sprawdź pełny rozkład dnia.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-white/10" aria-label="Najbliższe odjazdy">
      {rows.map((row) => {
        const open = selected === row.key;
        const predicted = row.isRealtime ? formatClock(row.etaMs) : null;
        const directionCount =
          groups.find((group) => group.line === row.line)?.directions.length ?? 1;
        return (
          <li key={row.key} data-testid="board-departure">
            <button
              type="button"
              aria-expanded={open}
              aria-label={`Linia ${row.line}, ${row.clock}${row.suffix}, ${row.label}${predicted ? `, odjazd ${predicted}` : ""}, ${formatEta(row.minutes)}`}
              onClick={() => setSelected(open ? null : row.key)}
              className={cn(
                "flex w-full items-center gap-1.5 rounded px-1 py-[3px] text-left transition-colors focus-visible:outline-2 focus-visible:outline-emerald-500",
                open ? "bg-emerald-600/15" : "hover:bg-white/5",
              )}
            >
              <span
                className="grid h-5 min-w-5 shrink-0 place-items-center rounded px-1 font-mono text-mini font-extrabold leading-none tabular-nums"
                style={{ background: row.color, color: row.textColor }}
              >
                {row.line}
              </span>
              <span
                className={cn(
                  "shrink-0 font-mono text-body font-bold tabular-nums",
                  predicted ? "text-slate-100" : "text-slate-300",
                )}
              >
                {predicted ?? row.clock}
                {row.suffix && <span className="align-super text-tiny">{row.suffix}</span>}
              </span>
              <span className="min-w-0 flex-1 break-words text-2sm leading-snug text-slate-300">
                {row.label}
              </span>
              <span className="shrink-0 font-mono text-tiny tabular-nums text-slate-400">
                {formatEta(row.minutes)}
              </span>
              <span
                aria-label={row.isRealtime ? row.toneStyle.label : "Brak GPS"}
                title={row.isRealtime ? row.toneStyle.label : "Brak danych GPS"}
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  background: row.isRealtime ? row.toneStyle.bg : "transparent",
                  boxShadow: row.isRealtime ? undefined : "inset 0 0 0 1px #94a3b8",
                }}
              />
            </button>
            {open && (
              <StopDepartureDetail
                line={row.line}
                entry={row.departure}
                directionCount={directionCount}
                onClose={() => setSelected(null)}
                onPreviewCourse={onPreviewCourse}
                onLoadBrigadeCourses={onLoadBrigadeCourses}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Legenda oznaczeń pod listą — litery wariantów. */
export function StopBoardLegend({ groups }: { groups: readonly DepartureLineGroup[] }) {
  const letters = boardLegend(groups);
  if (!letters.length) return null;
  return (
    <div
      className="mt-1 space-y-1 rounded border border-white/10 bg-white/5 px-1.5 py-1 text-tiny leading-snug text-slate-300"
      data-testid="board-legend"
    >
      <div>
        <p className="font-bold text-slate-100">Litery wariantów</p>
        <ul className="space-y-0.5">
          {letters.map((row) => (
            <li key={`${row.line}|${row.code}`}>
              <b className="font-mono font-bold text-emerald-400">{row.code}</b>
              {" – "}
              {row.text}
              <span className="text-slate-400"> (linia {row.line})</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Rozkład przystanku — port ze starej wersji (2f961fc: GtfsSchedule.tsx)
 * pod obecne API: bez luxon, bez rozkładu awaryjnego i bez filtrów ról;
 * dni liczone po kalendarzu warszawskim, dane wyłącznie z archiwum GTFS.
 */
export default function GtfsSchedule({
  stop,
  onPreviewCourse,
  className,
  lineFilter,
  onLineFilterChange,
}: Props) {
  const [departures, setDepartures] = useState<StopDepartureItem[]>([]);
  const [matched, setMatched] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [date, setDate] = useState(today);
  const [tab, setTab] = useState<"next" | "day" | "upcoming">("day");
  const [legendOpen, setLegendOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [internalFilter, setInternalFilter] = useState<string | null>(null);

  // Dane kursów brygady (jak stary podgląd kursówki) — leniwie, po kliknięciu.
  const loadBrigadeCourses = useCallback(async (duty: string, dateId: string) => {
    try {
      const store = (await ensureGtfsSeeded()) ?? getGtfsStore();
      if (!store) return null;
      const date =
        dateId.length === 8
          ? `${dateId.slice(0, 4)}-${dateId.slice(4, 6)}-${dateId.slice(6)}`
          : dateId;
      const detail = getDutyDetail(store, date, duty);
      if (!detail) return null;
      return detail.trips.map((t) => ({
        startMs: t.startMs,
        line: t.line,
        headsign: t.headsign,
      }));
    } catch {
      return null;
    }
  }, []);
  const [now, setNow] = useState(Date.now);
  const upcomingOnly = tab === "upcoming";
  const loadedKey = useRef("");
  const activeFilter = onLineFilterChange ? (lineFilter ?? null) : internalFilter;
  const setFilter = onLineFilterChange ?? setInternalFilter;

  useEffect(() => {
    setInternalFilter(null);
    setTab("day");
  }, [stop.id]);

  useEffect(() => {
    let cancelled = false;
    const key = `${stop.id}|${date}`;
    if (loadedKey.current !== key) {
      setDepartures([]);
      setMatched(false);
    }
    setLoading(true);
    setError("");
    const gtfsId = stop.gtfsId || stop.id;
    const { fromMs, toMs } = dayBounds(date);
    void ensureGtfsSeeded().then((store) => {
      if (cancelled) return;
      loadedKey.current = key;
      if (!store) {
        setMatched(false);
        setDepartures([]);
        setError("Nie udało się wczytać archiwum rozkładu GTFS.");
        setLoading(false);
        return;
      }
      const ids = stop.gtfsIds?.length ? stop.gtfsIds : [gtfsId];
      const hit = ids.find((id) => store.stops.has(id));
      if (!hit) {
        setMatched(false);
        setDepartures([]);
        setLoading(false);
        return;
      }
      setMatched(true);
      setDepartures(getStopDepartures(store, hit, date, Date.now(), { fromMs, toMs }));
      setNow(Date.now());
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [stop.id, stop.gtfsId, stop.gtfsIds, date, retry]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (date === today()) setRetry((value) => value + 1);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [date]);

  // Effects run after render: never paint the previous stop/day's departures
  // beneath a newly selected heading while the next request is starting.
  const isCurrent = loadedKey.current === `${stop.id}|${date}`;
  const shownDepartures = isCurrent ? departures : EMPTY_DEPARTURES;
  const shownMatched = isCurrent && matched;
  const shownError = isCurrent ? error : "";
  const shownLoading = loading || !isCurrent;
  const groups = useMemo(() => groupDeparturesByLine(shownDepartures), [shownDepartures]);
  const shown = activeFilter ? groups.filter((g) => g.line === activeFilter) : groups;
  const filterLines = useMemo(
    () =>
      [...new Set([...stop.lines, ...groups.map((g) => g.line)])].sort((a, b) =>
        a.localeCompare(b, "pl", { numeric: true }),
      ),
    [stop.lines, groups],
  );
  const changeDay = (days: number) => {
    setDate(addDays(date, days));
    setTab("day");
  };

  return (
    <section
      className={cn("mt-2 border-t border-white/10 pt-2", className)}
      data-testid="gtfs-schedule"
      aria-busy={shownLoading}
    >
      <div className="flex items-center justify-between gap-1">
        <h4 className="flex items-center gap-1 text-2sm font-extrabold text-slate-100">
          <CalendarClock className="h-3 w-3 text-emerald-400" />
          Rozkład
        </h4>
        <button
          type="button"
          onClick={() => setRetry((v) => v + 1)}
          aria-label="Odśwież rozkład"
          className="grid h-6 w-6 place-items-center rounded text-slate-400 hover:bg-white/10 hover:text-slate-100"
        >
          <RefreshCw className={cn("h-2.5 w-2.5", shownLoading && "animate-spin")} />
        </button>
      </div>
      <div className="mt-1 flex items-center justify-between gap-1">
        <div className="flex min-w-0 items-center">
          <button
            type="button"
            onClick={() => changeDay(-1)}
            aria-label="Poprzedni dzień"
            className="grid h-6 w-6 place-items-center rounded hover:bg-white/10"
          >
            <ChevronLeft className="h-3 w-3" />
          </button>
          <input
            type="date"
            aria-label="Dzień rozkładu"
            value={date}
            onChange={(e) => {
              if (e.target.value) {
                setDate(e.target.value);
                setTab("day");
              }
            }}
            className="h-6 min-w-0 rounded border border-white/10 bg-white/5 px-1 font-mono text-mini text-slate-100 [color-scheme:dark]"
          />
          <button
            type="button"
            onClick={() => changeDay(1)}
            aria-label="Następny dzień"
            className="grid h-6 w-6 place-items-center rounded hover:bg-white/10"
          >
            <ChevronRight className="h-3 w-3" />
          </button>
        </div>
        <select
          aria-label="Filtr linii"
          value={activeFilter ?? ""}
          onChange={(e) => setFilter(e.target.value || null)}
          className="h-6 min-w-0 max-w-[92px] rounded border border-white/10 bg-white/5 px-1 text-tiny text-slate-100"
        >
          <option value="">Wszystkie linie</option>
          {filterLines.map((line) => (
            <option key={line} value={line}>
              Linia {line}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-1.5 flex items-center gap-2.5 border-b border-white/10 text-tiny font-bold">
        <button
          type="button"
          aria-pressed={tab === "next"}
          data-testid="tab-next"
          onClick={() => {
            setDate(today());
            setTab("next");
          }}
          className={cn(
            "border-b-2 pb-1",
            tab === "next"
              ? "border-emerald-500 text-emerald-400"
              : "border-transparent text-slate-400",
          )}
        >
          Najbliższe
        </button>
        <button
          type="button"
          aria-pressed={tab === "day"}
          onClick={() => setTab("day")}
          className={cn(
            "border-b-2 pb-1",
            tab === "day"
              ? "border-emerald-500 text-emerald-400"
              : "border-transparent text-slate-400",
          )}
        >
          Cały dzień
        </button>
        <button
          type="button"
          aria-pressed={tab === "upcoming"}
          onClick={() => {
            setDate(today());
            setTab("upcoming");
          }}
          className={cn(
            "border-b-2 pb-1",
            tab === "upcoming"
              ? "border-emerald-500 text-emerald-400"
              : "border-transparent text-slate-400",
          )}
        >
          Od teraz
        </button>
      </div>
      {shownLoading && !shownDepartures.length && (
        <p role="status" className="flex items-center gap-2 py-4 text-sm2 text-slate-400">
          <Loader2 className="h-3 w-3 animate-spin" />
          Wczytywanie rozkładu...
        </p>
      )}
      {shownError && (
        <div role="alert" className="py-3 text-2sm text-amber-300">
          {shownError}
          <button
            type="button"
            className="ml-1 font-bold underline"
            onClick={() => setRetry((v) => v + 1)}
          >
            Spróbuj ponownie
          </button>
        </div>
      )}
      {!shownLoading && !shownError && !shownMatched && (
        <p className="py-3 text-2sm text-slate-400">
          Nie udało się jednoznacznie dopasować tego przystanku do rozkładu.
        </p>
      )}
      {!shownLoading && !shownError && shownMatched && !shown.length && (
        <p className="py-3 text-2sm text-slate-400">
          Brak odjazdów{activeFilter ? ` linii ${activeFilter}` : ""} tego dnia.
        </p>
      )}
      {!shownError && shown.length > 0 && (
        <div className="mt-1 max-h-[400px] overflow-y-auto pr-1">
          {tab === "next" ? (
            <NextDeparturesBoard
              groups={shown}
              now={now}
              onPreviewCourse={onPreviewCourse}
              onLoadBrigadeCourses={loadBrigadeCourses}
            />
          ) : (
            shown.map((group) => (
              <LineDepartures
                key={`${stop.id}|${date}|${group.line}`}
                group={group}
                now={now}
                upcomingOnly={upcomingOnly}
                onPreviewCourse={onPreviewCourse}
                onLoadBrigadeCourses={loadBrigadeCourses}
              />
            ))
          )}
        </div>
      )}
      {shownMatched && (
        <div className="mt-1.5">
          <button
            type="button"
            aria-expanded={legendOpen}
            data-testid="toggle-legend"
            onClick={() => setLegendOpen((open) => !open)}
            className="flex items-center gap-1 text-tiny font-bold text-emerald-400"
          >
            <Info className="h-2.5 w-2.5" />
            Legenda oznaczeń
            <ChevronDown
              className={cn("h-2.5 w-2.5 transition-transform", legendOpen && "rotate-180")}
            />
          </button>
          {legendOpen && <StopBoardLegend groups={shown} />}
          <p className="mt-0.5 text-2xs leading-snug text-slate-500">
            Kliknij godzinę po szczegóły
            {onPreviewCourse ? " i przebieg kursu na mapie" : ""}. Czas polski.
          </p>
        </div>
      )}
    </section>
  );
}
