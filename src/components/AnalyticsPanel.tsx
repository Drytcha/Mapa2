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
import {
  mergeHourlyObservations,
  filterHistoryVehicle,
  hasHistoryChartData,
} from "@/lib/historyInsights";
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

/** Segmenty paska rozkładu opóźnień — jedno źródło dla paska i legendy. */
function delaySegments(distribution: {
  early: number;
  onTime: number;
  late4to9: number;
  late10to14: number;
  late15to24: number;
  late25plus: number;
}) {
  return [
    {
      key: "early",
      label: "Przed czasem",
      count: distribution.early,
      bar: "bg-green-800 dark:bg-green-400",
      dot: "text-green-800 dark:text-green-400",
    },
    {
      key: "onTime",
      label: "Punktualnie",
      count: distribution.onTime,
      bar: "bg-emerald-500",
      dot: "text-emerald-500",
    },
    {
      key: "late4to9",
      label: "4–9 min",
      count: distribution.late4to9,
      bar: "bg-amber-400",
      dot: "text-amber-400",
    },
    {
      key: "late10to14",
      label: "10–14 min",
      count: distribution.late10to14,
      bar: "bg-orange-500",
      dot: "text-orange-500",
    },
    {
      key: "late15to24",
      label: "15–24 min",
      count: distribution.late15to24,
      bar: "bg-red-500",
      dot: "text-red-500",
    },
    {
      key: "late25plus",
      label: "25+ min",
      count: distribution.late25plus,
      bar: "bg-red-900 dark:bg-red-400",
      dot: "text-red-900 dark:text-red-400",
    },
  ] as const;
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
            selectedHistoryVehicle,
            ...visibleHistoryRecords.map((r) => r.vehicleId),
            ...chartHours.map((r) => r.vehicleId),
          ].filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b, "pl", { numeric: true })),
    [visibleHistoryRecords, chartHours, selectedHistoryVehicle],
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
  const historyChartRecords = useMemo(
    () => scopedRecords.filter((record) => selectedLine === "all" || record.line === selectedLine),
    [scopedRecords, selectedLine],
  );
  const historyHeatmapSamples = useMemo(
    () => scopedHours.filter((sample) => selectedLine === "all" || sample.line === selectedLine),
    [scopedHours, selectedLine],
  );
  const historyCharts = hasHistoryChartData(historyChartRecords, historyHeatmapSamples) ? (
    <HistoryCharts
      records={historyChartRecords}
      hourlyRecords={historyHeatmapSamples}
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
  ) : null;
  const historyHeatmap = <HistoryHeatmap samples={historyHeatmapSamples} />;

  const toggleSort = (col: SortCol) => {
    if (sortCol === col) setSortAsc((prev) => !prev);
    else {
      setSortCol(col);
      setSortAsc(col !== "delayMin");
    }
  };

  // Panel to kolumna: stały pasek zakładek i osobno przewijana treść. Wcześniej
  // pasek był `sticky` z ujemnymi marginesami — przy przewijaniu drżał, więc
  // kliknięcie „Historia” potrafiło nie trafić (na wdrożeniu: „element is not
  // stable” i timeout).
  return (
    <div
      data-testid="analytics-panel"
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas",
        tab === "history" && "analytics-history text-ink",
      )}
    >
      {/* Przełącznik Na żywo / Historia */}
      <div className="shrink-0 border-b border-line bg-canvas p-2" data-testid="analytics-tabs">
        <div
          role="group"
          aria-label="Tryb analityki"
          className="flex gap-1 rounded-xl bg-raised p-1"
        >
          <button
            type="button"
            aria-pressed={tab === "live"}
            onClick={() => setTab("live")}
            className={cn(
              "flex ctl-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 text-2sm font-extrabold leading-tight transition-colors",
              tab === "live" ? "bg-surface text-brand-ink shadow-sm" : "text-mute hover:text-ink",
            )}
          >
            <Radio className="h-3.5 w-3.5 shrink-0" />
            Na żywo ({live.totalVehicles})
          </button>
          <button
            type="button"
            aria-pressed={tab === "history"}
            onClick={() => setTab("history")}
            className={cn(
              "flex ctl-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 text-2sm font-extrabold leading-tight transition-colors",
              tab === "history"
                ? "bg-surface text-brand-ink shadow-sm"
                : "text-mute hover:text-ink",
            )}
          >
            <History className="h-3.5 w-3.5 shrink-0" />
            Historia (do {MAX_HISTORY_DAYS} dni)
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
        data-testid="analytics-scroll"
      >
        {tab === "live" ? (
          <>
            {/* KPI na żywo — jedna karta, liczby obok siebie zamiast sześciu ramek */}
            <section className="shrink-0 rounded-xl border border-line bg-surface p-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-2sm font-extrabold text-ink">Opóźnienia na żywo</h2>
                <span className="text-tiny text-mute">
                  {live.measuredVehicles} z {live.totalVehicles} pojazdów z pomiarem
                  {live.rows.some((row) => !row.delayKnown && row.scheduleHint)
                    ? `, ${live.rows.filter((row) => !row.delayKnown && row.scheduleHint).length} z rozkładu`
                    : ""}
                </span>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
                <div className="min-w-0">
                  <dt className="text-tiny font-bold uppercase tracking-wider text-mute">
                    Największe
                  </dt>
                  <dd
                    className={cn(
                      "metric text-lg2 font-extrabold",
                      live.highestDelay ? delayTone(live.highestDelay.delayMin) : "text-mute",
                    )}
                  >
                    {live.highestDelay
                      ? live.highestDelay.delayMin > 0
                        ? `+${live.highestDelay.delayMin} min`
                        : `${live.highestDelay.delayMin} min`
                      : "—"}
                  </dd>
                  <dd className="truncate text-tiny text-mute">
                    {live.highestDelay
                      ? `linia ${live.highestDelay.line} · #${live.highestDelay.vehicleId}`
                      : "brak danych GPS"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-tiny font-bold uppercase tracking-wider text-mute">
                    Najbardziej przed czasem
                  </dt>
                  <dd
                    className={cn(
                      "metric text-lg2 font-extrabold",
                      live.lowestDelay ? delayTone(live.lowestDelay.delayMin) : "text-mute",
                    )}
                  >
                    {live.lowestDelay
                      ? live.lowestDelay.delayMin < 0
                        ? `${Math.abs(live.lowestDelay.delayMin)} min przed`
                        : `${live.lowestDelay.delayMin} min`
                      : "—"}
                  </dd>
                  <dd className="truncate text-tiny text-mute">
                    {live.lowestDelay
                      ? `linia ${live.lowestDelay.line} · #${live.lowestDelay.vehicleId}`
                      : "brak danych GPS"}
                  </dd>
                </div>
              </dl>
              <div className="mt-2.5 grid grid-cols-4 gap-1.5 border-t border-line pt-2.5 text-center">
                {(
                  [
                    ["Średnia", live.averageDelayMin],
                    ["Mediana", live.medianDelayMin],
                    ["75%", live.p75DelayMin],
                    ["90%", live.p90DelayMin],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <div className="text-tiny font-bold text-mute">{label}</div>
                    <div
                      className={cn(
                        "metric text-2sm font-extrabold",
                        live.measuredVehicles ? delayTone(value) : "text-mute",
                      )}
                    >
                      {live.measuredVehicles ? `${value} min` : "—"}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Tabela pojazdów */}
            <div className="shrink-0 overflow-hidden rounded-xl border border-line bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-2.5">
                <div className="min-w-0">
                  <h3 className="text-2sm font-extrabold text-ink">Pojazdy na trasie</h3>
                  <p className="text-tiny text-mute" data-testid="live-table-hint">
                    Dotknij wozu, aby otworzyć go na mapie.
                  </p>
                </div>
                <label className="flex ctl-h-8 items-center gap-1.5 rounded-lg border border-line bg-raised px-2 py-1">
                  <Search className="h-3.5 w-3.5 shrink-0 text-mute" aria-hidden="true" />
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
                        // Wóz, który jeszcze nie odjechał z pętli, ma znany plan
                        // odjazdu — to nie jest „brak danych”. Dopiero brak
                        // pomiaru I brak rozkładu naprawdę nic nie mówi.
                        const badge = row.delayKnown
                          ? formatDelayBadge(row.delayMin)
                          : row.scheduleHint
                            ? { text: row.scheduleHint.label, tone: "text-mute" }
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
                              <span className="metric inline-flex ctl-h-5 items-center rounded bg-brand px-1.5 py-0.5 text-tiny font-extrabold text-on-brand">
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
            <section
              className="shrink-0 rounded-xl border border-line bg-surface p-2.5"
              data-testid="analytics-history-filters"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="min-w-0">
                  <h2 className="text-2sm font-extrabold text-ink">Zakres i filtry</h2>
                  <p className="text-tiny text-mute" data-testid="analytics-range-summary">
                    {fromDate === toDate ? fromDate : `${fromDate} – ${toDate}`} ·{" "}
                    {fromHour === 0 && toHour === 24
                      ? "cały dzień"
                      : `${String(fromHour).padStart(2, "0")}:00–${String(toHour).padStart(2, "0")}:00`}{" "}
                    · {selectedLine === "all" ? "wszystkie linie" : `linia ${selectedLine}`}
                    {selectedHistoryVehicle ? ` · autobus #${selectedHistoryVehicle}` : ""}
                  </p>
                </div>
                {historyRecords.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await clearAllHistoryRecords();
                      setHistoryRecords([]);
                    }}
                    title="Wyczyść lokalną historię GPS"
                    className="inline-flex ctl-h-7 items-center gap-1 rounded-lg border border-line px-2 py-1 text-tiny font-bold text-mute hover:text-danger"
                  >
                    <Trash2 className="h-3 w-3" />
                    Wyczyść
                  </button>
                )}
              </div>
              {/* Najczęściej używane: zakres dni i linia — od razu widoczne */}
              <div className="mt-2 flex flex-wrap items-center gap-1">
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
                      "ctl-h-7 items-center rounded-lg px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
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
                    "ctl-h-7 items-center rounded-lg px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
                    daysRange === null
                      ? "bg-brand text-on-brand"
                      : "bg-raised text-ink-soft hover:bg-soft hover:text-ink",
                  )}
                >
                  Własny zakres
                </button>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <label htmlFor="analytics-line-filter" className="text-tiny font-bold text-mute">
                  Linia
                </label>
                <select
                  id="analytics-line-filter"
                  aria-label="Wybierz linię"
                  value={selectedLine}
                  onChange={(e) => {
                    setSelectedLine(e.target.value);
                    setSelectedHour(null);
                  }}
                  className="ctl-h-8 min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 py-1 text-2sm font-bold text-ink outline-none focus:border-brand"
                >
                  <option value="all">Wszystkie linie</option>
                  {availableLines.map((line) => (
                    <option key={line} value={line}>
                      Linia {line}
                    </option>
                  ))}
                </select>
              </div>
              <p className="mt-1.5 text-tiny text-mute" data-testid="analytics-vehicle-hint">
                Autobus (pojazd) wybierzesz w sekcji „Historia pojazdu” niżej — ten wybór zawęża też
                statystyki i wykresy powyżej.
              </p>

              {/* Rzadziej potrzebne: dokładne daty i godziny schowane, ale dostępne */}
              <details
                className="mt-1.5 text-tiny text-mute"
                data-testid="analytics-filters-advanced"
              >
                <summary className="cursor-pointer py-1 font-bold text-brand-ink">
                  Dokładne daty i godziny
                </summary>
                {daysRange === null && (
                  <div className="mt-1 flex flex-wrap gap-2">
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
                <div className="mt-2">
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
                </div>
                <label className="mt-2 flex flex-col gap-1 text-tiny font-bold text-mute">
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
                <div className="mt-2 flex flex-wrap gap-2">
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
                <p className="mt-2 text-mini text-mute">
                  Zakres dat jest włącznie, godzina końcowa wyłączna. Zakres przez północ obejmuje
                  wybrane godziny każdego dnia.
                </p>
              </details>
              {!rangeValid && (
                <p role="alert" className="text-tiny font-bold text-danger">
                  Wybierz poprawne daty z ostatnich {MAX_HISTORY_DAYS} dni i różne godziny początku
                  i końca.
                </p>
              )}
              {selectedLine !== "all" && onOpenHistory && (
                <button
                  type="button"
                  onClick={() => onOpenHistory(selectedLine)}
                  className="mt-2 ctl-h-9 items-center w-full rounded-lg border border-line bg-raised px-3 text-2sm font-bold text-brand-ink hover:bg-soft"
                  data-testid="analytics-open-line-history"
                >
                  Historia kursów linii {selectedLine}
                </button>
              )}
            </section>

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
              <>
                <div
                  className="rounded-xl border border-line bg-surface p-5 text-center"
                  data-testid="analytics-history-empty"
                  data-hourly-observations={historyHeatmapSamples.length}
                >
                  <BarChart3 className="mx-auto h-7 w-7 text-mute/60" />
                  <p className="mt-2 text-2sm font-bold text-ink">
                    Brak zapisów kursów dla wybranych filtrów
                  </p>
                  <p className="mt-1 text-mini text-mute">
                    Aplikacja automatycznie zapisuje obserwacje GPS z mapy (retencja do{" "}
                    {MAX_HISTORY_DAYS} dni) podczas korzystania z podglądu na żywo.
                  </p>
                  <p className="mt-1 text-mini text-mute" data-testid="history-empty-hourly-count">
                    Dostępne obserwacje godzinowe: {historyHeatmapSamples.length}
                  </p>
                </div>
                {historyCharts}
                {historyHeatmap}
              </>
            ) : (
              <>
                {/* Punktualność — jedna karta: główna liczba + 4 mierniki + najgorsze przypadki */}
                <section
                  className="shrink-0 rounded-xl border border-brand/30 bg-brand-soft/45 p-3"
                  data-testid="analytics-history-kpi"
                >
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="metric text-3xl2 font-extrabold text-brand-ink">
                      {history.onTimePct}%
                    </span>
                    <span className="text-2sm font-bold text-ink">punktualnie</span>
                    <span className="text-tiny font-semibold text-ink-soft">
                      {history.latePct}% spóźnionych · {history.earlyPct}% przed czasem ·{" "}
                      {history.totalTrips} zapisów GPS
                    </span>
                  </div>
                  <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-brand/20 pt-2.5 sm:grid-cols-4">
                    {(
                      [
                        ["Średnie opóźnienie", history.averageDelayMin],
                        ["Mediana", history.medianDelayMin],
                        ["90% w granicach", history.p90DelayMin],
                        ["Zmiana w obserwacji", history.avgDelayGainMin],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label} className="min-w-0">
                        <dt className="text-tiny font-bold leading-tight text-mute">{label}</dt>
                        <dd className={cn("metric text-lg2 font-extrabold", delayTone(value))}>
                          {value > 0 && label === "Zmiana w obserwacji" ? "+" : ""}
                          {value} min
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-brand/20 pt-2.5 text-tiny">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 font-bold text-mute">
                        <Clock className="h-3 w-3 shrink-0" />
                        Najgorsza godzina
                      </div>
                      <div className="metric text-2sm font-extrabold text-ink">
                        {history.worstHour
                          ? `${String(history.worstHour.hour).padStart(2, "0")}:00–${String((history.worstHour.hour + 1) % 24).padStart(2, "0")}:00`
                          : "—"}
                      </div>
                      <div className="text-tiny text-mute">
                        {history.worstHour
                          ? `${history.worstHour.onTimePct}% punktualnie`
                          : "brak danych"}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-mute">Najgorszy dzień</div>
                      <div className="text-2sm font-extrabold text-ink">
                        {history.worstDay ? formatDayShort(history.worstDay.dateId) : "—"}
                      </div>
                      <div className="text-tiny text-mute">
                        {history.worstDay
                          ? `${history.worstDay.onTimePct}% punktualnie`
                          : "brak danych"}
                      </div>
                    </div>
                  </div>
                </section>

                {selectedHour !== null && (
                  <button
                    type="button"
                    onClick={() => setSelectedHour(null)}
                    className="ctl-h-9 items-center shrink-0 rounded-lg border border-brand/40 bg-brand-soft px-3 text-2sm font-bold text-brand-ink"
                  >
                    Pierwsza obserwacja {String(selectedHour).padStart(2, "0")}:00 · pokaż wszystkie
                    godziny
                  </button>
                )}

                {/* Rozkład opóźnień */}
                <section
                  className="shrink-0 rounded-xl border border-line bg-surface p-2.5"
                  data-testid="analytics-delay-distribution"
                >
                  <h3 className="text-2sm font-extrabold text-ink">Rozkład opóźnień</h3>
                  <div className="mt-2 flex h-3 w-full overflow-hidden rounded-full bg-raised">
                    {delaySegments(history.distribution).map((seg) => {
                      const pct = (seg.count / history.totalTrips) * 100;
                      if (pct <= 0) return null;
                      return <div key={seg.key} style={{ width: `${pct}%` }} className={seg.bar} />;
                    })}
                  </div>
                  <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-tiny text-ink-soft sm:grid-cols-3">
                    {delaySegments(history.distribution).map((seg) => (
                      <li key={seg.key} className="flex items-baseline justify-between gap-1">
                        <span className="truncate">
                          <b className={seg.dot}>●</b> {seg.label}
                        </span>
                        <span className="metric shrink-0 font-bold text-ink">
                          {Math.round((seg.count / history.totalTrips) * 100)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>

                <details
                  className="shrink-0 rounded-xl border border-line bg-surface p-3 text-tiny text-mute"
                  data-testid="history-data-quality"
                >
                  <summary className="cursor-pointer font-bold text-ink">
                    Dostępność danych
                    <span className="ml-1 font-normal text-mute">
                      (
                      {
                        scopedHours.filter(
                          (sample) => selectedLine === "all" || sample.line === selectedLine,
                        ).length
                      }{" "}
                      obserwacji godzinowych)
                    </span>
                  </summary>
                  <p className="mt-1">
                    Dane obejmują{" "}
                    {
                      new Set(
                        scopedHours
                          .filter(
                            (sample) => selectedLine === "all" || sample.line === selectedLine,
                          )
                          .map((sample) => `${sample.dateId}|${sample.hour}`),
                      ).size
                    }{" "}
                    przedziałów dnia i godziny. Brak pomiaru nie oznacza braku kursów — starsze
                    zapisy mogą zawierać tylko pierwszą i ostatnią obserwację.
                  </p>
                </details>
                {historyCharts}
                {historyHeatmap}
              </>
            )}
            {/* Filtr musi pozostać dostępny także wtedy, gdy wybrany wóz nie ma kursów. */}
            {!historyLoading &&
              (availableHistoryVehicles.length > 0 || selectedHistoryVehicle !== "") && (
                <VehicleHistory
                  vehicles={availableHistoryVehicles}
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
    </div>
  );
}
