import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Bus,
  BusFront,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  FileDown,
  FileSpreadsheet,
  Gauge,
  Heart,
  ListOrdered,
  Loader2,
  LocateFixed,
  LocateOff,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Navigation,
  Route as RouteIcon,
  Settings2,
  SlidersHorizontal,
  Sun,
  Truck,
  BarChart3,
  History,
} from "lucide-react";
import { useSharedClock } from "@/lib/core/runtimeHub";
import { formatDistanceCompact } from "@/lib/geo";
import type {
  AppRole,
  BusStop,
  LiveBusVehicle,
  LiveTrafficSummary,
  MapStyle,
  ThemeMode,
  WalbrzychOperatorKey,
} from "@/lib/types";
import { compassLabel, type LocationStatus, type UserLocation } from "@/lib/useUserLocation";
import {
  DEFAULT_VISIBILITY,
  type StopDisplayMode,
  type VisibilitySettings,
} from "@/lib/visibility";
import { formatWarsawClock, formatWarsawShortDate } from "@/lib/core/time";
import { cn } from "@/utils/cn";
import { LAYERS, layerStyle } from "@/config/ui";
import { PANEL_ICON_BUTTON } from "./UI";
import { warsawDayKey } from "@/lib/core/time";
import {
  describeLinePeriods,
  describeSighting,
  sightingLinePeriods,
  type FavoriteBusItem,
  type FavoriteLineItem,
} from "@/lib/favorites";
import BusSearch from "./BusSearch";
import { Logo } from "./UI";
import { TextSizeControl, TextSizeGlyph, TextSizeStepButton } from "./TextSizeControls";
import type { TextSizeStepDirection } from "./TextSizeControls";
import { TEXT_SCALE_LABELS, canStepTextScale, type TextScaleLevel } from "@/lib/textScale";

export type SidebarView =
  | "home"
  | "planner"
  | "mileage"
  | "favorites"
  | "trip"
  | "lines"
  | "kursowki"
  | "analytics"
  | "history"
  | "stop"
  | "bus"
  | "course"
  | "visibility"
  | "location";

const STALE_AFTER_S = 15;
const WEAK_ACCURACY_M = 100;

const formatUserSpeed = (kmh: number) =>
  (kmh < 10 ? kmh.toFixed(1) : String(Math.round(kmh))).replace(".", ",");

const VIEW_TITLES: Record<Exclude<SidebarView, "home">, string> = {
  planner: "Planer tras",
  mileage: "Kalkulator km kursówki",
  favorites: "Ulubione",
  trip: "Wyznacz dojazd",
  lines: "Linie autobusowe",
  kursowki: "Kursówki i brygady",
  analytics: "Analityka",
  history: "Historia kursów",
  stop: "Przystanek",
  bus: "Autobus na żywo",
  course: "Przebieg kursu",
  visibility: "Widoczność na mapie",
  location: "Moja lokalizacja GPS",
};

function SidebarSwitch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-[10px] px-3 py-2.5 text-left transition-colors hover:bg-soft/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
    >
      <span className="min-w-0">
        <span className="block text-body font-semibold text-ink">{label}</span>
        {hint && <span className="mt-0.5 block text-sm2 leading-snug text-mute">{hint}</span>}
      </span>
      <span
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors",
          checked ? "bg-brand" : "bg-line-strong",
        )}
      >
        <span
          className={cn(
            "absolute left-0 top-0.5 h-4 w-4 rounded-full bg-surface shadow-sm transition-transform",
            checked ? "translate-x-[18px]" : "translate-x-0.5",
          )}
        />
      </span>
    </button>
  );
}

function SidebarSummaryRow({
  icon,
  title,
  summary,
  badge,
  onClick,
  testId,
  ariaLabel,
}: {
  icon: ReactNode;
  title: string;
  summary: ReactNode;
  badge?: ReactNode;
  onClick: () => void;
  testId?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={ariaLabel}
      onClick={onClick}
      className="group flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-left transition-colors hover:bg-soft/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-soft text-brand-ink transition-colors group-hover:bg-brand-soft">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-md font-bold text-ink">{title}</span>
          {badge}
        </span>
        <span className="mt-0.5 block truncate text-sm2 text-mute">{summary}</span>
      </span>
      <ChevronRight
        className="h-4 w-4 shrink-0 text-mute/70 transition-transform group-hover:translate-x-0.5 group-hover:text-ink"
        strokeWidth={2}
      />
    </button>
  );
}

function RailButton({
  icon,
  label,
  active,
  dotColor,
  onClick,
  testId,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  dotColor?: string;
  onClick: () => void;
  testId?: string;
  /** Przyciski „A−” / „A+” wyłączają się na końcach zakresu. */
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "relative grid h-9 w-9 place-items-center rounded-[10px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-soft",
        active ? "bg-brand-soft text-brand-ink" : "text-ink-soft hover:bg-soft hover:text-ink",
      )}
    >
      {active && (
        <span
          aria-hidden="true"
          className="absolute -left-1.5 top-2 h-5 w-1 rounded-r-full bg-brand"
        />
      )}
      {icon}
      {dotColor && (
        <span
          aria-hidden="true"
          className={cn(
            "absolute right-1 top-1 h-2 w-2 rounded-full ring-2 ring-surface",
            dotColor,
          )}
        />
      )}
    </button>
  );
}

export interface MapInfoSidebarProps {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  onClose: () => void;
  view?: SidebarView;
  onViewChange?: (view: SidebarView) => void;
  initialView?: SidebarView;
  /** Czy wyświetlać stały wąski pasek ikon po lewej (desktop md+). */
  showRail?: boolean;
  role?: AppRole;
  onRoleChange?: (role: AppRole) => void;
  isPlanner: boolean;
  isDispatcher?: boolean;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
  /** Rozmiar tekstu („A−” / „A+”); bez `onStepTextScale` przyciski się nie pokazują. */
  textScale?: TextScaleLevel;
  onStepTextScale?: (delta: TextSizeStepDirection) => void;
  // Navigation actions
  kursowkiOpen?: boolean;
  linesOpen?: boolean;
  onOpenKursowki?: () => void;
  onOpenLines?: () => void;
  onOpenPlanner?: () => void;
  onOpenMileage?: () => void;
  /** Otwiera okno logowania służbowego (Planista / Dyspozytor). */
  onOpenStaffLogin?: () => void;
  onOpenSteps?: () => void;
  onOpenFleet?: () => void;
  onOpenReport?: () => void;
  onOpenSettings?: () => void;
  onOpenPdf?: () => void;
  pdfDisabled?: boolean;
  isRouting?: boolean;
  // Search inside open sidebar
  busStops?: BusStop[];
  favoriteStops?: BusStop[];
  favoriteBuses?: FavoriteBusItem[];
  favoriteLines?: FavoriteLineItem[];
  activeFavoriteStop?: BusStop | null;
  activeFavoriteStopIsSaved?: boolean;
  activeFavoriteBus?: LiveBusVehicle | null;
  activeFavoriteLine?: FavoriteLineItem | null;
  onToggleFavoriteStop?: (stop: BusStop) => void;
  onToggleFavoriteBus?: (bus: LiveBusVehicle) => void;
  onToggleFavoriteBusItem?: (bus: FavoriteBusItem) => void;
  onToggleFavoriteLine?: (line: FavoriteLineItem) => void;
  onSelectFavoriteBus?: (bus: FavoriteBusItem) => void;
  onSelectFavoriteLine?: (line: FavoriteLineItem) => void;
  onSelectBus?: (bus: LiveBusVehicle) => void;
  onSelectStop?: (stop: BusStop) => void;
  // Live fleet & operator filters (optional — GPS bar lives on the map)
  showLiveBuses?: boolean;
  onToggleLiveBuses?: () => void;
  operatorFilter?: "all" | WalbrzychOperatorKey;
  onOperatorFilter?: (value: "all" | WalbrzychOperatorKey) => void;
  liveVehicles?: LiveBusVehicle[];
  /** Filtr „tylko ulubione” współdzielony z paskiem GPS na mapie. */
  favoritesOnly?: boolean;
  onToggleFavoritesOnly?: (next: boolean) => void;
  favoriteBusCount?: number;
  liveTraffic?: LiveTrafficSummary | null;
  liveLoading?: boolean;
  onRefreshLive?: () => void;
  // Stops & visibility
  mapStopCount: number;
  busLoading: boolean;
  onRefreshBusStops: () => void;
  visibility: VisibilitySettings;
  onVisibilityChange: (patch: Partial<VisibilitySettings>) => void;
  signalCount: number;
  turnaroundCount: number;
  onMapStyle?: (style: MapStyle) => void;
  onHome: () => void;
  // User GPS HUD
  locationStatus: LocationStatus;
  userLocation: UserLocation | null;
  followingUser: boolean;
  onLocate: () => void;
  onRetryLocation: () => void;
  // Trip planner shortcut (traveler)
  tripOpen?: boolean;
  hasTripOrigin?: boolean;
  hasTripDest?: boolean;
  onOpenTripPlanner?: () => void;
  // Planner route card
  routeReady?: boolean;
  /** Czytelna nazwa silnika tras („OSRM", „demo") — pokazywana w module planisty. */
  engineLabel?: string;
  // Embedded views rendered inside the same left sidebar
  plannerContent?: ReactNode;
  mileageContent?: ReactNode;
  tripContent?: ReactNode;
  linesContent?: ReactNode;
  kursowkiContent?: ReactNode;
  analyticsContent?: ReactNode;
  historyContent?: ReactNode;
  stopContent?: ReactNode;
  busContent?: ReactNode;
  courseContent?: ReactNode;
}

function UserLocationFreshnessWarning({
  userLocation,
  weak,
}: {
  userLocation: UserLocation;
  weak: boolean;
}) {
  const now = useSharedClock(1_000, true);
  const ageS = Math.max(0, Math.round((now - userLocation.timestamp) / 1000));
  const stale = ageS > STALE_AFTER_S;
  if (!stale && !weak) return null;
  return (
    <p className="rounded-xl bg-warning-soft/75 px-3 py-2.5 text-sm2 font-semibold text-warning">
      {stale ? `Ostatni odczyt GPS ${ageS} s temu.` : "Słaby sygnał GPS — pozycja przybliżona."}
    </p>
  );
}

const SIDEBAR_WIDTH_STORAGE_KEY = "mapplaner.sidebarWidth";
const MIN_SIDEBAR_WIDTH = 320;
const MAX_SIDEBAR_WIDTH = 960;

function readSavedSidebarWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < MIN_SIDEBAR_WIDTH || parsed > MAX_SIDEBAR_WIDTH) {
      return null;
    }
    return Math.round(parsed);
  } catch {
    return null;
  }
}

function MapInfoSidebarInner({
  open,
  onOpenChange,
  onClose,
  view: controlledView,
  onViewChange,
  initialView = "home",
  showRail = false,
  role = "traveler",
  onRoleChange,
  isPlanner,
  isDispatcher = role === "dispatcher",
  theme = "light",
  onToggleTheme,
  textScale = "default",
  onStepTextScale,
  kursowkiOpen = false,
  linesOpen = false,
  onOpenKursowki,
  onOpenLines,
  onOpenPlanner,
  onOpenStaffLogin,
  onOpenMileage,
  onOpenSteps,
  onOpenFleet,
  onOpenReport,
  onOpenSettings,
  onOpenPdf,
  pdfDisabled = true,
  isRouting = false,
  busStops = [],
  favoriteStops = [],
  favoriteBuses = [],
  favoriteLines = [],
  activeFavoriteStop,
  activeFavoriteStopIsSaved = false,
  activeFavoriteBus,
  activeFavoriteLine,
  onToggleFavoriteStop,
  onToggleFavoriteBus,
  onToggleFavoriteBusItem,
  onToggleFavoriteLine,
  onSelectFavoriteBus,
  onSelectFavoriteLine,
  onSelectBus,
  onSelectStop,
  liveVehicles,
  favoritesOnly = false,
  onToggleFavoritesOnly,
  favoriteBusCount = 0,
  mapStopCount,
  busLoading,
  onRefreshBusStops,
  visibility,
  onVisibilityChange,
  signalCount,
  turnaroundCount,
  onHome,
  locationStatus,
  userLocation,
  followingUser,
  onLocate,
  onRetryLocation,
  tripOpen = false,
  hasTripOrigin = false,
  hasTripDest = false,
  onOpenTripPlanner,
  routeReady = false,
  engineLabel,
  plannerContent,
  mileageContent,
  tripContent,
  linesContent,
  kursowkiContent,
  analyticsContent,
  historyContent,
  stopContent,
  busContent,
  courseContent,
}: MapInfoSidebarProps) {
  const isStaff = isPlanner || isDispatcher;
  const [internalView, setInternalView] = useState<SidebarView>(initialView);
  const view = controlledView ?? internalView;

  const setView = (next: SidebarView) => {
    setInternalView(next);
    onViewChange?.(next);
  };

  const setOpen = (next: boolean) => {
    if (next) {
      onOpenChange?.(true);
    } else {
      onClose();
    }
  };

  const handleRailSelect = (targetView: SidebarView) => {
    if (open && view === targetView) {
      onClose();
      return;
    }
    if (targetView === "planner" && onOpenPlanner) {
      onOpenPlanner();
    } else if (targetView === "mileage" && onOpenMileage) {
      onOpenMileage();
    } else if (targetView === "trip" && onOpenTripPlanner) {
      onOpenTripPlanner();
    } else if (targetView === "lines" && onOpenLines) {
      onOpenLines();
    } else if (targetView === "kursowki" && onOpenKursowki) {
      onOpenKursowki();
    }
    setView(targetView);
    setOpen(true);
  };

  const asideRef = useRef<HTMLElement | null>(null);
  const [customWidth, setCustomWidth] = useState<number | null>(() =>
    typeof window !== "undefined" ? readSavedSidebarWidth() : null,
  );
  const [isResizing, setIsResizing] = useState(false);

  const handleResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = asideRef.current?.getBoundingClientRect().width ?? (isStaff ? 392 : 360);
    setIsResizing(true);

    const onMove = (moveEvent: PointerEvent) => {
      const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, Math.round(window.innerWidth * 0.82));
      const nextWidth = Math.round(
        Math.min(
          maxAllowed,
          Math.max(MIN_SIDEBAR_WIDTH, startWidth + (moveEvent.clientX - startX)),
        ),
      );
      setCustomWidth(nextWidth);
    };

    const onUp = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setIsResizing(false);
      const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, Math.round(window.innerWidth * 0.82));
      const finalWidth = Math.round(
        Math.min(maxAllowed, Math.max(MIN_SIDEBAR_WIDTH, startWidth + (upEvent.clientX - startX))),
      );
      setCustomWidth(finalWidth);
      try {
        window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(finalWidth));
      } catch {
        // ignore storage errors
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleResizeReset = () => {
    setCustomWidth(null);
    try {
      window.localStorage.removeItem(SIDEBAR_WIDTH_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  };
  const railRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (view !== "home") {
        setView("home");
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [open, view, onClose]);

  const favoriteTotal = favoriteStops.length + favoriteBuses.length + favoriteLines.length;

  const stopOptions: Array<{
    id: StopDisplayMode;
    icon: typeof Bus;
    label: string;
  }> = [
    { id: "off", icon: EyeOff, label: "Ukryte" },
    { id: "all", icon: Bus, label: "Wszystkie" },
  ];
  if (isPlanner) {
    stopOptions.push({ id: "route", icon: RouteIcon, label: "Przy trasie" });
  }
  const stopsValue: StopDisplayMode =
    !isPlanner && visibility.stops === "route" ? "all" : visibility.stops;

  const weak = Boolean(userLocation && userLocation.accuracy > WEAK_ACCURACY_M);
  const moving = Boolean(
    userLocation && userLocation.speedKmh !== null && userLocation.speedKmh >= 1,
  );

  const stopsSummary =
    stopsValue === "off"
      ? "Przystanki ukryte"
      : stopsValue === "route"
        ? `Przy trasie (${mapStopCount})`
        : `Wszystkie przystanki (${mapStopCount})`;

  const locationSummary: ReactNode = userLocation ? (
    <>
      <span data-testid={(open || !showRail) && view === "home" ? "user-speed" : undefined}>
        {userLocation.speedKmh === null ? "0,0" : formatUserSpeed(userLocation.speedKmh)}
      </span>{" "}
      km/h · ±{Math.round(userLocation.accuracy)} m{followingUser ? " · śledzenie" : ""}
    </>
  ) : locationStatus === "requesting" ? (
    "Szukam sygnału GPS…"
  ) : locationStatus === "denied" ? (
    "Dostęp zablokowany w przeglądarce"
  ) : locationStatus === "unavailable" ? (
    "Brak obsługi GPS"
  ) : (
    "Prędkość, kompas i dokładność"
  );

  // Dedicated embedded views (planner, stop, bus, course) manage their own rich headers,
  // so we give them a clean slim navigation strip at top ("← Menu" + "Zwiń").
  const isCustomCardView =
    view === "planner" || view === "stop" || view === "bus" || view === "course";
  // Tylko menu jest wysuwaną szufladą. Pozostałe widoki na telefonie są pełnoekranowe.
  const mobileFullView = !showRail && view !== "home";

  return (
    <div
      data-testid="map-info-sidebar-root"
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ zIndex: LAYERS.contextMenu + 1 }}
    >
      {!showRail && (
        <button
          type="button"
          data-testid="map-sidebar-toggle"
          aria-label={open && view === "home" ? "Zwiń menu" : "Otwórz menu"}
          aria-expanded={open && view === "home"}
          aria-controls="map-info-sidebar"
          onClick={() => {
            if (open && view === "home") onClose();
            else {
              setView("home");
              setOpen(true);
            }
          }}
          className="pointer-events-auto fixed left-3 top-3 z-50 grid h-10 w-10 place-items-center rounded-xl border border-line bg-surface text-brand-ink shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <Menu className="h-5 w-5" strokeWidth={2.1} />
        </button>
      )}
      {/* Stały wąski pasek ikon przy lewej krawędzi (desktop md+). Po dołożeniu
          „A−” / „A+” na niskim oknie (np. laptop z otwartą konsolą) lista może
          nie zmieścić się na wysokość — wtedy przewija się, zamiast uciąć
          dolne ikony. */}
      {showRail && (
        <nav
          ref={railRef}
          aria-label="Pasek nawigacji mapy"
          data-testid="map-icon-rail"
          style={layerStyle("sidebarRail")}
          className="no-scrollbar pointer-events-auto absolute inset-y-0 left-0 flex w-12 flex-col items-center gap-1.5 overflow-y-auto border-r border-line/55 bg-surface py-2.5"
        >
          <RailButton
            testId="map-sidebar-toggle"
            label={open && view === "home" ? "Zwiń panel boczny mapy" : "Otwórz panel boczny mapy"}
            active={open && view === "home"}
            onClick={() => handleRailSelect("home")}
            icon={<Menu className="h-4.5 w-4.5" strokeWidth={2.1} />}
          />

          <span className="my-0.5 h-px w-6 bg-line/55" aria-hidden="true" />

          {isPlanner ? (
            <RailButton
              testId="rail-planner"
              label="Panel: Planer tras i edytor linii"
              active={open && view === "planner"}
              dotColor={routeReady ? "bg-emerald-500" : isRouting ? "bg-amber-500" : undefined}
              onClick={() => handleRailSelect("planner")}
              icon={<RouteIcon className="h-4.5 w-4.5" strokeWidth={2} />}
            />
          ) : (
            <RailButton
              testId="rail-trip"
              label="Panel: Wyznacz dojazd (A → B)"
              active={open && view === "trip"}
              dotColor={hasTripDest ? "bg-[#e11d48]" : hasTripOrigin ? "bg-[#0891b2]" : undefined}
              onClick={() => handleRailSelect("trip")}
              icon={<RouteIcon className="h-4.5 w-4.5" strokeWidth={2} />}
            />
          )}

          {isStaff && (
            <RailButton
              testId="rail-mileage"
              label="Panel: Kalkulator kilometrów kursówki (od–do)"
              active={open && view === "mileage"}
              onClick={() => handleRailSelect("mileage")}
              icon={<Gauge className="h-4.5 w-4.5" strokeWidth={2} />}
            />
          )}

          {/*
            Logowanie służbowe dla pasażera — w szynie, bo szyna jest widoczna
            ZAWSZE (stopka panelu znika przy zwiniętym panelu). PWA nie ma
            paska adresu, więc `?planista=1` nie było żadną drogą do planisty.
          */}
          {!isStaff && onOpenStaffLogin && (
            <RailButton
              testId="rail-staff-login"
              label="Logowanie służbowe (Planista / Dyspozytor)"
              onClick={onOpenStaffLogin}
              icon={<LogIn className="h-4.5 w-4.5" strokeWidth={2} />}
            />
          )}

          <RailButton
            testId="rail-lines"
            label="Panel: Linie autobusowe"
            active={open && view === "lines"}
            onClick={() => handleRailSelect("lines")}
            icon={<BusFront className="h-4.5 w-4.5" strokeWidth={2} />}
          />

          <RailButton
            testId="rail-kursowki"
            label="Panel: Kursówki i brygady"
            active={open && (view === "kursowki" || view === "course")}
            onClick={() => handleRailSelect("kursowki")}
            icon={<BusFront className="h-4.5 w-4.5" strokeWidth={2} />}
          />

          <RailButton
            testId="rail-analytics"
            label="Panel: Analityka (na żywo i historia)"
            active={open && view === "analytics"}
            onClick={() => handleRailSelect("analytics")}
            icon={<BarChart3 className="h-4.5 w-4.5" strokeWidth={2} />}
          />

          <RailButton
            testId="rail-history"
            label="Panel: Historia kursów (do 90 dni)"
            active={open && view === "history"}
            onClick={() => handleRailSelect("history")}
            icon={<History className="h-4.5 w-4.5" strokeWidth={2} />}
          />

          <RailButton
            testId="rail-visibility"
            label="Panel: Widoczność na mapie"
            active={open && view === "visibility"}
            onClick={() => handleRailSelect("visibility")}
            icon={<SlidersHorizontal className="h-4.5 w-4.5" strokeWidth={2} />}
          />

          <div className="mt-auto flex flex-col items-center gap-1.5">
            {userLocation && (
              <button
                type="button"
                onClick={() => handleRailSelect("location")}
                aria-label="Panel: Moja lokalizacja GPS"
                title={`Moja prędkość GPS: ${userLocation.speedKmh === null ? "0,0" : formatUserSpeed(userLocation.speedKmh)} km/h`}
                className={cn(
                  "flex w-10 flex-col items-center rounded-xl py-1 text-center transition-colors hover:bg-soft",
                  open && view === "location" ? "bg-brand-soft text-brand-ink" : "text-ink-soft",
                )}
              >
                <span
                  data-testid={
                    !(open && (view === "home" || view === "location")) ? "user-speed" : undefined
                  }
                  className="metric text-2sm font-extrabold leading-tight"
                >
                  {userLocation.speedKmh === null ? "0,0" : formatUserSpeed(userLocation.speedKmh)}
                </span>
                <span className="text-tiny font-semibold uppercase leading-none text-mute">
                  km/h
                </span>
              </button>
            )}
            {/* Rozmiar tekstu zawsze pod ręką (szyna jest widoczna nawet przy
                zwiniętym panelu) — osoby starsze nie będą szukać go w menu. */}
            {onStepTextScale && (
              <>
                <RailButton
                  testId="rail-text-size-down"
                  label={`Zmniejsz rozmiar tekstu (teraz: ${TEXT_SCALE_LABELS[textScale]})`}
                  disabled={!canStepTextScale(textScale, -1)}
                  onClick={() => onStepTextScale(-1)}
                  icon={<TextSizeGlyph direction={-1} />}
                />
                <RailButton
                  testId="rail-text-size-up"
                  label={`Powiększ rozmiar tekstu (teraz: ${TEXT_SCALE_LABELS[textScale]})`}
                  disabled={!canStepTextScale(textScale, 1)}
                  onClick={() => onStepTextScale(1)}
                  icon={<TextSizeGlyph direction={1} />}
                />
              </>
            )}
            {onToggleTheme && (
              <RailButton
                testId="rail-theme"
                label={theme === "light" ? "Włącz ciemny motyw" : "Włącz jasny motyw"}
                onClick={onToggleTheme}
                icon={
                  theme === "light" ? (
                    <Moon className="h-4 w-4" strokeWidth={2} />
                  ) : (
                    <Sun className="h-4 w-4" strokeWidth={2} />
                  )
                }
              />
            )}
            <RailButton
              testId="rail-home"
              label="Wróć do widoku Wałbrzycha"
              onClick={onHome}
              icon={<Crosshair className="h-4 w-4" strokeWidth={2} />}
            />
          </div>
        </nav>
      )}

      {/* Główny rozwijany panel boczny */}
      <aside
        ref={asideRef}
        id="map-info-sidebar"
        aria-label="Panel boczny mapy"
        data-testid="map-info-sidebar"
        data-open={open ? "true" : "false"}
        data-view={view}
        data-mobile-full={mobileFullView ? "true" : "false"}
        inert={!open}
        style={
          customWidth !== null
            ? ({ ["--sidebar-w" as string]: `${customWidth}px` } as React.CSSProperties)
            : undefined
        }
        className={cn(
          "pointer-events-auto flex flex-col overflow-hidden bg-surface",
          view === "home" &&
            "rounded-2xl border border-line/55 shadow-[0_8px_30px_rgba(15,23,42,0.18)] transition-transform duration-200 ease-out",
          mobileFullView
            ? "fixed inset-0 h-[100dvh] w-screen"
            : showRail
              ? "absolute inset-y-2 h-[calc(100%-16px)] w-[min(320px,86vw)]"
              : "fixed left-1.5 top-1.5 h-[calc(100dvh-12px)] w-[min(320px,86vw)]",
          mobileFullView
            ? ""
            : showRail && customWidth !== null
              ? "sm:w-[var(--sidebar-w)]"
              : showRail && isStaff
                ? "sm:w-[392px] 2xl:w-[408px]"
                : showRail
                  ? "sm:w-[360px]"
                  : "",
          showRail && "left-12",
          open
            ? view === "home"
              ? "translate-x-0"
              : ""
            : mobileFullView
              ? "pointer-events-none invisible"
              : "pointer-events-none -translate-x-[calc(100%+56px)]",
        )}
      >
        {/* Uchwyt do płynnego rozszerzania sidebara (tylko komputer: sm+) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Zmień szerokość panelu bocznego (kliknij dwukrotnie, aby przywrócić domyślną)"
          title="Przeciągnij, aby zmienić szerokość panelu (podwójny klik resetuje)"
          data-testid="sidebar-resize-handle"
          onPointerDown={handleResizeStart}
          onDoubleClick={handleResizeReset}
          className={cn(
            "absolute inset-y-0 right-0 z-30 hidden w-1.5 cursor-col-resize transition-colors",
            showRail && "sm:block",
            isResizing ? "bg-brand/60" : "hover:bg-brand/35",
          )}
        />
        {/* Górny pasek sidebara */}
        {view === "home" ? (
          <div
            className={cn(
              "flex shrink-0 items-center justify-between gap-2 border-b border-line/45 px-4 py-3",
              !showRail && "pl-16",
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Logo showName={isStaff} />
              {isDispatcher && (
                <span
                  data-testid="dispatcher-role-badge"
                  className="rounded-full bg-brand-soft px-2 py-0.5 text-2sm font-extrabold uppercase tracking-[0.08em] text-brand-ink"
                >
                  Dyspozytor
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {/* Na telefonie nie ma szyny, więc „A−” / „A+” trafiają do paska. */}
              {!showRail && onStepTextScale && (
                <>
                  <TextSizeStepButton
                    direction={-1}
                    size="sm"
                    textScale={textScale}
                    onStep={onStepTextScale}
                    testId="sidebar-text-size-down"
                  />
                  <TextSizeStepButton
                    direction={1}
                    size="sm"
                    textScale={textScale}
                    onStep={onStepTextScale}
                    testId="sidebar-text-size-up"
                  />
                </>
              )}
              {!showRail && onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  aria-label={theme === "light" ? "Włącz ciemny motyw" : "Włącz jasny motyw"}
                  title={theme === "light" ? "Włącz ciemny motyw" : "Włącz jasny motyw"}
                  className={PANEL_ICON_BUTTON}
                >
                  {theme === "light" ? (
                    <Moon className="h-4 w-4" strokeWidth={2} />
                  ) : (
                    <Sun className="h-4 w-4" strokeWidth={2} />
                  )}
                </button>
              )}
              <button
                type="button"
                data-testid="map-sidebar-close"
                onClick={onClose}
                aria-label="Zwiń panel boczny mapy"
                title="Zwiń panel boczny"
                className={PANEL_ICON_BUTTON}
              >
                <ChevronLeft className="h-4.5 w-4.5" strokeWidth={2.2} />
              </button>
            </div>
          </div>
        ) : isCustomCardView ? (
          <div
            className={cn(
              "flex shrink-0 items-center justify-between gap-2 border-b border-line/45 px-3 py-2",
              !showRail && "pl-16",
            )}
          >
            <button
              type="button"
              data-testid="map-sidebar-back"
              onClick={() => setView("home")}
              aria-label="Wróć do głównego panelu"
              className="flex h-8 shrink-0 items-center gap-1 rounded-[10px] px-2.5 text-body font-bold text-brand-ink transition-colors hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2.2} />
              Menu
            </button>
            <span className="truncate text-body font-semibold text-mute">{VIEW_TITLES[view]}</span>
            <button
              type="button"
              data-testid="map-sidebar-close"
              onClick={onClose}
              aria-label="Zwiń panel boczny mapy"
              title="Zwiń panel boczny"
              className={PANEL_ICON_BUTTON}
            >
              <ChevronLeft className="h-4.5 w-4.5" strokeWidth={2.2} />
            </button>
          </div>
        ) : (
          <div
            className={cn(
              "flex shrink-0 items-center justify-between gap-2 border-b border-line/45 px-3 py-2.5",
              !showRail && "pl-16",
            )}
          >
            <button
              type="button"
              data-testid="map-sidebar-back"
              onClick={() => setView("home")}
              aria-label="Wróć do głównego panelu"
              className="flex h-8 shrink-0 items-center gap-1 rounded-[10px] px-2.5 text-body font-bold text-brand-ink transition-colors hover:bg-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2.2} />
              Wróć
            </button>
            <h2 className="min-w-0 flex-1 truncate text-center text-lg2 font-bold text-ink">
              {VIEW_TITLES[view]}
            </h2>
            <button
              type="button"
              data-testid="map-sidebar-close"
              onClick={onClose}
              aria-label="Zwiń panel boczny mapy"
              title="Zwiń panel boczny"
              className={PANEL_ICON_BUTTON}
            >
              <ChevronLeft className="h-4.5 w-4.5" strokeWidth={2.2} />
            </button>
          </div>
        )}

        {/* ================================================================ */}
        {/*  VIEW: HOME — gładki, czytelny przegląd z podwidokami            */}
        {/* ================================================================ */}
        {view === "home" && (
          <>
            {open && onSelectBus && onSelectStop && (
              <div className="shrink-0 px-3.5 pb-1 pt-3">
                <BusSearch
                  vehicles={liveVehicles}
                  stops={busStops}
                  onSelectVehicle={onSelectBus}
                  onSelectStop={onSelectStop}
                  compact
                  showDutyStatus={isStaff}
                  isPlanner={isStaff}
                />
              </div>
            )}

            <div className="scroll-area flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 py-3">
              {/* Najważniejsze skróty z komputerowej szyny od razu po otwarciu telefonu. */}
              {!showRail && (
                <section aria-label="Skróty panelu" className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    data-testid="sidebar-nav-analytics"
                    onClick={() => setView("analytics")}
                    className="flex min-h-11 items-center gap-2 rounded-[10px] bg-brand-soft px-2.5 py-2 text-left text-body font-bold text-brand-ink"
                  >
                    <BarChart3 className="h-4 w-4 shrink-0" /> Analityka
                  </button>
                  <button
                    type="button"
                    data-testid="sidebar-nav-history"
                    onClick={() => setView("history")}
                    className="flex min-h-11 items-center gap-2 rounded-[10px] bg-brand-soft px-2.5 py-2 text-left text-body font-bold text-brand-ink"
                  >
                    <History className="h-4 w-4 shrink-0" /> Historia kursów
                  </button>
                  {onOpenLines && (
                    <button
                      type="button"
                      data-testid="sidebar-nav-lines"
                      onClick={() => {
                        onOpenLines();
                        setView("lines");
                      }}
                      className="flex min-h-11 items-center gap-2 rounded-[10px] bg-soft px-2.5 py-2 text-left text-body font-bold text-ink-soft"
                    >
                      <BusFront className="h-4 w-4 shrink-0 text-brand-ink" /> Linie autobusowe
                    </button>
                  )}
                  {onOpenKursowki && (
                    <button
                      type="button"
                      data-testid="sidebar-nav-kursowki"
                      onClick={() => {
                        onOpenKursowki();
                        setView("kursowki");
                      }}
                      className="flex min-h-11 items-center gap-2 rounded-[10px] bg-soft px-2.5 py-2 text-left text-body font-bold text-ink-soft"
                    >
                      <BusFront className="h-4 w-4 shrink-0 text-brand-ink" /> Kursówki
                    </button>
                  )}
                </section>
              )}
              {isDispatcher ? (
                <section className="flex flex-col gap-2 px-1">
                  <div className="flex items-center justify-between px-1.5">
                    <span className="text-sm2 font-semibold text-mute">Narzędzia dyspozytora</span>
                    <span className="text-2sm font-semibold text-brand-ink">
                      MZK · Nadzór ruchu
                    </span>
                  </div>

                  <div className="flex flex-col gap-1">
                    <SidebarSummaryRow
                      testId="sidebar-open-mileage"
                      icon={<Gauge className="h-4.5 w-4.5" strokeWidth={2} />}
                      title="Kalkulator km kursówki"
                      summary="Wybierz kursówkę oraz godziny od–do i oblicz przejechane km"
                      badge={
                        <span className="rounded-full bg-brand-soft px-1.5 py-0.5 text-mini font-extrabold text-brand-ink">
                          od–do
                        </span>
                      }
                      onClick={() => {
                        onOpenMileage?.();
                        setView("mileage");
                      }}
                    />

                    {onOpenKursowki && (
                      <SidebarSummaryRow
                        ariaLabel="Kursówki"
                        icon={<BusFront className="h-4.5 w-4.5" strokeWidth={2} />}
                        title="Kursówki i brygady"
                        summary="Pełne rozliczenie służb, przewoźników (MZUK / ŚKA) i GPS"
                        onClick={() => {
                          onOpenKursowki();
                          setView("kursowki");
                        }}
                      />
                    )}

                    {onOpenTripPlanner && (
                      <SidebarSummaryRow
                        testId="sidebar-open-trip-planner"
                        icon={<RouteIcon className="h-4.5 w-4.5" strokeWidth={2} />}
                        title="Wyznacz dojazd (A → B)"
                        summary={
                          tripOpen
                            ? "Aktywne wyszukiwanie trasy"
                            : "Szybkie połączenie pasażerskie z przesiadkami"
                        }
                        onClick={() => {
                          onOpenTripPlanner();
                          setView("trip");
                        }}
                      />
                    )}
                  </div>
                </section>
              ) : !isPlanner ? (
                <section className="flex flex-col gap-0.5">
                  <span className="px-2.5 pb-1 text-sm2 font-semibold text-mute">
                    Podróż i rozkłady
                  </span>

                  {onOpenTripPlanner && (
                    <SidebarSummaryRow
                      testId="sidebar-open-trip-planner"
                      icon={<RouteIcon className="h-4.5 w-4.5" strokeWidth={2} />}
                      title="Wyznacz dojazd (A → B)"
                      summary={
                        tripOpen
                          ? "Aktywne wyszukiwanie trasy"
                          : hasTripOrigin || hasTripDest
                            ? "Wybrano punkty trasy — kontynuuj"
                            : "Połączenia z przesiadkami i dojściem pieszym"
                      }
                      badge={
                        (hasTripOrigin || hasTripDest) && (
                          <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                            {hasTripOrigin && (
                              <span className="h-2 w-2 rounded-full bg-[#0891b2]" />
                            )}
                            {hasTripDest && <span className="h-2 w-2 rounded-full bg-[#e11d48]" />}
                          </span>
                        )
                      }
                      onClick={() => {
                        onOpenTripPlanner();
                        setView("trip");
                      }}
                    />
                  )}

                  {onOpenKursowki && (
                    <SidebarSummaryRow
                      ariaLabel="Kursówki"
                      icon={<BusFront className="h-4.5 w-4.5" strokeWidth={2} />}
                      title="Kursówki"
                      summary="Brygady i pełne kursy dzienne GTFS"
                      onClick={() => {
                        onOpenKursowki();
                        setView("kursowki");
                      }}
                    />
                  )}
                </section>
              ) : (
                <section className="flex flex-col gap-2 px-1">
                  <div className="flex items-center justify-between px-1.5">
                    <span className="text-sm2 font-semibold text-mute">Moduły planisty</span>
                    {engineLabel && (
                      <span className="text-2sm font-medium text-mute">{engineLabel}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {[
                      {
                        id: "planner",
                        label: "Planer",
                        icon: RouteIcon,
                        active: !kursowkiOpen && !linesOpen,
                        onClick: () => {
                          if (plannerContent) {
                            onOpenPlanner?.();
                            setView("planner");
                          } else {
                            onClose();
                            onOpenPlanner?.();
                          }
                        },
                      },
                      {
                        id: "kursowki",
                        label: "Kursówki",
                        icon: BusFront,
                        active: kursowkiOpen,
                        onClick: () => {
                          onOpenKursowki?.();
                          setView("kursowki");
                        },
                      },
                      {
                        id: "mileage",
                        label: "Kalkulator km",
                        icon: Gauge,
                        active: false,
                        onClick: () => {
                          onOpenMileage?.();
                          setView("mileage");
                        },
                      },
                      {
                        id: "nav",
                        label: "Nawigacja",
                        icon: ListOrdered,
                        active: false,
                        onClick: () => {
                          onClose();
                          onOpenSteps?.();
                        },
                      },
                      {
                        id: "fleet",
                        label: "Flota",
                        icon: Truck,
                        active: false,
                        onClick: () => {
                          onClose();
                          onOpenFleet?.();
                        },
                      },
                      {
                        id: "report",
                        label: "Raporty",
                        icon: FileSpreadsheet,
                        active: false,
                        onClick: () => {
                          onClose();
                          onOpenReport?.();
                        },
                      },
                    ].map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-label={item.label}
                          onClick={item.onClick}
                          className={cn(
                            "flex h-10 items-center gap-2 rounded-[10px] px-3 text-body font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
                            item.active
                              ? "bg-brand-soft text-brand-ink"
                              : "bg-soft/60 text-ink-soft hover:bg-soft hover:text-ink",
                          )}
                        >
                          <Icon className="h-4 w-4 shrink-0 text-brand-ink" strokeWidth={2} />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {onOpenPdf && (
                      <button
                        type="button"
                        disabled={pdfDisabled}
                        aria-label="Eksport trasy do PDF"
                        onClick={() => {
                          onClose();
                          onOpenPdf();
                        }}
                        className="flex min-h-9 items-center justify-center gap-1.5 rounded-[10px] bg-brand px-3 py-1.5 text-body font-bold leading-tight text-on-brand transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <FileDown className="h-4 w-4" />
                        Eksport PDF
                      </button>
                    )}
                    {onOpenSettings && (
                      <button
                        type="button"
                        aria-label="Darmowe źródła i informacje"
                        onClick={() => {
                          onClose();
                          onOpenSettings();
                        }}
                        className="flex min-h-9 items-center justify-center gap-1.5 rounded-[10px] bg-soft/70 px-3 py-1.5 text-body font-semibold leading-tight text-ink-soft transition-colors hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                      >
                        <Settings2 className="h-4 w-4 text-brand-ink" />
                        Źródła danych
                      </button>
                    )}
                  </div>
                </section>
              )}

              <section className="flex flex-col gap-0.5">
                <span className="px-2.5 pb-1 text-sm2 font-semibold text-mute">Szybki dostęp</span>
                <SidebarSummaryRow
                  testId="sidebar-favorite-stops"
                  icon={<Heart className="h-4.5 w-4.5" strokeWidth={2} />}
                  title="Ulubione przystanki"
                  summary={
                    favoriteTotal
                      ? `${favoriteStops.length} przystanków · ${favoriteBuses.length} autobusów · ${favoriteLines.length} linii`
                      : "Zapisz przystanki, autobusy i linie"
                  }
                  badge={
                    favoriteTotal > 0 ? (
                      <span className="metric rounded-full bg-brand-soft px-1.5 py-0.5 text-mini font-bold text-brand-ink">
                        {favoriteTotal}
                      </span>
                    ) : undefined
                  }
                  onClick={() => setView("favorites")}
                />
              </section>

              {/* Ustawienia — rozmiar tekstu (A− / A+) i gładka lista skrótów do
                  pojedynczych widoków. Rozmiar tekstu jest opisany słowami i ma
                  nazwę stopnia, bo same ikony nie mówią, co się zmieni. */}
              <section className="flex flex-col gap-0.5">
                <span className="px-2.5 pb-1 text-sm2 font-semibold text-mute">Ustawienia</span>

                {onStepTextScale && (
                  <TextSizeControl textScale={textScale} onStep={onStepTextScale} />
                )}

                <SidebarSummaryRow
                  testId="sidebar-nav-visibility"
                  icon={<Eye className="h-4.5 w-4.5" strokeWidth={2} />}
                  title="Widoczność na mapie"
                  summary={stopsSummary}
                  onClick={() => setView("visibility")}
                />

                <SidebarSummaryRow
                  testId="sidebar-nav-location"
                  icon={<LocateFixed className="h-4.5 w-4.5" strokeWidth={2} />}
                  title="Moja lokalizacja GPS"
                  summary={locationSummary}
                  onClick={() => setView("location")}
                />
              </section>
            </div>

            {!showRail || isStaff ? (
              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line/45 px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={onHome}
                  aria-label="Wróć do widoku Wałbrzycha"
                  className="flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-soft/75 px-3 py-1.5 text-body font-semibold leading-tight text-ink-soft transition-colors hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                >
                  <Crosshair className="h-3.5 w-3.5 shrink-0 text-brand-ink" />
                  Widok Wałbrzycha
                </button>

                {/*
                  Wejście do logowania służbowego dla pasażera.

                  Wcześniej jedyną drogą był adres `?planista=1`. W zainstalowanej
                  aplikacji (PWA) nie ma paska adresu, więc planista nie miał jak
                  się zalogować — a to była realna blokada, nie kosmetyka.

                  Świadomie w stopce, jako sama ikona: widok pasażera nie może
                  reklamować planisty (pilnuje tego `test-dispatcher-mileage`),
                  a to narzędzie dla służb, nie funkcja dla podróżnego. Ikona ma
                  `aria-label`, więc czytnik ekranu nazywa ją wprost.
                */}
                {!isStaff && onOpenStaffLogin && (
                  <button
                    type="button"
                    data-testid="sidebar-open-staff-login"
                    onClick={onOpenStaffLogin}
                    aria-label="Logowanie służbowe (Planista / Dyspozytor)"
                    title="Logowanie służbowe (Planista / Dyspozytor)"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-soft/75 text-ink-mute transition-colors hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                  >
                    <LogIn className="h-4 w-4" strokeWidth={2} />
                  </button>
                )}

                {isStaff && onRoleChange && (
                  <button
                    type="button"
                    data-testid="role-logout-button"
                    onClick={() => {
                      onClose();
                      onRoleChange("traveler");
                    }}
                    title={
                      isDispatcher
                        ? "Profil Dyspozytor — wyloguj do widoku pasażera"
                        : "Profil Planista — przełącz na widok użytkownika"
                    }
                    className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-[10px] bg-soft/75 px-3 py-1.5 text-body font-semibold leading-tight text-ink-soft transition-colors hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                  >
                    <LogOut className="h-3.5 w-3.5 text-brand-ink" />
                    {isDispatcher ? "Dyspozytor · Wyloguj" : "Planista · Wyloguj"}
                  </button>
                )}
              </div>
            ) : null}
          </>
        )}

        {view === "favorites" && (
          <div
            role="region"
            aria-label="Ulubione przystanki, autobusy i linie"
            data-testid="favorite-stops-list"
            className="scroll-area flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3"
          >
            {onToggleFavoritesOnly && (
              <section className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-2.5">
                <h3 className="mb-1 text-mini font-extrabold uppercase tracking-wide text-rose-600">
                  Autobusy na mapie
                </h3>
                <button
                  type="button"
                  data-testid="map-buses-favorites-toggle"
                  aria-pressed={favoritesOnly}
                  aria-label={
                    favoritesOnly
                      ? `Pokaż wszystkie autobusy (filtr ulubionych włączony, ${favoriteBusCount})`
                      : `Pokaż na mapie tylko ulubione autobusy (${favoriteBusCount})`
                  }
                  title={
                    favoritesOnly
                      ? "Pokaż wszystkie autobusy"
                      : "Pokaż na mapie tylko ulubione autobusy"
                  }
                  onClick={() => onToggleFavoritesOnly(!favoritesOnly)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-2sm font-bold transition-colors",
                    favoritesOnly
                      ? "bg-rose-500/15 text-rose-600"
                      : "text-ink-soft hover:bg-surface/70",
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <Heart
                      className="h-3.5 w-3.5 shrink-0 text-rose-600"
                      fill={favoritesOnly ? "currentColor" : "none"}
                    />
                    {favoriteBusCount}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-1.5 py-0.5 text-tiny font-extrabold uppercase",
                      favoritesOnly ? "bg-rose-600 text-white" : "bg-soft text-mute",
                    )}
                  >
                    {favoritesOnly ? "mapa" : "wszystkie"}
                  </span>
                </button>
                {favoriteBuses.length === 0 && (
                  <p className="mt-1 px-1 text-2sm leading-snug text-mute">
                    Nie masz jeszcze ulubionych autobusów — dodaj je sercem w karcie GPS na żywo.
                  </p>
                )}
              </section>
            )}

            {(activeFavoriteStop || activeFavoriteBus || activeFavoriteLine) && (
              <section className="rounded-xl border border-brand/20 bg-brand-soft/45 p-2.5">
                <h3 className="mb-1.5 text-2sm font-extrabold uppercase tracking-wide text-brand-ink">
                  Dodaj bieżący wybór
                </h3>
                {activeFavoriteStop && (
                  <button
                    type="button"
                    onClick={() => onToggleFavoriteStop?.(activeFavoriteStop)}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm2 font-bold text-ink hover:bg-surface/70"
                  >
                    <Heart
                      className="h-3.5 w-3.5 shrink-0 text-rose-600"
                      fill={activeFavoriteStopIsSaved ? "currentColor" : "none"}
                    />
                    {activeFavoriteStopIsSaved ? "Usuń" : "Dodaj"} przystanek:{" "}
                    {activeFavoriteStop.name}
                  </button>
                )}
                {activeFavoriteBus && (
                  <button
                    type="button"
                    onClick={() => onToggleFavoriteBus?.(activeFavoriteBus)}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm2 font-bold text-ink hover:bg-surface/70"
                  >
                    <Heart
                      className="h-3.5 w-3.5 shrink-0 text-rose-600"
                      fill={
                        favoriteBuses.some((bus) => bus.vehicleId === activeFavoriteBus.vehicleId)
                          ? "currentColor"
                          : "none"
                      }
                    />
                    {favoriteBuses.some((bus) => bus.vehicleId === activeFavoriteBus.vehicleId)
                      ? "Usuń"
                      : "Dodaj"}{" "}
                    autobus {activeFavoriteBus.vehicleId} · linia {activeFavoriteBus.routeName}
                  </button>
                )}
                {activeFavoriteLine && (
                  <button
                    type="button"
                    onClick={() => onToggleFavoriteLine?.(activeFavoriteLine)}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm2 font-bold text-ink hover:bg-surface/70"
                  >
                    <Heart
                      className="h-3.5 w-3.5 shrink-0 text-rose-600"
                      fill={
                        favoriteLines.some(
                          (line) => line.shortName === activeFavoriteLine.shortName,
                        )
                          ? "currentColor"
                          : "none"
                      }
                    />
                    {favoriteLines.some((line) => line.shortName === activeFavoriteLine.shortName)
                      ? "Usuń"
                      : "Dodaj"}{" "}
                    linię {activeFavoriteLine.shortName}
                  </button>
                )}
              </section>
            )}

            <section aria-label="Ulubione przystanki" className="flex flex-col gap-1.5">
              <h3 className="px-1 text-2sm font-extrabold uppercase tracking-wide text-mute">
                Przystanki · {favoriteStops.length}
              </h3>
              {favoriteStops.length === 0 ? (
                <p className="rounded-xl bg-soft/65 p-3 text-sm2 text-mute">
                  Dodaj sercem z karty przystanku.
                </p>
              ) : (
                favoriteStops.map((stop, index) => (
                  <div
                    key={`${stop.id}-${index}`}
                    className="flex items-stretch gap-1 rounded-xl border border-line/55 bg-surface"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectStop?.(stop)}
                      aria-label={`Pokaż przystanek ${stop.name}`}
                      className="min-w-0 flex-1 rounded-l-xl px-3 py-2.5 text-left transition-colors hover:bg-soft/70"
                    >
                      <span className="block truncate text-body font-bold text-ink">
                        {stop.name}
                        {stop.ref ? ` · stan. ${stop.ref}` : ""}
                      </span>
                      <span className="mt-0.5 block truncate text-2sm text-mute">
                        {stop.lines.length
                          ? `Linie ${stop.lines.slice(0, 8).join(", ")}${stop.lines.length > 8 ? "…" : ""}`
                          : "Rozkład Wałbrzycha"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleFavoriteStop?.(stop)}
                      aria-label={`Usuń przystanek ${stop.name} z ulubionych`}
                      title="Usuń z ulubionych"
                      className="grid w-10 shrink-0 place-items-center rounded-r-xl text-rose-600 transition-colors hover:bg-rose-500/10"
                    >
                      <Heart className="h-4 w-4" fill="currentColor" />
                    </button>
                  </div>
                ))
              )}
            </section>

            <section aria-label="Ulubione autobusy" className="flex flex-col gap-1.5">
              <h3 className="px-1 text-2sm font-extrabold uppercase tracking-wide text-mute">
                Autobusy · {favoriteBuses.length}
              </h3>
              {favoriteBuses.length === 0 ? (
                <p className="rounded-xl bg-soft/65 p-3 text-sm2 text-mute">
                  Dodaj autobus z jego karty GPS na żywo.
                </p>
              ) : (
                favoriteBuses.map((bus) => {
                  const sights = bus.sightings ?? [];
                  const latest = sights.at(-1);
                  const periods = sightingLinePeriods(sights);
                  const changedLine = new Set(periods.map((period) => period.line)).size > 1;
                  // Na dziś: „linia 5 od 05:30 do 16:00, potem 18 od 16:00”.
                  // Starsze dni zostają w nagłówku jako „N dni · linia …”.
                  const today = periods.at(-1)?.day;
                  const todaySightings = today
                    ? sights.filter((sight) => warsawDayKey(sight.at) === today)
                    : [];
                  return (
                    <div
                      key={bus.vehicleId}
                      className="rounded-xl border border-line/55 bg-surface"
                      data-testid="favorite-bus-item"
                    >
                      <div className="flex items-stretch gap-1">
                        <button
                          type="button"
                          onClick={() => onSelectFavoriteBus?.(bus)}
                          aria-label={`Pokaż autobus ${bus.vehicleId}`}
                          className="min-w-0 flex-1 rounded-l-xl px-3 py-2.5 text-left hover:bg-soft/70"
                        >
                          <span className="block truncate text-body font-bold text-ink">
                            Autobus {bus.vehicleId} · linia {bus.routeName || "—"}
                          </span>
                          <span className="mt-0.5 block truncate text-2sm text-mute">
                            {bus.operatorName} · ostatni sygnał{" "}
                            {new Date(bus.lastSeen).toLocaleString("pl-PL")}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleFavoriteBusItem?.(bus)}
                          aria-label={`Usuń autobus ${bus.vehicleId} z ulubionych`}
                          className="grid w-10 shrink-0 place-items-center rounded-r-xl text-rose-600 hover:bg-rose-500/10"
                        >
                          <Heart className="h-4 w-4" fill="currentColor" />
                        </button>
                      </div>
                      <div
                        className="border-t border-line/45 px-3 py-1.5"
                        data-testid="favorite-bus-log"
                      >
                        <p className="text-2sm font-semibold text-ink-soft">
                          <span className="text-mute">Ostatnio widziany: </span>
                          {latest ? describeSighting(latest) : "brak zapisanych sygnałów"}
                        </p>
                        {periods.length > 0 && (
                          <p
                            className="mt-0.5 text-2sm leading-snug text-mute"
                            data-testid="favorite-bus-line-periods"
                          >
                            {describeLinePeriods(todaySightings)}
                          </p>
                        )}
                        {changedLine && (
                          <p
                            className="mt-0.5 text-2sm font-semibold text-brand-ink"
                            data-testid="favorite-bus-line-change"
                          >
                            Linia zmieniła się w ciągu dnia — widać to w okresach powyżej.
                          </p>
                        )}
                        {sights.length > 1 && (
                          <details className="mt-0.5">
                            <summary className="cursor-pointer text-2sm font-bold text-brand-ink">
                              Historia ({sights.length}) — kiedy i na jakiej linii
                            </summary>
                            <ul className="mt-1 flex flex-col gap-0.5">
                              {[...sights].reverse().map((sight, index) => (
                                <li
                                  key={`${sight.at}-${index}`}
                                  className="flex items-baseline justify-between gap-2 text-2sm text-ink-soft"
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
                      </div>
                    </div>
                  );
                })
              )}
            </section>

            <section aria-label="Ulubione linie" className="flex flex-col gap-1.5">
              <h3 className="px-1 text-2sm font-extrabold uppercase tracking-wide text-mute">
                Linie · {favoriteLines.length}
              </h3>
              {favoriteLines.length === 0 ? (
                <p className="rounded-xl bg-soft/65 p-3 text-sm2 text-mute">
                  Dodaj linię sercem na liście linii.
                </p>
              ) : (
                favoriteLines.map((line) => (
                  <div
                    key={line.shortName}
                    className="flex items-stretch gap-1 rounded-xl border border-line/55 bg-surface"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectFavoriteLine?.(line)}
                      aria-label={`Otwórz linię ${line.shortName}`}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-l-xl px-3 py-2 text-left hover:bg-soft/70"
                    >
                      <span
                        className="metric grid min-w-9 place-items-center rounded-md px-1.5 py-1 text-sm2 font-extrabold"
                        style={{ backgroundColor: line.color, color: line.textColor ?? "#fff" }}
                      >
                        {line.shortName}
                      </span>
                      <span className="truncate text-sm2 font-semibold text-ink">
                        {line.longName}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleFavoriteLine?.(line)}
                      aria-label={`Usuń linię ${line.shortName} z ulubionych`}
                      className="grid w-10 shrink-0 place-items-center rounded-r-xl text-rose-600 hover:bg-rose-500/10"
                    >
                      <Heart className="h-4 w-4" fill="currentColor" />
                    </button>
                  </div>
                ))
              )}
            </section>
          </div>
        )}

        {/* ================================================================ */}
        {/*  EMBEDDED APP VIEWS (Planer, Dojazd, Linie, Kursówki, Przystanek) */}
        {/* ================================================================ */}
        {plannerContent ? (
          <div
            className={
              view === "planner"
                ? "flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas"
                : "hidden"
            }
          >
            {plannerContent}
          </div>
        ) : null}
        {mileageContent ? (
          <div
            className={
              view === "mileage"
                ? "scroll-area flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas p-3"
                : "hidden"
            }
          >
            {mileageContent}
          </div>
        ) : null}
        {view === "trip" && tripContent}
        {view === "lines" && linesContent}
        {view === "kursowki" && kursowkiContent}
        {view === "analytics" && analyticsContent}
        {view === "history" && historyContent}
        {view === "stop" && stopContent}
        {busContent ? (
          <div
            className={view === "bus" ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "hidden"}
          >
            {busContent}
          </div>
        ) : null}
        {view === "course" && courseContent}

        {/* ================================================================ */}
        {/*  FOCUSED SETTING 1: WIDOCZNOŚĆ NA MAPIE                          */}
        {/* ================================================================ */}
        {view === "visibility" && (
          <div
            role="region"
            aria-label="Ustawienia widoczności"
            className="scroll-area flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3.5 py-3.5"
          >
            <div>
              <span className="px-1 text-sm2 font-semibold text-mute">Przystanki autobusowe</span>
              <div className="mt-2 flex gap-1 rounded-xl bg-soft p-1">
                {stopOptions.map((option) => {
                  const Icon = option.icon;
                  const active = stopsValue === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onVisibilityChange({ stops: option.id })}
                      className={cn(
                        "flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-body font-bold leading-tight transition-colors",
                        active ? "bg-surface text-brand-ink shadow-xs" : "text-mute hover:text-ink",
                      )}
                    >
                      <Icon className="h-4 w-4" strokeWidth={2} />
                      {option.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={onRefreshBusStops}
                disabled={busLoading}
                aria-label="Pobierz przystanki dla bieżącego widoku mapy"
                className="mt-2.5 flex min-h-9.5 w-full items-center justify-center gap-2 rounded-xl bg-soft/80 px-3 py-1.5 text-body font-semibold leading-tight text-ink transition-colors hover:bg-soft disabled:opacity-45"
              >
                {busLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-brand-ink" />
                ) : (
                  <Bus className="h-4 w-4 text-brand-ink" />
                )}
                <span>Odśwież przystanki w kadrze ({mapStopCount})</span>
              </button>
            </div>

            <div className="flex flex-col gap-1 border-t border-line/45 pt-3.5">
              <span className="px-1 pb-1 text-sm2 font-semibold text-mute">
                Oznaczenia autobusów GPS
              </span>
              <SidebarSwitch
                label="Pokaż autobusy na mapie"
                checked={visibility.liveBuses}
                onChange={(next) => onVisibilityChange({ liveBuses: next })}
              />
              <SidebarSwitch
                label="Kursówka nad pojazdem"
                hint="Widoczna na znaczniku pojazdu na mapie (np. 15/01)"
                checked={visibility.busKursowka}
                onChange={(next) => onVisibilityChange({ busKursowka: next })}
              />
              <SidebarSwitch
                label="Numer taborowy wozu"
                hint="Widoczny na znaczniku pojazdu na mapie (np. #340)"
                checked={visibility.busVehicleNumber}
                onChange={(next) => onVisibilityChange({ busVehicleNumber: next })}
              />
            </div>

            {isPlanner && (
              <div className="flex flex-col gap-1 border-t border-line/45 pt-3.5">
                <span className="px-1 pb-1 text-sm2 font-semibold text-mute">Warstwy planisty</span>
                <SidebarSwitch
                  label={`Sygnalizacja świetlna${signalCount > 0 ? ` (${signalCount})` : ""}`}
                  checked={visibility.trafficSignals}
                  onChange={(next) => onVisibilityChange({ trafficSignals: next })}
                />
                <SidebarSwitch
                  label={`Miejsca na zawrotkę${turnaroundCount > 0 ? ` (${turnaroundCount})` : ""}`}
                  hint="Dla wozów od 12 m"
                  checked={visibility.turnarounds}
                  onChange={(next) => onVisibilityChange({ turnarounds: next })}
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => onVisibilityChange({ ...DEFAULT_VISIBILITY })}
              className="mt-auto rounded-xl bg-soft/75 py-2.5 text-body font-semibold text-ink-soft transition-colors hover:bg-soft hover:text-ink"
            >
              Przywróć domyślne ustawienia
            </button>
          </div>
        )}

        {/* ================================================================ */}
        {/*  FOCUSED SETTING 2: MOJA LOKALIZACJA GPS                         */}
        {/* ================================================================ */}
        {view === "location" && (
          <div
            aria-label="Twoja lokalizacja i prędkość"
            data-testid="user-location-hud"
            className="scroll-area flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3.5 py-3.5"
          >
            <button
              type="button"
              onClick={onLocate}
              aria-label="Wycentruj na mojej lokalizacji w panelu"
              className={cn(
                "flex h-10 w-full items-center justify-center gap-2 rounded-xl text-body font-bold transition-colors",
                followingUser ? "bg-brand text-on-brand" : "bg-soft/85 text-ink hover:bg-soft",
              )}
            >
              <LocateFixed className="h-4 w-4" strokeWidth={2.1} />
              {followingUser
                ? "Śledzenie Twojej pozycji włączone"
                : "Wycentruj i śledź moją pozycję"}
            </button>

            {locationStatus === "requesting" && !userLocation ? (
              <div className="flex items-center gap-2.5 rounded-xl bg-soft/65 p-4 text-body text-ink-soft">
                <Loader2 className="h-4.5 w-4.5 animate-spin text-brand-ink" />
                Szukam sygnału GPS Twojego urządzenia…
              </div>
            ) : locationStatus === "denied" || locationStatus === "unavailable" ? (
              <div className="flex items-start gap-2.5 rounded-xl bg-warning-soft/80 p-4 text-body leading-relaxed text-warning">
                <LocateOff className="mt-0.5 h-4.5 w-4.5 shrink-0" />
                <div>
                  {locationStatus === "denied"
                    ? "Dostęp do lokalizacji został zablokowany w przeglądarce."
                    : "Ta przeglądarka nie udostępnia odbiornika GPS."}
                  {locationStatus === "denied" && (
                    <button
                      type="button"
                      onClick={onRetryLocation}
                      className="mt-1.5 block font-bold underline"
                    >
                      Spróbuj ponownie włączyć GPS
                    </button>
                  )}
                </div>
              </div>
            ) : userLocation ? (
              <div className="flex flex-col gap-3">
                <div className="rounded-2xl bg-soft/65 p-4">
                  <span className="block text-sm2 font-semibold text-mute">Aktualna prędkość</span>
                  <p className="mt-1 flex items-baseline gap-1.5 leading-none">
                    <span
                      className="metric text-4xl2 font-extrabold text-ink"
                      data-testid="user-speed"
                    >
                      {userLocation.speedKmh === null
                        ? "—"
                        : formatUserSpeed(userLocation.speedKmh)}
                    </span>
                    <span className="text-md font-semibold text-mute">km/h</span>
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-soft/55 p-3.5">
                    <span className="block text-2sm font-semibold text-mute">Kierunek ruchu</span>
                    <span
                      className="metric mt-1 flex items-center gap-1.5 text-lg2 font-bold text-ink"
                      data-testid="user-heading"
                    >
                      {userLocation.heading !== null ? (
                        <>
                          <Navigation
                            className="h-4 w-4 shrink-0 text-brand-ink"
                            style={{
                              transform: `rotate(${userLocation.heading - 45}deg)`,
                            }}
                          />
                          {compassLabel(userLocation.heading)} {Math.round(userLocation.heading)}°
                        </>
                      ) : (
                        <span className="text-body font-medium text-mute">
                          {moving ? "—" : "stoisz"}
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="rounded-xl bg-soft/55 p-3.5">
                    <span className="block text-2sm font-semibold text-mute">Dokładność GPS</span>
                    <span
                      className={cn(
                        "metric mt-1 block text-lg2 font-bold",
                        weak ? "text-warning" : "text-ink",
                      )}
                      data-testid="user-accuracy"
                    >
                      ±{Math.round(userLocation.accuracy)} m
                    </span>
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-y-2.5 border-t border-line/45 px-1 pt-3 text-body">
                  <dt className="text-mute">Prędkość maks.</dt>
                  <dd className="metric text-right font-bold text-ink">
                    {formatUserSpeed(userLocation.maxSpeedKmh)} km/h
                  </dd>
                  <dt className="text-mute">Przebyty dystans</dt>
                  <dd className="metric text-right font-bold text-ink">
                    {formatDistanceCompact(userLocation.distanceM)}
                  </dd>
                  {userLocation.altitude !== null && (
                    <>
                      <dt className="text-mute">Wysokość</dt>
                      <dd className="metric text-right font-bold text-ink">
                        {Math.round(userLocation.altitude)} m n.p.m.
                      </dd>
                    </>
                  )}
                </dl>

                <UserLocationFreshnessWarning userLocation={userLocation} weak={weak} />
              </div>
            ) : (
              <p className="rounded-xl bg-soft/65 p-4 text-body leading-relaxed text-mute">
                Kliknij przycisk powyżej, aby sprawdzić prędkość, kierunek i dokładność GPS
                urządzenia.
              </p>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

const MapInfoSidebar = memo(MapInfoSidebarInner);
export default MapInfoSidebar;
