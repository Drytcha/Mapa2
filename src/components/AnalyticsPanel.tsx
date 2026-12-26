import { isExcludedHistoryRoute } from "@/lib/core/historyRoutes";
import {
  analyticsStorage,
  readAnalyticsPreferences,
  saveAnalyticsPreferences,
} from "@/lib/analyticsPreferences";
import { delayTone } from "@/lib/delayTone";
import VehicleHistory from "./VehicleHistory";
import PunctualityBreakdown from "./PunctualityBreakdown";
import HistoryCharts from "./HistoryCharts";
import HistoryHeatmap from "./HistoryHeatmap";
import StopHistoryPanel from "./StopHistoryPanel";
import HistoryHourRange from "./HistoryHourRange";
import { StatCard, StatTile, StatTiles } from "./StatsKit";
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
import { subscribeSharedClock } from "@/lib/core/runtimeHub";
import {
  getScheduledLayovers,
  getScheduledVehicleDestinations,
  getVehicleDestinations,
} from "@/lib/engine/gtfsStore";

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
    // Wspólny zegar: pomija ticki w tle i współdzieli jeden timer z innymi panelami.
    const unsubscribe = subscribeSharedClock(60_000, refresh);
    return () => {
      cancelled = true;
      unsubscribe();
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
      void Promise.all([
        getVehicleDestinations(visibleVehicles),
        getScheduledVehicleDestinations(visibleVehicles),
      ])
        .then(([matched, planned]) => {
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
      void getScheduledLayovers(visibleVehicles)
        .then((values) => {
          if (!cancelled && request === generation) setLayovers({ key: destinationKey, values });
        })
        .catch(() => {
          if (!cancelled && request === generation) setLayovers(null);
        });
    };
    refresh();
    // Wspólny zegar: pomija ticki w tle i współdzieli jeden timer z innymi panelami.
    const unsubscribe = subscribeSharedClock(15_000, refresh);
    return () => {
      cancelled = true;
      unsubscribe();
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
  // Liczby i procenty przyspieszonych/opóźnionych pod główną punktualnością;
  // pełne zestawienie progów pokazuje `PunctualityBreakdown` niżej.
  const punctualityKpiSummary = `przyspieszenie powyżej 1 min: ${history.punctuality.earlyOver1Min.toLocaleString("pl-PL")} (${history.earlyPct}%) · opóźnienie powyżej 3 min: ${history.punctuality.lateOver3Min.toLocaleString("pl-PL")} (${history.latePct}%) · ${history.measuredTrips.toLocaleString("pl-PL")}/${history.totalTrips.toLocaleString("pl-PL")} zapisów GPS z pomiarem`;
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
      {/*
        Przełącznik Na żywo / Historia — zakładki z podkreśleniem, nie pigułki
        w ramce: pasek jest szerszy, a aktywna pozycja ma firmową linię pod
        spodem, więc na telefonie od razu widać, która część jest otwarta.
      */}
      <div className="shrink-0 border-b border-line bg-canvas" data-testid="analytics-tabs">
        <div role="group" aria-label="Tryb analityki" className="flex">
          <button
            type="button"
            aria-pressed={tab === "live"}
            onClick={() => setTab("live")}
            className={cn(
              "relative flex ctl-h-11 flex-1 items-center justify-center gap-1.5 px-2 text-2sm font-extrabold leading-tight transition-colors",
              tab === "live" ? "text-brand-ink" : "text-mute hover:text-ink",
            )}
          >
            <Radio className="h-3.5 w-3.5 shrink-0" />
            Na żywo ({live.totalVehicles})
            {tab === "live" && (
              <span
                aria-hidden="true"
                className="absolute inset-x-3 -bottom-px h-[3px] rounded-full bg-brand"
              />
            )}
          </button>
          <button
            type="button"
            aria-pressed={tab === "history"}
            onClick={() => setTab("history")}
            className={cn(
              "relative flex ctl-h-11 flex-1 items-center justify-center gap-1.5 px-2 text-2sm font-extrabold leading-tight transition-colors",
              tab === "history" ? "text-brand-ink" : "text-mute hover:text-ink",
            )}
          >
            <History className="h-3.5 w-3.5 shrink-0" />
            Historia (do {MAX_HISTORY_DAYS} dni)
            {tab === "history" && (
              <span
                aria-hidden="true"
                className="absolute inset-x-3 -bottom-px h-[3px] rounded-full bg-brand"
              />
            )}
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
            {/*
              KPI na żywo — dwa „skrajne” kafelki i cztery percentyle w siatce.
              Wcześniej wszystko było wciśnięte w jedną ramkę z `dl`, przez co
              liczby miały różne rozmiary w zależności od szerokości ekranu.
            */}
            <StatCard
              title="Opóźnienia na żywo"
              subtitle={`${live.measuredVehicles} z ${live.totalVehicles} pojazdów z pomiarem${
                live.rows.some((row) => !row.delayKnown && row.scheduleHint)
                  ? `, ${live.rows.filter((row) => !row.delayKnown && row.scheduleHint).length} z rozkładu`
                  : ""
              }`}
            >
              <div className="grid grid-cols-2 gap-2">
                <StatTile
                  label="Największe"
                  value={
                    live.highestDelay
                      ? live.highestDelay.delayMin > 0
                        ? `+${live.highestDelay.delayMin} min`
                        : `${live.highestDelay.delayMin} min`
                      : "—"
                  }
                  caption={
                    live.highestDelay
                      ? `linia ${live.highestDelay.line} · #${live.highestDelay.vehicleId}`
                      : "brak danych GPS"
                  }
                  tone={live.highestDelay ? delayTone(live.highestDelay.delayMin) : "text-mute"}
                />
                <StatTile
                  label="Najbardziej przed czasem"
                  value={
                    live.lowestDelay
                      ? live.lowestDelay.delayMin < 0
                        ? `${Math.abs(live.lowestDelay.delayMin)} min przed`
                        : `${live.lowestDelay.delayMin} min`
                      : "—"
                  }
                  caption={
                    live.lowestDelay
                      ? `linia ${live.lowestDelay.line} · #${live.lowestDelay.vehicleId}`
                      : "brak danych GPS"
                  }
                  tone={live.lowestDelay ? delayTone(live.lowestDelay.delayMin) : "text-mute"}
                />
              </div>
              <StatTiles className="mt-2">
                {(
                  [
                    ["Średnia", live.averageDelayMin],
                    ["Mediana", live.medianDelayMin],
                    ["75%", live.p75DelayMin],
                    ["90%", live.p90DelayMin],
                  ] as const
                ).map(([label, value]) => (
                  <StatTile
                    key={label}
                    label={label}
                    value={live.measuredVehicles ? `${value} min` : "—"}
                    tone={live.measuredVehicles ? delayTone(value) : "text-mute"}
                    caption={live.measuredVehicles ? undefined : "brak pomiaru"}
                  />
                ))}
              </StatTiles>
            </StatCard>

            {/* Tabela pojazdów */}
            <div className="shrink-0 overflow-hidden rounded-2xl border border-line/70 bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-3.5 py-2.5">
                <div className="min-w-0">
                  <h3 className="text-lg2 font-extrabold leading-tight text-ink">
                    Pojazdy na trasie
                  </h3>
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
              className="shrink-0 rounded-2xl border border-line/70 bg-surface px-3.5 py-3"
              data-testid="analytics-history-filters"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-lg2 font-extrabold leading-tight tracking-[-0.01em] text-ink">
                    Zakres i filtry
                  </h2>
                  <p
                    className="mt-0.5 text-2sm leading-snug text-mute"
                    data-testid="analytics-range-summary"
                  >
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
                    className="inline-flex ctl-h-8 items-center gap-1 rounded-full border border-line/70 px-2.5 py-1 text-tiny font-bold text-mute hover:text-danger"
                  >
                    <Trash2 className="h-3 w-3" />
                    Wyczyść
                  </button>
                )}
              </div>
              {/* Najczęściej używane: zakres dni i linia — od razu widoczne */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1">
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
                      "ctl-h-8 items-center rounded-full px-3 py-1 text-2sm font-extrabold leading-tight transition-colors",
                      daysRange === d
                        ? "bg-brand text-on-brand shadow-sm"
                        : "bg-raised text-ink-soft ring-1 ring-line/60 ring-inset hover:bg-soft hover:text-ink",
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
                    "ctl-h-8 items-center rounded-full px-3 py-1 text-2sm font-extrabold leading-tight transition-colors",
                    daysRange === null
                      ? "bg-brand text-on-brand shadow-sm"
                      : "bg-raised text-ink-soft ring-1 ring-line/60 ring-inset hover:bg-soft hover:text-ink",
                  )}
                >
                  Własny zakres
                </button>
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <label htmlFor="analytics-line-filter" className="text-2sm font-bold text-mute">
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
                  className="ctl-h-9 min-w-0 flex-1 rounded-xl border border-line/70 bg-raised px-3 py-1 text-2sm font-bold text-ink outline-none focus:border-brand"
                >
                  <option value="all">Wszystkie linie</option>
                  {availableLines.map((line) => (
                    <option key={line} value={line}>
                      Linia {line}
                    </option>
                  ))}
                </select>
              </div>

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
              </details>
              {!rangeValid && (
                <p role="alert" className="text-tiny font-bold text-danger">
                  Nieprawidłowy zakres dat lub godzin.
                </p>
              )}
              {selectedLine !== "all" && onOpenHistory && (
                <button
                  type="button"
                  onClick={() => onOpenHistory(selectedLine)}
                  className="mt-2.5 ctl-h-9 w-full items-center justify-center rounded-xl border border-brand/35 bg-brand-soft/60 px-3 text-2sm font-extrabold text-brand-ink hover:bg-brand-soft"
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
                  className="rounded-2xl border border-amber-500/70 bg-surface p-3 text-tiny text-ink"
                >
                  Błąd historii · dane niepełne.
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
              <div className="rounded-2xl border border-line/70 bg-surface p-6 text-center text-2sm text-mute">
                Ładowanie historii…
              </div>
            ) : history.totalTrips === 0 ? (
              <>
                <div
                  className="rounded-2xl border border-line/70 bg-surface p-5 text-center"
                  data-testid="analytics-history-empty"
                  data-hourly-observations={historyHeatmapSamples.length}
                >
                  <BarChart3 className="mx-auto h-7 w-7 text-mute/60" />
                  <p className="mt-2 text-2sm font-bold text-ink">Brak danych.</p>
                  <p className="mt-1 text-mini text-mute">Zapis GPS: {MAX_HISTORY_DAYS} dni.</p>
                  <p className="mt-1 text-mini text-mute" data-testid="history-empty-hourly-count">
                    Obserwacje godzinowe: {historyHeatmapSamples.length}
                  </p>
                </div>
                {historyCharts}
                {historyHeatmap}
              </>
            ) : (
              <>
                {/*
                  Punktualność — karta-bohater: duży procent, jedno zdanie
                  podsumowania i dwa „najgorsze” przypadki w ciemniejszej
                  wnęce; mierniki schodzą do siatki kafelków pod kartą.
                */}
                <section
                  className="shrink-0 overflow-hidden rounded-2xl border border-brand/30 bg-linear-to-br from-brand-soft via-brand-soft/35 to-surface p-3.5"
                  data-testid="analytics-history-kpi"
                >
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="metric text-4xl2 font-extrabold leading-none text-brand-ink">
                      {history.onTimePct}%
                    </span>
                    <span className="text-lg2 font-bold text-ink">punktualnie</span>
                  </div>
                  <p className="mt-1.5 text-mini leading-relaxed text-ink-soft">
                    {punctualityKpiSummary}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-canvas/60 p-2.5 ring-1 ring-brand/20 ring-inset dark:bg-black/25">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-tiny font-bold text-mute">
                        <Clock className="h-3 w-3 shrink-0" />
                        Najgorsza godzina
                      </div>
                      <div className="metric mt-0.5 text-xl2 font-extrabold text-ink">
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
                      <div className="text-tiny font-bold text-mute">Najgorszy dzień</div>
                      <div className="mt-0.5 text-xl2 font-extrabold leading-tight text-ink">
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

                {/* Mierniki opóźnień — kafelki w dwóch kolumnach, jak w karcie punktualności */}
                <StatTiles>
                  <StatTile
                    label="Średnie opóźnienie"
                    value={`${history.averageDelayMin} min`}
                    tone={delayTone(history.averageDelayMin)}
                    caption="Średnia z zapisanych pomiarów"
                  />
                  <StatTile
                    label="Mediana"
                    value={`${history.medianDelayMin} min`}
                    tone={delayTone(history.medianDelayMin)}
                    caption="Połowa kursów nie przekracza"
                  />
                  <StatTile
                    label="90% w granicach"
                    value={`${history.p90DelayMin} min`}
                    tone={delayTone(history.p90DelayMin)}
                    caption="Dziewięć na dziesięć kursów"
                  />
                  <StatTile
                    label="Zmiana w obserwacji"
                    value={`${history.avgDelayGainMin > 0 ? "+" : ""}${history.avgDelayGainMin} min`}
                    tone={delayTone(history.avgDelayGainMin)}
                    caption="Opóźnienie na ostatnim przystanku minus na pierwszym"
                  />
                  <StatTile
                    label="Kursy"
                    value={history.totalTrips.toLocaleString("pl-PL")}
                    caption={`${history.measuredTrips.toLocaleString("pl-PL")} z pomiarem`}
                  />
                  <StatTile
                    label="Punktualnie"
                    value={`${history.onTimePct}%`}
                    tone="text-brand-ink"
                    caption={`${history.punctuality.onTime.toLocaleString("pl-PL")} z ${history.measuredTrips.toLocaleString("pl-PL")} pomiarów`}
                  />
                </StatTiles>

                {selectedHour !== null && (
                  <button
                    type="button"
                    onClick={() => setSelectedHour(null)}
                    className="ctl-h-9 shrink-0 items-center rounded-full border border-brand/40 bg-brand-soft px-3 text-2sm font-bold text-brand-ink"
                  >
                    Pierwsza obserwacja {String(selectedHour).padStart(2, "0")}:00 · pokaż wszystkie
                    godziny
                  </button>
                )}

                {/* Punktualność kursów: liczby i procenty powyżej progów 1/3/5/10/15/20 min */}
                <PunctualityBreakdown punctuality={history.punctuality} />

                <details
                  className="shrink-0 rounded-2xl border border-line/70 bg-surface px-3.5 py-3 text-tiny text-mute"
                  data-testid="history-data-quality"
                >
                  <summary className="ctl-h-7 cursor-pointer text-2sm font-extrabold text-ink">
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
                  <p className="mt-1">Dane GPS mogą być niepełne.</p>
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
