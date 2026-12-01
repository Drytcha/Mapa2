import { forwardRef, memo, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Bookmark,
  Bus,
  BusFront,
  Check,
  ChevronDown,
  ChevronUp,
  CornerUpLeft,
  Crosshair,
  Flag,
  Heart,
  Layers,
  ListOrdered,
  Loader2,
  LogOut,
  LocateFixed,
  LocateOff,
  MapPinned,
  Maximize2,
  Minus,
  Moon,
  MousePointer2,
  PanelLeftOpen,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Satellite,
  Scale,
  Square,
  Sun,
  Timer,
  TrafficCone,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type {
  BrigadeInfo,
  BusStop,
  LiveBusVehicle,
  LiveTrafficSummary,
  MapStyle,
  ProfileMetrics,
  RouteData,
  RouteStep,
  VehicleId,
  WalbrzychOperatorKey,
  Waypoint,
} from "@/lib/types";
import { MAX_WAYPOINTS } from "@/lib/types";
import { formatBrigadeTitle } from "@/lib/brigade";
import { normalizeBusLine } from "@/lib/busMarker";
import {
  dutyAssignmentStats,
  dutyLabel,
} from "@/lib/engine/brigadeVerification";
import { isWaypointSet } from "@/lib/data";
import { formatDistance, formatDuration, formatDurationShort } from "@/lib/geo";
import { dedupeLines, filterLinesForRole, formatDutyCode, isSameDutyLine } from "@/lib/core/text";
import { cn } from "@/utils/cn";
import { OPERATOR_STYLES } from "@/lib/transit";
import { onRuntimeEvent } from "@/lib/core/runtimeHub";
import BusSearch from "./BusSearch";
import {
  DELAY_STYLES,
  delayTone,
  describeDelay,
  formatDelay,
  formatSpeed,
  formatVehicleNumber,
  type DelayTone,
} from "@/lib/delay";
import { PANEL_ICON_BUTTON, Pill, VehicleGlyph } from "./UI";
import {
  MAP_HUD_SURFACE,
  MAP_PANEL_HEADER,
  MAP_PANEL_SURFACE,
  MAP_POPOVER_SURFACE,
  MOBILE_SHEET_SURFACE,
  SAFE_AREA_BOTTOM,
  layerStyle,
} from "@/config/ui";

import type { StopDisplayMode } from "@/lib/visibility";

export type { StopDisplayMode };
import GtfsSchedule from "./GtfsSchedule";
import LiveBusRunPanel from "./LiveBusRunPanel";
import { getVehicleTripStops } from "@/lib/engine/gtfsStore";
import { FUTURE_ROUTE_COLOR, pastRouteColor } from "@/lib/routeProgress";
import {
  describeLinePeriods,
  describeSighting,
  type FavoriteBusSighting,
} from "@/lib/favorites";
import { formatWarsawClock, formatWarsawShortDate } from "@/lib/core/time";
import {
  tripVariantLabel,
  vehicleChipLabel,
  waitingForDeparture,
} from "@/lib/liveBusProgress";
import { journeyClock, journeyDateTime } from "@/lib/schedule";

export function MapRouteCard({
  route,
  waypoints,
  metrics,
  vehicle,
  brigade,
  mapStyle,
  routeReady,
  turnaroundCount = 0,
}: {
  route: RouteData;
  waypoints: Waypoint[];
  metrics: ProfileMetrics;
  vehicle: VehicleId;
  brigade?: BrigadeInfo;
  mapStyle: MapStyle;
  routeReady: boolean;
  turnaroundCount?: number;
}) {
  const start = waypoints[0];
  const end = waypoints[waypoints.length - 1];
  const hasStart = isWaypointSet(start);
  const hasEnd = isWaypointSet(end);
  const vias = waypoints.slice(1, -1).filter(isWaypointSet);
  const live = routeReady && route.engine !== "demo";
  const brigadeTitle = formatBrigadeTitle(brigade);
  if (!routeReady && !hasStart && !hasEnd) return null;
  return (
    <div className="w-full select-none rounded-xl border border-line/80 bg-surface px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="grid h-5 w-5 place-items-center rounded-[7px] bg-brand text-on-brand">
            <ArrowUpRight className="h-3 w-3" strokeWidth={2.4} />
          </span>
          <span className="text-[8px] font-extrabold uppercase tracking-[0.16em] text-mute">
            {routeReady
              ? "Aktywna trasa"
              : hasStart || hasEnd
                ? "Ostatni podgląd trasy"
                : "Nowy plan"}
          </span>
        </div>
        <span className="flex items-center gap-1 rounded-full bg-raised px-1.5 py-[2px] text-[7.5px] font-bold text-ink-soft ring-1 ring-line">
          <span
            className={cn(
              "h-1 w-1 rounded-full",
              live
                ? "bg-emerald-500"
                : hasStart && hasEnd
                  ? "bg-warning"
                  : "bg-mute",
            )}
          />
          {live ? "GOTOWA" : hasStart && hasEnd ? "PODGLĄD" : "PUSTA"}
          <span className="text-mute">·</span>
          <span className="text-mute">
            {mapStyle === "satellite"
              ? "SAT"
              : mapStyle === "dark"
                ? "DARK"
                : "LIGHT"}
          </span>
        </span>
      </div>
      {brigadeTitle && (
        <div className="mt-1.5">
          <Pill tone="green" className="font-mono text-[8px]">
            {brigadeTitle}
          </Pill>
        </div>
      )}
      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1 text-[13px] font-extrabold leading-snug tracking-[-0.02em] text-ink">
        <span className="break-words">
          {hasStart ? start.short : "Wybierz start"}
        </span>
        <span className="shrink-0 text-[11px] font-medium text-mute">→</span>
        <span className="break-words">{hasEnd ? end.short : "Wybierz metę"}</span>
      </div>
      {vias.length > 0 && (
        <div className="mt-1 break-words text-[9px] font-semibold leading-snug text-mute">
          przez {vias.map((point) => point.short).join(", ")} · {vias.length}{" "}
          {vias.length === 1 ? "punkt pośredni" : "punkty pośrednie"}
        </div>
      )}
      <div className="mt-2 flex items-end justify-between gap-2 border-t border-line/70 pt-1.5">
        <div className="flex min-w-0 items-end gap-2.5">
          <div>
            <span className="block text-[7px] font-extrabold uppercase tracking-[0.12em] text-mute">
              Dystans
            </span>
            <span className="metric block text-[10px] font-bold leading-tight text-ink">
              {formatDistance(metrics.distance)}
            </span>
          </div>
          <span className="mb-0.5 h-4 w-px bg-line" />
          <div>
            <span className="block text-[7px] font-extrabold uppercase tracking-[0.12em] text-mute">
              Czas łączny
            </span>
            <span className="metric block text-[10px] font-bold leading-tight text-ink">
              {formatDuration(metrics.duration)}
            </span>
          </div>
        </div>
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-[7px] border border-line bg-raised text-brand-ink">
          <VehicleGlyph id={vehicle} className="h-3 w-3" />
        </span>
      </div>
      {routeReady && metrics.journey && (
        <div
          className="mt-2 border-t border-line/70 pt-1.5 text-[9px]"
          title={`Wyjazd ${journeyDateTime(metrics.journey.departure)}; przyjazd ${journeyDateTime(metrics.journey.arrival)}`}
        >
          <div className="flex items-center justify-between text-ink-soft">
            <span>
              Wyjazd{" "}
              <strong className="metric text-brand-ink">
                {journeyClock(metrics.journey.departure)}
              </strong>
            </span>
            <span>
              Meta{" "}
              <strong className="metric">
                {journeyClock(metrics.journey.arrival)}
              </strong>
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[8px] text-mute">
            {metrics.journey.trafficLightsEnabled && (
              <span className="text-amber-700 dark:text-amber-300">
                Światła: {metrics.journey.signalCount} (+
                {formatDurationShort(metrics.journey.signalSeconds)})
              </span>
            )}
            {metrics.journey.trafficEnabled && (
              <span className="text-warning">
                Korki: +{formatDurationShort(metrics.journey.delaySeconds)}
              </span>
            )}
            {turnaroundCount > 0 && (
              <span className="text-sky-700 dark:text-sky-300">
                Zawrotki dla wozu ≥12 m: {turnaroundCount}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Compact Map Quick Bar (Sidebar Trigger + Unified Search)                  */
/* -------------------------------------------------------------------------- */

export const MapQuickBar = memo(function MapQuickBar({
  sidebarOpen,
  onToggleSidebar,
  showLiveBuses,
  liveVehicles,
  hasLiveBuses,
  busStops,
  onSelectBus,
  onSelectStop,
  isPlanner = false,
  hideToggle = false,
}: {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  showLiveBuses: boolean;
  liveVehicles?: LiveBusVehicle[];
  hasLiveBuses?: boolean;
  busStops: BusStop[];
  onSelectBus: (bus: LiveBusVehicle) => void;
  onSelectStop: (stop: BusStop) => void;
  isPlanner?: boolean;
  /** Gdy obok jest stały pasek ikon (md+), nie dublujemy przycisku otwierania. */
  hideToggle?: boolean;
}) {
  const anyLive = hasLiveBuses ?? Boolean(liveVehicles && liveVehicles.length > 0);
  return (
    <div
      data-testid="map-quick-bar"
      className={cn(
        MAP_HUD_SURFACE,
        "flex h-10 w-[min(272px,calc(100vw-60px))] items-center gap-1.5 px-2 sm:w-[292px]",
      )}
    >
      {!hideToggle && (
        <>
          <button
            type="button"
            data-testid="map-sidebar-toggle"
            aria-expanded={sidebarOpen}
            aria-controls="map-info-sidebar"
            aria-label={
              sidebarOpen ? "Zwiń panel boczny mapy" : "Otwórz panel boczny mapy"
            }
            title="Otwórz boczny panel menu i ustawień"
            onClick={onToggleSidebar}
            className={cn(
              "relative grid h-7 w-7 shrink-0 place-items-center rounded-[10px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
              sidebarOpen
                ? "bg-brand text-on-brand"
                : "text-brand-ink hover:bg-soft",
            )}
          >
            <PanelLeftOpen className="h-4 w-4" strokeWidth={2.1} />
            {showLiveBuses && anyLive && !sidebarOpen && (
              <span
                aria-hidden="true"
                className="absolute right-0 top-0 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-surface"
              />
            )}
          </button>

          <span className="h-4 w-px shrink-0 bg-line/60" aria-hidden="true" />
        </>
      )}

      <div className="min-w-0 flex-1">
        <BusSearch
          vehicles={liveVehicles}
          stops={busStops}
          onSelectVehicle={onSelectBus}
          onSelectStop={onSelectStop}
          compact
          embedded
          showDutyStatus={isPlanner}
          isPlanner={isPlanner}
        />
      </div>
    </div>
  );
});

/* -------------------------------------------------------------------------- */
/*  Live Fleet Bar (MZUK, ŚKA GPS) + Traffic Signals Toggle                   */
/* -------------------------------------------------------------------------- */

export const LiveFleetControl = memo(function LiveFleetControl({
  showLiveBuses,
  onToggleLiveBuses,
  operatorFilter,
  onOperatorFilter,
  liveVehicles,
  busStops = [],
  liveTraffic,
  liveLoading: propLiveLoading,
  onRefreshLive,
  signalCount,
  showTrafficSignals,
  onToggleTrafficSignals,
  turnaroundCount,
  showTurnarounds,
  onToggleTurnarounds,
  onSelectBus,
  onSelectStop,
  isPlanner = false,
  hideSearch = false,
  favoritesOnly = false,
  onToggleFavoritesOnly,
  favoriteBusCount = 0,
  busKursowka = false,
  onToggleBusKursowka,
}: {
  /** Planista widzi szczegóły dopasowania brygad; podróżny tylko wynik. */
  isPlanner?: boolean;
  /** Ukryj duplikat wyszukiwarki, gdy MapQuickBar jest już widoczny powyżej. */
  hideSearch?: boolean;
  showLiveBuses: boolean;
  onToggleLiveBuses: () => void;
  operatorFilter: "all" | WalbrzychOperatorKey;
  onOperatorFilter: (op: "all" | WalbrzychOperatorKey) => void;
  liveVehicles: LiveBusVehicle[];
  busStops?: BusStop[];
  liveTraffic: LiveTrafficSummary | null;
  liveLoading?: boolean;
  onRefreshLive: () => void;
  signalCount: number;
  showTrafficSignals: boolean;
  onToggleTrafficSignals: () => void;
  turnaroundCount: number;
  showTurnarounds: boolean;
  onToggleTurnarounds: () => void;
  onSelectBus: (bus: LiveBusVehicle) => void;
  onSelectStop?: (stop: BusStop) => void;
  /** Filtr „tylko ulubione”: na mapie i liście zostają wyłącznie ulubione autobusy. */
  favoritesOnly?: boolean;
  onToggleFavoritesOnly?: (next: boolean) => void;
  /** Liczba ulubionych autobusów, pokazywana na przycisku filtra. */
  favoriteBusCount?: number;
  /** Szybki przełącznik pokazywania kodu kursówki (/brygady) na znacznikach autobusów. */
  busKursowka?: boolean;
  onToggleBusKursowka?: () => void;
}) {
  const [legendExpanded, setLegendExpanded] = useState(false);
  const [runtimeLoading, setRuntimeLoading] = useState(false);
  useEffect(() => {
    if (propLiveLoading !== undefined) return;
    return onRuntimeEvent("fleet:loading", setRuntimeLoading);
  }, [propLiveLoading]);
  const liveLoading = propLiveLoading ?? runtimeLoading;
  const dutyStats = dutyAssignmentStats(liveVehicles);
  // Przy filtrze „tylko ulubione” liczniki muszą opisywać widoczną flotę,
  // a nie cały ruch w mieście.
  const counts = (favoritesOnly ? null : liveTraffic?.operatorBreakdown) ?? {
    mzuk: liveVehicles.filter((v) => v.operatorKey === "mzuk").length,
    ska: liveVehicles.filter((v) => v.operatorKey === "ska").length,
    other: 0,
  };
  const activeOp = operatorFilter === "other" ? "all" : operatorFilter;

  return (
    <div
      data-testid="live-fleet-bar"
      className="pointer-events-none flex flex-wrap items-center gap-1.5 select-none"
    >
      <div className={cn(MAP_HUD_SURFACE, "flex w-fit flex-wrap items-center gap-1 bg-surface/96 px-2 py-1")}>
        <button
          type="button"
          data-testid="live-gps-toggle"
          aria-pressed={showLiveBuses}
          onClick={onToggleLiveBuses}
          className={cn(
            "flex h-7 items-center gap-1 rounded-[10px] px-2.5 text-[10px] font-extrabold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
            showLiveBuses
              ? "bg-brand text-on-brand"
              : "bg-soft text-mute hover:text-ink",
          )}
        >
          <Radio
            className={cn("h-3 w-3", showLiveBuses && "animate-pulse")}
          />
          GPS ({liveVehicles.length})
        </button>

        {showLiveBuses && (
          <div className="flex flex-wrap items-center gap-0.5">
            <button
              type="button"
              data-testid="live-favorites-filter"
              aria-pressed={favoritesOnly}
              disabled={!onToggleFavoritesOnly}
              onClick={() => onToggleFavoritesOnly?.(!favoritesOnly)}
              title={
                favoritesOnly
                  ? "Pokaż wszystkie autobusy"
                  : "Pokaż na mapie tylko ulubione autobusy"
              }
              aria-label={
                favoritesOnly
                  ? `Filtruj: tylko ulubione (${favoriteBusCount}) — kliknij, aby pokazać wszystkie`
                  : `Filtruj: tylko ulubione autobusy (${favoriteBusCount})`
              }
              className={cn(
                "grid h-7 w-7 place-items-center rounded-[10px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
                favoritesOnly
                  ? "bg-rose-500/15 text-rose-600"
                  : "text-mute hover:bg-rose-500/10 hover:text-rose-600",
                !favoriteBusCount && !favoritesOnly && "opacity-60",
              )}
            >
              <Heart className="h-3 w-3" fill={favoritesOnly ? "currentColor" : "none"} />
            </button>
            {(
              [
                { id: "all", label: `Wszystkie (${liveVehicles.length})` },
                { id: "mzuk", label: `MZUK (${counts.mzuk})` },
                { id: "ska", label: `ŚKA (${counts.ska})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={activeOp === item.id}
                onClick={() => onOperatorFilter(item.id)}
                className={cn(
                  "h-7 rounded-[10px] px-2 text-[9.5px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
                  activeOp === item.id
                    ? "bg-brand-soft text-brand-ink"
                    : "text-mute hover:bg-soft hover:text-ink",
                )}
              >
                <span className="flex items-center gap-1">
                  {item.label}
                </span>
              </button>
            ))}

            {isPlanner && onToggleBusKursowka && (
              <button
                type="button"
                data-testid="live-kursowka-toggle"
                aria-pressed={busKursowka}
                onClick={onToggleBusKursowka}
                title={
                  busKursowka
                    ? "Ukryj kod brygady (/kursówki) na znacznikach autobusów"
                    : "Pokaż kod brygady (/kursówki, np. 15/01) na znacznikach autobusów"
                }
                className={cn(
                  "h-7 rounded-[10px] px-2 text-[9.5px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
                  busKursowka
                    ? "bg-brand-soft text-brand-ink"
                    : "text-mute hover:bg-soft hover:text-ink",
                )}
              >
                Brygady
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onRefreshLive}
          disabled={liveLoading}
          title="Odśwież pozycje GPS autobusów"
          aria-label="Odśwież pozycje GPS autobusów"
          className="grid h-7 w-7 place-items-center rounded-[10px] text-mute transition-colors hover:bg-soft hover:text-brand-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-40"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", liveLoading && "animate-spin")} />
        </button>
      </div>

      {!hideSearch && (
        <div className="pointer-events-auto w-[272px] max-w-full sm:w-[300px]">
          <BusSearch
            vehicles={liveVehicles}
            stops={busStops}
            onSelectVehicle={onSelectBus}
            onSelectStop={onSelectStop}
            compact
            showDutyStatus={isPlanner}
            isPlanner={isPlanner}
          />
        </div>
      )}

      {isPlanner && showLiveBuses && dutyStats.eligible > 0 && (
        <div
          className="pointer-events-auto flex w-[225px] max-w-full items-start gap-1.5 rounded-lg border border-brand/25 bg-surface/93 px-2 py-1.5 text-[8px] leading-snug text-ink-soft shadow-[0_4px_14px_rgba(13,42,28,0.08)] sm:w-[248px]"
          title="Każdy wóz jest dopasowany do rozkładu brygad po swoim kursie (GTFS-RT). Linia 19 może jechać w brygadzie 9/01 — nigdy w wymyślonej 19/01."
          data-testid="duty-stats"
        >
          <Check className="mt-px h-2.5 w-2.5 shrink-0 text-brand-ink" />
          <span>
            <strong className="font-extrabold text-ink">
              Brygady: {dutyStats.assigned}/{dutyStats.eligible} wozów
            </strong>{" "}
            dopasowanych po kursie do rozkładu brygad. Prefiks to linia brygady,
            nie aktualna linia (np. linia 19 → 9/01).
          </span>
        </div>
      )}

      {showLiveBuses && (
        <button
          type="button"
          onClick={() => setLegendExpanded((v) => !v)}
          title="Pokaż / ukryj legendę punktualności GPS"
          aria-expanded={legendExpanded}
          className={cn(
            MAP_HUD_SURFACE,
            "flex min-h-8.5 w-fit flex-wrap items-center gap-1.5 bg-surface/96 px-2.5 py-1 text-[9.5px] font-bold text-mute transition-colors hover:text-ink",
          )}
        >
          {(
            [
              ["late-high", "− opóźnienie > 3 min"],
              ["late", "− do 3 min"],
              ["early-small", "+ do 1 min / planowo"],
              ["early-big", "+ przyspieszenie > 1 min"],
            ] as Array<[DelayTone, string]>
          ).map(([tone, text]) => (
            <span key={tone} className="flex items-center gap-1" title={text}>
              <span
                className="h-2 w-2 rounded-full ring-1 ring-black/10"
                style={{ backgroundColor: DELAY_STYLES[tone].bg }}
              />
              {legendExpanded && <span>{text}</span>}
            </span>
          ))}
          {!legendExpanded && <span>Legenda</span>}
        </button>
      )}

      {signalCount > 0 && (
        <button
          type="button"
          onClick={onToggleTrafficSignals}
          className={cn(
            "pointer-events-auto flex h-8 w-fit shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-[8.5px] font-extrabold shadow-[0_8px_24px_rgba(13,42,28,0.12)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
            showTrafficSignals
              ? "border-amber-500/40 bg-surface/94 text-amber-700 dark:text-amber-300"
              : "border-line/80 bg-surface/94 text-mute",
          )}
        >
          <TrafficCone className="h-3 w-3" />
          Światła: <span className="metric">{signalCount}</span>
        </button>
      )}

      {turnaroundCount > 0 && (
        <button
          type="button"
          onClick={onToggleTurnarounds}
          title="Miejsca na zawrócenie wozu ≥ 12 m: ronda i duże skrzyżowania"
          className={cn(
            "pointer-events-auto flex h-8 w-fit shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-[8.5px] font-extrabold shadow-[0_8px_24px_rgba(13,42,28,0.12)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
            showTurnarounds
              ? "border-sky-500/40 bg-surface/94 text-sky-700 dark:text-sky-300"
              : "border-line/80 bg-surface/94 text-mute",
          )}
        >
          <CornerUpLeft className="h-3 w-3" />
          Zawrotki: <span className="metric">{turnaroundCount}</span>
        </button>
      )}


    </div>
  );
});

/** Always available while an overlay is displayed, including route editing modes. */
export function ShapeOverlayControl({
  title,
  onClear,
  progress,
  progressStatus,
  dark,
}: {
  title: string;
  onClear: () => void;
  /** Kurs autobusu z GPS: pokaż legendę „przejechane / przed nami”. */
  progress?: boolean;
  progressStatus?: "gps" | "stops" | "unknown" | null;
  dark?: boolean;
}) {
  return (
    <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1.5 rounded-2xl border border-brand/40 bg-brand-soft px-2.5 py-1.5 text-[8.5px] font-extrabold text-brand-ink shadow-md">
      <BusFront className="h-3 w-3 shrink-0" />
      <span className="min-w-0 break-words">{title}</span>
      {progress && (
        <span className="flex shrink-0 items-center gap-1 pl-0.5 text-[7.5px] font-bold text-mute">
          <span
            className="h-[3px] w-4 rounded-full"
            style={{ background: pastRouteColor(Boolean(dark)) }}
            title="Odcinek już przejechany"
          />
          <span>przejechane</span>
          <span
            className="h-[3px] w-4 rounded-full"
            style={{ background: FUTURE_ROUTE_COLOR }}
            title="Odcinek przed autobusem"
          />
          <span>przed nami</span>
        </span>
      )}
      {progress && progressStatus === "stops" && (
        <span className="text-[8px] font-bold text-mute" data-testid="route-progress-status">
          Szacunkowo do ostatniego przystanku (GPS poza trasą)
        </span>
      )}
      {progress && progressStatus === "unknown" && (
        <span className="text-[8px] font-bold text-mute" data-testid="route-progress-status">
          Brak danych o postępie trasy
        </span>
      )}
      <button
        type="button"
        onClick={onClear}
        aria-label="Ukryj przebieg z mapy"
        title="Ukryj przebieg z mapy"
        className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-brand-ink transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Selected Live Bus Card                                                    */
/* -------------------------------------------------------------------------- */

export function LiveBusCard({
  bus,
  embedded = false,
  onClose,
  onOpenKursowka,
  onCenter,
  onSetOperator,
  isPlanner = false,
  isFavorite = false,
  onToggleFavorite,
  favoriteLog,
}: {
  /** Widok osadzony w lewym sidebarze zamiast osobnej karty na mapie. */
  embedded?: boolean;
  /** Tylko planista może zmieniać przewoźnika i widzi szczegóły dopasowania brygady. */
  isPlanner?: boolean;
  bus: LiveBusVehicle;
  onClose: () => void;
  onOpenKursowka: (kursowkaCode: string) => void;
  onCenter: () => void;
  onSetOperator: (vehicleId: string, key: WalbrzychOperatorKey | null) => void;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  /** Dziennik ulubionego wozu: kiedy widziany i na jakich liniach. */
  favoriteLog?: FavoriteBusSighting[];
}) {
  const style = DELAY_STYLES[delayTone(bus.delaySeconds)];
  const operators: Array<{ key: WalbrzychOperatorKey; label: string }> = [
    { key: "mzuk", label: "MZUK" },
    { key: "ska", label: "ŚKA" },
  ];

  const [tripStops, setTripStops] = useState<Awaited<
    ReturnType<typeof getVehicleTripStops>
  >>({ complete: false, stops: [], destination: null });
  const [stopsLoading, setStopsLoading] = useState(false);
  const [identityHelp, setIdentityHelp] = useState(false);
  /** myBus 3.0: dolne zakładki karty pojazdu. */
  const [pane, setPane] = useState<"odjazdy" | "szczegoly">("odjazdy");
  /** Telefon: karta jako dolna szuflada — można ją zwinąć do paska stanu. */
  const [sheetCollapsed, setSheetCollapsed] = useState(false);

  useEffect(() => {
    setIdentityHelp(false);
  }, [bus.vehicleId]);

  const firstSeq = bus.upcomingStops[0]?.sequence ?? -1;
  const firstDep = bus.upcomingStops[0]?.scheduledDeparture ?? 0;

  useEffect(() => {
    // Najpierw to, co wie GPS, żeby karta nigdy nie była pusta.
    setTripStops({
      complete: false,
      stops: bus.upcomingStops.map((item) => ({ ...item, passed: false })),
      destination: bus.headsign ?? null,
    });
    let cancelled = false;
    setStopsLoading(true);
    getVehicleTripStops(bus)
      .then((result) => {
        if (!cancelled && result.stops.length > 0) setTripStops(result);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setStopsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    bus.vehicleId,
    bus.tripId,
    bus.routeName,
    bus.headsign,
    firstSeq,
    firstDep,
  ]);

  const vehNum = formatVehicleNumber(bus.vehicleId);
  const duty = dutyLabel(bus);
  const cleanDutyCode = duty.code ? formatDutyCode(duty.code, "/") : null;
  const sameLineDuty = isSameDutyLine(bus.routeName, cleanDutyCode);
  // Kierunek z rozkładu ma pierwszeństwo nad tablicą kierunkową GPS (ta bywa
  // nieaktualna i pokazuje np. „Nowy Julianów” dla linii 11 jadącej do Kozic).
  const destination = tripStops.destination || bus.headsign || "";

  const variant = tripVariantLabel(bus.routeName, tripStops.stops, destination);
  const waiting = waitingForDeparture(tripStops.stops, {
    delaySeconds: bus.delaySeconds,
    isRealtime: true,
    nowMs: bus.timestamp || Date.now(),
  });

  return (
    <div
      className={cn(
        embedded
          ? "pointer-events-auto flex h-full min-h-0 w-full flex-1 select-none flex-col overflow-hidden bg-surface"
          : cn(
              MAP_PANEL_SURFACE,
              "animate-rise-in",
              "max-sm:fixed max-sm:inset-x-2 max-sm:w-auto max-sm:max-w-none max-sm:rounded-2xl max-sm:shadow-[0_-10px_40px_rgba(9,35,23,0.35)]",
              isPlanner
                ? "max-h-[calc(100dvh-140px)] w-[324px] max-w-[calc(100vw-24px)] max-sm:max-h-[52dvh]"
                : "max-h-[calc(100dvh-190px)] w-[300px] max-w-[calc(100vw-24px)] max-sm:max-h-[38dvh]",
              // Telefon: karta staje się dolną szufladą nad mapą. Dolna krawędź
              // musi omijać pasek gestów — `env()` jest bezpiecznikiem, ale
              // jeśli przeglądarka go nie zna, zostaje zwykłe `bottom-2`.
              "max-sm:bottom-2 max-sm:pb-2 [@supports(bottom:env(safe-area-inset-bottom))]:max-sm:bottom-[env(safe-area-inset-bottom)]",
            ),
      )}
      style={embedded ? undefined : layerStyle("mobileCard")}
      data-mobile-sheet={embedded ? undefined : "bus"}
    >
      {/* Uchwyt dolnej karty: na telefonie zwija kartę do paska z kierunkiem. */}
      {!embedded && (
        <button
          type="button"
          onClick={() => setSheetCollapsed((collapsed) => !collapsed)}
          aria-expanded={!sheetCollapsed}
          aria-label={sheetCollapsed ? "Rozwiń kartę autobusu" : "Zwiń kartę autobusu"}
          data-testid="bus-sheet-handle"
          className="mx-auto mt-1 flex h-4 w-full shrink-0 items-center justify-center sm:hidden"
        >
          <span className="h-1 w-10 rounded-full bg-line-strong/70" />
        </button>
      )}
      <div className={cn(MAP_PANEL_HEADER, "items-start px-3.5 py-3", !embedded && "bg-brand-soft/80")}>
        <span
          className="metric mt-px grid h-8 min-w-[34px] shrink-0 place-items-center rounded-lg px-1.5 text-[12px] font-extrabold shadow-xs"
          style={{
            backgroundColor: style.bg,
            color: style.fg,
          }}
        >
          {normalizeBusLine(bus.routeName) || vehNum || "?"}
        </span>
        <div className="min-w-0 flex-1">
          <span className="block text-[7.5px] font-extrabold uppercase tracking-[0.15em] text-brand-ink/80">
            GPS na żywo · {bus.operatorName}
          </span>
          <div
            className={cn(
              "group/identity relative mt-0.5",
              // Zwinięta dolna karta na telefonie pokazuje tylko kierunek i stan.
              sheetCollapsed && "max-sm:hidden",
            )}
          >
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setIdentityHelp((visible) => !visible);
              }}
              aria-expanded={identityHelp}
              aria-describedby={`bus-identity-help-${bus.vehicleId}`}
              aria-label="Oznaczenie autobusu — naciśnij, aby zobaczyć objaśnienie linii, brygady i numeru taborowego"
              className="flex max-w-full flex-wrap items-center gap-1 rounded-[7px] text-left text-[13px] font-extrabold leading-tight tracking-[-0.02em] text-ink outline-none transition-colors hover:bg-surface/50 focus-visible:ring-2 focus-visible:ring-brand/35"
            >
              {cleanDutyCode && sameLineDuty ? (
                <span className="text-brand-ink">Brygada {cleanDutyCode}</span>
              ) : (
                <>
                  <span>Linia {bus.routeName || "—"}</span>
                  {cleanDutyCode ? (
                    <>
                      <span className="text-mute">|</span>
                      <span className="text-brand-ink">{cleanDutyCode}</span>
                    </>
                  ) : isPlanner ? (
                    <>
                      <span className="text-mute">|</span>
                      <span className="text-[10px] font-bold text-warning">
                        brak brygady
                      </span>
                    </>
                  ) : null}
                </>
              )}
              <span className="text-mute">|</span>
              <span className="font-mono text-brand-ink">{vehNum}</span>
              <span
                aria-hidden="true"
                className="grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border border-line-strong bg-surface/80 text-[8px] font-extrabold leading-none text-mute transition-colors group-hover/identity:border-brand/45 group-hover/identity:text-brand-ink"
              >
                i
              </span>
            </button>

            <div
              id={`bus-identity-help-${bus.vehicleId}`}
              role="tooltip"
              className={cn(
                "pointer-events-none absolute left-0 top-full z-30 mt-2 w-[min(258px,calc(100vw-48px))] origin-top-left rounded-xl border border-line/90 bg-surface p-2.5 text-left shadow-[0_18px_46px_rgba(9,35,23,0.24)] transition-all duration-150",
                "invisible translate-y-1 opacity-0 group-hover/identity:visible group-hover/identity:translate-y-0 group-hover/identity:opacity-100 group-focus-within/identity:visible group-focus-within/identity:translate-y-0 group-focus-within/identity:opacity-100",
                identityHelp && "visible translate-y-0 opacity-100",
              )}
            >
              <div className="flex items-center justify-between gap-2 border-b border-line/70 pb-1.5">
                <span className="text-[7.5px] font-extrabold uppercase tracking-[0.14em] text-mute">
                  Jak czytać oznaczenie
                </span>
                <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[8px] font-bold text-ink-soft ring-1 ring-line">
                  {cleanDutyCode && sameLineDuty
                    ? `${cleanDutyCode} | ${vehNum || "—"}`
                    : `${bus.routeName || "?"} | ${cleanDutyCode || "—"} | ${vehNum || "—"}`}
                </span>
              </div>
              <dl className="mt-2 grid grid-cols-[auto_1fr] items-start gap-x-2 gap-y-2">
                <dt>
                  <span
                    className="metric inline-grid min-w-[34px] place-items-center rounded px-1.5 py-1 text-[9px] font-extrabold text-on-brand"
                    style={{
                      backgroundColor: style.bg,
                      color: style.fg,
                    }}
                  >
                    {bus.routeName || "?"}
                  </span>
                </dt>
                <dd className="pt-0.5 text-[8.5px] leading-snug">
                  <span className="block font-extrabold text-ink">Linia</span>
                  <span className="text-mute">
                    numer linii, którą jedzie autobus
                  </span>
                </dd>
                <dt>
                  <span className="metric inline-grid min-w-[34px] place-items-center rounded bg-brand-soft px-1.5 py-1 text-[9px] font-extrabold text-brand-ink ring-1 ring-brand/20">
                    {duty.code || "—"}
                  </span>
                </dt>
                <dd className="pt-0.5 text-[8.5px] leading-snug">
                  <span className="block font-extrabold text-ink">
                    Brygada / kursówka
                  </span>
                  <span className="text-mute">
                    {duty.code
                      ? "przydział wozu do służby dnia"
                      : "brak przypisanej brygady dla tego kursu"}
                  </span>
                </dd>
                <dt>
                  <span className="metric inline-grid min-w-[34px] place-items-center rounded bg-raised px-1.5 py-1 text-[9px] font-extrabold text-ink ring-1 ring-line-strong">
                    {vehNum || "—"}
                  </span>
                </dt>
                <dd className="pt-0.5 text-[8.5px] leading-snug">
                  <span className="block font-extrabold text-ink">
                    Numer taborowy wozu
                  </span>
                  <span className="text-mute">
                    stały numer pojazdu w firmie
                    {bus.model ? ` · ${bus.model}` : ""}
                  </span>
                </dd>
              </dl>
              <p className="mt-2 border-t border-line/70 pt-1.5 text-[7.5px] font-semibold text-mute">
                Końcowy: {destination || "kurs techniczny"} · {duty.detail}
              </p>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij kartę autobusu"
          className={PANEL_ICON_BUTTON}
        >
          <X className="h-3.5 w-3.5" strokeWidth={2.3} />
        </button>
      </div>

      {/* myBus 3.0: kierunek, stan pojazdu, zadanie i zakładki Odjazdy/Szczegóły */}
      <div className="shrink-0 border-b border-line/70 px-3 pb-1.5 pt-1.5">
        <p className="flex min-w-0 flex-wrap items-center gap-1 text-[11px] font-extrabold leading-snug text-ink">
          <span className="min-w-0 break-words">
            {destination || "Kurs techniczny"}
          </span>
          {variant.code && (
            <span className="metric shrink-0 rounded bg-brand-soft px-1 text-[8px] font-extrabold text-brand-ink ring-1 ring-brand/25">
              {variant.code}
            </span>
          )}
        </p>
        {variant.text && (
          <p className="mt-0.5 break-words text-[8.5px] leading-snug text-mute" title={variant.text}>
            {variant.text}
          </p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-1 text-[7.5px] font-bold">
          <span
            className="rounded-full px-1.5 py-0.5"
            style={{ background: style.bg, color: style.fg }}
          >
            {waiting.waiting ? waiting.label : describeDelay(bus.delaySeconds)}
          </span>
          <span className="rounded-full bg-raised px-1.5 py-0.5 text-ink-soft ring-1 ring-line">
            {vehicleChipLabel(bus.vehicleId)}
          </span>
          {cleanDutyCode && (
            <span className="rounded-full bg-raised px-1.5 py-0.5 text-ink-soft ring-1 ring-line">
              Zadanie {cleanDutyCode}
            </span>
          )}
          {bus.model && (
            <span className="truncate rounded-full bg-raised px-1.5 py-0.5 text-ink-soft ring-1 ring-line">
              {bus.model}
            </span>
          )}
        </div>
        <div className={cn("mt-1.5 flex items-center gap-2.5 text-[8px] font-bold", sheetCollapsed && "max-sm:hidden")}>
          <button
            type="button"
            aria-pressed={pane === "odjazdy"}
            data-testid="bus-pane-odjazdy"
            onClick={() => setPane("odjazdy")}
            className={cn(
              "border-b-2 pb-0.5",
              pane === "odjazdy"
                ? "border-brand text-brand-ink"
                : "border-transparent text-mute",
            )}
          >
            Odjazdy
          </button>
          <button
            type="button"
            aria-pressed={pane === "szczegoly"}
            data-testid="bus-pane-szczegoly"
            onClick={() => setPane("szczegoly")}
            className={cn(
              "border-b-2 pb-0.5",
              pane === "szczegoly"
                ? "border-brand text-brand-ink"
                : "border-transparent text-mute",
            )}
          >
            Szczegóły
          </button>
        </div>
      </div>

      <div
        className={cn(
          "scroll-area min-h-0 flex-1 overflow-y-auto px-3 py-2.5 text-[10px]",
          sheetCollapsed && "max-sm:hidden",
        )}
      >
        {pane === "odjazdy" ? (
          <LiveBusRunPanel
            stops={tripStops.stops}
            complete={tripStops.complete}
            loading={stopsLoading}
            delaySeconds={bus.delaySeconds}
            isRealtime
            compact={!isPlanner}
          />
        ) : (
        <>
        <div className="flex items-start justify-between gap-2">
          <span className="shrink-0 font-semibold text-mute">Końcowy:</span>
          <span className="min-w-0 break-words text-right font-bold text-ink">
            {destination || "Kurs techniczny / brak"}
          </span>
        </div>
        {isPlanner && (
          <div
            className={cn(
              "mt-2 rounded-lg border px-2 py-1.5",
              duty.code
                ? "border-brand/25 bg-brand-soft/70"
                : "border-warning/35 bg-warning-soft/70",
            )}
            data-testid="duty-match"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[8px] font-extrabold uppercase tracking-[0.12em] text-mute">
                Dopasowanie brygady · planista
              </span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[8px] font-extrabold",
                  duty.code
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-warning/15 text-warning",
                )}
              >
                {duty.code ? duty.evidence : "nieprzypisana"}
              </span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between gap-2">
              <span
                className={cn(
                  "metric text-[13px] font-extrabold",
                  duty.code ? "text-brand-ink" : "text-warning",
                )}
              >
                {duty.code ?? "—"}
              </span>
              <span className="text-[8px] font-semibold text-mute">
                linia {bus.routeName || "—"} · numer z wozu{" "}
                {bus.rawBrigade || bus.brigade || "—"}
              </span>
            </div>
            <p className="mt-0.5 text-[8.5px] leading-snug text-mute">
              {duty.detail}
            </p>
          </div>
        )}
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="font-semibold text-mute">
            Prędkość | Punktualność:
          </span>
          <span
            className="metric inline-flex items-center gap-1.5 rounded-[7px] px-2 py-0.5 font-extrabold"
            style={{ backgroundColor: style.bg, color: style.fg }}
            title={`${formatSpeed(bus.speedKmh)} | ${describeDelay(bus.delaySeconds)}`}
          >
            <span>{formatSpeed(bus.speedKmh)}</span>
            <span className="opacity-60">|</span>
            <span>{formatDelay(bus.delaySeconds)}</span>
          </span>
        </div>
        <div className="mt-0.5 text-right text-[8.5px] font-semibold text-mute">
          {describeDelay(bus.delaySeconds)}
        </div>

        {isPlanner && (
          <div
            className="mt-2 border-t border-line/70 pt-2"
            data-testid="operator-editor"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[8px] font-extrabold uppercase tracking-[0.14em] text-mute">
                Przewoźnik{" "}
                {bus.operatorSource === "manual"
                  ? "(ustawiony ręcznie)"
                  : "(automatycznie)"}
              </span>
              {bus.operatorSource === "manual" && (
                <button
                  type="button"
                  onClick={() => onSetOperator(bus.vehicleId, null)}
                  className="text-[8px] font-bold text-brand-ink underline underline-offset-2"
                >
                  Przywróć auto
                </button>
              )}
            </div>
            <div className="mt-1 grid grid-cols-3 gap-1">
              {operators.map((operator) => (
                <button
                  key={operator.key}
                  type="button"
                  onClick={() => onSetOperator(bus.vehicleId, operator.key)}
                  aria-pressed={bus.operatorKey === operator.key}
                  style={
                    bus.operatorKey === operator.key
                      ? {
                          background: OPERATOR_STYLES[operator.key].bg,
                          color: OPERATOR_STYLES[operator.key].fg,
                        }
                      : undefined
                  }
                  className={cn(
                    "h-6 rounded-[7px] border text-[9px] font-extrabold transition-colors",
                    bus.operatorKey === operator.key
                      ? "border-transparent"
                      : "border-line bg-surface text-ink-soft hover:bg-raised",
                  )}
                >
                  {operator.label}
                </button>
              ))}
            </div>
          </div>
        )}

        </>
        )}
      </div>

      <div className="mt-0 flex shrink-0 gap-1.5 border-t border-line/70 px-3 pb-2.5 pt-2">
          {bus.dutyStatus === "confirmed" && bus.dutyCode && (
            <button
              type="button"
              onClick={() => onOpenKursowka(bus.dutyCode!)}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-brand text-[9.5px] font-extrabold text-on-brand transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <BusFront className="h-3.5 w-3.5" />
              Wszystkie kursy {bus.dutyCode}
            </button>
          )}
          {onToggleFavorite && (
            <button
              type="button"
              onClick={onToggleFavorite}
              aria-label={isFavorite ? "Usuń autobus z ulubionych" : "Dodaj autobus do ulubionych"}
              aria-pressed={isFavorite}
              title={isFavorite ? "Usuń z ulubionych" : "Dodaj do ulubionych"}
              data-testid="favorite-bus-toggle"
              className={cn(
                "grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-line bg-surface transition-colors hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
                isFavorite ? "text-rose-600" : "text-ink-soft hover:text-rose-600",
              )}
            >
              <Heart className="h-4 w-4" fill={isFavorite ? "currentColor" : "none"} />
            </button>
          )}
          <button
            type="button"
            onClick={onCenter}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-line bg-surface text-ink-soft hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            title="Wyśrodkuj na autobusie"
            aria-label="Wyśrodkuj na autobusie"
          >
            <Crosshair className="h-3.5 w-3.5" />
          </button>
      </div>

      {/* Dziennik ulubionego wozu: kiedy nadawał GPS i na jakich liniach. */}
      {favoriteLog?.length ? (
        <div
          className="mt-2 rounded-lg border border-rose-500/25 bg-rose-500/5 px-2 py-1.5"
          data-testid="live-bus-favorite-log"
        >
          <p className="text-[8.5px] font-extrabold uppercase tracking-[0.12em] text-rose-600">
            Dziennik ulubionego
          </p>
          <p className="mt-0.5 text-[8.5px] font-semibold text-ink-soft">
            Ostatnio: {describeSighting(favoriteLog.at(-1))}
          </p>
          {favoriteLog.length > 1 && (
            <details className="mt-0.5">
              <summary className="cursor-pointer text-[8px] font-bold text-brand-ink">
                Historia ({favoriteLog.length})
              </summary>
              <ul className="mt-1 flex max-h-24 flex-col gap-0.5 overflow-y-auto">
                {[...favoriteLog].reverse().map((sight, index) => (
                  <li
                    key={`${sight.at}-${index}`}
                    className="flex items-baseline justify-between gap-1.5 text-[8px] text-ink-soft"
                  >
                    <span className="truncate">
                      {formatWarsawShortDate(sight.at)}, {formatWarsawClock(sight.at)}
                    </span>
                    <span className="shrink-0 font-bold">
                      {sight.line ? `linia ${sight.line}` : "bez linii"}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {favoriteLog.length > 1 && (
            <p className="mt-0.5 text-[8px] leading-snug text-mute">
              {describeLinePeriods(favoriteLog)}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Ulubione jak podpis firmy: dyskretna zakładka przy prawej krawędzi mapy,
 * nad atrybucją. Sama ikona serca — bez napisu i bez licznika w treści.
 * Nie zajmuje miejsca w pionowym pasku narzędzi; liczba ulubionych jest
 * w podpowiedzi (title/aria-label).
 */
export const MapEdgeFavoriteTab = memo(function MapEdgeFavoriteTab({
  count = 0,
  onOpen,
}: {
  count?: number;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="map-favorites-toggle"
      title={`Ulubione${count ? ` · ${count}` : ""}`}
      aria-label={`Ulubione przystanki, autobusy i linie${count ? `, ${count} zapisane` : ""}`}
      // Minimalna szerokość (24 px) i ten sam promień co karty paneli; przy
      // najechaniu i na klawiaturze rośnie o 4 px, żeby dało się w nią trafić.
      className="pointer-events-auto relative flex h-11 w-6 items-center justify-center rounded-l-full border border-r-0 border-line/55 bg-surface/95 text-rose-600 shadow-[-3px_0_12px_rgba(15,23,42,0.10)] transition-[width,background-color] hover:w-7 hover:bg-rose-500/10 focus-visible:w-7 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
    >
      <Heart className="h-3.5 w-3.5" strokeWidth={2.4} />
      {count > 0 && (
        <span
          aria-hidden="true"
          className="absolute -left-0.5 top-1 h-1.5 w-1.5 rounded-full bg-rose-500"
        />
      )}
    </button>
  );
});

const MAP_CONTROL_STYLES: Array<{
  id: MapStyle;
  label: string;
  hint: string;
  icon: typeof Sun;
  swatch: string;
}> = [
  {
    id: "light",
    label: "Mapa jasna",
    hint: "Czytelne ulice, chodniki i przystanki",
    icon: Sun,
    swatch: "linear-gradient(135deg, #f6f1e2 0%, #e6ecd9 55%, #cfe0e6 100%)",
  },
  {
    id: "dark",
    label: "Mapa ciemna",
    hint: "Stonowany podkład nocny",
    icon: Moon,
    swatch: "linear-gradient(135deg, #0b1612 0%, #152b22 60%, #1f3c30 100%)",
  },
  {
    id: "satellite",
    label: "Satelita",
    hint: "Zdjęcia lotnicze Esri World Imagery",
    icon: Satellite,
    swatch: "linear-gradient(135deg, #1b3a2b 0%, #3a5a40 50%, #6c7a52 100%)",
  },
];

export function MapControls({
  onZoomIn,
  onZoomOut,
  onFit,
  onLocate,
  locateState,
  showFit = false,
  mapStyle = "light",
  onMapStyle,
}: {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  /** Wycentruj mapę na lokalizacji GPS użytkownika. */
  onLocate: () => void;
  locateState: "idle" | "requesting" | "active" | "following" | "denied";
  /** Przycisk dopasowania pokazujemy tylko, gdy na mapie jest aktywna trasa / kurs. */
  showFit?: boolean;
  /** Aktualny podkład mapy i zmiana stylu (jasna / ciemna / satelita). */
  mapStyle?: MapStyle;
  onMapStyle?: (style: MapStyle) => void;
}) {
  const [styleOpen, setStyleOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const toolButton =
    "grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-ink-soft transition-colors hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40";

  useEffect(() => {
    if (!styleOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setStyleOpen(false);
      }
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setStyleOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      window.removeEventListener("keydown", closeEscape);
    };
  }, [styleOpen]);

  return (
    <div
      ref={rootRef}
      className="pointer-events-none relative flex select-none flex-col items-end"
    >
      <div
        data-testid="map-controls-bar"
        className={cn(MAP_HUD_SURFACE, "flex flex-col gap-0.5 p-1")}
      >
        <button
          type="button"
          onClick={onLocate}
          title={
            locateState === "denied"
              ? "Lokalizacja zablokowana — kliknij, aby spróbować ponownie"
              : "Wycentruj na mojej lokalizacji"
          }
          aria-label="Wycentruj na mojej lokalizacji"
          aria-pressed={locateState === "following"}
          data-testid="center-on-me"
          className={cn(
            toolButton,
            "relative",
            locateState === "following" && "bg-brand text-on-brand hover:bg-brand hover:text-on-brand",
            locateState === "denied" && "text-warning hover:bg-warning-soft hover:text-warning",
          )}
        >
          {locateState === "denied" ? (
            <LocateOff className="h-4 w-4" strokeWidth={2} />
          ) : locateState === "requesting" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <LocateFixed className="h-4 w-4" strokeWidth={2} />
          )}
        </button>

        <button
          type="button"
          data-testid="map-style-toggle"
          onClick={() => setStyleOpen((current) => !current)}
          title="Styl mapy"
          aria-label="Styl mapy"
          aria-expanded={styleOpen}
          className={cn(toolButton, styleOpen && "bg-brand-soft text-brand-ink")}
        >
          <Layers className="h-4 w-4" strokeWidth={2} />
        </button>

        <span className="mx-2 my-0.5 h-px bg-line/50" />
        <button
          type="button"
          onClick={onZoomIn}
          title="Przybliż"
          aria-label="Przybliż mapę"
          className={toolButton}
        >
          <Plus className="h-4 w-4" strokeWidth={2} />
        </button>
        <button
          type="button"
          onClick={onZoomOut}
          title="Oddal"
          aria-label="Oddal mapę"
          className={toolButton}
        >
          <Minus className="h-4 w-4" strokeWidth={2} />
        </button>
        {showFit && (
          <>
            <span className="mx-2 my-0.5 h-px bg-line/50" />
            <button
              type="button"
              onClick={onFit}
              title="Dopasuj trasę do widoku"
              aria-label="Dopasuj trasę do widoku"
              className={toolButton}
            >
              <Maximize2 className="h-4 w-4" strokeWidth={2} />
            </button>
          </>
        )}
      </div>

      {styleOpen && (
        <div
          role="dialog"
          aria-label="Styl mapy"
          data-testid="map-style-popover"
          className={cn(MAP_POPOVER_SURFACE, "pointer-events-auto absolute right-11 top-0 z-20 w-[202px] p-1.5")}
        >
          <div className="px-2.5 py-1 text-[10px] font-bold text-mute">
            Styl mapy
          </div>
          {MAP_CONTROL_STYLES.map((style) => {
            const Icon = style.icon;
            const active = mapStyle === style.id;
            return (
              <button
                key={style.id}
                type="button"
                aria-label={style.label}
                aria-pressed={active}
                onClick={() => {
                  onMapStyle?.(style.id);
                  setStyleOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors",
                  active ? "bg-brand-soft" : "hover:bg-soft/80",
                )}
              >
                <span
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-line/60"
                  style={{ background: style.swatch }}
                >
                  <Icon
                    className={cn(
                      "h-3.5 w-3.5",
                      style.id === "dark" || style.id === "satellite"
                        ? "text-white"
                        : "text-ink",
                    )}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11.5px] font-bold text-ink">
                    {style.label}
                  </span>
                  <span className="block truncate text-[9.5px] text-mute">
                    {style.hint}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

export const MapContextMenu = forwardRef<
  HTMLDivElement,
  {
    lat: number;
    lon: number;
    left: number;
    top: number;
    isPlanner?: boolean;
    stopName?: string | null;
    addressLabel?: string | null;
    hasOrigin?: boolean;
    hasDestination?: boolean;
    onSetStart: () => void;
    onSetEnd: () => void;
    onSavePlace?: () => void;
    onSwap?: () => void;
    onClear?: () => void;
  }
>(function MapContextMenu(
  {
    lat,
    lon,
    left,
    top,
    isPlanner = false,
    stopName = null,
    addressLabel = null,
    hasOrigin = false,
    hasDestination = false,
    onSetStart,
    onSetEnd,
    onSavePlace,
    onSwap,
    onClear,
  },
  ref
) {
  const coordinate = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  const primaryTitle = stopName || addressLabel;
  const showTravelerExtras =
    !isPlanner && Boolean(onSavePlace || (hasOrigin && hasDestination && onSwap) || ((hasOrigin || hasDestination) && onClear));

  return (
    <div
      ref={ref}
      role="menu"
      data-testid="map-context-menu"
      aria-label="Menu punktu na mapie"
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
        );
        if (!items.length) return;
        event.preventDefault();
        const active = document.activeElement as HTMLButtonElement | null;
        const currentIndex = active ? items.indexOf(active) : -1;
        let nextIndex = 0;
        if (event.key === "ArrowDown") {
          nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
        } else if (event.key === "ArrowUp") {
          nextIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
        } else if (event.key === "End") {
          nextIndex = items.length - 1;
        }
        items[nextIndex]?.focus();
      }}
      style={{ left, top, ...layerStyle("contextMenu") }}
      className="pointer-events-auto absolute w-[248px] max-w-[calc(100vw-16px)] select-none overflow-hidden rounded-[12px] border border-line bg-surface/98 p-1 shadow-[0_16px_40px_rgba(8,30,20,0.28)] animate-fade-in"
    >
      <div className="px-2.5 py-2">
        <span className="flex items-center gap-1.5 text-[8.5px] font-extrabold uppercase tracking-[0.14em] text-mute">
          {stopName && <Bus className="h-2.5 w-2.5 shrink-0 text-[#1a73e8]" strokeWidth={2.4} />}
          {stopName ? "Przystanek autobusowy" : "Punkt na mapie"}
        </span>
        {primaryTitle ? (
          <>
            <span className="mt-0.5 block break-words text-[11.5px] font-extrabold leading-snug text-ink">
              {primaryTitle}
            </span>
            <span className="metric mt-0.5 block text-[10px] font-semibold text-mute">
              {coordinate}
            </span>
          </>
        ) : (
          <span className="metric mt-0.5 block text-[12px] font-semibold text-ink">
            {coordinate}
          </span>
        )}
      </div>

      <div className="my-0.5 h-px bg-line" />

      <button
        type="button"
        role="menuitem"
        data-testid="context-set-start"
        onClick={onSetStart}
        className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[11px] font-bold text-ink transition-colors hover:bg-raised focus-visible:bg-raised focus-visible:outline-none"
      >
        {isPlanner ? (
          <Crosshair className="h-3.5 w-3.5 shrink-0 text-brand-ink" />
        ) : (
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-cyan-600 text-white shadow-xs">
            <Crosshair className="h-3 w-3" strokeWidth={2.5} />
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">Ustaw miejsce startowe</span>
        {!isPlanner && (
          <span className="shrink-0 rounded bg-cyan-600/12 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
            Start
          </span>
        )}
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="context-set-destination"
        onClick={onSetEnd}
        className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[11px] font-bold text-ink transition-colors hover:bg-raised focus-visible:bg-raised focus-visible:outline-none"
      >
        {isPlanner ? (
          <Flag className="h-3.5 w-3.5 shrink-0 text-brand-ink" />
        ) : (
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-rose-600 text-white shadow-xs">
            <Flag className="h-3 w-3" strokeWidth={2.5} />
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">
          {isPlanner ? "Ustaw miejsce końcowe" : "Ustaw miejsce docelowe"}
        </span>
        {!isPlanner && (
          <span className="shrink-0 rounded bg-rose-600/12 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300">
            Cel
          </span>
        )}
      </button>

      {showTravelerExtras && (
        <>
          <div className="my-0.5 h-px bg-line" />
          {onSavePlace && (
            <button
              type="button"
              role="menuitem"
              data-testid="context-save-place"
              onClick={onSavePlace}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[10.5px] font-semibold text-ink-soft transition-colors hover:bg-raised hover:text-ink focus-visible:bg-raised focus-visible:outline-none"
            >
              <Bookmark className="h-3.5 w-3.5 shrink-0 text-brand-ink" strokeWidth={2.2} />
              <span className="min-w-0 flex-1 truncate">Zapisz w moich miejscach</span>
            </button>
          )}
          {hasOrigin && hasDestination && onSwap && (
            <button
              type="button"
              role="menuitem"
              data-testid="context-swap-points"
              onClick={onSwap}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[10.5px] font-semibold text-ink-soft transition-colors hover:bg-raised hover:text-ink focus-visible:bg-raised focus-visible:outline-none"
            >
              <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-mute" strokeWidth={2.2} />
              <span className="min-w-0 flex-1 truncate">Zamień start z celem</span>
            </button>
          )}
          {(hasOrigin || hasDestination) && onClear && (
            <button
              type="button"
              role="menuitem"
              data-testid="context-clear-points"
              onClick={onClear}
              className="flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[10.5px] font-semibold text-danger transition-colors hover:bg-raised focus-visible:bg-raised focus-visible:outline-none"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
              <span className="min-w-0 flex-1 truncate">Wyczyść start i cel</span>
            </button>
          )}
        </>
      )}
    </div>
  );
});

/* -------------------------------------------------------------------------- */

export function PickBanner({
  target,
  onCancel,
}: {
  target: "start" | "meta" | "punkt";
  onCancel: () => void;
}) {
  const text =
    target === "start"
      ? "Kliknij mapę albo przystanek, aby ustawić START"
      : target === "meta"
        ? "Kliknij mapę albo przystanek, aby ustawić METĘ"
        : "Kliknij mapę albo przystanek, aby ustawić ten punkt";
  return (
    <div className="pointer-events-auto flex w-fit max-w-[460px] select-none items-center gap-2 rounded-full border border-line bg-ink px-2 py-1.5 text-canvas shadow-[0_12px_30px_rgba(0,0,0,0.25)] animate-rise-in">
      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-highlight text-[#13210f]">
        <MousePointer2 className="h-3 w-3" strokeWidth={2.6} />
      </span>
      <span className="text-[9px] font-bold leading-snug">{text}</span>
      <button
        type="button"
        onClick={onCancel}
        className="ml-1 rounded-full bg-white/10 px-2 py-0.5 text-[8px] font-bold hover:bg-white/20"
      >
        Anuluj
      </button>
    </div>
  );
}

export function MapDrawingBanner({
  count,
  onDone,
  onUndo,
}: {
  count: number;
  onDone: () => void;
  onUndo: () => void;
}) {
  const hint =
    count === 0
      ? "1. kliknięcie ustawia START A"
      : count === 1
        ? "2. kliknięcie ustawia METĘ B"
        : `Każde kliknięcie dodaje punkt przed metą · ${count} / ${MAX_WAYPOINTS}`;
  return (
    <div
      className="pointer-events-auto w-fit max-w-[360px] select-none rounded-xl border border-brand/20 bg-surface/95 p-3 shadow-lg animate-rise-in"
      role="status"
    >
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand text-on-brand">
          <MapPinned className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-extrabold text-ink">
            Klikaj mapę lub przystanki
          </p>
          <p className="text-[9px] text-mute">{hint}</p>
        </div>
        <button
          type="button"
          onClick={onUndo}
          disabled={count <= 2}
          aria-label="Cofnij ostatni punkt"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-line text-mute hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-40"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
      </div>
      <button
        type="button"
        onClick={onDone}
        className="mt-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-[10px] bg-highlight text-[10px] font-extrabold text-[#16240f] transition-all hover:brightness-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
      >
        <Check className="h-3 w-3" /> Gotowe, wyznacz trasę
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

export function NavigationHud({
  active,
  playing,
  progress,
  step,
  stepIndex,
  totalSteps,
  remainingDistance,
  remainingTime,
  vehicle,
  vehicleShort,
  onStart,
  onToggle,
  onStop,
  onOpenSteps,
}: {
  active: boolean;
  playing: boolean;
  progress: number;
  step?: RouteStep;
  stepIndex: number;
  totalSteps: number;
  remainingDistance: number;
  remainingTime: number;
  vehicle: VehicleId;
  vehicleShort?: string;
  onStart: () => void;
  onToggle: () => void;
  onStop: () => void;
  onOpenSteps: () => void;
}) {
  const [minimized, setMinimized] = useState(true);
  return (
    <div
      className={cn(
        MAP_PANEL_SURFACE,
        minimized ? "w-fit" : "w-[292px] max-w-[calc(100vw-116px)]",
      )}
    >
      <div className={cn(MAP_PANEL_HEADER, "justify-between py-1.5")}>
        <button
          type="button"
          onClick={() => setMinimized((v) => !v)}
          aria-expanded={!minimized}
          className="flex items-center gap-1.5 text-left"
          title={minimized ? "Rozwiń nawigację" : "Zwiń nawigację"}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              active ? "bg-emerald-500" : "bg-line-strong",
            )}
          />
          <span className="text-[8px] font-extrabold uppercase tracking-[0.16em] text-mute">
            {active ? "Nawigacja aktywna" : "Nawigacja"}
          </span>
          <span className="font-mono text-[8px] font-bold text-mute">
            ·{" "}
            {active
              ? `${String(Math.min(stepIndex + 1, totalSteps)).padStart(2, "0")}/${String(
                  totalSteps,
                ).padStart(2, "0")}`
              : `${totalSteps} man.`}
          </span>
          {minimized ? (
            <ChevronUp className="h-3 w-3 text-mute" />
          ) : (
            <ChevronDown className="h-3 w-3 text-mute" />
          )}
        </button>
        {minimized && (
          <button
            type="button"
            onClick={active ? onToggle : onStart}
            className="flex h-5 items-center gap-1 rounded bg-highlight px-2 text-[8px] font-extrabold text-[#16240f]"
          >
            {active && playing ? (
              <Pause
                className="h-2.5 w-2.5"
                fill="currentColor"
                strokeWidth={0}
              />
            ) : (
              <Play
                className="h-2.5 w-2.5"
                fill="currentColor"
                strokeWidth={0}
              />
            )}
            {active ? (playing ? "Pauza" : "Wznów") : "Start"}
          </button>
        )}
      </div>
      {!minimized && (
        <>
          <div className="flex items-start gap-2.5 px-2.5 py-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand text-on-brand">
              <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-[10.5px] font-extrabold leading-snug tracking-[-0.01em] text-ink">
                {step?.instruction ?? "Przelicz trasę, aby pobrać instrukcje."}
              </p>
              <div className="mt-1 flex items-center gap-2">
                <span className="metric text-[8.5px] font-bold text-brand-ink">
                  za {formatDistance(step?.distance ?? 0)}
                </span>
                <span className="h-2 w-px bg-line" />
                <span className="metric text-[8px] text-mute">
                  {formatDuration(step?.duration ?? 0)}
                </span>
                <span className="ml-auto flex items-center gap-0.5 text-[7.5px] font-semibold text-mute">
                  <VehicleGlyph id={vehicle} className="h-2.5 w-2.5" />
                  {vehicleShort ?? "Autobus"}
                </span>
              </div>
            </div>
          </div>
          <div className="px-2.5">
            <div className="h-1 overflow-hidden rounded-full bg-soft">
              <div
                className="h-full rounded-full bg-brand transition-[width] duration-300"
                style={{
                  width: `${Math.max(active ? 2 : 0, progress * 100)}%`,
                }}
              />
            </div>
            {active && (
              <div className="mt-1 flex items-center justify-between text-[7.5px] font-semibold text-mute">
                <span>
                  {Math.round(progress * 100)}% trasy · pozostało{" "}
                  {formatDistance(remainingDistance)}
                </span>
                <span className="metric font-bold text-ink">
                  {formatDurationShort(remainingTime)}
                </span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-2">
            <button
              type="button"
              onClick={active ? onToggle : onStart}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-highlight text-[9px] font-extrabold text-[#16240f] transition-all hover:brightness-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              {active && playing ? (
                <Pause
                  className="h-3 w-3"
                  fill="currentColor"
                  strokeWidth={0}
                />
              ) : (
                <Play className="h-3 w-3" fill="currentColor" strokeWidth={0} />
              )}
              {active ? (playing ? "Pauza" : "Wznów") : "Uruchom podgląd"}
            </button>
            <button
              type="button"
              onClick={onOpenSteps}
              className="grid h-7 w-7 place-items-center rounded-[10px] border border-line bg-surface text-ink-soft transition-colors hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              title="Wszystkie instrukcje"
              aria-label="Wszystkie instrukcje"
            >
              <ListOrdered className="h-3.5 w-3.5" />
            </button>
            {active && (
              <button
                type="button"
                onClick={onStop}
                className="grid h-7 w-7 place-items-center rounded-[10px] border border-line bg-surface text-mute transition-colors hover:bg-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                title="Zakończ nawigację"
                aria-label="Zakończ nawigację"
              >
                <Square
                  className="h-2.5 w-2.5"
                  fill="currentColor"
                  strokeWidth={0}
                />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

export function QuickComparison({
  metrics,
  activeVehicle,
  onSelectVehicle,
  onOpenReport,
}: {
  metrics: ProfileMetrics[];
  activeVehicle: VehicleId;
  onSelectVehicle: (vehicle: VehicleId) => void;
  onOpenReport: () => void;
}) {
  const [minimized, setMinimized] = useState(true);
  const rows = metrics.slice(0, 5);
  const base = rows[0];
  return (
    <div
      className={cn(
        MAP_PANEL_SURFACE,
        minimized ? "w-fit" : "w-[276px]",
      )}
    >
      <button
        type="button"
        onClick={() => setMinimized((v) => !v)}
        aria-expanded={!minimized}
        className={cn(MAP_PANEL_HEADER, "w-full justify-between text-left")}
        title={
          minimized ? "Rozwiń porównanie czasów" : "Zwiń porównanie czasów"
        }
      >
        <span className="flex items-center gap-1.5">
          <Scale className="h-3 w-3 text-brand-ink" />
          <span className="text-[8px] font-extrabold uppercase tracking-[0.16em] text-mute">
            Porównanie czasów
          </span>
        </span>
        <span className="flex items-center gap-1">
          <Pill tone="outline" className="px-1.5 py-0 text-[7px]">
            {metrics.length} poj.
          </Pill>
          {minimized ? (
            <ChevronUp className="h-3 w-3 text-mute" />
          ) : (
            <ChevronDown className="h-3 w-3 text-mute" />
          )}
        </span>
      </button>
      {!minimized && (
        <>
          <div className="px-2 py-1.5">
            {rows.map((metric) => {
              const profileShort = metric.short ?? metric.id;
              const active = activeVehicle === metric.id;
              const slowest = Math.max(...rows.map((row) => row.duration), 1);
              const width = Math.max(
                1,
                (metric.duration / Math.max(1, slowest)) * 100,
              );
              return (
                <button
                  key={metric.id}
                  type="button"
                  onClick={() => onSelectVehicle(metric.id)}
                  className={cn(
                    "group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                    active ? "bg-brand-soft" : "hover:bg-raised",
                  )}
                >
                  <span
                    className={cn(
                      "grid h-6 w-6 shrink-0 place-items-center rounded-[7px] border",
                      active
                        ? "border-brand bg-brand text-on-brand"
                        : "border-line bg-surface text-ink-soft",
                    )}
                  >
                    <VehicleGlyph id={metric.id} className="h-3 w-3" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-[9px] font-bold text-ink">
                        {profileShort}
                      </span>
                      <span className="metric text-[8px] font-bold text-ink-soft">
                        {formatDuration(metric.duration)}
                      </span>
                    </span>
                    <span className="mt-1 flex items-center gap-1">
                      <span className="h-[3px] flex-1 overflow-hidden rounded-full bg-soft">
                        <span
                          className={cn(
                            "block h-full rounded-full",
                            active
                              ? "bg-brand"
                              : "bg-line-strong group-hover:bg-brand/50",
                          )}
                          style={{ width: `${width}%` }}
                        />
                      </span>
                      <span
                        className={cn(
                          "metric w-[47px] text-right text-[6.5px] font-semibold",
                          metric.id === base.id ? "text-mute" : "text-warning",
                        )}
                      >
                        {metric.id === base.id
                          ? "baza"
                          : metric.duration === base.duration
                            ? "0s"
                            : `${metric.duration > base.duration ? "+" : "−"}${formatDurationShort(
                                Math.abs(metric.duration - base.duration),
                              )}`}
                      </span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onOpenReport}
            className="flex w-full items-center justify-between border-t border-line/80 bg-raised/60 px-2.5 py-1.5 text-left"
          >
            <span className="flex items-center gap-1 text-[7.5px] font-semibold text-mute">
              <Timer className="h-2.5 w-2.5" />
              {metrics.length} autobusów · pełna tabela w raporcie
            </span>
            <span className="text-[7.5px] font-extrabold text-brand-ink group-hover:underline">
              Otwórz →
            </span>
          </button>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

export function MobilePlannerSheet({
  expanded,
  onToggle,
  onExitPlanner,
  hidden = false,
  waypoints,
  metrics,
  vehicleShort,
  brigade,
  children,
  routeReady,
}: {
  expanded: boolean;
  onToggle: () => void;
  /** Wyjście z widoku planisty (powrót do widoku pasażera). */
  onExitPlanner?: () => void;
  /**
   * Panel boczny mapy jest otwarty — szuflada chowa się całkowicie, żeby nie
   * nachodziła na niego na telefonie (wcześniej zasłaniała dolne akcje panelu,
   * m.in. wyjście z widoku planisty).
   */
  hidden?: boolean;
  waypoints: Waypoint[];
  metrics: ProfileMetrics;
  vehicleShort?: string;
  brigade?: BrigadeInfo;
  children: React.ReactNode;
  routeReady: boolean;
}) {
  const start = waypoints[0];
  const end = waypoints[waypoints.length - 1];
  const hasStart = isWaypointSet(start);
  const hasEnd = isWaypointSet(end);
  const brigadeTitle = formatBrigadeTitle(brigade);
  return (
    <div
      data-testid="mobile-planner-sheet"
      aria-hidden={hidden ? "true" : undefined}
      inert={hidden}
      className={cn(
        // Szuflada leży POD panelem bocznym mapy i paskiem ikon (patrz LAYERS),
        // więc nigdy nie zasłania ich przycisków na telefonie.
        "absolute inset-x-0 bottom-0 flex flex-col overflow-hidden transition-[height] duration-300 lg:hidden",
        MOBILE_SHEET_SURFACE,
        SAFE_AREA_BOTTOM,
        expanded ? "h-[82%]" : "h-auto",
        // Chowamy samym CSS, a nie odmontowaniem: panel planera (i edytor tras)
        // zachowuje wtedy stan po powrocie z panelu bocznego.
        hidden && "hidden",
      )}
      style={layerStyle("mobileSheet")}
    >
      <button
        type="button"
        onClick={onToggle}
        className="w-full shrink-0 select-none px-4 pb-3 pt-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40"
      >
        <span className="mx-auto block h-1 w-9 rounded-full bg-line-strong" />
        <span className="mt-2 flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
            <span className="text-[7.5px] font-extrabold uppercase tracking-[0.16em] text-mute">
              {brigadeTitle ||
                (routeReady
                  ? "Trasa aktywna"
                  : hasStart && hasEnd
                    ? "Podgląd trasy"
                    : "Nowy plan")}
            </span>
            <span className="rounded-full bg-surface px-1.5 py-px font-mono text-[7px] font-bold text-brand-ink ring-1 ring-line">
              {vehicleShort ?? "Autobus"}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-[8px] font-bold text-mute">
            {expanded ? "Zwiń" : "Edytuj trasę"}
            {expanded ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronUp className="h-3 w-3" />
            )}
          </span>
        </span>
        <span className="mt-1 flex min-w-0 items-center gap-1 text-[14px] font-extrabold tracking-[-0.03em] text-ink">
          <span className="truncate">
            {hasStart ? start.short : "Wybierz start"}
          </span>
          <span className="text-[11px] text-mute">→</span>
          <span className="truncate">
            {hasEnd ? end.short : "Wybierz metę"}
          </span>
        </span>
        <span className="mt-1 flex items-center gap-2">
          <span className="metric text-[10px] font-bold text-ink">
            {formatDistance(metrics.distance)}
          </span>
          <span className="h-2.5 w-px bg-line-strong" />
          <span className="metric text-[10px] font-bold text-ink">
            {formatDuration(metrics.duration)}
          </span>
          <span className="ml-auto flex items-center gap-1 text-[8px] font-semibold text-mute">
            <ChevronUp className="h-2.5 w-2.5" /> planer
          </span>
        </span>
        {routeReady && metrics.journey && (
          <span className="mt-1.5 flex items-center justify-between gap-2 text-[9px] text-ink-soft">
            <span>
              Wyjazd{" "}
              <strong className="metric text-brand-ink">
                {journeyClock(metrics.journey.departure)}
              </strong>
            </span>
            <span>
              Przyjazd{" "}
              <strong className="metric">
                {journeyClock(metrics.journey.arrival)}
              </strong>
            </span>
          </span>
        )}
      </button>
      {expanded && (
        <div className="flex min-h-0 flex-1 flex-col border-t border-line bg-canvas">
          {/* Pasek akcji na górze rozwiniętej szuflady. Zostaje widoczny bez
              względu na długość panelu planera — wyjście z planera nie może
              zależeć od przewinięcia treści do końca. */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/60 bg-surface px-3.5 py-1.5">
            <button
              type="button"
              onClick={onToggle}
              className="flex h-7 items-center gap-1 rounded-lg px-1.5 text-[8.5px] font-extrabold uppercase tracking-[0.14em] text-brand-ink transition-colors hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <ChevronDown className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
              Zwiń panel
            </button>
            <div className="flex shrink-0 items-center gap-1">
              {onExitPlanner && (
                <button
                  type="button"
                  data-testid="mobile-planner-exit"
                  onClick={onExitPlanner}
                  className="flex h-7 items-center gap-1 rounded-lg border border-line bg-canvas px-2 text-[8.5px] font-bold text-ink-soft transition-colors hover:border-line-strong hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                >
                  <LogOut className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                  Wyjdź z planera
                </button>
              )}
            </div>
          </div>
          <div className="min-h-0 flex-1">{children}</div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Selected bus stop                                                          */
/* -------------------------------------------------------------------------- */

export function BusStopCard({
  stop,
  embedded = false,
  isPlanner = true,
  alreadyInRoute,
  canAdd,
  className,
  onClose,
  onAddVia,
  onSetStart,
  onSetEnd,
  onSetTripStart,
  onSetTripEnd,
  onCenter,
  isFavorite = false,
  onToggleFavorite,
  onOpenKursowka,
  onPreviewCourse,
}: {
  className?: string;
  embedded?: boolean;
  stop: BusStop;
  isPlanner?: boolean;
  alreadyInRoute: boolean;
  canAdd: boolean;
  onClose: () => void;
  onAddVia: () => void;
  onSetStart: () => void;
  onSetEnd: () => void;
  onSetTripStart?: () => void;
  onSetTripEnd?: () => void;
  onCenter: () => void;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  onOpenKursowka?: (kursowkaId: string, kursowkaCode: string) => void;
  onPreviewCourse?: (tripId: string, dateId: string) => Promise<boolean>;
}) {
  const [lineFilter, setLineFilter] = useState<string | null>(null);
  useEffect(() => {
    setLineFilter(null);
  }, [stop.id]);

  return (
    <div
      className={cn(
        embedded
          ? "pointer-events-auto flex h-full min-h-0 w-full flex-1 select-none flex-col overflow-hidden bg-surface"
          : cn(
              MAP_PANEL_SURFACE,
              "flex min-h-0 w-[352px] max-w-[calc(100vw-72px)] animate-rise-in",
            ),
        className,
      )}
    >
      <div className={cn(MAP_PANEL_HEADER, "items-start px-3.5 py-3", !embedded && "bg-brand-soft/70")}>
        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand text-on-brand">
          <Bus className="h-3.5 w-3.5" strokeWidth={2.1} />
        </span>
        <div className="min-w-0 flex-1">
          <span className="block text-[10px] font-semibold text-mute">
            Przystanek ·{" "}
            {stop.source === "osm"
              ? "OSM"
              : stop.source === "snapshot"
                ? "Migawka · dane mogą być nieaktualne"
                : "Rozkład Wałbrzych"}
            {stop.ref ? ` · stan. ${stop.ref}` : ""}
          </span>
          <h3 className="mt-0.5 text-[14px] font-extrabold leading-snug tracking-[-0.015em] text-ink">
            {stop.name}
          </h3>
        </div>
        {onToggleFavorite && (
          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={isFavorite ? "Usuń z ulubionych przystanków" : "Dodaj do ulubionych przystanków"}
            aria-pressed={isFavorite}
            title={isFavorite ? "Usuń z ulubionych" : "Dodaj do ulubionych"}
            data-testid="favorite-stop-toggle"
            className={cn(
              PANEL_ICON_BUTTON,
              isFavorite && "text-rose-600 hover:bg-rose-500/10 hover:text-rose-600",
            )}
          >
            <Heart className="h-4 w-4" fill={isFavorite ? "currentColor" : "none"} />
          </button>
        )}
        <button
          type="button"
          onClick={onCenter}
          aria-label="Pokaż przystanek na mapie"
          className={PANEL_ICON_BUTTON}
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zamknij kartę przystanku"
          className={PANEL_ICON_BUTTON}
        >
          <X className="h-3.5 w-3.5" strokeWidth={2.3} />
        </button>
      </div>

      <div className={cn("scroll-area min-h-0 flex-1 overflow-y-auto px-3.5 pb-3 pt-2.5", !embedded && "max-h-[72vh]")}>
        {isPlanner && (
          <>
            {stop.lines.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1">
                {filterLinesForRole(dedupeLines(stop.lines), isPlanner).slice(0, 12).map((line) => (
                  <button
                    key={line}
                    type="button"
                    onClick={() =>
                      setLineFilter(lineFilter === line ? null : line)
                    }
                    title={
                      lineFilter === line
                        ? "Pokaż wszystkie linie"
                        : `Pokaż wszystkie odjazdy linii ${line}`
                    }
                    className={cn(
                      "metric rounded-[7px] border px-1.5 py-[2px] text-[9px] font-bold transition-colors",
                      lineFilter === line
                        ? "border-brand bg-brand text-on-brand"
                        : "border-line bg-raised text-ink-soft hover:border-line-strong",
                    )}
                  >
                    {line}
                  </button>
                ))}
                {stop.lines.length > 10 && (
                  <span className="rounded-[7px] px-1 py-[2px] text-[8px] font-semibold text-mute">
                    +{stop.lines.length - 10}
                  </span>
                )}
                {lineFilter && (
                  <span className="text-[7.5px] font-bold text-brand-ink">
                    filtr: linia {lineFilter} · odjazdy poniżej
                  </span>
                )}
              </div>
            ) : (
              <p className="text-[9px] text-mute">
                Współrzędne przystanku dokładne. Kursówki i linie w tabeli GTFS
                poniżej.
              </p>
            )}

            <div
              className="mt-1.5 flex items-center justify-between gap-2 text-[7.5px] text-mute"
              title={`Współrzędne: ${stop.lat.toFixed(5)}, ${stop.lon.toFixed(5)}`}
            >
              <span className="truncate">
                {stop.operator ?? "Rozkład Wałbrzych (GTFS)"}
              </span>
              <span className="metric shrink-0 font-semibold text-mute">
                {stop.lat.toFixed(4)}, {stop.lon.toFixed(4)}
              </span>
            </div>

            {!isPlanner ? null : alreadyInRoute ? (
              <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-brand-soft px-2.5 py-2 text-[9.5px] font-bold text-brand-ink">
                <Check className="h-3 w-3" strokeWidth={2.6} />
                Ten przystanek jest już punktem trasy.
              </p>
            ) : (
              <div className="mt-2 flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={onSetEnd}
                  className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[10px] bg-highlight text-[10px] font-extrabold text-[#16240f] transition-all hover:brightness-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 active:translate-y-px"
                >
                  <Flag className="h-3.5 w-3.5" strokeWidth={2.4} />
                  Jedź tutaj
                </button>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onSetStart}
                    className="flex h-8 items-center justify-center gap-1 rounded-[10px] border border-line bg-surface text-[9px] font-bold text-ink-soft transition-colors hover:border-line-strong hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                  >
                    <Crosshair className="h-2.5 w-2.5" /> Start stąd
                  </button>
                  <button
                    type="button"
                    onClick={onAddVia}
                    disabled={!canAdd}
                    className="flex h-8 items-center justify-center gap-1 rounded-[10px] border border-line bg-surface text-[9px] font-bold text-ink-soft transition-colors hover:border-line-strong hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Plus className="h-2.5 w-2.5" /> Dodaj jako punkt trasy
                  </button>
                </div>
                <div className="grid grid-cols-1">
                  <button
                    type="button"
                    onClick={onCenter}
                    className="flex h-8 items-center justify-center gap-1 rounded-[10px] border border-line bg-surface text-[9px] font-bold text-ink-soft transition-colors hover:border-line-strong hover:bg-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                  >
                    <Maximize2 className="h-2.5 w-2.5" /> Pokaż na mapie
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {!isPlanner && (onSetTripStart || onSetTripEnd) && (
          <div className="mb-2 grid grid-cols-2 gap-1.5">
            {onSetTripStart && (
              <button
                type="button"
                onClick={onSetTripStart}
                className="flex h-7 min-w-0 items-center justify-center gap-1 rounded-lg border border-line bg-raised px-2 text-[9px] font-bold text-ink transition-colors hover:border-cyan-500/50 hover:bg-cyan-500/10"
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-600" />
                <span className="truncate">Start stąd</span>
              </button>
            )}
            {onSetTripEnd && (
              <button
                type="button"
                onClick={onSetTripEnd}
                className="flex h-8 min-w-0 items-center justify-center gap-1 rounded-[10px] border border-line bg-raised px-2 text-[9px] font-bold text-ink transition-colors hover:border-rose-500/50 hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-rose-600" />
                <span className="truncate">Cel tutaj</span>
              </button>
            )}
          </div>
        )}
        <GtfsSchedule
          stop={stop}
          onAddDeparture={alreadyInRoute || !isPlanner ? undefined : onSetEnd}
          onOpenKursowka={onOpenKursowka}
          onPreviewCourse={!isPlanner ? onPreviewCourse : undefined}
          hidePlannerOnlyLines={!isPlanner}
          lineFilter={lineFilter}
          onLineFilterChange={setLineFilter}
        />
      </div>
    </div>
  );
}
