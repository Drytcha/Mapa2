import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DateTime } from "luxon";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  Gauge,
  Loader2,
  Map as MapIcon,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { formatKilometresExact, formatServiceHours } from "@/lib/brigadeMetrics";
import { onRuntimeEvent } from "@/lib/core/runtimeHub";
import { formatDutyCode } from "@/lib/core/text";
import { calculateDutyWindowMileage, type DutyWindowMileageResult } from "@/lib/dutyWindowMileage";
import {
  BRIGADE_ZONE,
  describeServiceIds,
  formatBrigadeClock,
  formatBrigadeDate,
  getActiveDates,
  loadBrigadeTrips,
  loadBrigades,
  shiftDateId,
  type BrigadeItem,
  type BrigadeTripView,
  type BrigadesResult,
} from "@/lib/engine/brigades";
import {
  getGtfsLines,
  getTripsProgressProfiles,
  type GtfsLineItem,
  type TripProgressProfile,
} from "@/lib/engine/gtfsStore";
import { getLineCatalogue, type LineEntry } from "@/lib/engine/lineRoutes";
import { buildLineRouteMileageReport } from "@/lib/engine/lineRouteMileageDiff";
import { listLineRouteOverrides, type LineRouteOverride } from "@/lib/engine/lineRouteOverrides";
import { OPERATOR_STYLES } from "@/lib/transit";
import { cn } from "@/utils/cn";
import LineRouteMileageDiffSection from "./LineRouteMileageDiffSection";

export interface DutyMileageCalculatorProps {
  /** Lista linii z nadrzędnego komponentu (opcjonalnie — jeśli brak, komponent sam pobierze z GTFS). */
  routes?: GtfsLineItem[];
  /** Jeśli w nadrzędnym panelu (np. Kursówki) jest już wybrana data, używamy jej i synchronizujemy. */
  controlledDateId?: string;
  onDateChange?: (dateId: string) => void;
  /** Gotowa lista brygad z nadrzędnego panelu (unika dublowania zapytania w Kursówkach). */
  preloadedBrigades?: BrigadeItem[];
  /** Zewnętrznie wybrana brygada (np. kliknięta na liście w Kursówkach). */
  selectedBrigade?: BrigadeItem | null;
  onSelectBrigade?: (item: BrigadeItem) => void;
  /** Kliknięcie „Pokaż na mapie” przy konkretnym kursie. */
  onPreviewCourse?: (tripId: string, dateId: string) => Promise<boolean>;
  /** Zwijana karta (np. w panelu Planisty lub w Kursówkach). */
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  /** Nagłówek sekcji. */
  title?: string;
  /** Tryb wąskiej kolumny (sidebar). */
  compact?: boolean;
}

const formatKmExact2 = (meters: number): string => {
  const km = Math.max(0, meters) / 1000;
  return `${km.toLocaleString("pl-PL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} km`;
};

const formatDiffKm2 = (diffMeters: number): string => {
  const sign = diffMeters > 0 ? "+" : diffMeters < 0 ? "−" : "";
  return `${sign}${(Math.abs(diffMeters) / 1000).toLocaleString("pl-PL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} km`;
};

const formatDiffPct = (diffMeters: number, beforeMeters: number): string | null => {
  if (!Number.isFinite(beforeMeters) || beforeMeters <= 0) return null;
  const value = (diffMeters / beforeMeters) * 100;
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toLocaleString("pl-PL", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
};

const clockFromMs = (ms: number): string => {
  return DateTime.fromMillis(ms, { zone: BRIGADE_ZONE }).toFormat("HH:mm");
};

export default function DutyMileageCalculator({
  routes: propRoutes,
  controlledDateId,
  onDateChange,
  preloadedBrigades,
  selectedBrigade,
  onSelectBrigade,
  onPreviewCourse,
  collapsible = false,
  defaultCollapsed = false,
  title = "Kalkulator kilometrów kursówki (od – do)",
  compact = true,
}: DutyMileageCalculatorProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [internalDateId, setInternalDateId] = useState(
    () => getActiveDates()[1]?.id ?? DateTime.now().setZone(BRIGADE_ZONE).toFormat("yyyyLLdd"),
  );
  const dateId = controlledDateId ?? internalDateId;
  const setDateId = (next: string) => {
    setInternalDateId(next);
    onDateChange?.(next);
  };

  const [routes, setRoutes] = useState<GtfsLineItem[]>(propRoutes ?? []);
  const [brigadesResult, setBrigadesResult] = useState<BrigadesResult | null>(null);
  const [loadingBrigades, setLoadingBrigades] = useState(false);
  const [loadError, setLoadError] = useState("");

  const [dutyQuery, setDutyQuery] = useState("");
  const [internalBlockId, setInternalBlockId] = useState<string>("");
  const [fromClock, setFromClock] = useState("06:00");
  const [toClock, setToClock] = useState("14:00");
  const [trips, setTrips] = useState<BrigadeTripView[]>([]);
  const [profiles, setProfiles] = useState<Map<string, TripProgressProfile>>(new Map());
  const [originalProfiles, setOriginalProfiles] = useState<Map<string, TripProgressProfile>>(
    new Map(),
  );
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [previewBusyId, setPreviewBusyId] = useState<string | null>(null);
  const autoInitializedBlockRef = useRef<string>("");
  const [routeDiffOpen, setRouteDiffOpen] = useState(false);
  const [routeCatalogue, setRouteCatalogue] = useState<LineEntry[]>([]);
  const [allOverrides, setAllOverrides] = useState<LineRouteOverride[]>(() =>
    listLineRouteOverrides(),
  );
  const [loadingRouteCatalogue, setLoadingRouteCatalogue] = useState(false);
  const routeCatalogueLoadedRef = useRef(false);

  const loadRouteCatalogue = useCallback(async () => {
    setLoadingRouteCatalogue(true);
    try {
      const data = await getLineCatalogue();
      setRouteCatalogue(data);
      setAllOverrides(listLineRouteOverrides());
      routeCatalogueLoadedRef.current = true;
    } finally {
      setLoadingRouteCatalogue(false);
    }
  }, []);

  useEffect(() => {
    if (!routeDiffOpen && !routeCatalogueLoadedRef.current) return;
    if (!routeCatalogueLoadedRef.current) {
      void loadRouteCatalogue();
    }
    const unsubGtfs = onRuntimeEvent("gtfs:updated", () => {
      void loadRouteCatalogue();
    });
    const unsubOverrides = onRuntimeEvent("routes:overrides-updated", () => {
      setAllOverrides(listLineRouteOverrides());
      void loadRouteCatalogue();
    });
    return () => {
      unsubGtfs();
      unsubOverrides();
    };
  }, [routeDiffOpen, loadRouteCatalogue]);

  const mileageReport = useMemo(
    () => buildLineRouteMileageReport(routeCatalogue, allOverrides),
    [routeCatalogue, allOverrides],
  );

  const dates = useMemo(() => getActiveDates(), []);

  useEffect(() => {
    if (propRoutes && propRoutes.length > 0) {
      setRoutes(propRoutes);
      return;
    }
    if (preloadedBrigades) return;
    let cancelled = false;
    void getGtfsLines()
      .then((res) => {
        if (!cancelled) setRoutes(res.routes);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [propRoutes, preloadedBrigades]);

  useEffect(() => {
    if (preloadedBrigades || collapsed) return;
    let cancelled = false;
    setLoadingBrigades(true);
    setLoadError("");
    void loadBrigades(routes, "all", dateId)
      .then((res) => {
        if (cancelled) return;
        setBrigadesResult(res);
        if (res.error) setLoadError(res.error);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Nie udało się wczytać listy kursówek.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingBrigades(false);
      });
    return () => {
      cancelled = true;
    };
  }, [preloadedBrigades, routes, dateId, collapsed]);

  const allDuties = useMemo(() => {
    const source = preloadedBrigades ?? brigadesResult?.items ?? [];
    return source.filter((item) => !item.unassigned);
  }, [preloadedBrigades, brigadesResult]);

  const filteredDuties = useMemo(() => {
    const q = dutyQuery.trim().toLowerCase();
    if (!q) return allDuties;
    return allDuties.filter((item) => {
      const slash = formatDutyCode(item.number, "/").toLowerCase();
      const dash = item.number.toLowerCase();
      const op = item.operatorLabel.toLowerCase();
      const lines = item.lineIds.join(" ").toLowerCase();
      return slash.includes(q) || dash.includes(q) || op.includes(q) || lines.includes(q);
    });
  }, [allDuties, dutyQuery]);

  const activeDuty = useMemo(() => {
    if (selectedBrigade && !selectedBrigade.unassigned) {
      return selectedBrigade;
    }
    if (internalBlockId) {
      const found = allDuties.find((item) => item.blockId === internalBlockId);
      if (found) return found;
    }
    return filteredDuties[0] ?? allDuties[0] ?? null;
  }, [selectedBrigade, internalBlockId, allDuties, filteredDuties]);

  useEffect(() => {
    if (collapsed || !activeDuty) {
      setTrips([]);
      setProfiles(new Map());
      return;
    }
    let cancelled = false;
    setTrips([]);
    setProfiles(new Map());
    setOriginalProfiles(new Map());
    setLoadingProfiles(true);
    void (async () => {
      try {
        const loadedTrips = await loadBrigadeTrips(activeDuty);
        if (cancelled) return;
        setTrips(loadedTrips);

        // Przy wyborze nowej kursówki ustawiamy domyślnie jej realny przedział służby (od startu do końca),
        // żeby od razu pokazać wynik i ułatwić zawężenie godzin.
        if (loadedTrips.length > 0 && autoInitializedBlockRef.current !== activeDuty.blockId) {
          autoInitializedBlockRef.current = activeDuty.blockId;
          const ordered = [...loadedTrips].sort((a, b) => a.startMs - b.startMs);
          const firstStart = ordered[0].startMs;
          const lastEnd = ordered.reduce((m, t) => Math.max(m, t.endMs), ordered[0].endMs);
          setFromClock(clockFromMs(firstStart));
          setToClock(clockFromMs(lastEnd));
        }

        const ids = loadedTrips.map((t) => t.id);
        const [active, original] = await Promise.all([
          getTripsProgressProfiles(ids, dateId),
          getTripsProgressProfiles(ids, dateId, "original"),
        ]);
        if (!cancelled) {
          setProfiles(active);
          setOriginalProfiles(original);
        }
      } catch {
        if (!cancelled) setLoadError("Nie udało się wczytać pełnych danych o geometrii kursów.");
      } finally {
        if (!cancelled) setLoadingProfiles(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeDuty, dateId, collapsed]);

  type Allocation = { sequence?: number; skip?: boolean };
  const [allocations, setAllocations] = useState<Record<string, Allocation>>({});
  const allocationKey = (id: string) => `${dateId}:${activeDuty?.blockId}:${id}`;
  const allocation = (id: string) => allocations[allocationKey(id)] ?? {};
  const updateAllocation = (id: string, patch: Allocation) => {
    const key = allocationKey(id);
    setAllocations((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  };
  const excluded = useMemo(
    () =>
      new Set(
        trips
          .filter((t) => allocations[`${dateId}:${activeDuty?.blockId}:${t.id}`]?.skip)
          .map((t) => t.id),
      ),
    [trips, allocations, dateId, activeDuty],
  );
  const cutoffs = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of trips) {
      const seq = allocations[`${dateId}:${activeDuty?.blockId}:${t.id}`]?.sequence;
      if (seq != null && !excluded.has(t.id)) map.set(t.id, seq);
    }
    return map;
  }, [allocations, trips, activeDuty, dateId, excluded]);
  const result: DutyWindowMileageResult | null = useMemo(() => {
    if (!activeDuty || !trips.length) return null;
    return calculateDutyWindowMileage({
      dateId,
      fromClock,
      toClock,
      trips,
      profiles,
      excluded,
      cutoffs,
    });
  }, [activeDuty, dateId, fromClock, toClock, trips, profiles, excluded, cutoffs]);

  const originalResult = useMemo(() => {
    if (!result?.trips.length || !result.trips.every((t) => originalProfiles.has(t.tripId)))
      return null;
    return calculateDutyWindowMileage({
      dateId,
      fromClock,
      toClock,
      trips,
      profiles: originalProfiles,
      excluded,
      cutoffs,
    });
  }, [result, originalProfiles, dateId, fromClock, toClock, trips, excluded, cutoffs]);
  const setFullDutySpan = () => {
    if (!trips.length) return;
    const ordered = [...trips].sort((a, b) => a.startMs - b.startMs);
    const firstStart = ordered[0].startMs;
    const lastEnd = ordered.reduce((m, t) => Math.max(m, t.endMs), ordered[0].endMs);
    setFromClock(clockFromMs(firstStart));
    setToClock(clockFromMs(lastEnd));
  };

  const setUntilNow = () => {
    if (!trips.length) return;
    const ordered = [...trips].sort((a, b) => a.startMs - b.startMs);
    setFromClock(clockFromMs(ordered[0].startMs));
    setToClock(DateTime.now().setZone(BRIGADE_ZONE).toFormat("HH:mm"));
  };

  const handleExportCsv = () => {
    if (!activeDuty || !result) return;
    const dutyCode = formatDutyCode(activeDuty.number, "/");
    const header = [
      "Data",
      "Kursowka",
      "Przewoznik",
      "Przedzial od",
      "Przedzial do",
      "Linia",
      "Kurs rozkladowy",
      "Wycinek w przedziale",
      "Od przystanku / miejsca",
      "Do przystanku / miejsca",
      "Udzial kursu [%]",
      "Przejechane [km]",
      "Pelny kurs [km]",
      "Rodzaj",
      "Geometria GTFS [km]",
    ];
    const rows = result.trips.map((slice, index) => [
      dateId,
      dutyCode,
      activeDuty.operatorLabel,
      fromClock,
      toClock,
      slice.lineId,
      `${formatBrigadeClock(slice.tripStartMs)}-${formatBrigadeClock(slice.tripEndMs)}`,
      `${formatBrigadeClock(slice.overlapStartMs)}-${formatBrigadeClock(slice.overlapEndMs)}`,
      slice.fromStopName,
      slice.toStopName,
      Math.round(slice.fraction * 100),
      (slice.drivenMeters / 1000).toFixed(2).replace(".", ","),
      (slice.fullMeters / 1000).toFixed(2).replace(".", ","),
      slice.isTechnical ? "Techniczny" : slice.isPartial ? "Czesciowy" : "Pelny",
      originalResult
        ? (originalResult.trips[index].drivenMeters / 1000).toFixed(2).replace(".", ",")
        : "",
    ]);
    rows.push([
      dateId,
      dutyCode,
      activeDuty.operatorLabel,
      fromClock,
      toClock,
      "SUMA",
      "",
      "",
      "",
      "",
      100,
      (result.totalMeters / 1000).toFixed(2).replace(".", ","),
      (activeDuty.metrics.totalMeters / 1000).toFixed(2).replace(".", ","),
      `Liniowe: ${(result.revenueMeters / 1000).toFixed(2).replace(".", ",")} km`,
      originalResult ? (originalResult.totalMeters / 1000).toFixed(2).replace(".", ",") : "",
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";"))
      .join("\r\n");
    const blob = new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `kilometry-${dutyCode.replace("/", "-")}-${dateId}-${fromClock.replace(":", "")}-${toClock.replace(":", "")}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      data-testid="duty-mileage-calculator"
      aria-label={title}
      className="shrink-0 overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_1px_2px_rgba(16,40,27,0.04)]"
    >
      {/* Nagłówek */}
      <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
        {collapsible ? (
          <button
            type="button"
            data-testid="duty-mileage-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-ink">
              <Gauge className="h-3.5 w-3.5" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="break-words text-body font-extrabold leading-snug text-ink">
                {title}
              </h2>
            </div>
            {collapsed && activeDuty && result && (
              <span className="metric shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-2sm font-extrabold text-brand-ink">
                {formatDutyCode(activeDuty.number, "/")} · {formatKmExact2(result.totalMeters)}
              </span>
            )}
            {collapsed ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-mute" />
            ) : (
              <ChevronUp className="h-4 w-4 shrink-0 text-mute" />
            )}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-brand text-on-brand">
              <Gauge className="h-3.5 w-3.5" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="break-words text-body font-extrabold leading-snug text-ink">
                {title}
              </h2>
              <p className="text-2sm text-mute">
                Wybierz kursówkę oraz godziny od–do, aby policzyć przejechany dystans
              </p>
            </div>
          </div>
        )}
      </div>

      {!collapsed && (
        <div className="space-y-3 p-3.5">
          {/* 1. Dzień rozkładu (gdy nie jest sterowany z zewnątrz) */}
          {!controlledDateId && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-2sm font-extrabold uppercase tracking-[0.1em] text-mute">
                  Dzień rozkładu
                </span>
                {brigadesResult?.serviceIds && brigadesResult.serviceIds.length > 0 && (
                  <span className="text-2sm font-semibold text-brand-ink">
                    {describeServiceIds(brigadesResult.serviceIds)}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex ctl-h-8 items-center rounded-[10px] border border-line bg-raised p-0.5">
                  <button
                    type="button"
                    onClick={() => setDateId(shiftDateId(dateId, -1))}
                    aria-label="Poprzedni dzień"
                    className="grid ctl-h-7 min-w-6 place-items-center rounded-md text-mute hover:bg-surface hover:text-ink"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  {dates.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDateId(d.id)}
                      aria-pressed={d.id === dateId}
                      className={cn(
                        "ctl-h-7 items-center rounded-md px-2 py-1 text-2sm font-bold leading-tight transition-colors",
                        d.id === dateId
                          ? "bg-brand text-on-brand shadow-xs"
                          : "text-mute hover:bg-surface hover:text-ink",
                      )}
                    >
                      {d.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setDateId(shiftDateId(dateId, 1))}
                    aria-label="Następny dzień"
                    className="grid ctl-h-7 min-w-6 place-items-center rounded-md text-mute hover:bg-surface hover:text-ink"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <label className="flex ctl-h-8 flex-1 items-center gap-1.5 rounded-[10px] border border-line bg-raised px-2.5">
                  <CalendarDays className="h-3.5 w-3.5 shrink-0 text-mute" />
                  <input
                    type="date"
                    aria-label="Wybierz datę rozkładu dla kalkulatora km"
                    value={DateTime.fromFormat(dateId, "yyyyLLdd")
                      .setZone(BRIGADE_ZONE)
                      .toFormat("yyyy-MM-dd")}
                    onChange={(e) => {
                      const parsed = DateTime.fromISO(e.target.value, {
                        zone: BRIGADE_ZONE,
                      });
                      if (parsed.isValid) setDateId(parsed.toFormat("yyyyLLdd"));
                    }}
                    className="min-w-0 flex-1 bg-transparent text-sm2 font-bold text-ink outline-none"
                  />
                </label>
              </div>
            </div>
          )}

          {/* 2. Wybór kursówki */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="duty-mileage-select"
                className="text-2sm font-extrabold uppercase tracking-[0.1em] text-mute"
              >
                1. Wybierz kursówkę
              </label>
              <span className="text-2sm font-semibold text-mute">
                {loadingBrigades ? "Wczytywanie…" : `${filteredDuties.length} kursówek`}
              </span>
            </div>

            {!selectedBrigade && (
              <div className="flex ctl-h-8 items-center gap-1.5 rounded-[10px] border border-line bg-raised/70 px-2.5 focus-within:border-brand/60">
                <Search className="h-3.5 w-3.5 shrink-0 text-mute" />
                <input
                  data-search-field
                  value={dutyQuery}
                  onChange={(e) => setDutyQuery(e.target.value)}
                  placeholder="Szukaj kursówki (np. 2/01, A/03, MZUK, ŚKA)…"
                  aria-label="Filtruj listę kursówek"
                  className="min-w-0 flex-1 bg-transparent text-sm2 font-semibold text-ink outline-none placeholder:font-normal placeholder:text-mute"
                />
                {dutyQuery && (
                  <button
                    type="button"
                    onClick={() => setDutyQuery("")}
                    aria-label="Wyczyść filtr kursówek"
                    className="text-mute hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            <select
              id="duty-mileage-select"
              data-testid="duty-mileage-select"
              value={activeDuty?.blockId ?? ""}
              disabled={loadingBrigades || filteredDuties.length === 0}
              onChange={(e) => {
                const picked = allDuties.find((d) => d.blockId === e.target.value);
                setInternalBlockId(e.target.value);
                if (picked && onSelectBrigade) onSelectBrigade(picked);
              }}
              className="ctl-h-9 w-full rounded-[10px] border border-line bg-raised px-2.5 py-1.5 text-body font-bold text-ink outline-none focus:border-brand/60 focus:bg-surface disabled:opacity-50"
            >
              {filteredDuties.length === 0 ? (
                <option value="">
                  {loadingBrigades
                    ? "Wczytywanie kursówek z rozkładu GTFS…"
                    : "Brak pasujących kursówek"}
                </option>
              ) : (
                filteredDuties.map((item) => {
                  const code = formatDutyCode(item.number, "/");
                  const spans = item.workSpans.join(", ");
                  return (
                    <option key={item.blockId} value={item.blockId}>
                      Brygada {code} ({item.operatorLabel}) · {spans} ·{" "}
                      {formatKilometresExact(item.metrics.revenueMeters)}
                    </option>
                  );
                })
              )}
            </select>

            {activeDuty && (
              <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg bg-soft/65 px-2.5 py-1.5 text-2sm">
                <span className="flex items-center gap-1.5 font-semibold text-ink-soft">
                  <span
                    className="rounded px-1.5 py-0.5 text-tiny font-extrabold"
                    style={{
                      backgroundColor: OPERATOR_STYLES[activeDuty.operatorKey].bg,
                      color: OPERATOR_STYLES[activeDuty.operatorKey].fg,
                    }}
                  >
                    {activeDuty.operatorLabel}
                  </span>
                  <span>
                    Służba:{" "}
                    <strong className="metric text-ink">{activeDuty.workSpans.join(", ")}</strong>
                  </span>
                </span>
                <span className="metric font-bold text-brand-ink">
                  Cały dzień: {formatKilometresExact(activeDuty.metrics.totalMeters)}
                </span>
              </div>
            )}
          </div>

          {/* 3. Godzina OD i DO */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-2sm font-extrabold uppercase tracking-[0.1em] text-mute">
                2. Przedział czasu (od której – do której)
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="duty-mileage-preset-full"
                  onClick={setFullDutySpan}
                  disabled={!trips.length}
                  className="rounded-md border border-line bg-raised px-2 py-0.5 text-2sm font-bold text-ink-soft transition-colors hover:border-brand/50 hover:text-brand-ink disabled:opacity-40"
                >
                  Cała służba
                </button>
                <button
                  type="button"
                  data-testid="duty-mileage-preset-now"
                  onClick={setUntilNow}
                  disabled={!trips.length}
                  className="rounded-md border border-line bg-raised px-2 py-0.5 text-2sm font-bold text-ink-soft transition-colors hover:border-brand/50 hover:text-brand-ink disabled:opacity-40"
                >
                  Od startu do teraz
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="flex items-center gap-1 text-2sm font-bold text-ink-soft">
                  <Clock className="h-3 w-3 text-brand-ink" /> Od godziny
                </span>
                <input
                  type="time"
                  step={60}
                  data-testid="duty-mileage-from"
                  aria-label="Godzina początkowa (od której)"
                  value={
                    fromClock.length === 5 && Number(fromClock.slice(0, 2)) < 24
                      ? fromClock
                      : "04:00"
                  }
                  onChange={(e) => setFromClock(e.target.value)}
                  className="metric mt-1 ctl-h-9 w-full rounded-[10px] border border-line bg-raised px-2.5 text-md font-extrabold text-ink outline-none focus:border-brand/60 focus:bg-surface"
                />
              </label>

              <label className="block">
                <span className="flex items-center gap-1 text-2sm font-bold text-ink-soft">
                  <Clock className="h-3 w-3 text-brand-ink" /> Do godziny
                </span>
                <input
                  type="time"
                  step={60}
                  data-testid="duty-mileage-to"
                  aria-label="Godzina końcowa (do której)"
                  value={
                    toClock.length === 5 && Number(toClock.slice(0, 2)) < 24 ? toClock : "23:59"
                  }
                  onChange={(e) => setToClock(e.target.value)}
                  className="metric mt-1 ctl-h-9 w-full rounded-[10px] border border-line bg-raised px-2.5 text-md font-extrabold text-ink outline-none focus:border-brand/60 focus:bg-surface"
                />
              </label>
            </div>
          </div>

          {loadError && (
            <p
              role="alert"
              className="rounded-xl bg-warning-soft px-3 py-2 text-2sm font-semibold text-warning"
            >
              {loadError}
            </p>
          )}

          {/* 4. Wynik wyliczenia kilometrów */}
          {loadingProfiles && !result ? (
            <div className="flex items-center gap-2 rounded-xl bg-soft/60 px-3 py-4 text-sm2 text-mute">
              <Loader2 className="h-4 w-4 animate-spin text-brand-ink" />
              Przeliczanie geometrii i przystanków kursówki…
            </div>
          ) : result && activeDuty ? (
            <div
              data-testid="duty-mileage-result"
              className="space-y-2.5 rounded-xl border border-brand/30 bg-brand-soft/45 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="flex items-center gap-1 text-2sm font-extrabold uppercase tracking-[0.12em] text-brand-ink">
                    <Sparkles className="h-3 w-3 shrink-0" />
                    Dystans obliczony ({fromClock} → {toClock}
                    {result.crossesMidnight ? " +1d" : ""})
                  </span>
                  <div
                    data-testid="duty-mileage-total-km"
                    className="metric mt-0.5 text-3xl2 font-extrabold leading-none tracking-[-0.03em] text-ink"
                  >
                    {formatKmExact2(result.totalMeters)}
                  </div>
                  <p className="mt-1 text-2sm font-semibold text-ink-soft">
                    Brygada{" "}
                    <strong className="metric text-brand-ink">
                      {formatDutyCode(activeDuty.number, "/")}
                    </strong>{" "}
                    · {formatBrigadeDate(dateId)}
                  </p>
                </div>

                {result.trips.length > 0 && (
                  <button
                    type="button"
                    data-testid="duty-mileage-export-csv"
                    onClick={handleExportCsv}
                    title="Pobierz szczegółowe wyliczenie kursów w przedziale czasu do CSV"
                    className="flex ctl-h-8 shrink-0 items-center gap-1 rounded-[10px] border border-line bg-surface px-2.5 py-1 text-2sm font-extrabold text-ink-soft transition-colors hover:border-brand/50 hover:text-brand-ink"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                )}
              </div>

              <div
                className={cn(
                  "grid gap-1.5 border-t border-brand/20 pt-2",
                  compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4",
                )}
              >
                <div className="rounded-lg bg-surface/85 px-2.5 py-1.5">
                  <span className="block text-tiny font-extrabold uppercase tracking-[0.08em] text-mute">
                    Km liniowe
                  </span>
                  <span
                    data-testid="duty-mileage-revenue-km"
                    className="metric text-body font-extrabold text-brand-ink"
                  >
                    {formatKmExact2(result.revenueMeters)}
                  </span>
                </div>

                <div className="rounded-lg bg-surface/85 px-2.5 py-1.5">
                  <span className="block text-tiny font-extrabold uppercase tracking-[0.08em] text-mute">
                    Techniczne / przej.
                  </span>
                  <span className="metric text-body font-extrabold text-ink">
                    {formatKmExact2(result.technicalMeters + result.deadheadMeters)}
                  </span>
                </div>

                <div className="rounded-lg bg-surface/85 px-2.5 py-1.5">
                  <span className="block text-tiny font-extrabold uppercase tracking-[0.08em] text-mute">
                    Czas w ruchu
                  </span>
                  <span className="metric text-body font-extrabold text-ink">
                    {formatServiceHours(result.drivingMinutes)}
                  </span>
                </div>

                <div className="rounded-lg bg-surface/85 px-2.5 py-1.5">
                  <span className="block text-tiny font-extrabold uppercase tracking-[0.08em] text-mute">
                    Kursy w oknie
                  </span>
                  <span className="metric text-body font-extrabold text-ink">
                    {result.fullTripCount} pełn.
                    {result.partialTripCount > 0 ? ` + ${result.partialTripCount} częśc.` : ""}
                  </span>
                </div>
              </div>

              <div className="rounded-lg bg-surface p-2 text-2sm">
                <dl className="grid grid-cols-[1fr_auto] gap-1">
                  <dt>Oryginalny przebieg GTFS</dt>
                  <dd className="metric text-right">
                    {originalResult ? formatKmExact2(originalResult.totalMeters) : "—"}
                  </dd>
                  <dt>Po korektach tras</dt>
                  <dd className="metric text-right">{formatKmExact2(result.totalMeters)}</dd>
                  {originalResult && (
                    <>
                      <dt>Różnica</dt>
                      <dd
                        className={cn(
                          "metric text-right font-bold",
                          Math.abs(result.totalMeters - originalResult.totalMeters) < 15
                            ? "text-mute"
                            : result.totalMeters > originalResult.totalMeters
                              ? "text-amber-700 dark:text-amber-300"
                              : "text-emerald-700 dark:text-emerald-300",
                        )}
                      >
                        {formatDiffKm2(result.totalMeters - originalResult.totalMeters)}
                        {(() => {
                          const pctText = formatDiffPct(
                            result.totalMeters - originalResult.totalMeters,
                            originalResult.totalMeters,
                          );
                          return pctText ? ` (${pctText})` : "";
                        })()}
                      </dd>
                    </>
                  )}
                </dl>
                {!originalResult && !!result.trips.length && (
                  <p className="mt-1 text-mini text-mute">
                    {loadingProfiles
                      ? "Wczytywanie geometrii…"
                      : "Niepełna geometria GTFS — brak porównania."}
                  </p>
                )}
                <p className="mt-1 text-mini text-mute">Obliczenia rozkładowe, nie pomiar GPS.</p>
              </div>
              {result.deadheadMeters > 0 && (
                <p className="rounded-lg bg-surface/75 px-2.5 py-1.5 text-2sm font-semibold text-ink-soft">
                  Razem z przejazdami między krańcami:{" "}
                  <strong className="metric text-brand-ink">
                    {formatKmExact2(result.totalWithDeadheadMeters)}
                  </strong>
                </p>
              )}

              <details className="rounded-lg border border-line bg-surface p-2 text-2sm">
                <summary className="cursor-pointer font-bold">
                  Rozlicz kursy · pominięte: {excluded.size} · skrócone: {cutoffs.size}
                </summary>
                <p className="my-2 text-mini text-mute">
                  Odznacz cały niewykonany kurs lub wybierz ostatni obsłużony przystanek. Dalsza
                  część trasy nie będzie liczona. Korekty są tymczasowe. Ręczny eksport CSV
                  uwzględnia wynik.
                </p>
                <div className="max-h-72 overflow-y-auto">
                  {trips.map((t) => {
                    const data = allocation(t.id);
                    const label = `${t.lineId} · ${formatBrigadeClock(t.startMs)} → ${formatBrigadeClock(t.endMs)}`;
                    return (
                      <div key={t.id} className="space-y-1 border-b border-line py-2">
                        <label className="flex items-center gap-2 font-bold">
                          <input
                            type="checkbox"
                            checked={!data.skip}
                            onChange={(e) => updateAllocation(t.id, { skip: !e.target.checked })}
                          />
                          {label}
                        </label>
                        {!data.skip && (
                          <label className="block text-mini text-mute">
                            Ostatni obsłużony przystanek
                            <select
                              className="mt-1 block w-full rounded-lg border border-line bg-raised p-2 text-2sm text-ink"
                              disabled={!profiles.has(t.id)}
                              value={data.sequence ?? ""}
                              onChange={(e) =>
                                updateAllocation(t.id, {
                                  sequence:
                                    e.target.value === "" ? undefined : Number(e.target.value),
                                })
                              }
                            >
                              <option value="">
                                {profiles.has(t.id)
                                  ? "Cały kurs"
                                  : loadingProfiles
                                    ? "Wczytywanie…"
                                    : "Brak danych przystankowych"}
                              </option>
                              {profiles
                                .get(t.id)
                                ?.stops.slice(1, -1)
                                .map((stop, i) => (
                                  <option key={stop.sequence} value={stop.sequence}>
                                    {i + 2}. {stop.name} · {formatBrigadeClock(stop.arrivalMs)}
                                  </option>
                                ))}
                            </select>
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="mt-2 rounded-lg bg-soft p-2 font-bold"
                  onClick={() => setAllocations({})}
                >
                  Wyczyść wszystkie korekty
                </button>
              </details>
              {/* Lista kursów i wycinków wchodzących w skład wyliczenia */}
              {result.trips.length === 0 ? (
                <p className="rounded-lg bg-surface/80 px-3 py-2.5 text-center text-2sm font-medium text-mute">
                  W wybranym przedziale ({fromClock} – {toClock}) ta kursówka nie wykonuje żadnego
                  kursu (postój / przerwa lub poza godzinami służby).
                </p>
              ) : (
                <details className="group rounded-lg border border-line/70 bg-surface/90">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-2 text-2sm font-bold text-ink [&::-webkit-details-marker]:hidden">
                    <span>Szczegóły kursów w przedziale ({result.trips.length})</span>
                    <ChevronDown className="h-3.5 w-3.5 text-mute transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="scroll-area max-h-56 divide-y divide-line/60 overflow-y-auto border-t border-line/60">
                    {result.trips.map((slice, idx) => (
                      <div
                        key={`${slice.tripId}-${idx}`}
                        data-testid="duty-mileage-trip-slice"
                        className="flex flex-col gap-1 px-2.5 py-2 text-2sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="metric rounded bg-brand px-1.5 py-0.5 text-2sm font-extrabold text-on-brand">
                              {slice.lineId}
                            </span>
                            <span className="metric font-bold text-ink">
                              {formatBrigadeClock(slice.overlapStartMs)} →{" "}
                              {formatBrigadeClock(slice.overlapEndMs)}
                            </span>
                            {slice.isPartial && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-tiny font-extrabold text-amber-800 dark:text-amber-300">
                                wycinek {Math.round(slice.fraction * 100)}%
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="metric font-extrabold text-brand-ink">
                              {formatKmExact2(slice.drivenMeters)}
                            </span>
                            {slice.isPartial && (
                              <span className="metric text-mini text-mute">
                                / {formatKmExact2(slice.fullMeters)}
                              </span>
                            )}
                            {onPreviewCourse && (
                              <button
                                type="button"
                                disabled={previewBusyId !== null}
                                onClick={() => {
                                  setPreviewBusyId(slice.tripId);
                                  void onPreviewCourse(slice.tripId, dateId).finally(() =>
                                    setPreviewBusyId(null),
                                  );
                                }}
                                title="Pokaż przebieg kursu na mapie"
                                className="inline-flex ctl-h-5 items-center gap-0.5 rounded border border-line bg-raised px-1.5 py-0.5 text-tiny font-bold text-brand-ink hover:border-brand/50"
                              >
                                {previewBusyId === slice.tripId ? (
                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                ) : (
                                  <MapIcon className="h-2.5 w-2.5" />
                                )}
                                Mapa
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="break-words text-2sm leading-snug text-ink-soft">
                          {slice.fromStopName} <span className="text-mute">→</span>{" "}
                          <span className="font-semibold text-ink">{slice.toStopName}</span>
                        </div>
                        {originalResult?.trips[idx] && (
                          <div className="flex flex-wrap items-center gap-1.5 text-mini text-mute">
                            <span className="metric">
                              GTFS: {formatKmExact2(originalResult.trips[idx].drivenMeters)} → po:{" "}
                              {formatKmExact2(slice.drivenMeters)}
                            </span>
                            {Math.abs(
                              slice.drivenMeters - originalResult.trips[idx].drivenMeters,
                            ) >= 15 && (
                              <span
                                className={cn(
                                  "metric rounded px-1 py-0.5 font-extrabold",
                                  slice.drivenMeters > originalResult.trips[idx].drivenMeters
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                                )}
                              >
                                {formatDiffKm2(
                                  slice.drivenMeters - originalResult.trips[idx].drivenMeters,
                                )}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          ) : null}

          <LineRouteMileageDiffSection
            report={mileageReport}
            allOverridesCount={allOverrides.length}
            entries={routeCatalogue}
            loading={loadingRouteCatalogue}
            open={routeDiffOpen}
            onOpenChange={setRouteDiffOpen}
            title="Porównanie km wszystkich poprawionych linii"
          />
        </div>
      )}
    </section>
  );
}
