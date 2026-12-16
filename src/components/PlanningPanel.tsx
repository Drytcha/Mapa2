import { useEffect, useState } from "react";
import {
  Bookmark,
  FileArchive,
  FileDown,
  GitCompareArrows,
  MousePointer2,
  Pencil,
  Route as RouteIcon,
  Share2,
  ShieldAlert,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import type {
  AvoidOptions,
  BrigadeInfo,
  BusStop,
  LiveBusVehicle,
  LiveTrafficSummary,
  Place,
  MapStyle,
  ProfileMetrics,
  RouteData,
  ScheduleSettings,
  SpeedOverrides,
  VehicleId,
  WalbrzychOperatorKey,
  Waypoint,
} from "@/lib/types";
import type { SavedBrigadePlan } from "@/lib/brigade";
import { readableEngine } from "@/lib/geo";
import BrigadePanel from "./BrigadePanel";
import DutyMileageCalculator from "./DutyMileageCalculator";
import RouteForm from "./RouteForm";
import FleetSpeedPanel from "./FleetSpeedPanel";
import FleetOperatorPanel from "./FleetOperatorPanel";
import BusStopPanel from "./BusStopPanel";
import SchedulePanel from "./SchedulePanel";
import type { ScheduleEvaluation } from "@/lib/schedule";
import { TripSummary, VehicleComparison } from "./TripSummary";
import { Maximize2 } from "lucide-react";
import { IconButton } from "./UI";
import { MapRouteCard } from "./MapOverlays";

const SIDEBAR_COLLAPSED_KEY = "mapplaner.sidebar.v2";

type SidebarSection =
  "brigade" | "operator" | "route" | "fleet" | "schedule" | "stops" | "summary" | "comparison";

type CollapsedState = Record<SidebarSection, boolean>;

const DEFAULT_COLLAPSED: CollapsedState = {
  brigade: true,
  operator: true,
  route: false,
  fleet: true,
  schedule: false,
  stops: true,
  summary: true,
  comparison: true,
};

function loadCollapsedState(): CollapsedState {
  try {
    const raw = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
    if (!raw) return DEFAULT_COLLAPSED;
    const parsed = JSON.parse(raw) as Partial<CollapsedState>;
    if (!parsed || typeof parsed !== "object") return DEFAULT_COLLAPSED;
    return {
      brigade: parsed.brigade !== false,
      operator: parsed.operator !== false,
      route: parsed.route === true,
      fleet: parsed.fleet !== false,
      schedule: parsed.schedule === true,
      stops: parsed.stops !== false,
      summary: parsed.summary !== false,
      comparison: parsed.comparison !== false,
    };
  } catch {
    return DEFAULT_COLLAPSED;
  }
}

interface PlanningPanelProps {
  brigade: BrigadeInfo;
  onBrigadeChange: (next: BrigadeInfo) => void;
  savedBrigades: SavedBrigadePlan[];
  onSaveBrigade: () => void;
  onLoadBrigade: (plan: SavedBrigadePlan) => void;
  onDeleteBrigade: (id: string) => void;
  waypoints: Waypoint[];
  vehicle: VehicleId;
  avoid: AvoidOptions;
  route: RouteData;
  metrics: ProfileMetrics;
  comparisons: ProfileMetrics[];
  isRouting: boolean;
  routingError: string;
  routeReady: boolean;
  exportReady: boolean;
  schedule: ScheduleSettings;
  scheduleEvaluation: ScheduleEvaluation;
  clockNow: number;
  signalCount: number;
  signalsLoading: boolean;
  turnaroundCount: number;
  turnaroundLengthM: number;
  liveTraffic: LiveTrafficSummary | null;
  onScheduleChange: (settings: ScheduleSettings) => void;
  speeds: SpeedOverrides;
  addMode: boolean;
  automaticSpeed: number;
  onSpeedChange: (speed: number | undefined) => void;
  onSaveVehicleAverageSpeed: (vehicle: VehicleId, speed: number) => void;
  onToggleAddMode: () => void;
  onOpenPdf: () => void;
  navPlaying: boolean;
  pickTarget: string | null;
  clearNonce?: number;
  onSelectPlace: (index: number, place: Place) => void;
  onRemovePoint: (id: string) => void;
  onClearEndpoint: (id: string) => void;
  onClearRoute: () => void;
  onAddVia: () => void;
  onSwap: () => void;
  onPick: (id: string) => void;
  onVehicleChange: (vehicle: VehicleId) => void;
  onAvoidChange: (avoid: AvoidOptions) => void;
  onRecalculate: () => void;
  onOpenFleet: () => void;
  onOpenSettings: () => void;
  onOpenSteps: () => void;
  onToggleNavigation: () => void;
  onSave: () => void;
  onShare: () => void;
  onSelectVehicle: (vehicle: VehicleId) => void;
  onOpenReport: () => void;
  busStops: BusStop[];
  busLoading: boolean;
  busError: string;
  busQuery: string;
  stopScope: "all" | "near" | "used";
  nearRoute: Map<string, number>;
  selectedStopId: string | null;
  selectedStop: BusStop | null;
  usedStopKeys: Set<string>;
  busScopeLabel: string;
  busSeconds: number;
  onBusQuery: (value: string) => void;
  onBusScope: (scope: "all" | "near" | "used") => void;
  onRefreshBusStops: () => void;
  onSelectBusStop: (stop: BusStop) => void;
  onAddBusStop: (stop: BusStop) => void;
  onAddStopsAlongRoute: () => void;
  onOpenKursowka: (kursowkaId: string, kursowkaCode: string) => void;
  onOpenLineEditor?: () => void;
  editedRoutesCount?: number;
  onOpenScheduleDiff?: () => void;
  onOpenNsNhDiff?: () => void;
  onOpenRouteAudit?: () => void;
  onOpenCustomGtfsBuilder?: () => void;
  /**
   * Planer nowych tras: rysowanie po przystankach + udostępnianie linkiem/QR.
   * Trasy z tego planera są zawsze oznaczone jako nieautoryzowane.
   */
  onOpenNewRoutes?: () => void;
  onPreviewCourse?: (tripId: string, dateId: string) => Promise<boolean>;
  /**
   * Przewoźnicy floty (MZUK / ŚKA). Panel planisty dostaje w ten sposób
   * przypisanie firmy do wozu bez klikania go na mapie.
   */
  liveBuses: LiveBusVehicle[];
  onSetOperator?: (vehicleId: string, key: WalbrzychOperatorKey | null) => void;
  mapStyle?: MapStyle;
  /** Dopasowanie aktualnej trasy do widoku mapy (dawniej widok „Parametry trasy"). */
  onFit?: () => void;
}

export default function PlanningPanel(props: PlanningPanelProps) {
  const [collapsed, setCollapsed] = useState<CollapsedState>(() => loadCollapsedState());

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, JSON.stringify(collapsed));
    } catch {
      /* Storage optional */
    }
  }, [collapsed]);

  const toggleSection = (section: SidebarSection) => {
    setCollapsed((current) => ({ ...current, [section]: !current[section] }));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="scroll-area flex-1 overflow-y-auto px-3.5 pb-4 pt-3">
        <div className="flex items-start justify-between gap-3 pb-3">
          <div className="min-w-0 flex-1">
            {/*
              Panel boczny pokazuje już nagłówek „Planer tras" (VIEW_TITLES),
              więc tutaj zostaje tylko jednozdaniowy kontekst — bez drugiego
              tytułu tej samej rzeczy na dwóch poziomach.
            */}
            <p className="text-sm2 leading-relaxed text-mute">
              Do 50 punktów, kursówki GTFS Wałbrzych, światła, korki i autobusy GPS na żywo.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
            <IconButton label="Zapisz trasę" onClick={props.onSave}>
              <Bookmark className="h-4 w-4" />
            </IconButton>
            <IconButton label="Udostępnij podsumowanie" onClick={props.onShare}>
              <Share2 className="h-4 w-4" />
            </IconButton>
          </div>
        </div>

        <button
          type="button"
          onClick={props.onOpenPdf}
          disabled={!props.exportReady}
          className="mb-2.5 flex ctl-h-10 w-full items-center justify-between gap-2 rounded-xl border border-brand/30 bg-brand-soft px-3.5 py-2 text-left text-body font-bold text-brand-ink transition-colors hover:border-brand/55 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span className="flex items-center gap-2">
            <FileDown className="h-4 w-4 shrink-0" /> Pobierz trasę PDF
          </span>
          <span className="shrink-0 text-2sm font-semibold opacity-85">Cała mapa · 2 cm</span>
        </button>

        {(props.onOpenLineEditor ||
          props.onOpenScheduleDiff ||
          props.onOpenNsNhDiff ||
          props.onOpenRouteAudit ||
          props.onOpenCustomGtfsBuilder) && (
          <section
            aria-label="Narzędzia planisty GTFS"
            className="mb-3 rounded-xl border border-line/70 bg-surface p-2"
          >
            <div className="px-1.5 pb-1.5 text-2sm font-extrabold uppercase tracking-[0.12em] text-mute">
              Narzędzia sieci i rozkładów GTFS
            </div>
            <div className="flex flex-col gap-1.5">
              {props.onOpenLineEditor && (
                <button
                  type="button"
                  data-testid="open-line-route-editor"
                  onClick={props.onOpenLineEditor}
                  className="flex ctl-h-10 w-full items-center justify-between gap-2 rounded-[10px] border border-line/70 bg-raised/70 px-3 py-2 text-left text-body font-bold text-ink transition-colors hover:border-brand/50 hover:bg-brand-soft/50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Pencil className="h-4 w-4 shrink-0 text-brand-ink" />
                    <span className="leading-snug">Edytor przebiegu tras linii</span>
                  </span>
                  <span className="shrink-0 rounded-md bg-brand-soft px-2 py-0.5 text-2sm font-bold text-brand-ink">
                    {props.editedRoutesCount && props.editedRoutesCount > 0
                      ? `${props.editedRoutesCount} popraw.`
                      : "Dla wszystkich"}
                  </span>
                </button>
              )}

              {props.onOpenScheduleDiff && (
                <button
                  type="button"
                  data-testid="open-schedule-diff"
                  onClick={props.onOpenScheduleDiff}
                  className="flex ctl-h-10 w-full items-center justify-between gap-2 rounded-[10px] border border-line/70 bg-raised/70 px-3 py-2 text-left text-body font-bold text-ink transition-colors hover:border-brand/50 hover:bg-brand-soft/50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <GitCompareArrows className="h-4 w-4 shrink-0 text-brand-ink" />
                    <span className="leading-snug">Porównanie rozkładów GTFS</span>
                  </span>
                  <span className="shrink-0 text-2sm font-semibold text-brand-ink">
                    Okresy · wzkm
                  </span>
                </button>
              )}

              {props.onOpenNsNhDiff && (
                <button
                  type="button"
                  data-testid="open-ns-nh-diff"
                  onClick={props.onOpenNsNhDiff}
                  className="flex ctl-h-10 w-full items-center justify-between gap-2 rounded-[10px] border border-amber-500/35 bg-amber-500/8 px-3 py-2 text-left text-body font-bold text-ink transition-colors hover:border-amber-500/60 hover:bg-amber-500/15"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ShoppingBag className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
                    <span className="leading-snug">Porównywarka NS vs NH</span>
                  </span>
                  <span className="shrink-0 text-2sm font-semibold text-amber-700 dark:text-amber-300">
                    Niedziele handlowe
                  </span>
                </button>
              )}

              {props.onOpenRouteAudit && (
                <button
                  type="button"
                  data-testid="open-route-audit"
                  onClick={props.onOpenRouteAudit}
                  className="flex ctl-h-10 w-full items-center justify-between gap-2 rounded-[10px] border border-line/70 bg-raised/70 px-3 py-2 text-left text-body font-bold text-ink transition-colors hover:border-rose-500/50 hover:bg-rose-500/8"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                    <span className="leading-snug">Audyt jakości tras GTFS</span>
                  </span>
                  <span className="shrink-0 text-2sm font-semibold text-rose-600 dark:text-rose-400">
                    Mapa błędów
                  </span>
                </button>
              )}

              {props.onOpenNewRoutes && (
                <button
                  type="button"
                  data-testid="open-new-routes"
                  onClick={props.onOpenNewRoutes}
                  className="flex ctl-h-10 w-full items-center justify-between gap-2 rounded-[10px] border border-line/70 bg-raised/70 px-3 py-2 text-left text-body font-bold text-ink transition-colors hover:border-brand/50 hover:bg-brand-soft/50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <RouteIcon className="h-4 w-4 shrink-0 text-brand-ink" />
                    <span className="leading-snug">Planer nowych tras</span>
                  </span>
                  <span className="shrink-0 text-2sm font-semibold text-amber-600 dark:text-amber-400">
                    Nieautoryzowane
                  </span>
                </button>
              )}

              {props.onOpenCustomGtfsBuilder && (
                <button
                  type="button"
                  data-testid="open-custom-gtfs-builder"
                  onClick={props.onOpenCustomGtfsBuilder}
                  className="flex ctl-h-10 w-full items-center justify-between gap-2 rounded-[10px] border border-line/70 bg-raised/70 px-3 py-2 text-left text-body font-bold text-ink transition-colors hover:border-brand/50 hover:bg-brand-soft/50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FileArchive className="h-4 w-4 shrink-0 text-brand-ink" />
                    <span className="leading-snug">Kreator linii i eksport GTFS</span>
                  </span>
                  <span className="shrink-0 text-2sm font-semibold text-brand-ink">
                    Nowe linie · .zip
                  </span>
                </button>
              )}
            </div>
          </section>
        )}

        <div className="mb-3">
          <DutyMileageCalculator
            onPreviewCourse={props.onPreviewCourse}
            collapsible
            defaultCollapsed
            compact
            title="Kalkulator km kursówki (w przedziale godzin)"
          />
        </div>

        {/*
          Karta trasy i „dopasuj do widoku" były wcześniej osobnym widokiem
          „Parametry trasy" w panelu bocznym, czyli drugim ekranem opisującym
          tę samą trasę. Teraz są częścią planera.
        */}
        <div className="mb-2.5 flex flex-col gap-2">
          <MapRouteCard
            route={props.route}
            waypoints={props.waypoints}
            metrics={props.metrics}
            vehicle={props.vehicle}
            brigade={props.brigade}
            mapStyle={props.mapStyle ?? "dark"}
            routeReady={props.routeReady}
            turnaroundCount={props.turnaroundCount}
          />
          {props.onFit && (
            <button
              type="button"
              onClick={props.onFit}
              aria-label="Dopasuj trasę do widoku"
              className="flex ctl-h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-soft/80 px-3 text-body font-bold text-ink transition-colors hover:bg-soft"
            >
              <Maximize2 className="h-4 w-4 text-brand-ink" />
              Dopasuj trasę do widoku mapy
            </button>
          )}
        </div>

        <div className="mb-2.5">
          <BrigadePanel
            brigade={props.brigade}
            onChange={props.onBrigadeChange}
            savedBrigades={props.savedBrigades}
            routeReady={props.routeReady}
            onSaveBrigade={props.onSaveBrigade}
            onLoadBrigade={props.onLoadBrigade}
            onDeleteBrigade={props.onDeleteBrigade}
            collapsed={collapsed.brigade}
            onToggleCollapse={() => toggleSection("brigade")}
          />
        </div>

        <RouteForm
          waypoints={props.waypoints}
          busStops={props.busStops}
          busLoading={props.busLoading}
          busError={props.busError}
          onRefreshBusStops={props.onRefreshBusStops}
          avoid={props.avoid}
          isRouting={props.isRouting}
          pickTarget={props.pickTarget}
          clearNonce={props.clearNonce}
          hasRoute={props.routeReady || props.route.coords.length >= 2}
          addMode={props.addMode}
          onToggleAddMode={props.onToggleAddMode}
          onSelectPlace={props.onSelectPlace}
          onRemovePoint={props.onRemovePoint}
          onClearEndpoint={props.onClearEndpoint}
          onClearRoute={props.onClearRoute}
          onAddVia={props.onAddVia}
          onSwap={props.onSwap}
          onPick={props.onPick}
          onAvoidChange={props.onAvoidChange}
          onRecalculate={props.onRecalculate}
          collapsed={collapsed.route}
          onToggleCollapse={() => toggleSection("route")}
        />

        {props.routingError && (
          <div
            role="alert"
            className="mt-2.5 rounded-xl border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-body font-medium leading-relaxed text-warning"
          >
            {props.routingError} Poprzednia trasa została wyczyszczona. Eksport jest zablokowany do
            udanego przeliczenia.
          </div>
        )}
        {props.route.warnings?.map((warning) => (
          <div
            key={warning}
            role="status"
            className="mt-2 rounded-xl border border-warning/20 bg-warning-soft/75 px-3 py-2 text-sm2 font-medium leading-relaxed text-warning"
          >
            {warning}
          </div>
        ))}

        <div className="mt-2.5">
          <FleetOperatorPanel
            buses={props.liveBuses}
            onSetOperator={props.onSetOperator}
            collapsed={collapsed.operator}
            onToggleCollapse={() => toggleSection("operator")}
          />
        </div>

        <div className="mt-2.5">
          <FleetSpeedPanel
            vehicle={props.vehicle}
            speed={props.speeds[props.vehicle]}
            automaticSpeed={props.automaticSpeed}
            distance={props.metrics.distance}
            onVehicleChange={props.onVehicleChange}
            onSpeedChange={props.onSpeedChange}
            onSaveVehicleAverageSpeed={props.onSaveVehicleAverageSpeed}
            onOpenFleet={props.onOpenFleet}
            collapsed={collapsed.fleet}
            onToggleCollapse={() => toggleSection("fleet")}
          />
        </div>

        <div className="mt-2.5">
          <SchedulePanel
            settings={props.schedule}
            evaluation={props.scheduleEvaluation}
            routeReady={props.routeReady}
            now={props.clockNow}
            signalCount={props.signalCount}
            signalsLoading={props.signalsLoading}
            turnaroundCount={props.turnaroundCount}
            turnaroundLengthM={props.turnaroundLengthM}
            liveTraffic={props.liveTraffic}
            onChange={props.onScheduleChange}
            collapsed={collapsed.schedule}
            onToggleCollapse={() => toggleSection("schedule")}
          />
        </div>

        <div className="mt-2.5">
          <BusStopPanel
            stops={props.busStops}
            loading={props.busLoading}
            error={props.busError}
            query={props.busQuery}
            scope={props.stopScope}
            nearRoute={props.nearRoute}
            canAdd={props.waypoints.length < 50}
            selectedId={props.selectedStopId}
            selectedStop={props.selectedStop}
            usedKeys={props.usedStopKeys}
            scopeLabel={props.busScopeLabel}
            seconds={props.busSeconds}
            onQuery={props.onBusQuery}
            onScope={props.onBusScope}
            onRefresh={props.onRefreshBusStops}
            onSelect={props.onSelectBusStop}
            onAdd={props.onAddBusStop}
            onAddNearRoute={props.onAddStopsAlongRoute}
            onOpenKursowka={props.onOpenKursowka}
            collapsed={collapsed.stops}
            onToggleCollapse={() => toggleSection("stops")}
          />
        </div>

        <div className="mt-2.5">
          <TripSummary
            route={props.route}
            waypoints={props.waypoints}
            metrics={props.metrics}
            brigade={props.brigade}
            isRouting={props.isRouting}
            navPlaying={props.navPlaying}
            routeReady={props.exportReady}
            onOpenSteps={props.onOpenSteps}
            onToggleNavigation={props.onToggleNavigation}
            collapsed={collapsed.summary}
            onToggleCollapse={() => toggleSection("summary")}
          />
        </div>

        <div className="mt-2.5">
          <VehicleComparison
            metrics={props.comparisons}
            activeVehicle={props.vehicle}
            onSelectVehicle={props.onSelectVehicle}
            onOpenMethodology={props.onOpenReport}
            className="xl:hidden"
            collapsed={collapsed.comparison}
            onToggleCollapse={() => toggleSection("comparison")}
          />
        </div>

        <div className="mt-3 flex items-center justify-between gap-2.5 rounded-xl border border-line/75 bg-surface px-3.5 py-2.5 text-sm2 text-mute">
          <span className="flex min-w-0 items-center gap-2 leading-snug">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-brand-ink" />
            <span className="break-words">{readableEngine(props.route.engine)}</span>
          </span>
          <button
            type="button"
            onClick={props.onOpenSettings}
            className="flex shrink-0 items-center gap-1 rounded-lg bg-brand-soft/65 px-2 py-1 text-sm2 font-bold text-brand-ink transition-colors hover:bg-brand-soft"
          >
            <SlidersHorizontal className="h-3 w-3" /> Źródła
          </button>
        </div>

        <p className="mt-2.5 flex items-center gap-1.5 px-1 text-2sm leading-snug text-mute">
          <MousePointer2 className="h-3.5 w-3.5 shrink-0" />
          Prawy przycisk na mapie ustawia start A lub metę B.
        </p>
      </div>
    </div>
  );
}
