import { isExcludedHistoryRoute } from "@/lib/core/historyRoutes";
import {
  analyticsStorage,
  readAnalyticsPreferences,
  saveAnalyticsPreferences,
} from "@/lib/analyticsPreferences";
import { delayTone } from "@/lib/delayTone";
import VehicleHistory from "./VehicleHistory";
import HistoryCharts from "./HistoryCharts";
import HistoryHeatmap from "./HistoryHeatmap";
import StopHistoryPanel from "./StopHistoryPanel";
import HistoryHourRange from "./HistoryHourRange";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, BarChart3, Clock, History, Radio, Search, Trash2 } from "lucide-react";
import {
  MAX_HISTORY_DAYS,
  clearAllHistoryRecords,
  computeHistoryAnalytics,
  computeLiveAnalytics,
  loadHistoryWithStatus,
  loadHourlyObservations,
  formatLocalDateId,
  shiftDateIdDays,
  HISTORY_DAY_PRESETS,
  type HistoryDayPreset,
  type HourlyObservation,
  type HistoricalTripRecord,
} from "@/lib/analyticsHistoryStore";
import { mergeHourlyObservations, filterHistoryVehicle } from "@/lib/historyInsights";
import { HISTORY_HOUR_PRESETS, matchesHistoryRange, validHistoryRange } from "@/lib/historyRange";
import { isPlannerOnlyLine } from "@/lib/core/text";
import { cn } from "@/utils/cn";
import type { LiveBusVehicle } from "@/lib/types";

export interface AnalyticsPanelProps {
  vehicles: readonly LiveBusVehicle[];
  isPlanner?: boolean;
  onSelectVehicle?: (bus: LiveBusVehicle) => void;
  initialHistoryLine?: string;
  onOpenHistory?: (line: string) => void;
}

type AnalyticsTab = "live" | "history";
type SortCol = "vehicleId" | "line" | "brigade" | "destination" | "delayMin";

function formatDelayBadge(delayMin: number): { text: string; tone: string } {
  const text =
    delayMin < 0
      ? `${Math.abs(delayMin)} min przed`
      : delayMin === 0
        ? "punktualnie"
        : `+${delayMin} min`;
  return { text, tone: delayTone(delayMin) };
}

function formatDayShort(dateId: string): string {
  const [y, m, d] = dateId.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString("pl-PL", { weekday: "short", day: "numeric", month: "short" });
}

export default function AnalyticsPanel({
  vehicles,
  isPlanner = false,
  onSelectVehicle,
  initialHistoryLine,
  onOpenHistory,
}: AnalyticsPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [saved] = useState(() => readAnalyticsPreferences(analyticsStorage()));
  const [tab, setTab] = useState<AnalyticsTab>(
    initialHistoryLine ? "history" : (saved?.tab ?? "live"),
  );
  const [sortCol, setSortCol] = useState<SortCol>("delayMin");
  const [sortAsc, setSortAsc] = useState(false);
  const [search, setSearch] = useState("");

  // Historia (max 30 dni)
  const [historyRecords, setHistoryRecords] = useState<HistoricalTripRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRemoteAvailable, setHistoryRemoteAvailable] = useState<boolean | null>(null);
  const [hourlyRemoteAvailable, setHourlyRemoteAvailable] = useState<boolean | null>(null);
  const [hourlyRecords, setHourlyRecords] = useState<HourlyObservation[]>([]);
  const [historyReload, setHistoryReload] = useState(0);
  const today = formatLocalDateId(Date.now());
  const minDate = shiftDateIdDays(today, -(MAX_HISTORY_DAYS - 1));
  const [daysRange, setDaysRange] = useState<HistoryDayPreset | null>(
    saved?.daysRange === undefined ? 7 : saved.daysRange,
  );
  const [fromDate, setFromDate] = useState(
    () => saved?.fromDate ?? shiftDateIdDays(formatLocalDateId(Date.now()), -6),
  );
  const [toDate, setToDate] = useState(() => saved?.toDate ?? formatLocalDateId(Date.now()));
  const [fromHour, setFromHour] = useState(saved?.fromHour ?? 0);
  const [toHour, setToHour] = useState(saved?.toHour ?? 24);
  const [hourPreset, setHourPreset] = useState<keyof typeof HISTORY_HOUR_PRESETS | "custom">(
    saved?.hourPreset ?? "all",
  );
  const range = useMemo(
    () => ({ fromDate, toDate, fromHour, toHour }),
    [fromDate, toDate, fromHour, toHour],
  );
  const rangeValid = validHistoryRange(range, minDate, today);
  const [selectedLine, setSelectedLine] = useState<string>(
    initialHistoryLine ?? saved?.selectedLine ?? "all",
  );
  const [selectedHistoryVehicle, setSelectedHistoryVehicle] = useState(
    saved?.selectedHistoryVehicle ?? "",
  );
  const [selectedHour, setSelectedHour] = useState<number | null>(saved?.selectedHour ?? null);

  useEffect(() => {
    if (!rangeValid) return;
    saveAnalyticsPreferences(analyticsStorage(), {
      tab,
      daysRange,
      fromDate,
      toDate,
      fromHour,
      toHour,
      hourPreset,
      selectedLine,
      selectedHistoryVehicle,
      selectedHour,
    });
  }, [
    tab,
    daysRange,
    fromDate,
    toDate,
    fromHour,
    toHour,
    hourPreset,
    selectedLine,
    selectedHistoryVehicle,
    selectedHour,
    rangeValid,
  ]);

  useEffect(() => {
    if (tab !== "history") return;
    let cancelled = false;
    let sequence = 0;
    setHistoryLoading(true);
    const refresh = () => {
      const current = ++sequence;
      void Promise.all([loadHistoryWithStatus(), loadHourlyObservations()])
        .then(([history, hourly]) => {
          if (cancelled || current !== sequence) return;
          setHistoryRecords((previous) => {
            if (history.remoteAvailable) return history.records;
            const merged = new Map(previous.map((record) => [record.id, record]));
            for (const record of history.records) {
              const old = merged.get(record.id);
              if (!old || record.lastSeenMs >= old.lastSeenMs) merged.set(record.id, record);
            }
            return [...merged.values()];
          });
          setHistoryRemoteAvailable(history.remoteAvailable);
          if (hourly !== null) setHourlyRecords(hourly);
          setHourlyRemoteAvailable(hourly !== null);
          setHistoryLoading(false);
        })
        .catch(() => {
          if (!cancelled && current === sequence) {
            setHistoryRemoteAvailable(false);
            setHourlyRemoteAvailable(false);
            setHistoryLoading(false);
          }
        });
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [tab, historyReload]);

  const visibleVehicles = useMemo(
    () =>
      vehicles.filter(
        (v) =>
          !isExcludedHistoryRoute(v.routeName) && (isPlanner || !isPlannerOnlyLine(v.routeName)),
      ),
    [vehicles, isPlanner],
  );
  const visibleHistoryRecords = useMemo(
    () => (isPlanner ? historyRecords : historyRecords.filter((r) => !isPlannerOnlyLine(r.line))),
    [historyRecords, isPlanner],
  );

  const scopedRecordsAll = useMemo(
    () =>
      rangeValid
        ? visibleHistoryRecords.filter((record) => matchesHistoryRange(record, range))
        : [],
    [visibleHistoryRecords, range, rangeValid],
  );

  const scopedRecords = useMemo(
    () => filterHistoryVehicle(scopedRecordsAll, selectedHistoryVehicle),
    [scopedRecordsAll, selectedHistoryVehicle],
  );

  const chartHours = useMemo(
    () =>
      mergeHourlyObservations(
        visibleHistoryRecords,
        isPlanner
          ? hourlyRecords
          : hourlyRecords.filter((record) => !isPlannerOnlyLine(record.line)),
      ),
    [visibleHistoryRecords, hourlyRecords, isPlanner],
  );

  const hourCounts = useMemo(() => {
    const counts = Array<number>(24).fill(0);
    for (const record of chartHours) {
      if (
        record.dateId >= fromDate &&
        record.dateId <= toDate &&
        (selectedLine === "all" || record.line === selectedLine) &&
        (!selectedHistoryVehicle || record.vehicleId === selectedHistoryVehicle) &&
        record.hour >= 0 &&
        record.hour < 24
      )
        counts[record.hour]++;
    }
    return counts;
  }, [chartHours, fromDate, toDate, selectedLine, selectedHistoryVehicle]);

  const scopedHours = useMemo(
    () =>
      rangeValid
        ? filterHistoryVehicle(
            chartHours.filter((record) => matchesHistoryRange(record, range)),
            selectedHistoryVehicle,
          )
        : [],
    [chartHours, range, rangeValid, selectedHistoryVehicle],
  );

  const hourRecords = useMemo(
    () =>
      selectedHour === null
        ? scopedRecords
        : scopedRecords.filter((record) => record.hour === selectedHour),
    [scopedRecords, selectedHour],
  );

  // Wynik jest związany z kompletem danych identyfikujących kurs, a nie samym
  // numerem wozu: po zmianie kursu nie pokazujemy starego kierunku.
  const destinationKey = useMemo(
    () =>
      JSON.stringify(
        visibleVehicles.map((v) => [
          v.vehicleId,
          v.routeName,
          v.tripId,
          v.tripServiceDate,
          v.tripStartMs,
          v.headsign,
          v.upcomingStops[0]?.sequence,
          v.upcomingStops[0]?.name,
          v.upcomingStops[0]?.scheduledDeparture,
          v.dutyCode,
          v.dutyStatus,
          ...(!v.headsign && !v.upcomingStops.length
            ? [v.lat, v.lon, v.timestamp, v.delaySeconds]
            : []),
        ]),
      ),
    [visibleVehicles],
  );
  const [resolvedDestinations, setResolvedDestinations] = useState<{
    key: string;
    values: Map<string, string>;
  } | null>(null);
  useEffect(() => {
    if (tab !== "live" || !visibleVehicles.length) return;
    let cancelled = false;
    const expiryTimers: number[] = [];
    const timer = window.setTimeout(() => {
      void import("@/lib/engine/gtfsStore")
        .then(async ({ getVehicleDestinations, getScheduledVehicleDestinations }) => {
          const [matched, planned] = await Promise.all([
            getVehicleDestinations(visibleVehicles),
            getScheduledVehicleDestinations(visibleVehicles),
          ]);
          for (const [id, destination] of planned)
            if (!matched.has(id)) matched.set(id, destination);
          return matched;
        })
        .then((values) => {
          if (cancelled) return;
          setResolvedDestinations({ key: destinationKey, values });
          for (const bus of visibleVehicles) {
            if (!values.get(bus.vehicleId)?.startsWith("Plan:")) continue;
            const expiresIn = Math.max(0, bus.timestamp + 90_000 - Date.now());
            expiryTimers.push(
              window.setTimeout(() => {
                setResolvedDestinations((prev) => {
                  if (
                    !prev ||
                    prev.key !== destinationKey ||
                    !prev.values.get(bus.vehicleId)?.startsWith("Plan:")
                  )
                    return prev;
                  const next = new Map(prev.values);
                  next.delete(bus.vehicleId);
                  return { ...prev, values: next };
                });
              }, expiresIn),
            );
          }
        })
        .catch(() => {
          if (!cancelled) setResolvedDestinations(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      expiryTimers.forEach((id) => window.clearTimeout(id));
    };
    // Pozycja i czas są częścią klucza, gdy kierunek pochodzi z rozkładu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, destinationKey]);

  const [layovers, setLayovers] = useState<{
    key: string;
    values: Map<string, { atMs: number; line: string; destination: string }>;
  } | null>(null);
  const [layoverNow, setLayoverNow] = useState(Date.now());
  useEffect(() => {
    if (tab !== "live") return;
    let cancelled = false;
    let generation = 0;
    const refresh = () => {
      const request = ++generation;
      setLayoverNow(Date.now());
      void import("@/lib/engine/gtfsStore")
        .then(({ getScheduledLayovers }) => getScheduledLayovers(visibleVehicles))
        .then((values) => {
          if (!cancelled && request === generation) setLayovers({ key: destinationKey, values });
        })
        .catch(() => {
          if (!cancelled && request === generation) setLayovers(null);
        });
    };
    refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // destinationKey zawiera dane pojazdu istotne dla dopasowania.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, destinationKey]);

  const live = useMemo(
    () =>
      computeLiveAnalytics(
        visibleVehicles,
        resolvedDestinations?.key === destinationKey ? resolvedDestinations.values : undefined,
      ),
    [visibleVehicles, destinationKey, resolvedDestinations],
  );

  const sortedLiveRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? live.rows.filter(
          (r) =>
            r.vehicleId.toLowerCase().includes(q) ||
            r.line.toLowerCase().includes(q) ||
            r.brigade.toLowerCase().includes(q) ||
            r.destination.toLowerCase().includes(q),
        )
      : live.rows;

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortCol === "delayMin") {
        if (a.delayKnown !== b.delayKnown) return a.delayKnown ? -1 : 1;
        cmp = a.delayMin - b.delayMin;
      } else cmp = a[sortCol].localeCompare(b[sortCol], "pl", { numeric: true });
      return sortAsc ? cmp : -cmp;
    });
  }, [live.rows, search, sortCol, sortAsc]);

  const availableLines = useMemo(() => {
    const set = new Set<string>();
    for (const r of visibleHistoryRecords) if (r.line) set.add(r.line);
    for (const r of chartHours) if (r.line) set.add(r.line);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
  }, [visibleHistoryRecords, chartHours]);

  const availableHistoryVehicles = useMemo(
    () =>
      [
        ...new Set(
          [
            ...visibleHistoryRecords.map((r) => r.vehicleId),
            ...chartHours.map((r) => r.vehicleId),
          ].filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b, "pl", { numeric: true })),
    [visibleHistoryRecords, chartHours],
  );

  const history = useMemo(
    () =>
      computeHistoryAnalytics(hourRecords, {
        days: MAX_HISTORY_DAYS,
        line: selectedLine,
        timeOfDay: "all",
      }),
    [hourRecords, selectedLine],
  );

  const toggleSort = (col: SortCol) => {
    if (sortCol === col) setSortAsc((prev) => !prev);
    else {
      setSortCol(col);
      setSortAsc(col !== "delayMin");
    }
  };

  return (
    <div
      ref={scrollRef}
      data-testid="analytics-panel"
      className={cn(
        "scroll-area flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-canvas p-3",
        tab === "history" && "analytics-history text-ink",
      )}
    >
      {/* Przełącznik Na żywo / Historia */}
      <div
        className="sticky top-0 z-10 flex shrink-0 items-center justify-between gap-2 border-b border-line bg-canvas p-1"
        data-testid="analytics-tabs"
      >
        <button
          type="button"
          onClick={() => setTab("live")}
          aria-pressed={tab === "live"}
          className={cn(
            "flex min-h-10 flex-1 items-center justify-center gap-1.5 border-b-2 px-2.5 py-1 text-2sm font-extrabold leading-tight transition-colors",
            tab === "live"
              ? "border-brand text-brand-ink"
              : "border-transparent text-mute hover:bg-soft hover:text-ink",
          )}
        >
          <Radio className="h-3.5 w-3.5 shrink-0" />
          Na żywo ({live.totalVehicles})
        </button>
        <button
          type="button"
          onClick={() => setTab("history")}
          aria-pressed={tab === "history"}
          className={cn(
            "flex min-h-10 flex-1 items-center justify-center gap-1.5 border-b-2 px-2.5 py-1 text-2sm font-extrabold leading-tight transition-colors",
            tab === "history"
              ? "border-brand text-brand-ink"
              : "border-transparent text-mute hover:bg-soft hover:text-ink",
          )}
        >
          <History className="h-3.5 w-3.5 shrink-0" />
          Historia (do {MAX_HISTORY_DAYS} dni)
        </button>
      </div>

      {tab === "live" ? (
        <>
          {/* 6 kart KPI na żywo */}
          <div className="grid shrink-0 grid-cols-2 gap-2">
            <div className="rounded-xl border border-line bg-surface p-2.5">
              <div className="text-tiny font-bold uppercase tracking-wider text-mute">
                Największe opóźnienie
              </div>
              {live.highestDelay ? (
                <>
                  <div
                    className={cn(
                      "metric mt-1 text-lg2 font-extrabold",
                      delayTone(live.highestDelay.delayMin),
                    )}
                  >
                    {live.highestDelay.delayMin > 0
                      ? `+${live.highestDelay.delayMin} min`
                      : `${live.highestDelay.delayMin} min`}
                  </div>
                  <div className="mt-1 truncate text-tiny font-bold text-ink">
                    Linia {live.highestDelay.line} · #{live.highestDelay.vehicleId}
                  </div>
                  <div className="truncate text-tiny text-mute">
                    {live.highestDelay.destination}
                  </div>
                </>
              ) : (
                <div className="mt-1 text-2sm text-mute">Brak danych GPS</div>
              )}
            </div>

            <div className="rounded-xl border border-line bg-surface p-2.5">
              <div className="text-tiny font-bold uppercase tracking-wider text-mute">
                Najbardziej przed czasem
              </div>
              {live.lowestDelay ? (
                <>
                  <div
                    className={cn(
                      "metric mt-1 text-lg2 font-extrabold",
                      delayTone(live.lowestDelay.delayMin),
                    )}
                  >
                    {live.lowestDelay.delayMin < 0
                      ? `${Math.abs(live.lowestDelay.delayMin)} min przed`
                      : `${live.lowestDelay.delayMin} min`}
                  </div>
                  <div className="mt-1 truncate text-tiny font-bold text-ink">
                    Linia {live.lowestDelay.line} · #{live.lowestDelay.vehicleId}
                  </div>
                  <div className="truncate text-tiny text-mute">{live.lowestDelay.destination}</div>
                </>
              ) : (
                <div className="mt-1 text-2sm text-mute">Brak danych GPS</div>
              )}
            </div>

            <div className="rounded-xl border border-line bg-surface p-2.5">
              <div className="text-tiny font-bold uppercase tracking-wider text-mute">
                Średnie opóźnienie
              </div>
              <div
                className={cn(
                  "metric mt-1 text-lg2 font-extrabold",
                  live.measuredVehicles ? delayTone(live.averageDelayMin) : "text-mute",
                )}
              >
                {live.measuredVehicles ? `${live.averageDelayMin} min` : "Brak danych"}
              </div>
            </div>

            <div className="rounded-xl border border-line bg-surface p-2.5">
              <div className="text-tiny font-bold uppercase tracking-wider text-mute">Mediana</div>
              <div
                className={cn(
                  "metric mt-1 text-lg2 font-extrabold",
                  live.measuredVehicles ? delayTone(live.medianDelayMin) : "text-mute",
                )}
              >
                {live.measuredVehicles ? `${live.medianDelayMin} min` : "Brak danych"}
              </div>
            </div>

            <div className="rounded-xl border border-line bg-surface p-2.5">
              <div className="text-tiny font-bold uppercase tracking-wider text-mute">
                75% w granicach
              </div>
              <div
                className={cn(
                  "metric mt-1 text-lg2 font-extrabold",
                  live.measuredVehicles ? delayTone(live.p75DelayMin) : "text-mute",
                )}
              >
                {live.measuredVehicles ? `${live.p75DelayMin} min` : "Brak danych"}
              </div>
            </div>

            <div className="rounded-xl border border-line bg-surface p-2.5">
              <div className="text-tiny font-bold uppercase tracking-wider text-mute">
                90% w granicach
              </div>
              <div
                className={cn(
                  "metric mt-1 text-lg2 font-extrabold",
                  live.measuredVehicles ? delayTone(live.p90DelayMin) : "text-mute",
                )}
              >
                {live.measuredVehicles ? `${live.p90DelayMin} min` : "Brak danych"}
              </div>
            </div>
          </div>

          <p className="text-tiny leading-relaxed text-mute">
            Opóźnienie dostępne dla {live.measuredVehicles} z {live.totalVehicles} pojazdów. Kolory:
            ciemna zieleń — przed czasem, zieleń — zgodnie z rozkładem, żółty i pomarańczowy —
            mniejsze opóźnienie, czerwony — duże opóźnienie. W statystykach punktualność obejmuje od
            1 min przed czasem do 3 min opóźnienia.
          </p>

          {/* Tabela pojazdów */}
          <div className="shrink-0 overflow-hidden rounded-xl border border-line bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-2.5">
              <div>
                <h3 className="text-2sm font-extrabold text-ink">Pojazdy na trasie</h3>
                <p className="text-tiny text-mute">
                  Kliknij nagłówek, aby posortować, lub pojazd, aby go otworzyć na mapie. „Plan”
                  oznacza kierunek przewidywany z rozkładu, niepotwierdzony przez GPS.
                </p>
              </div>
              <label className="flex min-h-8 items-center gap-1.5 rounded-lg border border-line bg-raised px-2 py-1">
                <Search className="h-3.5 w-3.5 shrink-0 text-mute" />
                <input
                  data-search-field
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Szukaj wozu, linii…"
                  className="w-36 bg-transparent text-2sm font-semibold text-ink outline-none placeholder:text-mute"
                />
              </label>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-raised text-tiny font-extrabold uppercase text-mute">
                    {(
                      [
                        ["vehicleId", "Nr"],
                        ["line", "Linia"],
                        ["brigade", "Brygada"],
                        ["destination", "Kierunek"],
                        ["delayMin", "Opóźn."],
                      ] as const
                    ).map(([col, label]) => (
                      <th key={col} className="px-2 py-1.5">
                        <button
                          type="button"
                          onClick={() => toggleSort(col)}
                          className="inline-flex items-center gap-0.5 hover:text-ink"
                        >
                          {label}
                          {sortCol === col &&
                            (sortAsc ? (
                              <ArrowUp className="h-3 w-3" />
                            ) : (
                              <ArrowDown className="h-3 w-3" />
                            ))}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60 text-2sm">
                  {sortedLiveRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-mute">
                        Brak aktywnych pojazdów pasujących do filtra.
                      </td>
                    </tr>
                  ) : (
                    sortedLiveRows.map((row) => {
                      const candidate =
                        layovers?.key === destinationKey
                          ? layovers.values.get(row.vehicleId)
                          : undefined;
                      const layover =
                        candidate &&
                        candidate.atMs > layoverNow &&
                        layoverNow - row.vehicle.timestamp <= 90_000
                          ? candidate
                          : undefined;
                      const badge = row.delayKnown
                        ? formatDelayBadge(row.delayMin)
                        : { text: "brak danych", tone: "text-mute" };
                      return (
                        <tr
                          key={row.vehicleId}
                          onClick={() => onSelectVehicle?.(row.vehicle)}
                          className="cursor-pointer transition-colors hover:bg-brand-soft/40"
                        >
                          <td className="metric whitespace-nowrap px-2 py-1.5 font-bold text-ink">
                            <button
                              type="button"
                              className="underline decoration-brand/50 underline-offset-2"
                              title="Historia tego pojazdu"
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelectedHistoryVehicle(row.vehicleId);
                                setTab("history");
                              }}
                            >
                              #{row.vehicleId}
                            </button>
                          </td>
                          <td className="px-2 py-1.5">
                            <span className="metric inline-flex min-h-5 items-center rounded bg-brand px-1.5 py-0.5 text-tiny font-extrabold text-on-brand">
                              {row.line}
                            </span>
                          </td>
                          <td className="metric whitespace-nowrap px-2 py-1.5 text-tiny font-semibold text-ink-soft">
                            {row.brigade}
                          </td>
                          <td
                            className="max-w-[140px] truncate px-2 py-1.5 text-tiny text-ink-soft"
                            title={
                              layover || row.destination.startsWith("Plan:")
                                ? "Przewidywany kierunek z rozkładu; nie jest potwierdzony przez GPS"
                                : row.destination
                            }
                          >
                            {layover ? `Plan: ${layover.destination}` : row.destination}
                          </td>
                          <td
                            className={cn(
                              "metric whitespace-nowrap px-2 py-1.5 text-right text-tiny font-extrabold",
                              layover ? "text-mute" : badge.tone,
                            )}
                          >
                            {layover
                              ? `Plan: ${layover.line} za ${Math.ceil((layover.atMs - layoverNow) / 60_000)} min`
                              : badge.text}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* ZAKŁADKA HISTORIA (DO 30 DNI) */
        <>
          <div className="shrink-0 space-y-2 rounded-xl border border-line bg-surface p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap gap-1">
                {HISTORY_DAY_PRESETS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setDaysRange(d);
                      setFromDate(shiftDateIdDays(today, -(d - 1)));
                      setToDate(today);
                      setSelectedHour(null);
                    }}
                    aria-pressed={daysRange === d}
                    className={cn(
                      "min-h-7 rounded-lg px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
                      daysRange === d
                        ? "bg-brand text-on-brand"
                        : "bg-raised text-ink-soft hover:bg-soft hover:text-ink",
                    )}
                  >
                    {`${d} dni`}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setDaysRange(null);
                    setSelectedHour(null);
                  }}
                  aria-pressed={daysRange === null}
                  className={cn(
                    "min-h-7 rounded-lg px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
                    daysRange === null
                      ? "bg-brand text-on-brand"
                      : "bg-raised text-ink-soft hover:bg-soft hover:text-ink",
                  )}
                >
                  Własny zakres
                </button>
              </div>
              {historyRecords.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    await clearAllHistoryRecords();
                    setHistoryRecords([]);
                  }}
                  title="Wyczyść lokalną historię GPS"
                  className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-line px-2 py-1 text-tiny font-bold text-mute hover:text-danger"
                >
                  <Trash2 className="h-3 w-3" />
                  Wyczyść
                </button>
              )}
            </div>

            {daysRange === null && (
              <div className="flex flex-wrap gap-2">
                <label className="flex min-w-0 flex-1 flex-col gap-1 text-tiny font-bold text-mute">
                  Od daty
                  <input
                    type="date"
                    aria-label="Od daty"
                    min={minDate}
                    max={today}
                    value={fromDate}
                    onChange={(e) => {
                      setFromDate(e.target.value);
                      setDaysRange(null);
                      setSelectedHour(null);
                    }}
                    className="min-w-0 w-full rounded-md border border-line bg-raised px-2 py-1 text-ink"
                  />
                </label>
                <label className="flex min-w-0 flex-1 flex-col gap-1 text-tiny font-bold text-mute">
                  Do daty
                  <input
                    type="date"
                    aria-label="Do daty"
                    min={minDate}
                    max={today}
                    value={toDate}
                    onChange={(e) => {
                      setToDate(e.target.value);
                      setDaysRange(null);
                      setSelectedHour(null);
                    }}
                    className="min-w-0 w-full rounded-md border border-line bg-raised px-2 py-1 text-ink"
                  />
                </label>
              </div>
            )}
            <HistoryHourRange
              from={fromHour}
              to={toHour}
              counts={hourCounts}
              onChange={(from, to) => {
                setFromHour(from);
                setToHour(to);
                setHourPreset("custom");
                setSelectedHour(null);
              }}
            />
            <details className="text-tiny text-mute">
              <summary className="cursor-pointer py-1 font-bold text-brand-ink">
                Dokładny wybór godzin
              </summary>
              <label className="flex flex-col gap-1 text-tiny font-bold text-mute">
                Propozycje godzin
                <select
                  aria-label="Propozycje godzin"
                  value={hourPreset}
                  onChange={(e) => {
                    const key = e.target.value as keyof typeof HISTORY_HOUR_PRESETS | "custom";
                    setHourPreset(key);
                    if (key !== "custom") {
                      setFromHour(HISTORY_HOUR_PRESETS[key].fromHour);
                      setToHour(HISTORY_HOUR_PRESETS[key].toHour);
                    }
                    setSelectedHour(null);
                  }}
                  className="min-w-0 rounded-md border border-line bg-raised px-2 py-1 text-ink"
                >
                  {Object.entries(HISTORY_HOUR_PRESETS).map(([key, value]) => (
                    <option key={key} value={key}>
                      {value.label}
                    </option>
                  ))}
                  <option value="custom">Własne godziny</option>
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <label className="flex min-w-0 flex-1 flex-col gap-1 text-tiny font-bold text-mute">
                  Od godziny
                  <select
                    aria-label="Od godziny"
                    value={fromHour}
                    onChange={(e) => {
                      setFromHour(Number(e.target.value));
                      setHourPreset("custom");
                      setSelectedHour(null);
                    }}
                    className="rounded-md border border-line bg-raised px-2 py-1 text-ink"
                  >
                    {Array.from({ length: 24 }, (_, hour) => (
                      <option key={hour} value={hour}>
                        {String(hour).padStart(2, "0")}:00
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex min-w-0 flex-1 flex-col gap-1 text-tiny font-bold text-mute">
                  Do godziny
                  <select
                    aria-label="Do godziny"
                    value={toHour}
                    onChange={(e) => {
                      setToHour(Number(e.target.value));
                      setHourPreset("custom");
                      setSelectedHour(null);
                    }}
                    className="rounded-md border border-line bg-raised px-2 py-1 text-ink"
                  >
                    {Array.from({ length: 24 }, (_, index) => (
                      <option key={index + 1} value={index + 1}>
                        {String(index + 1).padStart(2, "0")}:00
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="text-tiny text-mute">
                Zakres dat jest włącznie; godzina końcowa jest wyłączna. Zakres przechodzący przez
                północ obejmuje wybrane godziny każdego dnia. Kursy filtrowane są według pierwszej
                obserwacji.
              </p>
            </details>
            {!rangeValid && (
              <p role="alert" className="text-tiny font-bold text-danger">
                Wybierz poprawne daty z ostatnich {MAX_HISTORY_DAYS} dni i różne godziny początku i
                końca.
              </p>
            )}

            {/* Wybór linii */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-tiny font-bold text-mute">Wybierz linię:</span>
              <select
                aria-label="Wybierz linię"
                value={selectedLine}
                onChange={(e) => {
                  setSelectedLine(e.target.value);
                  setSelectedHour(null);
                }}
                className="min-h-7 rounded-lg border border-line bg-raised px-2 py-1 text-2sm font-bold text-ink outline-none focus:border-brand"
              >
                <option value="all">Wszystkie linie</option>
                {availableLines.map((line) => (
                  <option key={line} value={line}>
                    Linia {line}
                  </option>
                ))}
              </select>
            </div>
            {selectedLine !== "all" && onOpenHistory && (
              <button
                type="button"
                onClick={() => onOpenHistory(selectedLine)}
                className="min-h-9 rounded-lg border border-line bg-raised px-3 text-2sm font-bold text-brand-ink hover:bg-soft"
                data-testid="analytics-open-line-history"
              >
                Historia kursów linii {selectedLine}
              </button>
            )}
            <label className="flex items-center justify-between gap-2 text-tiny font-bold text-mute">
              Autobus:
              <select
                aria-label="Filtr autobusu w analityce"
                value={selectedHistoryVehicle}
                onChange={(e) => {
                  setSelectedHistoryVehicle(e.target.value);
                  setSelectedHour(null);
                }}
                className="min-h-7 rounded-lg border border-line bg-raised px-2 py-1 text-2sm font-bold text-ink"
              >
                <option value="">Wszystkie autobusy</option>
                {availableHistoryVehicles.map((id) => (
                  <option key={id} value={id}>
                    #{id}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {!historyLoading &&
            (historyRemoteAvailable === false || hourlyRemoteAvailable === false) && (
              <div
                role="alert"
                className="rounded-lg border border-amber-500 bg-surface p-3 text-tiny text-ink"
              >
                Nie udało się pobrać pełnej historii z serwera. Widoczne dane mogą być niepełne.
                <button
                  type="button"
                  className="ml-2 underline"
                  onClick={() => setHistoryReload((value) => value + 1)}
                >
                  Spróbuj ponownie
                </button>
              </div>
            )}
          {historyLoading ? (
            <div className="rounded-xl border border-line bg-surface p-6 text-center text-2sm text-mute">
              Ładowanie historii…
            </div>
          ) : history.totalTrips === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-5 text-center">
              <BarChart3 className="mx-auto h-7 w-7 text-mute/60" />
              <p className="mt-2 text-2sm font-bold text-ink">
                Brak zapisów historii w wybranym okresie
              </p>
              <p className="mt-1 text-tiny text-mute">
                Aplikacja automatycznie zapisuje obserwacje GPS z mapy (retencja do{" "}
                {MAX_HISTORY_DAYS} dni) podczas korzystania z podglądu na żywo.
              </p>
              <HistoryHeatmap
                samples={scopedHours.filter(
                  (sample) => selectedLine === "all" || sample.line === selectedLine,
                )}
              />
            </div>
          ) : (
            <>
              {/* Główna karta punktualności */}
              <div className="shrink-0 rounded-xl border border-brand/30 bg-brand-soft/45 p-3">
                <div className="flex items-baseline gap-2">
                  <span className="metric text-3xl2 font-extrabold text-brand-ink">
                    {history.onTimePct}%
                  </span>
                  <span className="text-2sm font-bold text-ink">punktualnie</span>
                </div>
                <p className="mt-0.5 text-tiny font-semibold text-ink-soft">
                  {history.latePct}% spóźnionych · {history.earlyPct}% przed czasem ·{" "}
                  {history.totalTrips} zapisów historii GPS
                </p>

                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-line/70 bg-surface/80 p-2">
                    <div className="flex items-center gap-1 text-tiny font-bold text-mute">
                      <Clock className="h-3 w-3" />
                      Najgorsza godzina pierwszej obserwacji
                    </div>
                    {history.worstHour ? (
                      <>
                        <div className="metric mt-0.5 text-2sm font-extrabold text-ink">
                          {String(history.worstHour.hour).padStart(2, "0")}:00 –{" "}
                          {String((history.worstHour.hour + 1) % 24).padStart(2, "0")}:00
                        </div>
                        <div className="text-tiny text-mute">
                          {history.worstHour.onTimePct}% punktualnie
                        </div>
                      </>
                    ) : (
                      <div className="text-tiny text-mute">—</div>
                    )}
                  </div>

                  <div className="rounded-lg border border-line/70 bg-surface/80 p-2">
                    <div className="text-tiny font-bold text-mute">Najgorszy dzień</div>
                    {history.worstDay ? (
                      <>
                        <div className="mt-0.5 text-2sm font-extrabold text-ink">
                          {formatDayShort(history.worstDay.dateId)}
                        </div>
                        <div className="text-tiny text-mute">
                          {history.worstDay.onTimePct}% punktualnie
                        </div>
                      </>
                    ) : (
                      <div className="text-tiny text-mute">—</div>
                    )}
                  </div>
                </div>
              </div>

              {selectedHour !== null && (
                <button
                  type="button"
                  onClick={() => setSelectedHour(null)}
                  className="min-h-9 rounded-lg border border-brand/40 bg-brand-soft px-3 text-2sm font-bold text-brand-ink"
                >
                  Pierwsza obserwacja {String(selectedHour).padStart(2, "0")}:00 · pokaż wszystkie
                  godziny
                </button>
              )}
              {/* 6 kart KPI historycznych */}
              <div className="grid shrink-0 grid-cols-2 gap-2">
                <div className="rounded-xl border border-line bg-surface p-2.5">
                  <div className="text-tiny font-bold text-mute">Średnie opóźnienie</div>
                  <div
                    className={cn(
                      "metric mt-0.5 text-lg2 font-extrabold",
                      delayTone(history.averageDelayMin),
                    )}
                  >
                    {history.averageDelayMin} min
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-surface p-2.5">
                  <div className="text-tiny font-bold text-mute">Mediana</div>
                  <div
                    className={cn(
                      "metric mt-0.5 text-lg2 font-extrabold",
                      delayTone(history.medianDelayMin),
                    )}
                  >
                    {history.medianDelayMin} min
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-surface p-2.5">
                  <div className="text-tiny font-bold text-mute">90% w granicach</div>
                  <div
                    className={cn(
                      "metric mt-0.5 text-lg2 font-extrabold",
                      delayTone(history.p90DelayMin),
                    )}
                  >
                    {history.p90DelayMin} min
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-surface p-2.5">
                  <div className="text-tiny font-bold text-mute">
                    Zmiana opóźnienia w obserwacji
                  </div>
                  <div
                    className={cn(
                      "metric mt-0.5 text-lg2 font-extrabold",
                      delayTone(history.avgDelayGainMin),
                    )}
                  >
                    {history.avgDelayGainMin >= 0 ? "+" : ""}
                    {history.avgDelayGainMin} min
                  </div>
                </div>
              </div>

              {/* Rozkład opóźnień */}
              <div className="shrink-0 rounded-xl border border-line bg-surface p-2.5">
                <div className="text-2sm font-extrabold text-ink">Rozkład opóźnień</div>
                <div className="mt-2 flex h-3 w-full overflow-hidden rounded-full bg-raised">
                  {[
                    { count: history.distribution.early, color: "bg-green-800 dark:bg-green-400" },
                    { count: history.distribution.onTime, color: "bg-emerald-500" },
                    { count: history.distribution.late4to9, color: "bg-amber-400" },
                    { count: history.distribution.late10to14, color: "bg-orange-500" },
                    { count: history.distribution.late15to24, color: "bg-red-500" },
                    { count: history.distribution.late25plus, color: "bg-red-900 dark:bg-red-400" },
                  ].map((seg, i) => {
                    const pct = (seg.count / history.totalTrips) * 100;
                    if (pct <= 0) return null;
                    return <div key={i} style={{ width: `${pct}%` }} className={seg.color} />;
                  })}
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-tiny text-ink-soft">
                  <span>
                    <b className="text-green-800 dark:text-green-400">●</b> Przed czasem:{" "}
                    {Math.round((history.distribution.early / history.totalTrips) * 100)}%
                  </span>
                  <span>
                    <b className="text-emerald-500">●</b> Punktualnie:{" "}
                    {Math.round((history.distribution.onTime / history.totalTrips) * 100)}%
                  </span>
                  <span>
                    <b className="text-amber-400">●</b> 4–9 min:{" "}
                    {Math.round((history.distribution.late4to9 / history.totalTrips) * 100)}%
                  </span>
                  <span>
                    <b className="text-orange-500">●</b> 10–14 min:{" "}
                    {Math.round((history.distribution.late10to14 / history.totalTrips) * 100)}%
                  </span>
                  <span>
                    <b className="text-red-500">●</b> 15–24 min:{" "}
                    {Math.round((history.distribution.late15to24 / history.totalTrips) * 100)}%
                  </span>
                  <span>
                    <b className="text-red-900 dark:text-red-400">●</b> 25+ min:{" "}
                    {Math.round((history.distribution.late25plus / history.totalTrips) * 100)}%
                  </span>
                </div>
              </div>

              <div
                className="rounded-xl border border-line bg-surface p-3 text-tiny text-mute"
                data-testid="history-data-quality"
              >
                <strong className="text-ink">Dostępność danych</strong>
                <p className="mt-1">
                  {
                    scopedHours.filter(
                      (sample) => selectedLine === "all" || sample.line === selectedLine,
                    ).length
                  }{" "}
                  obserwacji godzinowych ·{" "}
                  {
                    new Set(
                      scopedHours
                        .filter((sample) => selectedLine === "all" || sample.line === selectedLine)
                        .map((sample) => `${sample.dateId}|${sample.hour}`),
                    ).size
                  }{" "}
                  przedziałów dnia i godziny z danymi.
                </p>
                <p>
                  Brak pomiaru nie oznacza braku kursów. Starsze zapisy mogą zawierać tylko pierwszą
                  i ostatnią obserwację.
                </p>
              </div>
              <HistoryCharts
                records={scopedRecords}
                hourlyRecords={scopedHours}
                days={MAX_HISTORY_DAYS}
                line={selectedLine}
                timeOfDay="all"
                onSelectLine={(line) => {
                  setSelectedLine(line);
                  setSelectedHour(null);
                  scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                }}
                onSelectDay={(date) => {
                  setDaysRange(null);
                  setFromDate(date);
                  setToDate(date);
                  setSelectedHour(null);
                  scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                }}
                selectedHour={selectedHour}
                onSelectHour={setSelectedHour}
              />
              <HistoryHeatmap
                samples={scopedHours.filter(
                  (sample) => selectedLine === "all" || sample.line === selectedLine,
                )}
              />
              {!historyLoading && (
                <VehicleHistory
                  isPlanner={isPlanner}
                  liveVehicleIds={visibleVehicles.map((bus) => bus.vehicleId)}
                  records={
                    selectedHour === null
                      ? scopedRecordsAll
                      : scopedRecordsAll.filter((record) => record.hour === selectedHour)
                  }
                  days={MAX_HISTORY_DAYS}
                  line={selectedLine}
                  timeOfDay="all"
                  selectedVehicle={selectedHistoryVehicle}
                  onSelectVehicle={setSelectedHistoryVehicle}
                />
              )}
            </>
          )}
          <StopHistoryPanel
            line={selectedLine}
            vehicle={selectedHistoryVehicle}
            range={range}
            enabled={rangeValid}
            isPlanner={isPlanner}
          />
        </>
      )}
    </div>
  );
}
