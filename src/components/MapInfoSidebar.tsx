import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Bell,
  BellOff,
  Bus,
  BusFront,
  ChevronLeft,
  EyeOff,
  FileDown,
  FileSpreadsheet,
  Gauge,
  Heart,
  ListOrdered,
  Loader2,
  LocateFixed,
  LocateOff,
  UserRound,
  LogOut,
  Menu,
  Moon,
  Navigation,
  Route as RouteIcon,
  Sun,
  Truck,
  Users,
  BarChart3,
  History,
  Settings,
} from "lucide-react";
import { getRoleDisplayName, isAdministratorRole, isStaffRole } from "@/lib/stores/rolePreferences";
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
import { Logo } from "./UI";
import { SidebarViewBoundary } from "./SidebarViewBoundary";
import { TextSizeControl } from "./TextSizeControls";
import type { TextSizeStepDirection } from "./TextSizeControls";
import type { TextScaleLevel } from "@/lib/textScale";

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
  | "newRoutes"
  | "stop"
  | "bus"
  | "course"
  | "settings"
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
  history: "Historia",
  newRoutes: "Nowe trasy (nieautoryzowane)",
  stop: "Przystanek",
  bus: "Autobus na żywo",
  course: "Przebieg kursu",
  settings: "Ustawienia",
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

function StaffAccountSettings({
  isStaff,
  roleName,
  onOpenStaffLogin,
  onLogoutStaff,
}: {
  isStaff: boolean;
  roleName: string;
  onOpenStaffLogin?: () => void;
  onLogoutStaff?: () => void | Promise<void>;
}) {
  const [loggingOut, setLoggingOut] = useState(false);

  const logout = async () => {
    if (loggingOut || !onLogoutStaff) return;
    setLoggingOut(true);
    try {
      await onLogoutStaff();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <section
      aria-label="Konto służbowe"
      data-testid="staff-account-settings"
      className="flex flex-col gap-1 border-b border-line/45 pb-3.5"
    >
      <div className="flex items-start gap-3 px-1">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-soft text-brand-ink">
          <UserRound className="h-4.5 w-4.5" strokeWidth={2} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-md font-extrabold text-ink">Konto służbowe</h3>
          <p className="mt-0.5 text-sm2 leading-snug text-mute">
            {isStaff
              ? `Zalogowano jako ${roleName}. Sesja jest weryfikowana w bazie D1.`
              : "Logowanie wyłącznie kontem zapisanym w bazie D1."}
          </p>
        </div>
      </div>
      {isStaff
        ? onLogoutStaff && (
            <button
              type="button"
              data-testid="settings-staff-logout"
              onClick={() => void logout()}
              disabled={loggingOut}
              className="mt-2 flex ctl-h-10 w-full items-center justify-center gap-2 rounded-xl bg-soft px-3 text-body font-bold text-ink transition-colors hover:bg-soft/70 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              {loggingOut ? "Wylogowywanie…" : "Wyloguj"}
            </button>
          )
        : onOpenStaffLogin && (
            <button
              type="button"
              data-testid="settings-staff-login"
              onClick={onOpenStaffLogin}
              className="mt-2 flex ctl-h-10 w-full items-center justify-center gap-2 rounded-xl bg-brand px-3 text-body font-bold text-on-brand transition-opacity hover:opacity-95"
            >
              <UserRound className="h-4 w-4" aria-hidden="true" />
              Zaloguj się
            </button>
          )}
    </section>
  );
}

function SidebarNavItem({
  icon,
  title,
  onClick,
  testId,
  badge,
  disabled = false,
}: {
  icon: ReactNode;
  title: string;
  onClick: () => void;
  testId?: string;
  badge?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      className="sidebar-nav-item group flex ctl-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-body font-semibold text-ink transition-colors hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-40"
    >
      <span
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-soft text-brand-ink"
        aria-hidden="true"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">{title}</span>
      {badge}
    </button>
  );
}

const RailExpandedContext = createContext(false);

function RailButton({
  icon,
  label,
  ariaLabel,
  active,
  dotColor,
  onClick,
  testId,
  disabled,
}: {
  icon: ReactNode;
  /** Widoczny tekst wiersza (i domyślna nazwa dostępna). */
  label: string;
  /**
   * Pełna nazwa dostępna, gdy widoczny tekst jest skrótem („A+”). Musi
   * **zawierać** widoczny tekst — inaczej czytnik i sterowanie głosem
   * rozjeżdżają się z tym, co widać (WCAG 2.5.3).
   */
  ariaLabel?: string;
  active?: boolean;
  dotColor?: string;
  onClick: () => void;
  testId?: string;
  /** Przyciski „A−” / „A+” wyłączają się na końcach zakresu. */
  disabled?: boolean;
}) {
  const expanded = useContext(RailExpandedContext);
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={ariaLabel ?? label}
      aria-pressed={active}
      title={ariaLabel ?? label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "relative flex ctl-h-9 shrink-0 items-center rounded-[10px] text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-soft",
        expanded ? "w-full justify-start text-left" : "w-9 justify-center",
        active ? "bg-brand-soft text-brand-ink" : "text-ink-soft hover:bg-soft hover:text-ink",
      )}
    >
      {active && (
        <span
          aria-hidden="true"
          className="absolute -left-1.5 top-2 h-5 w-1 rounded-r-full bg-brand"
        />
      )}
      <span className="grid h-9 w-9 shrink-0 place-items-center">{icon}</span>
      {/*
        Etykieta wiersza w **jednej linii**: przy „A+” napisy typu „Historia
        kursów (do 30 dni)” łamały się na 3–4 wiersze, a ikona zostawała
        w pionie na środku wysokiego pudełka — panel wyglądał jak rozsypany.
        `truncate` trzyma stałą wysokość wiersza; pełna treść jest w `title`
        i `aria-label`.
      */}
      {expanded && (
        <span className="min-w-0 flex-1 truncate pr-2 text-sm2 font-semibold">
          {label.replace(/^Panel: /, "")}
        </span>
      )}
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
  /** Otwiera okno zarządzania kontami służbowymi (D1). */
  onOpenUserAccounts?: () => void;
  /** Logowanie jest dostępne wyłącznie w widoku Ustawień. */
  onOpenStaffLogin?: () => void;
  /** Wylogowanie i usunięcie lokalnej sesji; również tylko w Ustawieniach. */
  onLogoutStaff?: () => void | Promise<void>;
  onOpenSteps?: () => void;
  onOpenFleet?: () => void;
  onOpenReport?: () => void;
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
  onToggleFavoriteBusNotify?: (vehicleId: string) => void;
  onAddFavoriteBusNotify?: (vehicleId: string) => void;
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
  newRoutesContent?: ReactNode;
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
  isPlanner,
  isDispatcher = role === "dispatcher",
  theme = "light",
  onToggleTheme,
  textScale = "default",
  onStepTextScale,
  onOpenKursowki,
  onOpenLines,
  onOpenPlanner,
  onOpenUserAccounts,
  onOpenStaffLogin,
  onLogoutStaff,
  onOpenMileage,
  onOpenSteps,
  onOpenFleet,
  onOpenReport,
  onOpenPdf,
  pdfDisabled = true,
  isRouting = false,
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
  onToggleFavoriteBusNotify,
  onAddFavoriteBusNotify,
  onToggleFavoriteLine,
  onSelectFavoriteBus,
  onSelectFavoriteLine,
  onSelectStop,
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
  locationStatus,
  userLocation,
  followingUser,
  onLocate,
  onRetryLocation,
  hasTripOrigin = false,
  hasTripDest = false,
  onOpenTripPlanner,
  routeReady = false,
  plannerContent,
  mileageContent,
  tripContent,
  linesContent,
  kursowkiContent,
  analyticsContent,
  historyContent,
  newRoutesContent,
  stopContent,
  busContent,
  courseContent,
}: MapInfoSidebarProps) {
  const isStaff = isStaffRole(role);
  const isAdministrator = isAdministratorRole(role);
  const roleName = getRoleDisplayName(role);
  const [internalView, setInternalView] = useState<SidebarView>(initialView);
  const [menuOverlayOpen, setMenuOverlayOpen] = useState(false);
  const [railExpanded, setRailExpanded] = useState(false);
  const [newFavBusId, setNewFavBusId] = useState("");
  useEffect(() => {
    if (!open || showRail) setMenuOverlayOpen(false);
  }, [open, showRail]);
  // Stare linki /widocznosc i zapamiętane widoki otwierają teraz zębatkę.
  const requestedView = controlledView ?? internalView;
  const view = requestedView === "visibility" ? "settings" : requestedView;

  const setView = useCallback(
    (next: SidebarView) => {
      setMenuOverlayOpen(false);
      setInternalView(next);
      onViewChange?.(next);
    },
    [onViewChange],
  );

  const setOpen = (next: boolean) => {
    if (next) {
      onOpenChange?.(true);
    } else {
      onClose();
    }
  };

  const handleRailSelect = (targetView: SidebarView) => {
    setRailExpanded(false);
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
    if (!open && !railExpanded) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.repeat ||
        event.defaultPrevented ||
        event.isComposing ||
        document.querySelector('dialog[open], [aria-modal="true"]')
      )
        return;
      if (
        event.target instanceof window.HTMLElement &&
        event.target.closest("input, textarea, select, [contenteditable=true]")
      )
        return;
      event.preventDefault();
      if (railExpanded) {
        setRailExpanded(false);
      } else if (menuOverlayOpen) {
        setMenuOverlayOpen(false);
      } else if (view !== "home" && !showRail && view !== "newRoutes") {
        setView("home");
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [open, view, onClose, setView, menuOverlayOpen, railExpanded, showRail]);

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

  // Dedicated embedded views (planner, stop, bus, course) manage their own rich headers,
  // so we give them a clean slim navigation strip at top ("← Menu" + "Zwiń").
  const isCustomCardView =
    view === "planner" || view === "stop" || view === "bus" || view === "course";
  // Tylko menu jest wysuwaną szufladą. Pozostałe widoki na telefonie są pełnoekranowe.
  const mobileFullView = !showRail && view !== "home";
  const analyticsFullView = showRail && view === "analytics";

  const homeContent = (
    <>
      <div
        className={cn(
          "scroll-area min-h-0 flex-1 overflow-y-auto px-3 py-3",
          !showRail && "px-2.5 py-2",
        )}
        data-testid="sidebar-sections"
        data-mobile-menu={!showRail ? "true" : undefined}
      >
        <nav
          aria-label="Funkcje mapy"
          data-testid="sidebar-navigation"
          className="flex flex-col gap-0.5"
        >
          {onOpenTripPlanner && (
            <SidebarNavItem
              testId="sidebar-open-trip-planner"
              icon={<RouteIcon className="h-4 w-4" />}
              title="Wyznacz dojazd (A → B)"
              onClick={() => {
                onOpenTripPlanner();
                setView("trip");
              }}
            />
          )}
          {onOpenLines && (
            <SidebarNavItem
              testId="sidebar-nav-lines"
              icon={<Bus className="h-4 w-4" />}
              title="Linie autobusowe"
              onClick={() => {
                onOpenLines();
                setView("lines");
              }}
            />
          )}
          {onOpenKursowki && (
            <SidebarNavItem
              testId="sidebar-nav-kursowki"
              icon={<BusFront className="h-4 w-4" />}
              title="Kursówki i brygady"
              onClick={() => {
                onOpenKursowki();
                setView("kursowki");
              }}
            />
          )}
          {isPlanner && (
            <SidebarNavItem
              testId="sidebar-nav-analytics"
              icon={<BarChart3 className="h-4 w-4" />}
              title="Analityka"
              onClick={() => setView("analytics")}
            />
          )}
          {isStaff && (
            <SidebarNavItem
              testId="sidebar-nav-history"
              icon={<History className="h-4 w-4" />}
              title="Historia"
              onClick={() => setView("history")}
            />
          )}
          <SidebarNavItem
            testId="sidebar-nav-new-routes"
            icon={<RouteIcon className="h-4 w-4" />}
            title="Nowe trasy (nieautoryzowane)"
            onClick={() => setView("newRoutes")}
          />
          <SidebarNavItem
            testId="sidebar-favorite-stops"
            icon={<Heart className="h-4 w-4" />}
            title="Ulubione"
            onClick={() => setView("favorites")}
            badge={
              favoriteTotal > 0 ? (
                <span className="metric text-mini text-mute">{favoriteTotal}</span>
              ) : undefined
            }
          />
          {isPlanner && (
            <SidebarNavItem
              icon={<RouteIcon className="h-4 w-4" />}
              testId="sidebar-nav-planner"
              title="Planer tras"
              onClick={() => {
                onOpenPlanner?.();
                setView("planner");
              }}
            />
          )}
          {isStaff && onOpenMileage && (
            <SidebarNavItem
              testId="sidebar-open-mileage"
              icon={<Gauge className="h-4 w-4" />}
              title="Kalkulator km kursówki"
              onClick={() => {
                onOpenMileage();
                setView("mileage");
              }}
            />
          )}
          {isPlanner && onOpenSteps && (
            <SidebarNavItem
              icon={<ListOrdered className="h-4 w-4" />}
              title="Nawigacja"
              onClick={() => {
                onClose();
                onOpenSteps();
              }}
            />
          )}
          {isPlanner && onOpenFleet && (
            <SidebarNavItem
              icon={<Truck className="h-4 w-4" />}
              title="Flota"
              onClick={() => {
                onClose();
                onOpenFleet();
              }}
            />
          )}
          {isPlanner && onOpenReport && (
            <SidebarNavItem
              icon={<FileSpreadsheet className="h-4 w-4" />}
              title="Raporty"
              onClick={() => {
                onClose();
                onOpenReport();
              }}
            />
          )}
          {isPlanner && onOpenPdf && (
            <SidebarNavItem
              icon={<FileDown className="h-4 w-4" />}
              title="Eksport PDF"
              disabled={pdfDisabled}
              onClick={() => {
                onClose();
                onOpenPdf();
              }}
            />
          )}
          {(isAdministrator || isPlanner) && onOpenUserAccounts && (
            <SidebarNavItem
              testId="sidebar-nav-user-accounts"
              icon={<Users className="h-4 w-4" />}
              title="Konta służbowe"
              onClick={() => {
                onClose();
                onOpenUserAccounts();
              }}
            />
          )}
        </nav>
      </div>
      {!showRail && (
        <div
          className="flex shrink-0 items-center gap-1 border-t border-line/60 bg-surface px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          data-testid="sidebar-bottom-actions"
        >
          <span className="flex-1" />
          <button
            type="button"
            data-testid="sidebar-settings"
            onClick={() => setView("settings")}
            aria-label="Ustawienia"
            title="Ustawienia"
            className="grid h-11 w-11 place-items-center rounded-xl text-ink-soft hover:bg-soft"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>
      )}
    </>
  );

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
          aria-label={open && (view === "home" || menuOverlayOpen) ? "Zwiń menu" : "Otwórz menu"}
          aria-expanded={open && (view === "home" || menuOverlayOpen)}
          aria-controls="map-info-sidebar"
          onClick={() => {
            if (!open) {
              setView("home");
              setOpen(true);
            } else if (view === "home") onClose();
            else setMenuOverlayOpen((previous) => !previous);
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
        <RailExpandedContext.Provider value={railExpanded}>
          <nav
            ref={railRef}
            aria-label="Pasek nawigacji mapy"
            data-testid="map-icon-rail"
            style={layerStyle("sidebarRail")}
            className={cn(
              "pointer-events-auto absolute inset-y-0 left-0 flex flex-col gap-1.5 border-r border-line/55 bg-soft py-2.5 transition-[width]",
              railExpanded ? "w-64 items-start shadow-xl" : "w-12 items-center",
            )}
          >
            <div
              className={cn(
                "no-scrollbar flex min-h-0 w-full flex-1 flex-col gap-1.5 overflow-y-auto px-1.5",
                railExpanded ? "items-start" : "items-center",
              )}
            >
              <RailButton
                testId="map-sidebar-toggle"
                label={railExpanded ? "Zwiń menu" : "Otwórz menu"}
                active={railExpanded}
                onClick={() => setRailExpanded((previous) => !previous)}
                icon={<Menu className="h-4.5 w-4.5" strokeWidth={2.1} />}
              />

              <span
                className={cn("my-0.5 h-px bg-line/55", railExpanded ? "w-full" : "w-6")}
                aria-hidden="true"
              />

              {onOpenTripPlanner && (
                <RailButton
                  testId="rail-trip"
                  label="Panel: Wyznacz dojazd (A → B)"
                  active={open && view === "trip"}
                  dotColor={
                    hasTripDest ? "bg-[#e11d48]" : hasTripOrigin ? "bg-[#0891b2]" : undefined
                  }
                  onClick={() => handleRailSelect("trip")}
                  icon={<RouteIcon className="h-4.5 w-4.5" strokeWidth={2} />}
                />
              )}

              <RailButton
                testId="rail-lines"
                label="Panel: Linie autobusowe"
                active={open && view === "lines"}
                onClick={() => handleRailSelect("lines")}
                icon={<Bus className="h-4.5 w-4.5" strokeWidth={2} />}
              />

              <RailButton
                testId="rail-kursowki"
                label="Panel: Kursówki i brygady"
                active={open && (view === "kursowki" || view === "course")}
                onClick={() => handleRailSelect("kursowki")}
                icon={<BusFront className="h-4.5 w-4.5" strokeWidth={2} />}
              />

              {isPlanner && (
                <RailButton
                  testId="rail-analytics"
                  label="Panel: Analityka (na żywo i historia)"
                  active={open && view === "analytics"}
                  onClick={() => handleRailSelect("analytics")}
                  icon={<BarChart3 className="h-4.5 w-4.5" strokeWidth={2} />}
                />
              )}

              {isStaff && (
                <RailButton
                  testId="rail-history"
                  label="Panel: Historia (kursy i pojazdy, do 30 dni)"
                  active={open && view === "history"}
                  onClick={() => handleRailSelect("history")}
                  icon={<History className="h-4.5 w-4.5" strokeWidth={2} />}
                />
              )}

              <RailButton
                testId="rail-new-routes"
                label="Panel: Nowe trasy (nieautoryzowane)"
                active={open && view === "newRoutes"}
                onClick={() => handleRailSelect("newRoutes")}
                icon={<RouteIcon className="h-4.5 w-4.5" strokeWidth={2} />}
              />

              <RailButton
                testId="rail-favorites"
                label="Panel: Ulubione"
                active={open && view === "favorites"}
                onClick={() => handleRailSelect("favorites")}
                icon={<Heart className="h-4.5 w-4.5" strokeWidth={2} />}
              />

              {isPlanner && (
                <RailButton
                  testId="rail-planner"
                  label="Panel: Planer tras i edytor linii"
                  active={open && view === "planner"}
                  dotColor={routeReady ? "bg-emerald-500" : isRouting ? "bg-amber-500" : undefined}
                  onClick={() => handleRailSelect("planner")}
                  icon={<RouteIcon className="h-4.5 w-4.5" strokeWidth={2} />}
                />
              )}
              {isStaff && onOpenMileage && (
                <RailButton
                  testId="rail-mileage"
                  label="Panel: Kalkulator kilometrów kursówki (od–do)"
                  active={open && view === "mileage"}
                  onClick={() => handleRailSelect("mileage")}
                  icon={<Gauge className="h-4.5 w-4.5" strokeWidth={2} />}
                />
              )}

              {isPlanner && onOpenSteps && (
                <RailButton
                  label="Nawigacja"
                  icon={<ListOrdered className="h-4.5 w-4.5" />}
                  onClick={() => {
                    setRailExpanded(false);
                    onClose();
                    onOpenSteps();
                  }}
                />
              )}
              {isPlanner && onOpenFleet && (
                <RailButton
                  label="Flota"
                  icon={<Truck className="h-4.5 w-4.5" />}
                  onClick={() => {
                    setRailExpanded(false);
                    onClose();
                    onOpenFleet();
                  }}
                />
              )}
              {isPlanner && onOpenReport && (
                <RailButton
                  label="Raporty"
                  icon={<FileSpreadsheet className="h-4.5 w-4.5" />}
                  onClick={() => {
                    setRailExpanded(false);
                    onClose();
                    onOpenReport();
                  }}
                />
              )}
              {isPlanner && onOpenPdf && (
                <RailButton
                  label="Eksport PDF"
                  icon={<FileDown className="h-4.5 w-4.5" />}
                  disabled={pdfDisabled}
                  onClick={() => {
                    setRailExpanded(false);
                    onClose();
                    onOpenPdf();
                  }}
                />
              )}
              {(isAdministrator || isPlanner) && onOpenUserAccounts && (
                <RailButton
                  testId="rail-user-accounts"
                  label="Konta służbowe"
                  icon={<Users className="h-4.5 w-4.5" />}
                  onClick={() => {
                    setRailExpanded(false);
                    onClose();
                    onOpenUserAccounts();
                  }}
                />
              )}

              <div
                className={cn(
                  "mt-auto flex flex-col gap-1.5",
                  railExpanded ? "w-full items-start" : "items-center",
                )}
              >
                {userLocation && (
                  <button
                    type="button"
                    onClick={() => handleRailSelect("location")}
                    aria-label="Panel: Moja lokalizacja GPS"
                    title={`Moja prędkość GPS: ${userLocation.speedKmh === null ? "0,0" : formatUserSpeed(userLocation.speedKmh)} km/h`}
                    className={cn(
                      "flex items-center rounded-xl transition-colors hover:bg-soft",
                      railExpanded
                        ? "w-full justify-start text-left"
                        : "w-9 justify-center text-center",
                      open && view === "location"
                        ? "bg-brand-soft text-brand-ink"
                        : "text-ink-soft",
                    )}
                  >
                    <span className="flex h-9 w-9 shrink-0 flex-col items-center justify-center">
                      <span
                        data-testid={!(open && view === "location") ? "user-speed" : undefined}
                        className="metric text-2sm font-extrabold leading-tight"
                      >
                        {userLocation.speedKmh === null
                          ? "0,0"
                          : formatUserSpeed(userLocation.speedKmh)}
                      </span>
                      <span className="text-tiny font-semibold uppercase leading-none text-mute">
                        km/h
                      </span>
                    </span>
                    {railExpanded && (
                      <span className="min-w-0 flex-1 truncate pr-2 text-left text-sm2 font-semibold">
                        Moja lokalizacja GPS
                      </span>
                    )}
                  </button>
                )}
              </div>
            </div>
            <div className="w-full px-1.5">
              <RailButton
                testId="rail-settings"
                active={open && view === "settings"}
                label="Ustawienia"
                onClick={() => handleRailSelect("settings")}
                icon={<Settings className="h-5 w-5" />}
              />
            </div>
          </nav>
        </RailExpandedContext.Provider>
      )}

      {open && !showRail && view !== "home" && menuOverlayOpen && (
        <>
          <button
            type="button"
            aria-label="Zamknij menu"
            onClick={() => setMenuOverlayOpen(false)}
            className="pointer-events-auto fixed inset-0 z-30 bg-black/30"
          />
          <aside
            data-testid="sidebar-menu-overlay"
            aria-label="Menu"
            className="pointer-events-auto fixed left-1.5 top-1.5 z-40 flex h-[calc(100dvh-12px)] w-[min(320px,86vw)] flex-col overflow-hidden rounded-2xl border border-line/55 bg-surface shadow-[0_8px_30px_rgba(15,23,42,0.18)]"
          >
            <div className="flex ctl-h-14 shrink-0 items-center justify-between border-b border-line/45 pl-16 pr-3">
              <span className="text-lg2 font-extrabold text-ink">Mapa · Menu</span>
              <button
                type="button"
                aria-label="Zamknij menu"
                onClick={() => setMenuOverlayOpen(false)}
                className={PANEL_ICON_BUTTON}
              >
                <ChevronLeft className="h-4.5 w-4.5" />
              </button>
            </div>
            {homeContent}
          </aside>
        </>
      )}

      {/* Główny rozwijany panel boczny */}
      {!(showRail && view === "home") && (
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
            analyticsFullView
              ? "absolute inset-y-0 left-12 h-full w-[calc(100%-3rem)]"
              : mobileFullView
                ? "fixed inset-0 h-[100dvh] w-screen"
                : showRail
                  ? "absolute inset-y-2 h-[calc(100%-16px)] w-[min(320px,86vw)]"
                  : "fixed left-1.5 top-1.5 h-[calc(100dvh-12px)] w-[min(320px,86vw)]",
            mobileFullView || analyticsFullView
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
              showRail && !analyticsFullView && "sm:block",
              isResizing ? "bg-brand/60" : "hover:bg-brand/35",
            )}
          />
          {/* Górny pasek sidebara */}
          {view === "home" ? (
            <div
              className={cn(
                "flex shrink-0 items-center justify-between gap-2 border-b border-brand/15 bg-brand-soft/40 px-4 py-3",
                !showRail && "pl-16",
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                {showRail ? (
                  <Logo showName={isStaff} />
                ) : (
                  <div>
                    <span className="block text-mini font-bold uppercase tracking-[0.12em] text-brand-ink">
                      Wałbrzych
                    </span>
                    <span className="block text-lg2 font-extrabold leading-tight text-ink">
                      Menu
                    </span>
                  </div>
                )}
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
              <span className="truncate text-body font-semibold text-mute">
                {VIEW_TITLES[view]}
              </span>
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
          {view === "home" && homeContent}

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
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-2sm font-extrabold uppercase tracking-wide text-mute">
                    Autobusy · {favoriteBuses.length}
                  </h3>
                </div>

                {onAddFavoriteBusNotify && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = newFavBusId.trim();
                      if (trimmed) {
                        onAddFavoriteBusNotify(trimmed);
                        setNewFavBusId("");
                      }
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="Obserwuj wóz (np. 10, 24)…"
                      value={newFavBusId}
                      onChange={(e) => setNewFavBusId(e.target.value)}
                      className="ctl-h-8 flex-1 rounded-lg border border-line bg-surface px-2.5 text-2sm font-bold text-ink placeholder:text-mute focus:border-brand focus:outline-none"
                      aria-label="Numer autobusu do obserwacji z powiadomieniem"
                    />
                    <button
                      type="submit"
                      disabled={!newFavBusId.trim()}
                      className="ctl-h-8 inline-flex shrink-0 items-center justify-center rounded-lg bg-brand px-2.5 text-tiny font-extrabold text-on-brand transition-opacity hover:opacity-90 disabled:opacity-40"
                    >
                      + Alert
                    </button>
                  </form>
                )}

                {favoriteBuses.length === 0 ? (
                  <p className="rounded-xl bg-soft/65 p-3 text-sm2 text-mute">
                    Dodaj autobus z jego karty GPS na żywo lub wpisz numer powyżej.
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
                            <span className="flex items-center gap-1.5 truncate text-body font-bold text-ink">
                              <span>
                                Autobus {bus.vehicleId} · linia {bus.routeName || "—"}
                              </span>
                              {bus.notifyOnActive && (
                                <span
                                  title="Powiadomienie aktywne"
                                  className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-brand-soft px-1.5 py-0.5 text-2xs font-extrabold text-brand-ink"
                                >
                                  <Bell className="h-2.5 w-2.5" fill="currentColor" />
                                  Alert
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 block truncate text-2sm text-mute">
                              {bus.operatorName ? `${bus.operatorName} · ` : ""}
                              {bus.lastSeen
                                ? `ostatni sygnał ${new Date(bus.lastSeen).toLocaleString("pl-PL")}`
                                : "oczekiwanie na sygnał GPS"}
                            </span>
                          </button>
                          {onToggleFavoriteBusNotify && (
                            <button
                              type="button"
                              onClick={() => onToggleFavoriteBusNotify(bus.vehicleId)}
                              aria-label={
                                bus.notifyOnActive
                                  ? `Wyłącz powiadomienie o aktywności dla autobusu ${bus.vehicleId}`
                                  : `Włącz powiadomienie o aktywności dla autobusu ${bus.vehicleId}`
                              }
                              title={
                                bus.notifyOnActive
                                  ? "Powiadomienie aktywne (alert przy pojawieniu się na mapie)"
                                  : "Włącz powiadomienie, gdy ten autobus pojawi się na mapie"
                              }
                              data-testid="favorite-bus-notify-button"
                              className={cn(
                                "grid w-9 shrink-0 place-items-center transition-colors hover:bg-soft",
                                bus.notifyOnActive
                                  ? "text-brand-ink"
                                  : "text-ink-soft hover:text-ink",
                              )}
                            >
                              {bus.notifyOnActive ? (
                                <Bell className="h-4 w-4" fill="currentColor" />
                              ) : (
                                <BellOff className="h-4 w-4" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onToggleFavoriteBusItem?.(bus)}
                            aria-label={`Usuń autobus ${bus.vehicleId} z ulubionych`}
                            className="grid w-9 shrink-0 place-items-center rounded-r-xl text-rose-600 hover:bg-rose-500/10"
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
                                      {formatWarsawShortDate(sight.at)},{" "}
                                      {formatWarsawClock(sight.at)}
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
              <SidebarViewBoundary scope="planner" onClose={() => setView("home")}>
                {plannerContent}
              </SidebarViewBoundary>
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
              <SidebarViewBoundary scope="mileage" onClose={() => setView("home")}>
                {mileageContent}
              </SidebarViewBoundary>
            </div>
          ) : null}
          {view === "trip" && tripContent && (
            <SidebarViewBoundary scope="trip" onClose={() => setView("home")}>
              {tripContent}
            </SidebarViewBoundary>
          )}
          {view === "lines" && linesContent && (
            <SidebarViewBoundary scope="lines" onClose={() => setView("home")}>
              {linesContent}
            </SidebarViewBoundary>
          )}
          {view === "kursowki" && kursowkiContent && (
            <SidebarViewBoundary scope="kursowki" onClose={() => setView("home")}>
              {kursowkiContent}
            </SidebarViewBoundary>
          )}
          {isPlanner && view === "analytics" && analyticsContent && (
            /* Panel analityki sam jest kolumną flex (`flex-1 min-h-0`), więc nie
               potrzebuje dodatkowego pojemnika — owijka zmieniała DOM na telefonie
               i po odświeżeniu `/analitycs` panel bywał niewidoczny. */
            <SidebarViewBoundary scope="analytics" onClose={() => setView("home")}>
              {analyticsContent}
            </SidebarViewBoundary>
          )}
          {isStaff && view === "history" && historyContent && (
            <SidebarViewBoundary scope="history" onClose={() => setView("home")}>
              {historyContent}
            </SidebarViewBoundary>
          )}
          {view === "newRoutes" && newRoutesContent && (
            <SidebarViewBoundary scope="newRoutes" onClose={() => setView("home")}>
              {newRoutesContent}
            </SidebarViewBoundary>
          )}
          {view === "stop" && stopContent}
          {busContent ? (
            <div
              className={view === "bus" ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "hidden"}
            >
              {busContent}
            </div>
          ) : null}
          {view === "course" && courseContent && (
            <SidebarViewBoundary scope="course" onClose={() => setView("home")}>
              {courseContent}
            </SidebarViewBoundary>
          )}

          {view === "settings" && (
            <div
              role="region"
              aria-label="Ustawienia"
              data-testid="bus-marker-settings"
              className="scroll-area flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3.5"
            >
              <StaffAccountSettings
                isStaff={isStaff}
                roleName={roleName}
                onOpenStaffLogin={onOpenStaffLogin}
                onLogoutStaff={onLogoutStaff}
              />
              {(onStepTextScale || onToggleTheme) && (
                <div className="flex flex-col gap-1 border-b border-line/45 pb-3.5">
                  <h3 className="px-1 text-md font-extrabold text-ink">Wygląd i czytelność</h3>
                  {onStepTextScale && (
                    <TextSizeControl textScale={textScale} onStep={onStepTextScale} />
                  )}
                  {onToggleTheme && (
                    <div
                      role="group"
                      aria-label="Motyw wyglądu"
                      data-testid="theme-control"
                      className="rounded-[10px] px-2.5 py-2.5"
                    >
                      <div className="flex items-center gap-3">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-soft text-brand-ink">
                          {theme === "light" ? (
                            <Sun className="h-4.5 w-4.5" strokeWidth={2} />
                          ) : (
                            <Moon className="h-4.5 w-4.5" strokeWidth={2} />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="block text-md font-bold text-ink">Motyw wyglądu</span>
                          <span className="mt-0.5 block text-sm2 text-mute">
                            {theme === "light" ? "Biały" : "Czarny"}
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-soft p-1">
                        {(
                          [
                            { id: "light", label: "Jasny", icon: Sun },
                            { id: "dark", label: "Ciemny", icon: Moon },
                          ] as const
                        ).map((option) => {
                          const Icon = option.icon;
                          const active = theme === option.id;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              data-testid={`theme-${option.id}`}
                              aria-pressed={active}
                              aria-label={`${option.label} motyw (${option.id === "light" ? "biały" : "czarny"})`}
                              onClick={() => {
                                if (!active) onToggleTheme?.();
                              }}
                              className={cn(
                                "flex ctl-h-9 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-body font-bold leading-tight transition-colors",
                                active
                                  ? "bg-surface text-brand-ink shadow-xs"
                                  : "text-mute hover:text-ink",
                              )}
                            >
                              <Icon className="h-4 w-4" strokeWidth={2} />
                              {option.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
              <h3 className="text-md font-extrabold text-ink">Widoczność na mapie</h3>
              <div>
                <span className="px-1 text-sm2 font-semibold text-mute">Przystanki autobusowe</span>
                <div className="mt-2 flex flex-wrap gap-1 rounded-xl bg-soft p-1">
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
                          "flex ctl-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-body font-bold leading-tight transition-colors",
                          active
                            ? "bg-surface text-brand-ink shadow-xs"
                            : "text-mute hover:text-ink",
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
                  aria-label={`Odśwież przystanki w kadrze (${mapStopCount}) — bieżący widok mapy`}
                  className="mt-2.5 flex ctl-h-9.5 w-full items-center justify-center gap-2 rounded-xl bg-soft/80 px-3 py-1.5 text-body font-semibold leading-tight text-ink transition-colors hover:bg-soft disabled:opacity-45"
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
                <h3 className="text-md font-extrabold text-ink">Oznaczenia autobusów na mapie</h3>
                <p className="text-tiny text-mute">
                  Etykieta zwija się do zajętego miejsca: linia | opóźnienie w jednym rzędzie, a
                  włączone brygada, numer wozu i prędkość dopisują się obok. Linia i opóźnienie są
                  zawsze widoczne; pozostałe informacje możesz włączyć poniżej.
                </p>
                <SidebarSwitch
                  label="Pokaż autobusy na mapie"
                  checked={visibility.liveBuses}
                  onChange={(next) => onVisibilityChange({ liveBuses: next })}
                />
                <SidebarSwitch
                  label="Brygada"
                  hint="Pełna brygada po dopasowaniu do rozkładu"
                  checked={visibility.busKursowka}
                  onChange={(next) => onVisibilityChange({ busKursowka: next })}
                />
                <SidebarSwitch
                  label="Numer wozu"
                  hint="Numer taborowy pojazdu"
                  checked={visibility.busVehicleNumber}
                  onChange={(next) => onVisibilityChange({ busVehicleNumber: next })}
                />
                <SidebarSwitch
                  label="Prędkość"
                  hint="Prędkość pojazdu w km/h"
                  checked={visibility.busSpeed}
                  onChange={(next) => onVisibilityChange({ busSpeed: next })}
                />
                <SidebarSwitch
                  label="Kierunek"
                  hint="Ostatni przystanek kursu, mały rząd pod etykietą"
                  checked={visibility.busDirection}
                  onChange={(next) => onVisibilityChange({ busDirection: next })}
                />
              </div>

              {isPlanner && (
                <div className="flex flex-col gap-1 border-t border-line/45 pt-3.5">
                  <span className="px-1 pb-1 text-sm2 font-semibold text-mute">
                    Warstwy planisty
                  </span>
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
                  "flex ctl-h-10 w-full items-center justify-center gap-2 rounded-xl text-body font-bold transition-colors",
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
                    <span className="block text-sm2 font-semibold text-mute">
                      Aktualna prędkość
                    </span>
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
      )}
    </div>
  );
}

const MapInfoSidebar = memo(MapInfoSidebarInner);
export default MapInfoSidebar;
