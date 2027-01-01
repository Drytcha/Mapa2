"use client";
import { useDutySimulation } from "@/lib/hooks/useDutySimulation";

import {
  SIDEBAR_PATHS,
  canOpenSidebarView,
  isRoutableView,
  newRouteSlugFromUrl,
  sidebarLocation,
  sidebarUrl,
  sidebarViewFromPath,
} from "@/lib/sidebarRoutes";

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  CourseRouteTarget,
  KursowkaShapeOverlay,
  LineRouteEditorMapState,
  LiveRouteProgressStatus,
  MapHandle,
} from "./MapView";
import type { LineEditorMapHandlers } from "./LineRouteEditorPanel";
import type { CustomGtfsResumeTarget } from "./CustomGtfsBuilderDialog";
import type { NewRoutePreview } from "@/lib/newRoutes";
import { NEW_ROUTE_POINT_EVENT, NEW_ROUTE_VIA_POINT_EVENT } from "@/lib/newRoutes";
import { interleaveRouteViaPoints } from "@/lib/newRouteGeometry";
import {
  deriveFallbackVariantBranches,
  groupSometimesStopBranches,
  type VariantBranchPath,
} from "@/lib/sometimesRouteSegments";
import type { Adjustment } from "@/lib/routeDrag";
import { routeStopIndexAt, routeStops, routeVias } from "@/lib/routePointModel";
import { pathHasOrderedPoints } from "@/lib/routeEditorGeometry";
import type { CustomGtfsMapSession } from "./CustomGtfsMapDrawToolbar";
import MapInfoSidebar, { type MapInfoSidebarProps } from "./MapInfoSidebar";
import { useUserLocation } from "@/lib/useUserLocation";
import {
  BusStopCard,
  LiveBusCard,
  LiveFleetControl,
  MapContextMenu,
  MapControls,
  MapDrawingBanner,
  MapQuickBar,
  NavigationHud,
  PickBanner,
  QuickComparison,
  ShapeOverlayControl,
} from "./MapOverlays";
import { Toast } from "./Toast";
import {
  isStaffRole,
  loadRole,
  rolePreferenceActions,
  useRoleFlags,
  useRolePreferences,
} from "@/lib/stores/rolePreferences";
import { sidebarActions, useSidebarNavigation } from "@/lib/stores/sidebarNavigation";
import { copyToClipboard } from "@/lib/core/clipboard";
import { applyTextScaleToDocument, TEXT_SCALE_STORAGE_KEY } from "@/lib/textScale";
import { recordLiveVehiclesToHistory } from "@/lib/analyticsHistoryStore";

const PlanningPanel = lazy(() => import("./PlanningPanel"));
const DutyMileageCalculator = lazy(() => import("./DutyMileageCalculator"));
const NewRoutesPanel = lazy(() => import("./NewRoutesPanel"));
const AnalyticsPanel = lazy(() => import("./AnalyticsPanel"));
const TripsHistoryPanel = lazy(() => import("./TripsHistoryPanel"));
const LineRouteEditorPanel = lazy(() => import("./LineRouteEditorPanel"));
const KursowkiDialog = lazy(() => import("./KursowkiDialog"));
const LinesDialog = lazy(() => import("./LinesDialog"));
const CustomGtfsMapDrawToolbar = lazy(() => import("./CustomGtfsMapDrawToolbar"));
const TripPlannerPanel = lazy(() => import("./TripPlannerPanel"));
const CoursePreviewCard = lazy(() => import("./CoursePreviewCard"));
const WorkspaceDialogs = lazy(() => import("./WorkspaceDialogs"));
// HUD nawigacji kursu renderuje się dopiero po starcie nawigacji, więc nie
// musi lecieć w preloadzie entry. Jako import statyczny ciągnął dodatkowo
// `delay.ts`, a przez regułę `manualChunks` — cały chunk `cards-support`
// do grafu wejścia.
const CourseNavigationHud = lazy(() => import("./CourseNavigationHud"));
import { useLiveFleetState } from "@/lib/hooks/useLiveFleetState";
import { useCourseNavigation } from "@/lib/hooks/useCourseNavigation";
import { usePlannerRouting } from "@/lib/hooks/usePlannerRouting";
import { useTravelerJourneyState } from "@/lib/hooks/useTravelerJourneyState";
import type { JourneyPoint as TripPoint } from "@/lib/journeyPlanner";
import { APP_NAME, APP_TITLE, TRAVELER_TITLE } from "@/config/branding";
import {
  cleanBrigade,
  formatBrigadeTitle,
  hasBrigade,
  loadBrigade,
  loadSavedBrigades,
  persistSavedBrigades,
  saveBrigade,
  type SavedBrigadePlan,
} from "@/lib/brigade";
import {
  EMPTY_ROUTE,
  createEmptyWaypoint,
  createInitialWaypoints,
  DEFAULT_BUS_SPEED,
  isWaypointSet,
} from "@/lib/data";
import {
  fetchBusStops,
  filterStops,
  findRefreshedBusStop,
  getBusStopsCacheInfo,
  getSnapshotBusStops,
  getSnapshotBusStopsAsync,
  mergeRefreshedBusStops,
  stopDisplayName,
  WALBRZYCH_BOUNDS,
  WALBRZYCH_CENTER,
  type Bounds,
  type BusStopsCacheInfo,
} from "@/lib/busStops";
import { onRuntimeEvent, subscribeSharedClock } from "@/lib/core/runtimeHub";
import { guardEffect, traceAction } from "@/lib/core/diagnostics";
import { coordKey, polylineLengthMeters } from "@/lib/core/spatial";
import { foldStopKey } from "@/lib/core/text";
import {
  addCustomFavoriteBus,
  describeSighting,
  favoriteBusFromLive,
  loadFavoriteBuses,
  loadFavoriteLines,
  recordFavoriteBusSightings,
  requestBusNotificationPermission,
  saveFavoriteBuses,
  saveFavoriteLines,
  sendBusNotification,
  SIGHTING_MIN_GAP_MS,
  toggleFavoriteBusNotify,
  type FavoriteBusItem,
  type FavoriteLineItem,
  type FavoriteBusSighting,
} from "@/lib/favorites";
import {
  getVerifiedStaffSession,
  logoutStaff,
  onUserSettingsSynced,
  queueUserSettingsSync,
  verifyStaffSession,
} from "@/lib/auth";
import PerfHud from "@/components/PerfHud";
import {
  formatWarsawClock,
  readStorageJson,
  writeStorageJson,
  readStorageText,
  writeStorageText,
} from "@/lib/core/time";
import { setOperatorOverride } from "@/lib/engine/fleetOperators";
import { courseStopTarget } from "@/lib/courseRoute";
import { liveBusTap } from "@/lib/liveBusProgress";
import "@/lib/engine/gtfsRt";
import {
  ensureGtfsSeeded,
  getCoursePreview,
  getGtfsPreviewStatus,
  getVehicleRouteOverlay,
  restoreOriginalGtfsArchive,
  type CoursePreviewStop,
  type GtfsPreviewStatus,
} from "@/lib/engine/gtfsStore";
import { getOverridesSummary, initLineRouteOverrides } from "@/lib/engine/lineRouteOverrides";
import {
  currentStepForProgress,
  estimateAverageSpeed,
  formatDistance,
  formatDuration,
  haversine,
  routeInsertionIndex,
  isValidSpeed,
  pointAtProgress,
  readableEngine,
  reverseGeocode,
  stopsAlongRoute,
} from "@/lib/geo";
import {
  defaultSchedule,
  scheduleSummaryLines,
  SCHEDULE_STORAGE_KEY,
} from "@/lib/scheduleSettings";
import {
  cleanSpeeds,
  clearLastRoute,
  defaultSpeedMap,
  loadLastRoute,
  SPEEDS_KEY,
  type LastRouteSnapshot,
} from "@/lib/lastRoute";
import { FLEET_STORAGE_KEY, replaceFleet } from "@/lib/fleet";
import {
  MAX_WAYPOINTS,
  type AppRole,
  type AvoidOptions,
  type BrigadeInfo,
  type BusStop,
  type LiveBusVehicle,
  type Place,
  type RouteStep,
  type ScheduleSettings,
  type SpeedOverrides,
  type VehicleId,
  type VehicleProfile,
  type WalbrzychOperatorKey,
  type Waypoint,
} from "@/lib/types";
import { LAYERS } from "@/config/ui";

const MapView = lazy(() => import("./MapView"));

const FAVORITE_STOPS_STORAGE_KEY = "mapplaner.favorite-stops.v1";
const EMPTY_STRING_SET = new Set<string>();
const EMPTY_NEAR_MAP = new Map<string, number>();
const EMPTY_LIVE_VEHICLES: LiveBusVehicle[] = [];
const EMPTY_WAYPOINTS: Waypoint[] = [];

function loadFavoriteStops(): BusStop[] {
  const saved = readStorageJson<unknown>(FAVORITE_STOPS_STORAGE_KEY);
  if (!Array.isArray(saved)) return [];
  return saved
    .filter((value): value is BusStop => {
      if (!value || typeof value !== "object") return false;
      const stop = value as Partial<BusStop>;
      return Boolean(
        typeof stop.id === "string" &&
        typeof stop.name === "string" &&
        Number.isFinite(stop.lat) &&
        Number.isFinite(stop.lon) &&
        Array.isArray(stop.lines),
      );
    })
    .slice(0, 100);
}

function favoriteStopKey(stop: BusStop): string {
  return `${foldStopKey(stop.name)}|${stop.ref ?? ""}|${coordKey(stop.lat, stop.lon, 4)}`;
}

function formatCacheAge(ageMs: number): string {
  const minutes = Math.max(1, Math.floor(ageMs / 60_000));
  if (minutes < 60) return `${minutes} min temu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} godz. temu`;
  return `${Math.floor(hours / 24)} dni temu`;
}

interface MapContextMenuState {
  lat: number;
  lon: number;
  left: number;
  top: number;
  stop?: BusStop;
  addressLabel?: string | null;
}

const waypointId = () =>
  `wp-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`;

const subscribeToHydration = () => () => {};

/**
 * Zamienia zapisaną trasę na nakładkę mapy.
 *
 * Używamy istniejącej nakładki kursówki (`KursowkaShapeOverlay`), bo ona już
 * rysuje linię po ulicach, ponumerowane przystanki i dopasowuje kadr. Druga
 * implementacja rysowania byłaby drugim miejscem do poprawiania.
 */
function buildNewRouteOverlay(route: NewRoutePreview | null): KursowkaShapeOverlay | null {
  if (!route) return null;
  const stops = routeStops(route.points);
  if (!stops.length) return null;
  const routingPoints = interleaveRouteViaPoints(route.points, route.viaPoints ?? []);
  const draftPath = routingPoints.map((point) => [point.lat, point.lon] as [number, number]);
  const hasSometimes = stops.some((stop) => stop.sometimes === true);
  const grouped = hasSometimes ? groupSometimesStopBranches(stops) : null;
  const allVariant = Boolean(route.allVariant || grouped?.allVariant);
  const fixedDraftPath =
    grouped && grouped.fixedStops.length >= 2
      ? grouped.fixedStops.map((stop) => [stop.lat, stop.lon] as [number, number])
      : draftPath;

  // A saved path can outlive an edit. When `sometimes` stops exist, the base
  // path only needs to visit fixed stops in order; otherwise check all anchors.
  const requiresOrderedAnchors =
    Boolean(route.onAdjust) ||
    routeVias(route.points).length > 0 ||
    (route.viaPoints?.length ?? 0) > 0;
  const roadPath = allVariant
    ? null
    : route.path &&
        route.path.length >= 2 &&
        (!requiresOrderedAnchors ||
          pathHasOrderedPoints(route.path, hasSometimes ? fixedDraftPath : draftPath))
      ? route.path
      : null;
  const visiblePath = allVariant ? [] : (roadPath ?? (hasSometimes ? fixedDraftPath : draftPath));

  // Derive fallback trimmed branches for legacy saved routes without stored variantPaths.
  let variantPolylines: VariantBranchPath[] | undefined;
  if (hasSometimes && grouped) {
    if (route.variantPaths !== undefined) {
      variantPolylines = [...route.variantPaths];
    } else if (route.path && route.path.length >= 2) {
      variantPolylines = deriveFallbackVariantBranches(route.path, stops, visiblePath);
    } else {
      variantPolylines = grouped.branches.map((branch) => {
        const rawPath = branch.routingStops.map((stop): [number, number] => [stop.lat, stop.lon]);
        return {
          id: branch.id,
          startStopIndex: branch.startStopIndex,
          endStopIndex: branch.endStopIndex,
          prevFixedStopIndex: branch.prevFixedStopIndex,
          nextFixedStopIndex: branch.nextFixedStopIndex,
          path: rawPath,
          rawPath,
          snapped: false,
          overlapsMainOnly: false,
        };
      });
    }
  }

  let stopNumber = 0;
  // `stops` is the raw routing sequence, just like `polylines[0]`. In
  // particular, separate viaPoints must not make a stop index point at the
  // wrong vertex after Leaflet returns a raw path index.
  const overlayStops = routingPoints.map((point) => {
    const geometryOnly = point.isStop === false;
    if (!geometryOnly) stopNumber += 1;
    return {
      name: point.name,
      lat: point.lat,
      lon: point.lon,
      ...(geometryOnly
        ? { isStop: false as const }
        : { sequence: stopNumber, sometimes: point.sometimes }),
    };
  });
  const adjust = route.onAdjust;
  const onAdjust = adjust
    ? (change: Adjustment) => {
        if (change.stop === undefined) {
          adjust(change);
          return;
        }
        // The editor stores real stops only. Translate the raw routing index
        // back to that list while retaining the raw vertex for geometry edits.
        const stop = routeStopIndexAt(routingPoints, change.stop);
        if (stop === undefined) {
          adjust({ ...change, stop: undefined });
          return;
        }
        adjust({ ...change, stop });
      }
    : undefined;
  return {
    onAdjust,
    onAdjustVariant: route.onAdjustVariant,
    title: `${route.line} · ${route.label || "nowa trasa"}`,
    lineShort: route.line,
    color: "#f59e0b",
    polylines: visiblePath.length >= 2 ? [visiblePath] : [],
    ...(variantPolylines ? { variantPolylines } : {}),
    ...(allVariant ? { allVariant: true } : {}),
    stops: overlayStops,
    // Use the complete interleaved routing array so embedded anchors also get
    // their unnumbered map marker; separate viaPoints are not lost or duplicated.
    viaPoints:
      routeVias(route.points).length > 0
        ? routingPoints
            .filter((point) => point.isStop === false)
            .map((point) => ({ lat: point.lat, lon: point.lon }))
        : (route.viaPoints ?? []),
    // Trasa nie ma rozkładu, więc nie udajemy kursu z godzinami.
    estimated: allVariant
      ? (route.estimated ?? true)
      : roadPath
        ? (route.estimated ?? false)
        : true,
    simulationOnly: true,
  };
}

export default function MapPlanerApp() {
  const mounted = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  if (!mounted) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-canvas text-ink" role="status">
        <div className="text-center">
          {loadRole() === "planner" && (
            <p className="mb-2 text-2xl2 font-extrabold tracking-tight">{APP_NAME}</p>
          )}
          <p className="text-body text-mute">Ładowanie mapy i kursówek Wałbrzych…</p>
        </div>
      </div>
    );
  }
  return <MapPlanerWorkspace />;
}

function MapPlanerWorkspace() {
  // Every visit starts with an empty route. The saved snapshot still fills fleet,
  // speeds, schedule and brigade, but route points and geometry are never restored.
  const [boot] = useState<LastRouteSnapshot | null>(() => loadLastRoute());
  const [analyticsHistoryLine, setAnalyticsHistoryLine] = useState<string | undefined>();
  const [tripsHistoryLine, setTripsHistoryLine] = useState<string | undefined>();
  const initialWaypoints = createInitialWaypoints();
  const [fleet, setFleet] = useState<VehicleProfile[]>(() => replaceFleet(boot?.fleet));
  const initialVehicle =
    boot?.vehicle && fleet.some((item) => item.id === boot.vehicle)
      ? boot.vehicle
      : (fleet[0]?.id ?? "");

  const [isRailViewport, setIsRailViewport] = useState(() =>
    typeof window === "undefined" || typeof window.matchMedia !== "function"
      ? true
      : window.matchMedia("(min-width: 768px)").matches,
  );
  const isRailViewportRef = useRef(isRailViewport);
  /** Stała faza próbkowania dziennika ulubionych (patrz `recordFavoriteBusSightings`). */
  const sightingPhaseRef = useRef(Math.floor(Math.random() * SIGHTING_MIN_GAP_MS));
  isRailViewportRef.current = isRailViewport;
  // Rola, motyw, styl mapy, widoczność warstw i rozmiar tekstu żyją
  // w `useRolePreferences` (Zustand). Subskrybujemy po selektorze, więc np.
  // zmiana motywu nie przerenderowuje listy przystanków, a zmiana roli nie
  // rusza mapy.
  const { role, isPlanner, isDispatcher, isStaff, isAdministrator } = useRoleFlags();
  const theme = useRolePreferences((state) => state.theme);
  const mapStyle = useRolePreferences((state) => state.mapStyle);
  const setMapStyle = useRolePreferences((state) => state.setMapStyle);
  const textScale = useRolePreferences((state) => state.textScale);
  const [brigade, setBrigade] = useState<BrigadeInfo>(() => boot?.brigade ?? loadBrigade());
  const [savedBrigades, setSavedBrigades] = useState<SavedBrigadePlan[]>(() => loadSavedBrigades());
  const [waypoints, setWaypoints] = useState<Waypoint[]>(initialWaypoints);
  const [vehicle, setVehicle] = useState<VehicleId>(initialVehicle);
  const [avoid, setAvoid] = useState<AvoidOptions>(
    boot?.avoid ?? { tolls: false, ferries: false, unpaved: false },
  );
  const [speeds, setSpeeds] = useState<SpeedOverrides>(
    () => boot?.speeds ?? defaultSpeedMap(fleet),
  );
  const [schedule, setSchedule] = useState<ScheduleSettings>(
    () => boot?.schedule ?? defaultSchedule(),
  );

  // Bus stops
  const [busStops, setBusStops] = useState<BusStop[]>(() => getSnapshotBusStops());
  const [busLoading, setBusLoading] = useState(false);
  const [busError, setBusError] = useState("");
  const [networkOnline, setNetworkOnline] = useState(
    () => typeof navigator === "undefined" || navigator.onLine,
  );
  const [busCacheInfo, setBusCacheInfo] = useState<BusStopsCacheInfo | null>(() =>
    getBusStopsCacheInfo(WALBRZYCH_BOUNDS),
  );
  const [favoriteStops, setFavoriteStops] = useState<BusStop[]>(loadFavoriteStops);
  const [favoriteBuses, setFavoriteBuses] = useState<FavoriteBusItem[]>(loadFavoriteBuses);
  const [favoriteLines, setFavoriteLines] = useState<FavoriteLineItem[]>(loadFavoriteLines);
  const [activeFavoriteLine, setActiveFavoriteLine] = useState<FavoriteLineItem | null>(null);
  const [focusFavoriteLine, setFocusFavoriteLine] = useState<string | null>(null);
  const [busQuery, setBusQuery] = useState("");
  const [stopScope, setStopScope] = useState<"all" | "near" | "used">("all");
  const [busScope, setBusScope] = useState("Wałbrzych i okolice");
  const [busSeconds, setBusSeconds] = useState(0);
  // Visibility preferences never hide the line or observed delay.
  // Widoczność warstw: store zapisuje wybór od razu, więc zniknął `useEffect`
  // wołający `saveVisibility` po każdej zmianie.
  const visibility = useRolePreferences((state) => state.visibility);
  const showLiveBuses = visibility.liveBuses;
  const showTrafficSignals = visibility.trafficSignals;
  const showTurnarounds = visibility.turnarounds;
  const [selectedStop, setSelectedStop] = useState<BusStop | null>(null);
  const [contextMenu, setContextMenu] = useState<MapContextMenuState | null>(null);
  // Stan panelu bocznego: `useSidebarNavigation` (Zustand). Panel jest jeden
  // dla wszystkich widoków i szerokości ekranu (decyzja `both_mobile`).
  /**
   * Kod trasy z adresu (`/Mapa2/nowe-trasy/?slug=<kod>` lub starego `/nowe-trasy/<kod>`). Czytany raz przy starcie,
   * bo to jedyna rzecz, jaką dostaje osoba skanująca QR — bez tego link
   * otwierałby mapę, a nie trasę.
   */
  const [newRouteSlug] = useState<string | null>(() =>
    typeof window === "undefined"
      ? null
      : newRouteSlugFromUrl(
          window.location.pathname,
          window.location.search,
          import.meta.env.BASE_URL,
        ),
  );
  const [editingOnMap, setEditingOnMap] = useState(false);
  const [newRouteGeometryMapActive, setNewRouteGeometryMapActive] = useState(false);
  const [newRouteEditNonce, setNewRouteEditNonce] = useState(0);
  const [customStopName, setCustomStopName] = useState("");
  const [pickingStops, setNewRoutePick] = useState(false);
  const [pickingRouteVias, setNewRouteViaPick] = useState(false);
  const [newRouteViaEditIndex, setNewRouteViaEditIndex] = useState<number | null>(null);
  const mapSidebarOpen = useSidebarNavigation((state) => state.open);
  const sidebarView = useSidebarNavigation((state) => state.view);
  const newRoutePick = pickingStops && isPlanner && mapSidebarOpen && sidebarView === "newRoutes";
  const newRouteViaPick =
    pickingRouteVias && isPlanner && mapSidebarOpen && sidebarView === "newRoutes";
  useEffect(() => {
    if (!newRoutePick) setCustomStopName("");
    if (!newRouteViaPick) setNewRouteViaEditIndex(null);
    if (!isPlanner || sidebarView !== "newRoutes" || !mapSidebarOpen) {
      setNewRoutePick(false);
      setNewRouteViaPick(false);
      setNewRouteViaEditIndex(null);
      setEditingOnMap(false);
      setNewRouteGeometryMapActive(false);
    }
  }, [isPlanner, sidebarView, mapSidebarOpen, newRoutePick, newRouteViaPick]);
  const [plannerLoginOpen, setPlannerLoginOpen] = useState(false);
  const [userAccountsOpen, setUserAccountsOpen] = useState(false);
  // Nie przywracamy deep linków na podstawie roli „uzytkownik”, zanim Worker
  // nie potwierdzi (albo odrzuci) zapisanej sesji.
  const [authReady, setAuthReady] = useState(false);

  // Synchronizacja ustawień i ulubionych z kontem użytkownika w chmurze D1
  useEffect(() => {
    return onUserSettingsSynced((settings) => {
      if (Array.isArray(settings.favoriteBuses)) {
        setFavoriteBuses(settings.favoriteBuses);
        saveFavoriteBuses(settings.favoriteBuses);
      }
      if (Array.isArray(settings.favoriteLines)) {
        setFavoriteLines(settings.favoriteLines);
        saveFavoriteLines(settings.favoriteLines);
      }
      if (Array.isArray(settings.favoriteStops)) {
        setFavoriteStops(settings.favoriteStops);
        writeStorageJson(FAVORITE_STOPS_STORAGE_KEY, settings.favoriteStops);
      }
      if (settings.visibility && typeof settings.visibility === "object") {
        rolePreferenceActions.updateVisibility(settings.visibility);
      }
      if (settings.theme === "light" || settings.theme === "dark") {
        if (theme !== settings.theme) {
          rolePreferenceActions.toggleTheme();
        }
      }
      if (settings.mapStyle) {
        setMapStyle(settings.mapStyle);
      }
    });
  }, [theme, setMapStyle]);

  // Keep self-contained panels in the URL, including reload and browser back/forward.
  useEffect(() => {
    if (!authReady) return;
    const base = import.meta.env.BASE_URL;
    const viewKey = `mapa2.lastView.${role}`;
    let restoring = false;
    const restore = (fromHistory = false) => {
      restoring = true;
      // Link do konkretnej trasy (query `?slug=` albo starsza ścieżka `/<kod>`)
      // ma otwierać planer tras, a nie mapę — inaczej QR pokazałby pustą mapę.
      const target =
        sidebarViewFromPath(window.location.pathname, base) ??
        (newRouteSlugFromUrl(window.location.pathname, window.location.search, base)
          ? "newRoutes"
          : null);
      if (target && !canOpenSidebarView(target, isPlanner, isStaff)) {
        window.history.replaceState(
          window.history.state,
          "",
          sidebarUrl(window.location.href, base, "home"),
        );
        sidebarActions.setView("home");
      } else if (target) {
        sidebarActions.openView(target);
      } else if (
        fromHistory &&
        window.location.pathname.replace(/\/+$/, "") === base.replace(/\/+$/, "") &&
        isRoutableView(useSidebarNavigation.getState().view)
      ) {
        sidebarActions.setView("home");
        sidebarActions.setOpen(false);
      }
      restoring = false;
    };
    const saved = readStorageText(viewKey);
    if (
      window.location.pathname.replace(/\/+$/, "") === base.replace(/\/+$/, "") &&
      !window.location.search &&
      !window.location.hash &&
      saved &&
      Object.prototype.hasOwnProperty.call(SIDEBAR_PATHS, saved)
    ) {
      const view = saved as keyof typeof SIDEBAR_PATHS;
      if (canOpenSidebarView(view, isPlanner, isStaff))
        window.history.replaceState(
          window.history.state,
          "",
          sidebarUrl(window.location.href, base, view),
        );
    }
    restore();
    const remember = () => {
      const { view, open } = useSidebarNavigation.getState();
      writeStorageText(viewKey, open && isRoutableView(view) ? view : "home");
    };
    remember();
    const unsubscribeRemember = useSidebarNavigation.subscribe(remember);
    const unsubscribe = useSidebarNavigation.subscribe((state, previous) => {
      if (restoring) return;
      if (state.view === previous.view && state.open === previous.open) return;
      // Widok bez uprawnień nie może wejść do adresu — wracamy do mapy.
      if (
        state.open &&
        isRoutableView(state.view) &&
        !canOpenSidebarView(state.view, isPlanner, isStaff)
      ) {
        sidebarActions.setView("home");
        return;
      }
      // Zamknięcie panelu MUSI wyczyścić widok z adresu. Samo `open = false`
      // nie wystarcza: `restore()` po odświeżeniu widzi `/historia` i otwiera
      // historię z powrotem — nie było sposobu wrócić do czystej mapy.
      const next = sidebarLocation(window.location.href, base, state);
      if (!next.path) return;
      if (next.mode === "push") {
        window.history.pushState(window.history.state, "", next.path);
      } else {
        window.history.replaceState(window.history.state, "", next.path);
      }
    });
    const onPopState = () => restore(true);
    window.addEventListener("popstate", onPopState);
    return () => {
      unsubscribeRemember();
      unsubscribe();
      window.removeEventListener("popstate", onPopState);
    };
  }, [authReady, isPlanner, isStaff, role]);

  // Stare linki ?planista=1 / ?dyspozytor=1 prowadzą do Ustawień, a nie
  // otwierają logowania poza nim. Przycisk logowania pozostaje tylko tam.
  useEffect(() => {
    const url = new URL(window.location.href);
    const wantPlanner = url.searchParams.get("planista") === "1";
    const wantDispatcher =
      url.searchParams.get("dyspozytor") === "1" || url.searchParams.get("dyspo") === "1";
    if (!wantPlanner && !wantDispatcher) return;
    url.searchParams.delete("planista");
    url.searchParams.delete("dyspozytor");
    url.searchParams.delete("dyspo");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    sidebarActions.openView("settings");
  }, []);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = useCallback((message: string) => setToastMessage(message), []);
  const closeToast = useCallback(() => setToastMessage(null), []);
  const isFavoriteStop = useCallback(
    (stop: BusStop) =>
      favoriteStops.some((favorite) => favoriteStopKey(favorite) === favoriteStopKey(stop)),
    [favoriteStops],
  );
  const toggleFavoriteStop = useCallback(
    (stop: BusStop) => {
      const key = favoriteStopKey(stop);
      const wasFavorite = favoriteStops.some((favorite) => favoriteStopKey(favorite) === key);
      const next = wasFavorite
        ? favoriteStops.filter((favorite) => favoriteStopKey(favorite) !== key)
        : [...favoriteStops, { ...stop, lines: [...stop.lines] }].slice(-100);
      setFavoriteStops(next);
      const saved = writeStorageJson(FAVORITE_STOPS_STORAGE_KEY, next);
      queueUserSettingsSync({ favoriteStops: next });
      showToast(
        wasFavorite
          ? "Usunięto przystanek z ulubionych."
          : saved
            ? "Dodano przystanek do ulubionych. Zapisano w chmurze i na tym urządzeniu."
            : "Dodano do ulubionych na czas tej sesji; zapis lokalny jest niedostępny.",
      );
    },
    [favoriteStops, showToast],
  );
  const isFavoriteBus = useCallback(
    (vehicleId: string) => favoriteBuses.some((bus) => bus.vehicleId === vehicleId),
    [favoriteBuses],
  );
  const toggleFavoriteBus = useCallback(
    (bus: LiveBusVehicle) => {
      const wasFavorite = favoriteBuses.some((item) => item.vehicleId === bus.vehicleId);
      const next = wasFavorite
        ? favoriteBuses.filter((item) => item.vehicleId !== bus.vehicleId)
        : [
            ...favoriteBuses,
            // Od razu zapisujemy pierwszy kontakt: kiedy i na jakiej linii.
            {
              ...favoriteBusFromLive(bus),
              sightings: [
                {
                  at: Date.now(),
                  line: String(bus.routeName ?? "").trim(),
                  operatorName: bus.operatorName,
                } satisfies FavoriteBusSighting,
              ],
            },
          ].slice(-100);
      setFavoriteBuses(next);
      const saved = saveFavoriteBuses(next);
      queueUserSettingsSync({ favoriteBuses: next });
      showToast(
        wasFavorite
          ? "Usunięto autobus z ulubionych."
          : saved
            ? "Dodano autobus do ulubionych — zsynchronizowano z kontem."
            : "Nie udało się zapisać ulubionego autobusu lokalnie.",
      );
    },
    [favoriteBuses, showToast],
  );
  const toggleFavoriteBusItem = useCallback(
    (bus: FavoriteBusItem) => {
      const next = favoriteBuses.filter((item) => item.vehicleId !== bus.vehicleId);
      setFavoriteBuses(next);
      saveFavoriteBuses(next);
      queueUserSettingsSync({ favoriteBuses: next });
      showToast(`Usunięto autobus ${bus.vehicleId} z ulubionych.`);
    },
    [favoriteBuses, showToast],
  );
  const toggleFavoriteLine = useCallback(
    (line: FavoriteLineItem) => {
      const wasFavorite = favoriteLines.some((item) => item.shortName === line.shortName);
      const next = wasFavorite
        ? favoriteLines.filter((item) => item.shortName !== line.shortName)
        : [...favoriteLines, line].slice(-100);
      setFavoriteLines(next);
      const saved = saveFavoriteLines(next);
      queueUserSettingsSync({ favoriteLines: next });
      showToast(
        wasFavorite
          ? `Usunięto linię ${line.shortName} z ulubionych.`
          : saved
            ? `Dodano linię ${line.shortName} do ulubionych — zsynchronizowano z kontem.`
            : `Nie udało się zapisać ulubionej linii ${line.shortName}.`,
      );
    },
    [favoriteLines, showToast],
  );
  const openFavoriteLine = useCallback((line: FavoriteLineItem) => {
    setFocusFavoriteLine(line.shortName);
    setKursowkiOpen(false);
    setLinesOpen(true);
    sidebarActions.setView("lines");
    sidebarActions.setOpen(true);
  }, []);
  const clearContextMenu = useCallback(() => setContextMenu(null), []);
  const clearSelectedStop = useCallback(() => setSelectedStop(null), []);

  const {
    tripOpen,
    setTripOpen,
    tripPick,
    setTripPick,
    tripOrigin,
    tripDest,
    setTripPreview,
    tripNonce,
    setTripNonce,
    savedPlaces,
    lastSavedTrip,
    resolveTripPointAddress,
    updateTripOrigin,
    updateTripDest,
    tripMapPlan,
    setTravelerStopEndpoint,
    handleSwapTripPoints,
    handleClearTripPoints,
    handleSaveContextPlace,
    handleDeleteSavedPlace,
    handleRestoreLastTrip,
  } = useTravelerJourneyState({
    isPlanner: isPlanner && sidebarView !== "trip",
    showToast,
    onClearContextMenu: clearContextMenu,
    onClearSelectedStop: clearSelectedStop,
  });

  // Kursówki dialog & shape overlay
  const [kursowkiOpen, setKursowkiOpen] = useState(false);
  const [linesOpen, setLinesOpen] = useState(false);
  const [scheduleDiffOpen, setScheduleDiffOpen] = useState(false);
  const [scheduleDiffPreset, setScheduleDiffPreset] = useState<"default" | "ns-nh">("default");
  const openScheduleDiff = useCallback(
    (preset: "default" | "ns-nh" = "default") => {
      if (!isPlanner) return;
      setScheduleDiffPreset(preset);
      setScheduleDiffOpen(true);
    },
    [isPlanner],
  );

  const {
    liveVehicles,
    liveTraffic,
    operatorFilter,
    setOperatorFilter,
    selectedLiveBus,
    setSelectedLiveBus,
    fetchLiveBuses,
    visibleLiveBuses,
    availableLiveBuses,
    hasLiveBuses,
    liveSource,
  } = useLiveFleetState({
    isPlanner: isStaff,
    showLiveBuses,
    tripOpen,
    kursowkiOpen,
    hasSelectedStop: Boolean(selectedStop),
  });

  // Filtr floty: na mapie zostają wyłącznie ulubione (serduszkowe) autobusy.
  // UWAGA: ten blok musi być PO useLiveFleetState — `liveVehicles`
  // i `visibleLiveBuses` są dopiero tam deklarowane. Wcześniej stał wyżej
  // i wywalał start aplikacji (szary ekran, TS2448 / TDZ).
  const [favoritesOnlyFleet, setFavoritesOnlyFleet] = useState(false);
  const favoriteBusIds = useMemo(
    () => new Set(favoriteBuses.map((bus) => bus.vehicleId)),
    [favoriteBuses],
  );
  const fleetBusCount = useMemo(
    () => liveVehicles.filter((bus) => favoriteBusIds.has(bus.vehicleId)).length,
    [liveVehicles, favoriteBusIds],
  );
  // Ostatni ulubiony autobus usunięty = nie zostawiaj mapy bez floty.
  useEffect(() => {
    guardEffect("Map/ulubiony-filtr-floty");
    if (favoritesOnlyFleet && favoriteBuses.length === 0) setFavoritesOnlyFleet(false);
  }, [favoritesOnlyFleet, favoriteBuses.length]);
  // Dziennik ulubionych autobusów: przy każdej nowej pozycji GPS dopisujemy
  // „kiedy widziany” i „na jakiej linii”, więc po godzinach widać historię
  // even po zniknięciu wozu z mapy.
  useEffect(() => {
    guardEffect("Map/dziennik-ulubionych");
    if (!favoriteBuses.length || !liveVehicles.length) return;
    // Przesunięta faza próbkowania: bez niej kolejne wpisy „przyklejały się”
    // do wielokrotności odstępu od pierwszego kontaktu, a godzina zmiany linii
    // wypadała do 5 minut za późno. Faza jest stała w obrębie sesji, więc
    // zapisy nadal nie mnożą się przy każdym odświeżeniu GPS.
    const next = recordFavoriteBusSightings(
      favoriteBuses,
      liveVehicles,
      Date.now(),
      sightingPhaseRef.current,
    );
    if (!next) return;
    setFavoriteBuses(next);
    saveFavoriteBuses(next);
  }, [favoriteBuses, liveVehicles]);
  /** Flota po filtrze przewoźnika i filtrze „tylko ulubione” — to trafia na mapę. */
  const fleetVisibleBuses = useMemo(
    () =>
      favoritesOnlyFleet
        ? visibleLiveBuses.filter((bus) => favoriteBusIds.has(bus.vehicleId))
        : visibleLiveBuses,
    [favoritesOnlyFleet, visibleLiveBuses, favoriteBusIds],
  );

  const handleToggleFavoriteBusNotify = useCallback(
    (vehicleId: string) => {
      const target = favoriteBuses.find((item) => item.vehicleId === vehicleId);
      const willEnable = !target?.notifyOnActive;
      const next = toggleFavoriteBusNotify(favoriteBuses, vehicleId);
      setFavoriteBuses(next);
      saveFavoriteBuses(next);
      queueUserSettingsSync({ favoriteBuses: next });
      if (willEnable) {
        void requestBusNotificationPermission();
        showToast(
          `Włączono powiadomienie dla autobusu #${vehicleId} (alert po wyjeździe na trasę).`,
        );
      } else {
        showToast(`Wyłączono powiadomienie dla autobusu #${vehicleId}.`);
      }
    },
    [favoriteBuses, showToast],
  );

  const handleAddFavoriteBusNotify = useCallback(
    (vehicleId: string) => {
      const trimmed = vehicleId.trim();
      if (!trimmed) return;
      const live = liveVehicles.find((v) => v.vehicleId === trimmed);
      const next = addCustomFavoriteBus(favoriteBuses, trimmed, true);
      setFavoriteBuses(next);
      saveFavoriteBuses(next);
      queueUserSettingsSync({ favoriteBuses: next });
      void requestBusNotificationPermission();
      showToast(
        live
          ? `Dodano autobus #${trimmed} do obserwowanych (aktualnie na linii ${live.routeName || "—"}).`
          : `Dodano autobus #${trimmed} do obserwowanych. Otrzymasz alert, gdy wyjedzie na trasę.`,
      );
    },
    [favoriteBuses, liveVehicles, showToast],
  );

  // Automatyczne zapisywanie obserwacji kursów GPS do lokalnej historii (IndexedDB, max 30 dni).
  useEffect(() => {
    if (liveVehicles.length === 0) return;
    void recordLiveVehiclesToHistory(liveVehicles);
  }, [liveVehicles]);

  // Powiadomienia o pojawieniu się obserwowanego autobusu na mapie (toast + Web Notification w tle bez dźwięku).
  const knownActiveBusIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    guardEffect("Map/powiadomienia-aktywnosci-autobusow");
    if (!liveVehicles.length) return;
    const currentIds = new Set(liveVehicles.map((v) => v.vehicleId));
    if (knownActiveBusIdsRef.current === null) {
      knownActiveBusIdsRef.current = currentIds;
      return;
    }
    const prevIds = knownActiveBusIdsRef.current;
    for (const bus of liveVehicles) {
      if (!prevIds.has(bus.vehicleId)) {
        const fav = favoriteBuses.find((f) => f.vehicleId === bus.vehicleId);
        if (fav?.notifyOnActive) {
          const linePart = bus.routeName ? `linia ${bus.routeName}` : "bez linii";
          const dutyPart = bus.dutyCode ? `, brygada ${bus.dutyCode}` : "";
          const title = `Autobus #${bus.vehicleId} pojawił się na mapie!`;
          const body = `${linePart}${dutyPart} · ${bus.operatorName || "GPS"}`;
          showToast(`🔔 ${title} (${body})`);
          sendBusNotification(title, body);
        }
      }
    }
    knownActiveBusIdsRef.current = currentIds;
  }, [liveVehicles, favoriteBuses, showToast]);

  const [routeAuditOpen, setRouteAuditOpen] = useState(false);
  const [customGtfsBuilderOpen, setCustomGtfsBuilderOpen] = useState(false);
  const [customGtfsMapSession, setCustomGtfsMapSession] = useState<CustomGtfsMapSession | null>(
    null,
  );
  const [customGtfsMapState, setCustomGtfsMapState] = useState<LineRouteEditorMapState | null>(
    null,
  );
  const customGtfsMapHandlersRef = useRef<LineEditorMapHandlers | null>(null);
  const [customGtfsResumeTarget, setCustomGtfsResumeTarget] =
    useState<CustomGtfsResumeTarget | null>(null);
  const [gtfsPreviewStatus, setGtfsPreviewStatus] = useState<GtfsPreviewStatus>(() =>
    getGtfsPreviewStatus(),
  );
  const [kursowkaDeepLink, setKursowkaDeepLink] = useState<{
    id?: string | null;
    code?: string | null;
  }>({});
  const [kursowkaOverlay, setKursowkaOverlayState] = useState<KursowkaShapeOverlay | null>(null);
  /** Nakładka „nowej trasy” żyje obok kursówki — obie rysują się tą samą warstwą. */
  const [newRouteOverlayState, setNewRouteOverlayState] = useState<KursowkaShapeOverlay | null>(
    null,
  );
  const setKursowkaOverlay = useCallback<typeof setKursowkaOverlayState>((value) => {
    // Wejście w kursówkę czyści podgląd nowej trasy: inaczej na mapie
    // zostałyby dwie różne linie i nie byłoby wiadomo, która jest która.
    setKursowkaOverlayState(value);
  }, []);
  const [courseDrawerOpen, setCourseDrawerOpen] = useState(false);
  /**
   * Podróżny wybrał przystanek, do którego chce dojechać. `null` = cała trasa
   * kursu. Numer przystanku jest liczony w obrębie bieżącego kursu, więc każdy
   * nowy podgląd startuje z pełną trasą.
   */
  const [courseTargetStop, setCourseTargetStop] = useState<number | null>(null);
  const [courseFocusNonce, setCourseFocusNonce] = useState(0);
  /**
   * Panel kursu zwinięty na telefonie — dopasowanie trasy musi oddać całą mapę.
   * `null` = karta jeszcze nie zgłosiła stanu; wtedy nie rezerwujemy miejsca,
   * dopóki strona nie zmierzy panelu (`CoursePreviewCard` zgłasza otwarcie).
   */
  const [courseSidebarOpen, setCourseSidebarOpen] = useState<boolean | null>(null);
  /** Bieżący overlay bez wycinka — do odczytu w callbackach mapy. */
  const kursowkaOverlayRef = useRef<KursowkaShapeOverlay | null>(null);
  /** Czy widoczna trasa pochodzi z kliknięcia autobusu (wtedy znika z kartą). */
  const [busOverlay, setBusOverlay] = useState(false);
  const [routeProgressStatus, setRouteProgressStatus] = useState<LiveRouteProgressStatus | null>(
    null,
  );
  /** Który autobus poprosił o trasę — chroni przed spóźnioną odpowiedzią. */
  const busOverlayRequestRef = useRef<object | null>(null);
  // Reject previews started before a profile switch, even if they finish later.
  const overlayEpochRef = useRef(0);
  const overlayEpoch = overlayEpochRef.current;

  // Route editing & dialogs
  const [addMode, setAddMode] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [clearNonce, setClearNonce] = useState(0);

  const [stepsOpen, setStepsOpen] = useState(false);
  const [fleetOpen, setFleetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  // Moduł Planisty: edytor przebiegu tras linii (zapis + widoczność u wszystkich)
  const [lineEditorOpen, setLineEditorOpen] = useState(false);
  const [lineEditorTarget, setLineEditorTarget] = useState<{
    lineShort: string | null;
    variantKey: string | null;
  }>({ lineShort: null, variantKey: null });
  const [lineEditorMapState, setLineEditorMapState] = useState<LineRouteEditorMapState | null>(
    null,
  );
  const lineEditorHandlersRef = useRef<LineEditorMapHandlers | null>(null);
  const [newRouteGeometryEditor, setNewRouteGeometryEditor] =
    useState<LineRouteEditorMapState | null>(null);
  const newRouteGeometryHandlersRef = useRef<LineEditorMapHandlers | null>(null);
  const [editedRoutesCount, setEditedRoutesCount] = useState<number>(
    () => getOverridesSummary().totalActive,
  );

  useEffect(() => {
    void initLineRouteOverrides();
    return onRuntimeEvent("routes:overrides-updated", () => {
      setEditedRoutesCount(getOverridesSummary().totalActive);
    });
  }, []);

  useEffect(() => {
    if (!isPlanner) {
      setLineEditorOpen(false);
      setLineEditorMapState(null);
      setNewRouteGeometryEditor(null);
      setNewRouteGeometryMapActive(false);
      newRouteGeometryHandlersRef.current = null;
    }
  }, [isPlanner]);

  const openLineRouteEditor = useCallback(
    (lineShort: string | null = null, variantKey: string | null = null) => {
      if (!isPlanner) return;
      setKursowkiOpen(false);
      setLinesOpen(false);
      setAddMode(false);
      setPickTarget(null);
      setKursowkaOverlay(null);
      setBusOverlay(false);
      setLineEditorTarget({ lineShort, variantKey });
      setLineEditorOpen(true);
      // Edytor tras to widok planisty — otwiera się w tym samym panelu bocznym
      // niezależnie od szerokości ekranu.
      sidebarActions.setView("planner");
      sidebarActions.setOpen(true);
    },
    [isPlanner, setKursowkaOverlay],
  );

  const openInformation = useCallback(() => {
    if (isPlanner) setSettingsOpen(true);
  }, [isPlanner]);

  const [pickTarget, setPickTarget] = useState<string | null>(null);
  const [focus, setFocus] = useState<{
    lat: number;
    lon: number;
    zoom?: number;
    nonce: number;
  } | null>(null);

  // GPS użytkownika: prośba o zgodę przy otwarciu strony, potem centrowanie mapy.
  const {
    status: locationStatus,
    location: userLocation,
    start: startLocation,
  } = useUserLocation({ autoStart: true });
  const [followUser, setFollowUser] = useState(false);
  const [centerUserNonce, setCenterUserNonce] = useState(0);
  const userPannedRef = useRef(false);
  const autoCenteredRef = useRef(false);

  const mapRef = useRef<MapHandle | null>(null);
  /**
   * Czy `MapView` jest już zamontowany i ma uchwyt.
   *
   * `MapView` jest w `<Suspense>`, a od 2026-12 dochodzą do niego leniwe karty
   * (`MapOverlays`) — przy wejściu od środka (np. z linku do kursu) mapa może
   * zamontować się **po** pierwszym renderze panelu bocznego. Wcześniej
   * `mapRef.current` było `null` tylko przez klatkę i nikt tego nie zauważał;
   * teraz to realne okno, więc akcje mapy („dopasuj trasę”, „pokaż przystanek”,
   * „śledź autobus”) czekają na ten stan zamiast po cichu nic nie robić.
   */
  const [mapReady, setMapReady] = useState(false);
  const setMapHandle = (handle: MapHandle | null) => {
    mapRef.current = handle;
    setMapReady(Boolean(handle));
  };
  /**
   * Akcja mapy wykonana **po** jej zamontowaniu.
   *
   * `MapView` dojeżdża jako leniwy chunk (`<Suspense>` wokół mapy + karty nad
   * nią pobierane osobno). Przy wejściu od środka (link do kursu, przycisk
   * „pokaż przystanek” z panelu, wybór autobusu z listy) użytkownik może
   * kliknąć, zanim mapa istnieje — wcześniej takie `mapRef.current?.centerOn(...)`
   * po cichu nic nie robiło i wyglądało to na zgubione kliknięcie.
   */
  const runOnMap = useCallback((action: (map: MapHandle) => void) => {
    if (mapRef.current) action(mapRef.current);
  }, []);
  const mapAreaRef = useRef<HTMLElement | null>(null);
  // HUD mapy jest poza panelem: jego odsunięcie musi śledzić faktyczną
  // szerokość panelu, także podczas przeciągania i po przywróceniu z pamięci.
  useEffect(() => {
    const mapArea = mapAreaRef.current;
    const sidebar = mapArea?.querySelector<HTMLElement>("#map-info-sidebar");
    if (!mapArea || !sidebar) return;
    const updateWidth = () => {
      mapArea.style.setProperty(
        "--map-sidebar-width",
        `${sidebar.getBoundingClientRect().width}px`,
      );
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(sidebar);
    return () => {
      observer.disconnect();
      mapArea.style.removeProperty("--map-sidebar-width");
    };
  }, []);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const busAbortRef = useRef<AbortController | null>(null);

  const waypointsRef = useRef(waypoints);
  waypointsRef.current = waypoints;
  const plannerStops = useMemo(() => routeStops(waypoints), [waypoints]);

  const collapseMobileSheet = useCallback(() => {}, []);

  const {
    route,
    routingError,
    isRouting,
    fitNonce,
    clockNow,
    refreshClockNow,
    trafficSignals,
    signalsLoading,
    turnaroundSpots,
    activeVehicle,
    assignedCount,
    routeReady,
    activeRoute,
    comparisons,
    metrics,
    scheduleEvaluation,
    exportReady,
    navigationRoute,
    navActive,
    navPlaying,
    navProgress,
    stopNavigation,
    startNavigation,
    toggleNavigation,
    queueFitOnNextRoute,
    resetRoutingState,
    requestRouteRecalculate,
    saveCurrentRouteSnapshot,
    applySavedBrigadeRoute,
  } = usePlannerRouting({
    isPlanner,
    addMode,
    waypoints,
    avoid,
    vehicle,
    fleet,
    speeds,
    schedule,
    brigade,
    liveTraffic,
    mapRef,
    showToast,
    onCollapseMobileSheet: collapseMobileSheet,
  });

  // Trigger initial client-side GTFS seed check once
  useEffect(() => {
    void ensureGtfsSeeded().catch(() => undefined);
  }, []);

  // Deep links: #/walbrzych/brigades/2 (ew. dawne ?date=YYYYMMDD jest ignorowane
  // — panel Kursówek zawsze startuje od dzisiejszego dnia, patrz BrigadesPanel)
  useEffect(() => {
    if (window.location.hash.includes("/walbrzych/brigades/")) {
      setKursowkiOpen(true);
      sidebarActions.setView("kursowki");
      sidebarActions.setOpen(true);
    }
  }, []);

  useEffect(() => {
    guardEffect("Map/menu-kontekstowe");
    if (!contextMenu) return;
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (contextMenuRef.current?.contains(target)) return;
      if (event.button === 2 && mapAreaRef.current?.contains(target)) return;
      setContextMenu(null);
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null);
    };
    const dismissViewportChange = () => setContextMenu(null);
    document.addEventListener("pointerdown", dismissOutside);
    window.addEventListener("keydown", dismissEscape);
    window.addEventListener("resize", dismissViewportChange);
    window.addEventListener("wheel", dismissViewportChange, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      window.removeEventListener("keydown", dismissEscape);
      window.removeEventListener("resize", dismissViewportChange);
      window.removeEventListener("wheel", dismissViewportChange);
    };
  }, [contextMenu]);

  // A saved "near route" preference must not blank a fresh map with no route.
  const stopDisplay =
    visibility.stops === "route" && activeRoute.coords.length < 2 ? "all" : visibility.stops;

  const visibleStops = useMemo(() => filterStops(busStops, busQuery), [busStops, busQuery]);

  const usedStopKeys = useMemo(
    () =>
      isPlanner
        ? new Set(
            routeStops(waypoints)
              .filter(isWaypointSet)
              .map((point) => coordKey(point.lat, point.lon, 5)),
          )
        : EMPTY_STRING_SET,
    [isPlanner, waypoints],
  );
  const nearRoute = useMemo(() => {
    if (!isPlanner || activeRoute.coords.length < 2) return EMPTY_NEAR_MAP;
    return new Map(
      stopsAlongRoute(busStops, activeRoute.coords, 70).map((item) => [
        item.stop.id,
        item.distance,
      ]),
    );
  }, [isPlanner, busStops, activeRoute.coords]);
  const nearRouteIds = useMemo(
    () => (nearRoute.size === 0 ? EMPTY_STRING_SET : new Set(nearRoute.keys())),
    [nearRoute],
  );
  const activeLine = kursowkaOverlay?.course?.routeShort ?? kursowkaOverlay?.lineShort;
  const mapVehicles = useMemo(
    () =>
      activeLine
        ? fleetVisibleBuses.filter((bus) => bus.routeName === activeLine)
        : fleetVisibleBuses,
    [activeLine, fleetVisibleBuses],
  );
  const mapStops = useMemo(() => {
    if (newRoutePick) return busStops;
    if (stopDisplay === "off") return [];
    const overlayStops = kursowkaOverlay ? routeStops(kursowkaOverlay.stops) : [];
    if (overlayStops.length)
      return visibleStops.filter((stop) =>
        overlayStops.some(
          (point) =>
            Math.abs(stop.lat - point.lat) < 0.0003 &&
            haversine([stop.lat, stop.lon], [point.lat, point.lon]) <= 30,
        ),
      );
    if (stopDisplay === "route") return visibleStops.filter((stop) => nearRouteIds.has(stop.id));
    return visibleStops;
  }, [stopDisplay, visibleStops, nearRouteIds, kursowkaOverlay, newRoutePick, busStops]);
  const showingSnapshotStops = busStops.some((stop) => stop.source === "snapshot");
  const selectedStopInRoute = Boolean(
    isPlanner && selectedStop && usedStopKeys.has(coordKey(selectedStop.lat, selectedStop.lon, 5)),
  );

  useEffect(() => {
    replaceFleet(fleet);
    writeStorageJson(FLEET_STORAGE_KEY, fleet);
  }, [fleet]);

  useEffect(() => {
    writeStorageJson(SPEEDS_KEY, cleanSpeeds(speeds, fleet));
  }, [speeds, fleet]);

  useEffect(() => {
    writeStorageJson(SCHEDULE_STORAGE_KEY, schedule);
  }, [schedule]);

  useEffect(() => {
    saveBrigade(brigade);
  }, [brigade]);

  useEffect(() => {
    persistSavedBrigades(savedBrigades);
  }, [savedBrigades]);

  useEffect(() => {
    guardEffect("Map/widok-panelu-wg-roli");
    if (!isPlanner && sidebarView === "planner") {
      sidebarActions.setView("home");
    } else if (!isStaff && (sidebarView === "mileage" || sidebarView === "history")) {
      sidebarActions.setView("home");
    }
  }, [isPlanner, isStaff, sidebarView]);

  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px)");
    const handleChange = (event: MediaQueryListEvent) => {
      setIsRailViewport(event.matches);
    };
    setIsRailViewport(query.matches);
    query.addEventListener("change", handleChange);
    return () => query.removeEventListener("change", handleChange);
  }, []);

  // Wyznaczanie dojazdu otwiera się bezpośrednio jako widok w lewym sidebarze;
  // na wąskim ekranie telefonu podczas wskazywania punktu na mapie tymczasowo
  // chowamy szufladę, aby odsłonić mapę pod palcem.
  useEffect(() => {
    guardEffect("Map/otwarcie-dojazdu");
    if (!tripOpen) return;
    if (tripPick && !isRailViewport) {
      sidebarActions.setOpen(false);
      return;
    }
    sidebarActions.setView("trip");
    sidebarActions.setOpen(true);
  }, [tripOpen, tripPick, isRailViewport]);

  // Motyw jest już zapisany przez store; <html> ustawia `themeBoot.ts` przed
  // pierwszym renderem i `toggleTheme` przy przełączeniu. Zostaje synchronizacja
  // na wypadek, gdyby motyw zmienił się z innej karty przeglądarki.
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  // Rozmiar tekstu działa tak samo: `themeBoot.ts` ustawia `data-text-scale`
  // przed pierwszym renderem, store — przy każdym kliknięciu „A−” / „A+”;
  // ten efekt dogania zmianę z innej karty i utrwala zapis.
  useEffect(() => {
    applyTextScaleToDocument(textScale);
    writeStorageText(TEXT_SCALE_STORAGE_KEY, textScale);
  }, [textScale]);

  useEffect(() => {
    // Planer podróży jest widżetem pasażera — planista ma własne narzędzia.
    // Rola nie jest zapisywana lokalnie; odtwarza ją weryfikacja sesji D1.
    if (role === "planner") {
      setTripOpen(false);
      setTripPick(null);
    }
  }, [role, setTripOpen, setTripPick]);

  // The browser tab names the planner/dispatcher only for a logged-in staff user.
  useEffect(() => {
    document.title = isPlanner
      ? APP_TITLE
      : isDispatcher
        ? `${APP_NAME} · Dyspozytor`
        : TRAVELER_TITLE;
  }, [isPlanner, isDispatcher]);

  const clearBusAndCourseTargetForNav = useCallback(() => {
    setCourseTargetStop(null);
    setBusOverlay(false);
    setSelectedLiveBus(null);
  }, [setSelectedLiveBus]);

  const collapseMobileDrawersForNav = useCallback(() => {
    if (!isRailViewportRef.current) {
      sidebarActions.setOpen(false);
      setCourseDrawerOpen(false);
    }
  }, []);

  const {
    courseNavRoute,
    courseNavMode,
    courseNavSimPlaying,
    simulationComplete,
    simMode,
    setSimMode,
    seekMap,
    simKmh,
    courseNavSimSpeed,
    courseNavStartedAt,
    courseNavPunctualityMode,
    courseNavFollowCamera,
    setCourseNavFollowCamera,
    courseNavState,
    courseNavProgressOverlay,
    stopCourseNavigation,
    startCourseNavigation,
    handleNavModeChange,
    handleToggleSimPlay,
    setCourseNavSimSpeed,
    handleRecenterNavCamera,
    handleTogglePunctualityMode,
    handleStepNavStop,
    handleJumpToNavStop,
  } = useCourseNavigation({
    userLocation,
    locationStatus,
    startLocation,
    stopNavigation,
    onClearBusAndCourseTarget: clearBusAndCourseTargetForNav,
    onCollapseMobileDrawers: collapseMobileDrawersForNav,
    mapRef,
    showToast,
  });

  const { dutyRun, simulateDuty, cancelDuty } = useDutySimulation({
    simulationComplete,
    courseNavRoute,
    courseNavMode,
    startCourseNavigation,
    stopCourseNavigation,
    load: getCoursePreview,
    showToast,
    present: (course) => {
      setNewRouteOverlayState(null);
      setKursowkaOverlay({
        title: `${course.routeShort} → ${course.headsign}`,
        color: course.color,
        polylines: course.polylines,
        stops: course.stops,
        course,
      });
    },
  });

  const handleRoleChange = useCallback(
    (next: AppRole, announce = true) => {
      overlayEpochRef.current += 1;
      stopNavigation();
      setAddMode(false);
      setPickTarget(null);
      setContextMenu(null);
      setSelectedStop(null);
      setSelectedLiveBus(null);
      setKursowkiOpen(false);
      setLinesOpen(false);
      setScheduleDiffOpen(false);
      cancelDuty();
      stopCourseNavigation();
      setKursowkaOverlay(null);
      // The information window is available only to a logged-in planner.
      setSettingsOpen(false);
      // Szuflada planera ma stan zwinięcia z poprzedniej sesji — startuj zwinięta,
      // inaczej na telefonie od razu przykrywa mapę.
      rolePreferenceActions.setRole(next);
      const notify = (message: string) => {
        if (announce) showToast(message);
      };
      if (next === "administrator") {
        sidebarActions.setView("planner");
        sidebarActions.setOpen(true);
        notify(
          "Zalogowano jako Administrator: pełny dostęp do systemu, zarządzania kontami D1, planera i dyspozytorni.",
        );
      } else if (next === "planista" || next === "planner") {
        sidebarActions.setView("planner");
        sidebarActions.setOpen(true);
        notify(
          "Zalogowano jako Planista: edycja linii, rozkłady, audyt geometrii, GTFS builder, PDF i analityka.",
        );
      } else if (next === "dyspozytor" || next === "dispatcher") {
        sidebarActions.setView("kursowki");
        sidebarActions.setOpen(true);
        notify(
          "Zalogowano jako Dyspozytor: kursówki, brygady, kalkulator kilometrów i nadzór floty GPS.",
        );
      } else if (next === "kierowca") {
        sidebarActions.setView("kursowki");
        sidebarActions.setOpen(true);
        notify(
          "Zalogowano jako Kierowca: asystent kursu na żywo, nawigacja HUD, rozkład brygady i punktualność.",
        );
      } else {
        sidebarActions.setView("home");
        sidebarActions.setOpen(false);
        notify(
          "Wylogowano. Widok użytkownika: mapa, GPS, rozkłady, tablice odjazdów i planer podróży.",
        );
      }
    },
    [
      stopNavigation,
      cancelDuty,
      stopCourseNavigation,
      showToast,
      setKursowkaOverlay,
      setSelectedLiveBus,
    ],
  );

  const handleRoleChangeRef = useRef(handleRoleChange);
  handleRoleChangeRef.current = handleRoleChange;

  // Stara wartość `mapplaner.role` nie jest już czytana. Przy starcie nadajemy
  // rolę dopiero po potwierdzeniu tokenu przez Worker/D1; przy braku sesji lub
  // błędzie weryfikacji aplikacja pozostaje w widoku użytkownika.
  useEffect(() => {
    let active = true;
    void verifyStaffSession()
      .then((session) => {
        if (!active || !session) return;
        const currentSession = getVerifiedStaffSession();
        if (
          !currentSession ||
          currentSession.token !== session.token ||
          currentSession.role !== session.role
        )
          return;
        if (useSidebarNavigation.getState().view === "settings") {
          // Stary link do logowania prowadzi do Ustawień — nie zamykamy go.
          rolePreferenceActions.setRole(session.role);
        } else {
          handleRoleChangeRef.current(session.role, false);
        }
      })
      .catch(() => {
        if (active && !getVerifiedStaffSession()) rolePreferenceActions.setRole("uzytkownik");
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Cotygodniowy cron unieważnia tokeny także w innych otwartych kartach.
  // Karta nie może jednak pozostać zalogowana w UI do odświeżenia strony.
  useEffect(() => {
    if (!authReady) return;
    const revalidate = () => {
      const previousRole = useRolePreferences.getState().role;
      const hadVerifiedSession = Boolean(getVerifiedStaffSession());
      if (!hadVerifiedSession && !isStaffRole(previousRole)) return;
      void verifyStaffSession()
        .then((session) => {
          const currentSession = getVerifiedStaffSession();
          if (!session) {
            // Nowe logowanie w międzyczasie ma pierwszeństwo przed starym żądaniem.
            if (currentSession) return;
            if (hadVerifiedSession || isStaffRole(previousRole)) {
              handleRoleChangeRef.current("uzytkownik", false);
            }
            return;
          }
          if (
            !currentSession ||
            currentSession.token !== session.token ||
            currentSession.role !== session.role
          )
            return;
          if (previousRole === session.role) return;
          if (useSidebarNavigation.getState().view === "settings") {
            rolePreferenceActions.setRole(session.role);
          } else {
            handleRoleChangeRef.current(session.role, false);
          }
        })
        .catch(() => {
          if (getVerifiedStaffSession()) return;
          if (hadVerifiedSession || isStaffRole(previousRole)) {
            handleRoleChangeRef.current("uzytkownik", false);
          }
        });
    };
    const onVisibilityChange = () => {
      if (!document.hidden) revalidate();
    };
    const unsubscribe = subscribeSharedClock(5 * 60 * 1000, revalidate);
    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [authReady]);

  const handleStaffLogout = useCallback(async () => {
    await logoutStaff();
    handleRoleChange("uzytkownik");
    setPlannerLoginOpen(false);
    setUserAccountsOpen(false);
  }, [handleRoleChange]);

  const loadBusStops = useCallback(
    async (bounds: Bounds, scope: string, force = false, preserveOutside = false) => {
      busAbortRef.current?.abort();
      const controller = new AbortController();
      busAbortRef.current = controller;
      setBusLoading(true);
      setBusError("");
      setBusSeconds(0);
      try {
        const stops = await fetchBusStops(bounds, {
          signal: controller.signal,
          force,
          onProgress: setBusSeconds,
        });
        if (controller.signal.aborted) return;
        if (!stops.length) {
          setBusError("Brak przystanków obsługiwanych przez autobusy i kursówki w tym obszarze.");
          // Keep the saved snapshot if the entire timetable has no usable stops.
          if (!preserveOutside) return;
        }
        setBusCacheInfo(getBusStopsCacheInfo(bounds));
        setBusStops((current) =>
          preserveOutside ? mergeRefreshedBusStops(current, stops, bounds) : stops,
        );
        if (!preserveOutside) {
          setSelectedStop((current) => {
            if (!current) return null;
            const refreshed = findRefreshedBusStop(current, stops);
            // A selected snapshot may not exist in the newly loaded archive.
            // Keep its card open so the independent timetable can still answer.
            return refreshed ?? (current.source === "snapshot" ? current : null);
          });
        }
        setBusScope(scope);
      } catch (error) {
        if (controller.signal.aborted) return;
        setBusCacheInfo(getBusStopsCacheInfo(bounds));
        setBusError(
          error instanceof Error && error.name !== "AbortError"
            ? error.message
            : "Nie udało się pobrać przystanków. Spróbuj ponownie.",
        );
      } finally {
        if (!controller.signal.aborted) setBusLoading(false);
      }
    },
    [],
  );

  // Migawka przystanków to osobny chunk: pierwszy render rusza bez niej,
  // a gdy dane dojdą, lista uzupełnia się o przystanki spoza wybranego zakresu.
  useEffect(() => {
    let cancelled = false;
    void getSnapshotBusStopsAsync().then((snapshot) => {
      if (cancelled || snapshot.length === 0) return;
      setBusStops((current) =>
        current.length ? mergeRefreshedBusStops(current, snapshot, WALBRZYCH_BOUNDS) : snapshot,
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void loadBusStops(WALBRZYCH_BOUNDS, "Wałbrzych i okolice");
    const offGtfs = onRuntimeEvent("gtfs:updated", () => {
      // The event has already invalidated the caches. Do not block initial stops
      // on the optional Overpass request for shelter information.
      setGtfsPreviewStatus(getGtfsPreviewStatus());
      setTripNonce((value) => value + 1);
      void loadBusStops(WALBRZYCH_BOUNDS, "Wałbrzych i okolice");
    });
    return () => {
      offGtfs();
      busAbortRef.current?.abort();
    };
  }, [loadBusStops, setTripNonce]);

  useEffect(() => {
    const handleOffline = () => setNetworkOnline(false);
    const handleOnline = () => {
      setNetworkOnline(true);
      void loadBusStops(WALBRZYCH_BOUNDS, "Wałbrzych i okolice", true);
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [loadBusStops]);

  const refreshBusStops = useCallback(() => {
    const bounds = mapRef.current?.getBounds();
    if (!bounds) return;
    // The bus button should not silently refresh an invisible layer.
    if (visibility.stops === "off") rolePreferenceActions.updateVisibility({ stops: "all" });
    setSelectedStop(null);
    void loadBusStops(bounds, "Wałbrzych i okolice + bieżący widok", true, true);
  }, [loadBusStops, visibility.stops]);

  const selectBusStop = useCallback(
    (stop: BusStop, center: boolean) => {
      traceAction(`wybór przystanku ${stop.name}`);
      // A late first GPS fix must not move the map away from the selected stop.
      userPannedRef.current = true;
      setFollowUser(false);
      setSelectedLiveBus(null);
      setSelectedStop((current) => {
        const next = current?.id === stop.id ? null : stop;
        if (next) {
          sidebarActions.setView("stop");
          sidebarActions.setOpen(true);
        } else {
          sidebarActions.setView("home");
          if (!isRailViewportRef.current) sidebarActions.setOpen(false);
        }
        return next;
      });
      if (center) runOnMap((map) => map.centerOn(stop.lat, stop.lon, 16));
    },
    [runOnMap, setSelectedLiveBus],
  );

  const selectStopFromFinder = useCallback(
    (stop: BusStop) => {
      userPannedRef.current = true;
      setFollowUser(false);
      busOverlayRequestRef.current = null;
      setSelectedLiveBus(null);
      setSelectedStop(stop);
      sidebarActions.setView("stop");
      sidebarActions.setOpen(true);
      setBusQuery("");
      rolePreferenceActions.updateVisibility({ stops: "all" });
      runOnMap((map) => map.centerOn(stop.lat, stop.lon, 16));
    },
    [runOnMap, setSelectedLiveBus],
  );

  const addBusStop = useCallback(
    (stop: BusStop, role: "via" | "start" | "end" = "via") => {
      const current = waypointsRef.current;
      const currentStops = routeStops(current);
      const startEmpty = !isWaypointSet(currentStops[0]);
      const endEmpty = !isWaypointSet(currentStops[currentStops.length - 1]);
      const effectiveRole: "via" | "start" | "end" =
        role === "via" ? (startEmpty ? "start" : endEmpty ? "end" : "via") : role;

      if (effectiveRole === "via" && current.length >= MAX_WAYPOINTS) {
        showToast(`Osiągnięto limit ${MAX_WAYPOINTS} punktów trasy.`);
        return;
      }
      stopNavigation();
      setPickTarget(null);
      const point: Waypoint = {
        id: waypointId(),
        label: `Przystanek autobusowy ${stopDisplayName(stop)}, Polska`,
        short: stopDisplayName(stop).slice(0, 46),
        lat: stop.lat,
        lon: stop.lon,
        isStop: true,
      };
      setWaypoints((list) => {
        if (effectiveRole === "start" || effectiveRole === "end") {
          const stops = routeStops(list);
          const endpoint = effectiveRole === "start" ? stops[0] : stops[stops.length - 1];
          if (!endpoint) return list;
          return list.map((item) =>
            item.id === endpoint.id ? { ...point, id: endpoint.id } : item,
          );
        }
        const next = [...list];
        const stops = routeStops(next);
        const destinationId = stops[stops.length - 1]?.id;
        const destinationIndex = destinationId
          ? next.findIndex((item) => item.id === destinationId)
          : next.length - 1;
        const lastIndex = destinationIndex >= 0 ? destinationIndex : next.length - 1;
        const firstStopIndex = next.findIndex((item) => item.isStop !== false);
        const insertAt =
          routeReady && route.coords.length > 1
            ? routeInsertionIndex(route, next, [stop.lat, stop.lon])
            : lastIndex;
        const lowerBound = firstStopIndex >= 0 ? firstStopIndex + 1 : 1;
        next.splice(Math.min(Math.max(insertAt, lowerBound), lastIndex), 0, point);
        return next;
      });
      queueFitOnNextRoute();
      showToast(
        effectiveRole === "via"
          ? `Przystanek ${stopDisplayName(stop)} dodany do trasy.`
          : effectiveRole === "start"
            ? `Start ustawiony na przystanku ${stopDisplayName(stop)}.`
            : `Meta ustawiona na przystanku ${stopDisplayName(stop)}.`,
      );
    },
    [showToast, stopNavigation, route, routeReady, queueFitOnNextRoute],
  );

  const addStopsAlongRoute = useCallback(() => {
    const current = waypointsRef.current;
    if (!routeReady || route.coords.length < 2) {
      showToast("Najpierw wyznacz trasę, aby dopasować do niej przystanki.");
      return;
    }
    const near = stopsAlongRoute(busStops, route.coords, 70);
    if (!near.length) {
      showToast("Nie znaleziono przystanków przy wyznaczonej trasie.");
      return;
    }
    const used = new Set(
      routeStops(current)
        .filter(isWaypointSet)
        .map((point) => coordKey(point.lat, point.lon, 5)),
    );
    const working = [...current];
    let added = 0;
    for (const item of near) {
      if (working.length >= MAX_WAYPOINTS) break;
      const key = coordKey(item.stop.lat, item.stop.lon, 5);
      if (used.has(key)) continue;
      used.add(key);
      const stops = routeStops(working);
      const destinationId = stops[stops.length - 1]?.id;
      const destinationIndex = destinationId
        ? working.findIndex((point) => point.id === destinationId)
        : working.length - 1;
      const lastIndex = destinationIndex >= 0 ? destinationIndex : working.length - 1;
      const firstStopIndex = working.findIndex((point) => point.isStop !== false);
      const insertAt = routeInsertionIndex(route, working, [item.stop.lat, item.stop.lon]);
      const lowerBound = firstStopIndex >= 0 ? firstStopIndex + 1 : 1;
      working.splice(Math.min(Math.max(insertAt, lowerBound), lastIndex), 0, {
        id: waypointId(),
        label: `Przystanek autobusowy ${stopDisplayName(item.stop)}, Polska`,
        short: stopDisplayName(item.stop).slice(0, 46),
        lat: item.stop.lat,
        lon: item.stop.lon,
        isStop: true,
      });
      added += 1;
    }
    if (!added) {
      showToast("Wszystkie przystanki przy trasie są już punktami trasy.");
      return;
    }
    stopNavigation();
    setAddMode(false);
    setPickTarget(null);
    setWaypoints(working);
    queueFitOnNextRoute();
    showToast(
      added === 1
        ? "Dodano 1 przystanek przy trasie."
        : `Dodano ${added} przystanków w kolejności przejazdu.`,
    );
  }, [busStops, route, routeReady, showToast, stopNavigation, queueFitOnNextRoute]);

  // Do not automatically abandon Wałbrzych when GPS is far from its stops.
  // Explicitly pressing the location button still works anywhere in the world.
  useEffect(() => {
    guardEffect("Map/auto-centrowanie-gps");
    if (!userLocation || autoCenteredRef.current) return;
    autoCenteredRef.current = true;
    if (userPannedRef.current || followUser) return;
    const nearAStop = busStops.some(
      (stop) => haversine([userLocation.lat, userLocation.lon], [stop.lat, stop.lon]) <= 350,
    );
    if (!nearAStop) return;
    setFollowUser(true);
    setCenterUserNonce((value) => value + 1);
  }, [userLocation, busStops, followUser]);

  const centerOnMe = useCallback(() => {
    if (locationStatus === "unavailable") {
      showToast("Ta przeglądarka nie udostępnia lokalizacji GPS.");
      return;
    }
    if (locationStatus === "denied") {
      startLocation();
      showToast(
        "Lokalizacja jest zablokowana. Zezwól na nią w ustawieniach strony w przeglądarce.",
      );
      return;
    }
    startLocation();
    if (!userLocation) {
      showToast("Szukam lokalizacji GPS…");
    }
    setFollowUser(true);
    setCenterUserNonce((value) => value + 1);
  }, [locationStatus, showToast, startLocation, userLocation]);

  const nearestStop = useCallback(
    (lat: number, lon: number, maxMetres: number) => {
      let best: BusStop | null = null;
      let bestDistance = maxMetres;
      for (const stop of busStops) {
        const distance = haversine([lat, lon], [stop.lat, stop.lon]);
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = stop;
        }
      }
      return best;
    },
    [busStops],
  );

  const updateCoordinate = useCallback(
    (
      id: string,
      lat: number,
      lon: number,
      options: { fit?: boolean; resolveAddress?: boolean } = {},
    ) => {
      stopNavigation();
      if (options.fit) queueFitOnNextRoute();
      setWaypoints((current) =>
        current.map((point) => {
          if (point.id !== id) return point;
          const coordinate = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
          return {
            ...point,
            lat,
            lon,
            label: coordinate,
            short: coordinate,
            empty: false,
          };
        }),
      );
      if (options.resolveAddress !== false) {
        reverseGeocode(lat, lon)
          .then((place) => {
            if (!place) return;
            setWaypoints((current) =>
              current.map((point) =>
                point.id === id &&
                !point.empty &&
                Math.abs(point.lat - lat) < 0.000001 &&
                Math.abs(point.lon - lon) < 0.000001
                  ? { ...point, label: place.label, short: place.short.slice(0, 46), empty: false }
                  : point,
              ),
            );
          })
          .catch(() => undefined);
      }
    },
    [stopNavigation, queueFitOnNextRoute],
  );

  const handleMapContextMenu = useCallback(
    (lat: number, lon: number, clientX: number, clientY: number, explicitStop?: BusStop) => {
      const bounds = mapAreaRef.current?.getBoundingClientRect();
      if (!bounds) return;
      const matchedStop = explicitStop ?? nearestStop(lat, lon, 18) ?? undefined;
      const targetLat = matchedStop ? matchedStop.lat : lat;
      const targetLon = matchedStop ? matchedStop.lon : lon;

      const menuWidth = Math.min(248, Math.max(180, bounds.width - 16));
      const extraTravelerRows = !isPlanner
        ? 1 + (tripOrigin && tripDest ? 1 : 0) + (tripOrigin || tripDest ? 1 : 0)
        : 0;
      const menuHeight = 152 + extraTravelerRows * 34;

      const rawLeft = clientX - bounds.left;
      const rawTop = clientY - bounds.top;
      const maxLeft = Math.max(8, bounds.width - menuWidth - 8);
      const maxTop = Math.max(8, bounds.height - menuHeight - 8);
      const left =
        rawLeft + menuWidth <= bounds.width - 8
          ? Math.max(8, rawLeft)
          : Math.max(8, Math.min(rawLeft - menuWidth, maxLeft));
      const top =
        rawTop + menuHeight <= bounds.height - 8
          ? Math.max(8, rawTop)
          : Math.max(8, Math.min(rawTop - menuHeight, maxTop));

      setSelectedStop(null);
      setSelectedLiveBus(null);
      setPickTarget(null);
      setTripPick(null);
      setAddMode(false);
      setContextMenu({
        lat: targetLat,
        lon: targetLon,
        left,
        top,
        stop: matchedStop,
        addressLabel: null,
      });

      if (!matchedStop) {
        reverseGeocode(targetLat, targetLon)
          .then((place) => {
            if (!place?.short) return;
            setContextMenu((current) =>
              current &&
              !current.stop &&
              Math.abs(current.lat - targetLat) < 0.00001 &&
              Math.abs(current.lon - targetLon) < 0.00001
                ? { ...current, addressLabel: place.short.slice(0, 56) }
                : current,
            );
          })
          .catch(() => undefined);
      }
    },
    [isPlanner, tripOrigin, tripDest, nearestStop, setSelectedLiveBus, setTripPick],
  );

  const setContextCoordinate = (target: "start" | "end") => {
    if (!contextMenu) return;
    const { lat, lon, stop, addressLabel } = contextMenu;
    setContextMenu(null);
    setSelectedStop(null);
    setSelectedLiveBus(null);
    setPickTarget(null);
    setTripPick(null);
    setAddMode(false);

    if (!isPlanner || sidebarView === "trip") {
      const fallbackLabel = `Punkt (${lat.toFixed(5)}, ${lon.toFixed(5)})`;
      const point: TripPoint = stop
        ? {
            lat: stop.lat,
            lon: stop.lon,
            label: stopDisplayName(stop),
            stopId: stop.gtfsId,
            stopIds: stop.gtfsIds,
          }
        : {
            lat,
            lon,
            label: addressLabel || fallbackLabel,
          };

      setTripOpen(true);
      if (target === "start") {
        updateTripOrigin(point);
        if (!stop && !addressLabel) {
          resolveTripPointAddress("origin", lat, lon);
        }
        showToast(
          tripDest
            ? "Miejsce startowe ustawione — wyznaczam połączenia."
            : "Miejsce startowe ustawione. Kliknij prawym na mapie, aby wybrać miejsce docelowe.",
        );
      } else {
        updateTripDest(point);
        if (!stop && !addressLabel) {
          resolveTripPointAddress("destination", lat, lon);
        }
        showToast(
          tripOrigin
            ? "Miejsce docelowe ustawione — wyznaczam połączenia."
            : "Miejsce docelowe ustawione. Kliknij prawym na mapie, aby wybrać miejsce startowe.",
        );
      }
      return;
    }

    const current = waypointsRef.current;
    const stops = routeStops(current);
    const endpoint = target === "start" ? stops[0] : stops[stops.length - 1];
    if (!endpoint) return;
    if (stop) {
      addBusStop(stop, target);
      return;
    }
    updateCoordinate(endpoint.id, lat, lon, { fit: true, resolveAddress: false });
    showToast(`${target === "start" ? "Miejsce startowe" : "Miejsce końcowe"} ustawione.`);
  };

  const appendMapPoint = useCallback(
    (lat: number, lon: number, insertIndex?: number, geometryOnly = false) => {
      const current = waypointsRef.current;
      const stops = routeStops(current);
      const first = stops[0];
      const last = stops[stops.length - 1];
      const firstId = first?.id;
      const lastId = last?.id;
      if (firstId && !isWaypointSet(first)) {
        updateCoordinate(firstId, lat, lon, { fit: false, resolveAddress: false });
        return;
      }
      if (lastId && !isWaypointSet(last)) {
        updateCoordinate(lastId, lat, lon, { fit: true, resolveAddress: false });
        return;
      }
      if (current.length >= MAX_WAYPOINTS) {
        setAddMode(false);
        showToast(`Osiągnięto limit ${MAX_WAYPOINTS} punktów.`);
        return;
      }
      stopNavigation();
      const newPoint: Waypoint = {
        id: waypointId(),
        lat,
        lon,
        label: `Punkt na mapie (${lat.toFixed(5)}, ${lon.toFixed(5)})`,
        short: `Punkt ${current.length - 1}`,
        isStop: !geometryOnly,
      };
      const next = [...current];
      const nextStops = routeStops(next);
      const destinationId = nextStops[nextStops.length - 1]?.id;
      const destinationIndex = destinationId
        ? next.findIndex((point) => point.id === destinationId)
        : next.length - 1;
      const lastIndex = destinationIndex >= 0 ? destinationIndex : next.length - 1;
      const firstStopIndex = next.findIndex((point) => point.isStop !== false);
      const requestedIndex = insertIndex ?? lastIndex;
      const lowerBound = firstStopIndex >= 0 ? firstStopIndex + 1 : 1;
      next.splice(Math.min(Math.max(requestedIndex, lowerBound), lastIndex), 0, newPoint);
      waypointsRef.current = next;
      setWaypoints(next);
      if (next.length >= MAX_WAYPOINTS) setAddMode(false);
      queueFitOnNextRoute();
    },
    [updateCoordinate, showToast, stopNavigation, queueFitOnNextRoute],
  );

  const handleToggleAddMode = () => {
    stopNavigation();
    setPickTarget(null);
    if (!addMode && waypoints.length >= MAX_WAYPOINTS) {
      showToast(`Limit to ${MAX_WAYPOINTS} punktów.`);
      return;
    }
    setAddMode((current) => !current);
  };

  /**
   * Klik w przystanek, gdy planer tras jest otwarty. Idzie przez `onBusStopClick`,
   * bo tylko ta ścieżka jest wołana dla prawdziwych markerów przystanków.
   */
  const createStopHere = useCallback(
    (lat: number, lon: number) => {
      const point = { lat, lon, name: customStopName, stopId: "local-" + crypto.randomUUID() };
      window.dispatchEvent(new CustomEvent(NEW_ROUTE_POINT_EVENT, { detail: point }));
      setNewRoutePick(false);
      setCustomStopName("");
      try {
        const key = "mapa2:custom-stops:v1";
        const rows = JSON.parse(localStorage.getItem(key) ?? "[]");
        localStorage.setItem(key, JSON.stringify([point, ...rows]));
        showToast(`Dodano przystanek „${point.name}”.`);
      } catch {
        showToast("Dodano do trasy, ale nie udało się zapisać przystanku na urządzeniu.");
      }
    },
    [customStopName, showToast],
  );
  const createNewRouteVia = useCallback(
    (lat: number, lon: number) => {
      const editingExisting = newRouteViaEditIndex !== null;
      window.dispatchEvent(new CustomEvent(NEW_ROUTE_VIA_POINT_EVENT, { detail: { lat, lon } }));
      // Adding several anchors is a continuous mode. Only moving an existing
      // anchor is a one-shot action; the panel can still cancel at the limit or
      // when the draft no longer has enough stops.
      if (editingExisting) {
        setNewRouteViaPick(false);
        setNewRouteViaEditIndex(null);
      }
    },
    [newRouteViaEditIndex],
  );
  const handleNewRouteStopClick = useCallback(
    (stop: BusStop) => {
      if (!newRoutePick) return false;
      if (customStopName) {
        createStopHere(stop.lat, stop.lon);
        return true;
      }
      window.dispatchEvent(
        new CustomEvent(NEW_ROUTE_POINT_EVENT, {
          detail: { name: stop.name, lat: stop.lat, lon: stop.lon, stopId: stop.id },
        }),
      );
      showToast(`Przystanek „${stop.name}” dodany do trasy.`);
      return true;
    },
    [newRoutePick, showToast, customStopName, createStopHere],
  );

  // Kolejność ma znaczenie: `handleMapClick` niżej jest stabilizowany
  // `useCallback` i powołuje się na te handlery w tablicy zależności,
  // więc muszą powstać przed nią (inaczej TDZ). Ich stabilne tożsamości
  // nie unieważniają `memo(MapView)`.

  const assignStopToPoint = useCallback(
    (id: string, stop: BusStop) => {
      stopNavigation();
      setAddMode(false);
      setPickTarget(null);
      setSelectedStop(stop);
      setWaypoints((current) =>
        current.map((point) =>
          point.id === id
            ? {
                ...point,
                lat: stop.lat,
                lon: stop.lon,
                label: `Przystanek autobusowy ${stopDisplayName(stop)}, Polska`,
                short: stopDisplayName(stop).slice(0, 46),
                empty: false,
                isStop: true,
              }
            : point,
        ),
      );
      queueFitOnNextRoute();
      const stops = routeStops(waypointsRef.current);
      const role =
        id === stops[0]?.id ? "Start" : id === stops[stops.length - 1]?.id ? "Meta" : "Punkt";
      showToast(`${role}: ${stopDisplayName(stop)}. Trasa zostanie przeliczona.`);
    },
    [stopNavigation, queueFitOnNextRoute, showToast],
  );

  const handleClearRoute = useCallback(() => {
    cancelDuty();
    stopCourseNavigation();
    stopNavigation();
    resetRoutingState({ clearSavedSignature: true, cancelPendingFit: true });
    clearLastRoute();
    setAddMode(false);
    setPickTarget(null);
    setKursowkaOverlay(null);
    setSelectedStop(null);
    setContextMenu(null);
    setClearNonce((current) => current + 1);
    setWaypoints(createInitialWaypoints());
    showToast("Trasa wyczyszczona.");
  }, [
    cancelDuty,
    stopCourseNavigation,
    stopNavigation,
    resetRoutingState,
    showToast,
    setKursowkaOverlay,
  ]);

  const hasMapContent = Boolean(
    waypoints.some(isWaypointSet) ||
    activeRoute.coords.length ||
    tripOrigin ||
    tripDest ||
    tripMapPlan ||
    kursowkaOverlay ||
    newRouteOverlayState ||
    selectedStop ||
    selectedLiveBus ||
    courseNavRoute,
  );

  const clearMapContent = useCallback(() => {
    lastBlankClick.current = -Infinity;
    overlayEpochRef.current++;
    busOverlayRequestRef.current = null;
    setSelectedLiveBus(null);
    setBusOverlay(false);
    setNewRouteOverlayState(null);
    setNewRouteGeometryEditor(null);
    newRouteGeometryHandlersRef.current = null;
    setEditingOnMap(false);
    setNewRouteGeometryMapActive(false);
    setNewRoutePick(false);
    setNewRouteViaPick(false);
    setCourseSidebarOpen(false);
    setCourseTargetStop(null);
    setTripOpen(false);
    handleClearTripPoints();
    handleClearRoute();
    showToast("Mapa wyczyszczona.");
  }, [handleClearTripPoints, handleClearRoute, showToast, setSelectedLiveBus, setTripOpen]);

  const lastBlankClick = useRef(-Infinity);
  const handleMapClick = useCallback(
    (lat: number, lon: number) => {
      setContextMenu(null);
      if (tripPick) {
        const point: TripPoint = {
          lat,
          lon,
          label: `Punkt (${lat.toFixed(5)}, ${lon.toFixed(5)})`,
        };
        setTripOpen(true);
        if (tripPick === "origin") {
          updateTripOrigin(point);
          resolveTripPointAddress("origin", lat, lon);
          showToast("Punkt startowy ustawiony.");
        } else {
          updateTripDest(point);
          resolveTripPointAddress("destination", lat, lon);
          showToast("Cel ustawiony na mapie.");
        }
        setTripPick(null);
        return;
      }
      if (addMode) {
        appendMapPoint(lat, lon);
        return;
      }
      const now = performance.now();
      const elapsed = now - lastBlankClick.current;
      if (!pickTarget && hasMapContent && elapsed > 3500) lastBlankClick.current = now;
      if (!pickTarget) {
        const sidebar = useSidebarNavigation.getState();
        if (sidebar.open) {
          sidebarActions.setOpen(false);
          setKursowkiOpen(false);
          setLinesOpen(false);
          if (sidebar.view === "course") setCourseSidebarOpen(false);
        } else if (hasMapContent && !lineEditorOpen && !customGtfsMapSession) {
          // Leave Leaflet's quick double-click zoom alone.
          if (elapsed >= 350 && elapsed <= 3500) clearMapContent();
          else if (elapsed > 3500)
            showToast("Kliknij ponownie w tło mapy lub naciśnij Esc, aby wyczyścić trasę.");
        }
        return;
      }
      const stop = nearestStop(lat, lon, 40);
      if (stop) {
        assignStopToPoint(pickTarget, stop);
        return;
      }
      const target = pickTarget;
      setPickTarget(null);
      updateCoordinate(target, lat, lon, { fit: true });
      showToast("Punkt został ustawiony na mapie.");
    },
    [
      tripPick,
      updateTripOrigin,
      updateTripDest,
      resolveTripPointAddress,
      showToast,
      addMode,
      appendMapPoint,
      pickTarget,
      hasMapContent,
      lineEditorOpen,
      customGtfsMapSession,
      clearMapContent,
      nearestStop,
      assignStopToPoint,
      updateCoordinate,
      setTripOpen,
      setTripPick,
    ],
  );

  const handleMarkerDrag = useCallback(
    (id: string, lat: number, lon: number) => {
      setPickTarget(null);
      updateCoordinate(id, lat, lon);
      showToast("Punkt przesunięty — trasa jest przeliczana.");
    },
    [updateCoordinate, showToast],
  );

  const handleLineClick = useCallback(
    (point: [number, number]) => {
      if (addMode || pickTarget) {
        handleMapClick(point[0], point[1]);
        return;
      }
      // The line is only rendered for a drawable route; while it is visible (including as a
      // preview during a recalculation) it can always be dragged / clicked to add a point.
      if (route.coords.length < 2) {
        showToast("Wyznacz najpierw trasę, aby dodawać punkty przeciągając linię.");
        return;
      }
      const insertIndex = routeInsertionIndex(route, waypoints, point);
      appendMapPoint(point[0], point[1], insertIndex, true);
      showToast("Dodano punkt geometrii. Przeciągnij pinezkę, aby go przesunąć.");
    },
    [addMode, pickTarget, handleMapClick, route, waypoints, appendMapPoint, showToast],
  );

  const handleAddVia = () => {
    if (waypoints.length >= MAX_WAYPOINTS) {
      showToast(`Limit to ${MAX_WAYPOINTS} punktów.`);
      return;
    }
    setAddMode(false);
    stopNavigation();
    const stops = routeStops(waypoints);
    const previous = stops[stops.length - 2] ?? stops[0];
    const destination = stops[stops.length - 1];
    const prevSet = isWaypointSet(previous) ? previous : null;
    const destSet = isWaypointSet(destination) ? destination : null;
    const via: Waypoint = {
      id: waypointId(),
      label: "Nowy punkt geometrii — kliknij mapę",
      short: "Nowy punkt",
      isStop: false,
      lat:
        prevSet && destSet
          ? (prevSet.lat + destSet.lat) / 2
          : (prevSet?.lat ?? destSet?.lat ?? WALBRZYCH_CENTER[0]),
      lon:
        prevSet && destSet
          ? (prevSet.lon + destSet.lon) / 2
          : (prevSet?.lon ?? destSet?.lon ?? WALBRZYCH_CENTER[1]),
    };
    setWaypoints((current) => {
      const currentStops = routeStops(current);
      const destinationId = currentStops[currentStops.length - 1]?.id;
      const destinationIndex = destinationId
        ? current.findIndex((point) => point.id === destinationId)
        : current.length - 1;
      const next = [...current];
      next.splice(destinationIndex >= 0 ? destinationIndex : next.length - 1, 0, via);
      return next;
    });
    setPickTarget(via.id);
    showToast("Dodano punkt geometrii. Wskaż jego lokalizację na mapie.");
  };

  const handleRemovePoint = (id: string) => {
    const stops = routeStops(waypoints);
    if (id === stops[0]?.id || id === stops[stops.length - 1]?.id) return;
    stopNavigation();
    setWaypoints((current) => current.filter((point) => point.id !== id));
    showToast("Punkt pośredni usunięty.");
  };

  const handleUndoLastPoint = () => {
    const stops = routeStops(waypoints);
    const candidate = [...waypoints]
      .reverse()
      .find((point) => point.id !== stops[0]?.id && point.id !== stops[stops.length - 1]?.id);
    if (candidate) handleRemovePoint(candidate.id);
  };

  const handleClearEndpoint = (id: string) => {
    stopNavigation();
    resetRoutingState({ clearSavedSignature: true });
    clearLastRoute();
    setPickTarget((current) => (current === id ? null : current));
    setClearNonce((current) => current + 1);
    setWaypoints((current) =>
      current.map((point) =>
        point.id === id
          ? {
              ...createEmptyWaypoint(point.id),
              ...(point.isStop === false ? { isStop: false as const } : {}),
            }
          : point,
      ),
    );
  };

  const handleSwap = () => {
    stopNavigation();
    setWaypoints((current) => [...current].reverse());
    setPickTarget(null);
    queueFitOnNextRoute();
    showToast("Zamieniono punkt startowy z metą.");
  };

  const handleSelectPlace = (index: number, place: Place) => {
    stopNavigation();
    setWaypoints((current) =>
      current.map((point, pointIndex) =>
        pointIndex === index
          ? {
              ...point,
              label: place.label,
              short: place.short.slice(0, 46),
              lat: place.lat,
              lon: place.lon,
              empty: false,
            }
          : point,
      ),
    );
    setPickTarget(null);
    queueFitOnNextRoute();
    showToast(`Ustawiono: ${place.short}`);
  };

  const handlePick = (id: string) => {
    setAddMode(false);
    const next = pickTarget === id ? null : id;
    setPickTarget(next);
    setSelectedStop(null);
  };

  const handleVehicleChange = (next: VehicleId) => {
    if (!fleet.some((item) => item.id === next)) return;
    stopNavigation();
    setVehicle(next);
  };

  const handleFleetChange = (nextFleet: VehicleProfile[]) => {
    const previousMap = new Map(fleet.map((item) => [item.id, item]));
    const cleaned = replaceFleet(nextFleet);
    stopNavigation();
    setFleet(cleaned);
    if (!cleaned.some((item) => item.id === vehicle)) setVehicle(cleaned[0].id);
    setSpeeds((current) => {
      const next = cleanSpeeds(current, cleaned);
      for (const item of cleaned) {
        const prev = previousMap.get(item.id);
        if (
          !prev ||
          Math.abs(prev.averageSpeed - item.averageSpeed) >= 0.05 ||
          next[item.id] === undefined
        ) {
          next[item.id] = item.averageSpeed ?? DEFAULT_BUS_SPEED;
        }
      }
      return next;
    });
  };

  const handleSaveVehicleAverageSpeed = (targetVehicleId: VehicleId, nextSpeed: number) => {
    if (!isValidSpeed(nextSpeed)) return;
    const rounded = Math.round(nextSpeed * 10) / 10;
    const updatedFleet = replaceFleet(
      fleet.map((item) =>
        item.id === targetVehicleId ? { ...item, averageSpeed: rounded } : item,
      ),
    );
    setFleet(updatedFleet);
    setSpeeds((current) => ({ ...current, [targetVehicleId]: rounded }));
    const found = updatedFleet.find((item) => item.id === targetVehicleId);
    showToast(
      `Przypisano ${rounded.toLocaleString("pl-PL")} km/h na stałe do wozu ${found?.short ?? ""}.`,
    );
  };

  const handleAvoidChange = (next: AvoidOptions) => {
    stopNavigation();
    setAvoid(next);
  };

  const handleRecalculate = requestRouteRecalculate;
  const handleSaveRoute = saveCurrentRouteSnapshot;

  const handleSaveBrigadePlan = () => {
    const cleaned = cleanBrigade(brigade);
    const title = formatBrigadeTitle(cleaned);
    if (!hasBrigade(cleaned) || !title) {
      showToast("Wpisz numer linii lub służby, aby zapisać brygadę.");
      return;
    }
    if (!routeReady) {
      showToast("Najpierw wyznacz aktualną trasę dla tej brygady.");
      return;
    }
    const plan: SavedBrigadePlan = {
      id: `brigade-${title.toLowerCase().replace(/[^a-z0-9]+/gi, "-")}`,
      title,
      brigade: cleaned,
      waypoints,
      vehicle,
      fleet,
      speeds,
      schedule,
      avoid,
      route,
      savedAt: new Date().toISOString(),
    };
    setSavedBrigades((current) =>
      [plan, ...current.filter((item) => item.id !== plan.id)].slice(0, 30),
    );
    showToast(`Zapisano brygadę: ${title}.`);
  };

  const handleLoadBrigadePlan = (plan: SavedBrigadePlan) => {
    stopNavigation();
    setAddMode(false);
    setPickTarget(null);
    setBrigade(plan.brigade);
    if (plan.fleet?.length) {
      const restored = replaceFleet(plan.fleet);
      setFleet(restored);
      setVehicle(restored.some((item) => item.id === plan.vehicle) ? plan.vehicle : restored[0].id);
    } else if (fleet.some((item) => item.id === plan.vehicle)) {
      setVehicle(plan.vehicle);
    }
    if (plan.speeds) setSpeeds(plan.speeds);
    if (plan.schedule) setSchedule(plan.schedule);
    applySavedBrigadeRoute(plan.waypoints, plan.avoid, plan.route);
    setAvoid(plan.avoid);
    setWaypoints(plan.waypoints);
    showToast(`Wczytano brygadę: ${plan.title}.`);
  };

  const handleDeleteBrigadePlan = (id: string) => {
    setSavedBrigades((current) => current.filter((item) => item.id !== id));
    showToast("Usunięto zapisaną brygadę.");
  };

  const handleOpenKursowkaFromItem = useCallback((kursowkaId: string, kursowkaCode: string) => {
    traceAction(`otwarcie kursówki ${kursowkaCode || kursowkaId || "—"}`);
    setKursowkaDeepLink({ id: kursowkaId || null, code: kursowkaCode || null });
    setLinesOpen(false);
    setKursowkiOpen(true);
    sidebarActions.setView("kursowki");
    sidebarActions.setOpen(true);
  }, []);

  const handlePreviewCourse = useCallback(
    async (tripId: string, dateId: string, options?: { silent?: boolean }): Promise<boolean> => {
      cancelDuty();
      stopCourseNavigation();
      traceAction(`podgląd kursu ${tripId} (${dateId})`);
      const epoch = overlayEpochRef.current;
      try {
        const course = await getCoursePreview(tripId, dateId);
        if (epoch !== overlayEpochRef.current) return false;
        if (!course) {
          if (!options?.silent) {
            showToast("Ten kurs nie jest dostępny w rozkładzie na wybrany dzień.");
          }
          return false;
        }
        setKursowkaOverlay({
          title: `Kurs ${course.routeShort} · ${formatWarsawClock(course.startMs)} → ${formatWarsawClock(course.endMs)}`,
          color: course.color,
          polylines: course.polylines,
          // Keep the complete timed stop, including its on-request flag, for the map.
          stops: course.stops,
          course,
        });
        setBusOverlay(false);
        setSelectedStop(null);
        setSelectedLiveBus(null);
        setTripOpen(false);
        setTripPick(null);
        setContextMenu(null);
        if (isRailViewportRef.current) {
          sidebarActions.setView("course");
          sidebarActions.setOpen(true);
          setCourseSidebarOpen(true);
        } else {
          sidebarActions.setOpen(false);
        }
        if (!options?.silent) {
          showToast(
            `Pokazuję przebieg kursu linii ${course.routeShort} i ${course.stops.length} przystanków.`,
          );
        }
        return true;
      } catch {
        if (epoch === overlayEpochRef.current) {
          showToast("Nie udało się wyświetlić przebiegu kursu. Spróbuj ponownie.");
        }
        return false;
      }
    },
    [
      showToast,
      cancelDuty,
      stopCourseNavigation,
      setKursowkaOverlay,
      setSelectedLiveBus,
      setTripOpen,
      setTripPick,
    ],
  );

  kursowkaOverlayRef.current = kursowkaOverlay;

  // Nowy kurs = znowu cała trasa (wybór przystanku dotyczy jednego kursu).
  const courseTripKey = kursowkaOverlay?.course
    ? `${kursowkaOverlay.course.tripId}|${kursowkaOverlay.course.dateId}`
    : null;
  useEffect(() => {
    guardEffect("Map/nowy-kurs-cel");
    setCourseTargetStop(null);
    // Nowy podgląd kursu startuje z otwartym panelem (na telefonie karta sama
    // startuje zwinięta i zgłosi to przez `onDrawerOpenChange`).
    setCourseSidebarOpen(null);
  }, [courseTripKey]);

  // Karta pojazdu zamknięta (dowolną drogą) → jej trasa też znika z mapy,
  // żeby nie zostawała „sierota” po wybraniu innego obiektu.
  useEffect(() => {
    guardEffect("Map/trasa-autobusu-po-zamknieciu");
    if (selectedLiveBus) return;
    busOverlayRequestRef.current = null;
    if (!busOverlay) return;
    setBusOverlay(false);
    setKursowkaOverlay(null);
  }, [selectedLiveBus, busOverlay, setKursowkaOverlay]);

  useEffect(() => {
    if (!selectedLiveBus || !busOverlayRequestRef.current) return;
    let cancelled = false;
    let generation = 0;
    const selection = busOverlayRequestRef.current;
    const refresh = () => {
      const request = ++generation;
      void getVehicleRouteOverlay(selectedLiveBus)
        .then((overlay) => {
          if (cancelled || request !== generation || busOverlayRequestRef.current !== selection)
            return;
          setKursowkaOverlay((previous) => {
            if (previous && previous.liveVehicleId !== selectedLiveBus.vehicleId) return previous;
            return overlay ? { ...overlay, liveVehicleId: selectedLiveBus.vehicleId } : null;
          });
          setBusOverlay(Boolean(overlay));
        })
        .catch(() => {
          if (!cancelled && request === generation && busOverlayRequestRef.current === selection) {
            setKursowkaOverlay((previous) =>
              previous?.liveVehicleId === selectedLiveBus.vehicleId ? null : previous,
            );
            setBusOverlay(false);
          }
        });
    };
    refresh();
    // Wspólny zegar: pomija ticki w tle i współdzieli jeden timer z innymi panelami.
    const unsubscribe = subscribeSharedClock(30_000, refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [selectedLiveBus, setKursowkaOverlay]);

  /**
   * Trasa do wybranego przystanku. Liczymy ją z tej samej geometrii, którą
   * rysuje mapa (ciągła linia kursu), i wkładamy do overlayu, więc mapa,
   * przycisk „dopasuj” i panel korzystają z jednego źródła prawdy.
   */
  const courseRouteTarget = useMemo<CourseRouteTarget | null>(() => {
    const course = kursowkaOverlay?.course;
    if (isPlanner || !course || courseTargetStop == null) return null;
    if (courseTargetStop < 0 || courseTargetStop >= course.stops.length) return null;
    const slice = courseStopTarget(course, courseTargetStop);
    if (!slice) return null;
    return {
      stopIndex: slice.stopIndex,
      stopName: course.stops[slice.stopIndex].name,
      path: slice.path,
      meters: slice.meters,
      rideMs: slice.rideMs,
      departMs: slice.departMs,
      arriveMs: slice.arriveMs,
    };
  }, [isPlanner, kursowkaOverlay, courseTargetStop]);

  const overlayWithTarget = useMemo<KursowkaShapeOverlay | null>(
    () => (kursowkaOverlay ? { ...kursowkaOverlay, courseTarget: courseRouteTarget } : null),
    [kursowkaOverlay, courseRouteTarget],
  );
  /**
   * Podgląd nowych tras jest osobną warstwą. Nie pokazujemy pod nim poprzedniej
   * kursówki ani głównej trasy planera — ich linie i punkty nakładały się na OSRM.
   */
  const newRouteViewActive = sidebarView === "newRoutes";
  const mapOverlay = newRouteViewActive ? newRouteOverlayState : overlayWithTarget;
  const newRouteStopCount = newRouteOverlayState
    ? routeStops(newRouteOverlayState.stops).length
    : 0;
  /**
   * Stabilna referencja jest tu istotna: panel odpala dopasowanie trasy
   * w efekcie zależnym od tej funkcji, więc nowa funkcja przy każdym renderze
   * kasowałaby podgląd tuż po jego ustawieniu.
   */
  const handleNewRoutePreview = useCallback((route: NewRoutePreview | null) => {
    setNewRouteOverlayState(buildNewRouteOverlay(route));
  }, []);
  const handleSimulateNewRoute = useCallback(
    (route: NewRoutePreview) => {
      const overlay = buildNewRouteOverlay(route);
      if (!overlay) {
        showToast("Brakuje geometrii lub przystanków do zasymulowania trasy.");
        return;
      }
      cancelDuty();
      setNewRoutePick(false);
      setNewRouteViaPick(false);
      setEditingOnMap(false);
      setNewRouteGeometryMapActive(false);
      setNewRouteGeometryEditor(null);
      newRouteGeometryHandlersRef.current = null;
      setNewRouteOverlayState(null);
      setKursowkaOverlay(overlay);
      startCourseNavigation(overlay, true);
    },
    [cancelDuty, setKursowkaOverlay, showToast, startCourseNavigation],
  );

  /**
   * Klik w przystanek kursu na mapie: pokaż trasę do niego i podświetl jego
   * wiersz w panelu (albo całą trasę, gdy kliknięto ten sam przystanek).
   */
  const toggleCourseTarget = useCallback(
    (index: number | null) => {
      const course = kursowkaOverlayRef.current?.course;
      if (index != null && course && index >= 0) {
        setCourseTargetStop((previous) => (previous === index ? null : index));
        setCourseFocusNonce((value) => value + 1);
        showToast(
          `Trasa kursu ${course.routeShort} do przystanku: ${
            course.stops[index]?.name ?? ""
          } — ${formatWarsawClock(course.stops[index]?.departureMs ?? course.startMs)} → ${formatWarsawClock(
            course.stops[index]?.arrivalMs ?? course.endMs,
          )}.`,
        );
        return;
      }
      setCourseTargetStop(null);
      showToast("Cała trasa kursu na mapie.");
    },
    [showToast],
  );

  /**
   * Klik w przystanek w przebiegu kursu: otwiera **rozkład tego przystanku**
   * (widok „stop" w sidebarze) i przybliża mapę na przystanku (`selectStopFromFinder`
   * centruje na zoomie 16). Trasa kursu zostaje na mapie — overlay nie jest
   * czyszczony, więc po zamknięciu rozkładu widać ten sam przebieg.
   */
  const openStopFromCourse = useCallback(
    (stop: CoursePreviewStop) => {
      const course = kursowkaOverlayRef.current?.course;
      selectStopFromFinder({
        id: stop.id,
        name: stop.name,
        lat: stop.lat,
        lon: stop.lon,
        lines: course ? [course.routeShort] : [],
        shelter: false,
        source: "timetable",
        // Identyfikator GTFS z kursu = dokładny rozkład tego przystanku.
        gtfsId: stop.id,
      });
    },
    [selectStopFromFinder],
  );

  // Klik w kropkę przystanku na mapie działa tak samo jak klik w liście panelu.
  const handleCourseStopClick = useCallback(
    (routeStop: CoursePreviewStop) => {
      const course = kursowkaOverlayRef.current?.course;
      if (!course) return;
      const index = course.stops.findIndex(
        (stop) => stop.sequence === routeStop.sequence && stop.name === routeStop.name,
      );
      if (index < 0) return;
      if (index === 0) {
        toggleCourseTarget(null);
        showToast("To pierwszy przystanek kursu — pokazuję całą trasę.");
        return;
      }
      toggleCourseTarget(index);
    },
    [toggleCourseTarget, showToast],
  );

  const closeLiveBus = useCallback(() => {
    traceAction("zamknięcie karty autobusu");
    busOverlayRequestRef.current = null;
    setSelectedLiveBus(null);
    // Zustand nie przyjmuje aktualizatora funkcją — czytamy stan wprost.
    if (useSidebarNavigation.getState().view === "bus") sidebarActions.setView("home");
  }, [setSelectedLiveBus]);

  const handleSelectBus = useCallback(
    (bus: LiveBusVehicle) => {
      traceAction(`klik w autobus #${bus.vehicleId} (linia ${bus.routeName || "—"})`);
      if (bus.operatorKey !== "other") {
        const operator = bus.operatorKey;
        setOperatorFilter((current) =>
          current[operator] ? current : { ...current, [operator]: true },
        );
      }
      // Wybrany autobus musi być widoczny na mapie — gdy ukryłby go filtr
      // „tylko ulubione”, filtr wyłącza się sam.
      if (favoritesOnlyFleet && !favoriteBusIds.has(bus.vehicleId)) {
        setFavoritesOnlyFleet(false);
      }
      rolePreferenceActions.updateVisibility({ liveBuses: true });
      setSelectedStop(null);
      setSelectedLiveBus(bus);
      if (isRailViewportRef.current) {
        sidebarActions.setView("bus");
        sidebarActions.setOpen(true);
      } else {
        sidebarActions.setOpen(false);
      }
      // Nigdy nie zostawiaj poprzedniej trasy pod nowo wybranym pojazdem.
      setKursowkaOverlay(null);
      setBusOverlay(false);
      setRouteProgressStatus(null);
      setKursowkiOpen(false);
      mapRef.current?.centerOn(bus.lat, bus.lon, 16);
      // Efekt poniżej odświeża trasę wraz z pozycją i wygasa nieaktualne szacunki.
      busOverlayRequestRef.current = {};
    },
    [favoritesOnlyFleet, favoriteBusIds, setKursowkaOverlay, setOperatorFilter, setSelectedLiveBus],
  );

  const selectFavoriteBus = useCallback(
    (favorite: FavoriteBusItem) => {
      const live = liveVehicles.find((bus) => bus.vehicleId === favorite.vehicleId);
      if (live) {
        handleSelectBus(live);
        return;
      }
      mapRef.current?.centerOn(favorite.lat, favorite.lon, 16);
      const latest = favorite.sightings?.at(-1);
      const log = latest ? ` Ostatnio widziany: ${describeSighting(latest)}.` : "";
      showToast(
        `Autobus ${favorite.vehicleId} nie nadaje teraz GPS. Pokazano jego ostatnią zapisaną pozycję.${log}`,
      );
    },
    [liveVehicles, handleSelectBus, mapRef, showToast],
  );

  const handleSetOperator = useCallback(
    async (vehicleId: string, key: WalbrzychOperatorKey | null) => {
      // Przewoźnika może zmieniać planista lub dyspozytor.
      if (!isStaff) {
        showToast("Zmiana przewoźnika jest dostępna tylko dla Planisty lub Dyspozytora.");
        return;
      }
      try {
        setOperatorOverride(vehicleId, key);
        await fetchLiveBuses(true);
        const names = { mzuk: "MZUK", ska: "ŚKA", other: "Inny" } as const;
        showToast(
          key
            ? `Wóz #${vehicleId} przypisano do: ${names[key]}.`
            : `Wóz #${vehicleId}: przywrócono automatyczne przypisanie.`,
        );
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Nie udało się zapisać przypisania.");
      }
    },
    // `isStaff` (a nie `isPlanner`) jest tym, co realnie decyduje o bramce wyżej —
    // trzymanie go w deps zapobiega nieaktualnemu callbackowi po zmianie roli.
    [fetchLiveBuses, showToast, isStaff],
  );

  const handleLoadTripToPlanner = useCallback(
    (payload: {
      line: string;
      duty: string;
      waypoints: Waypoint[];
      departureTime?: string;
      headsign?: string;
    }) => {
      stopNavigation();
      resetRoutingState();
      setAddMode(false);
      setPickTarget(null);
      setKursowkaOverlay(null);
      setBrigade({ line: payload.line, duty: payload.duty });
      setWaypoints(payload.waypoints);
      if (payload.departureTime) {
        setSchedule((prev) => ({
          ...prev,
          mode: "departure",
          time: payload.departureTime!,
        }));
      }
      queueFitOnNextRoute();
      setKursowkiOpen(false);
      showToast(
        `Wczytano kurs kursówki ${payload.duty} (${payload.headsign || `${routeStops(payload.waypoints).length} przyst.`}) do Planera.`,
      );
    },
    [stopNavigation, resetRoutingState, queueFitOnNextRoute, showToast, setKursowkaOverlay],
  );

  const handleShare = async () => {
    if (!exportReady || !metrics.journey) {
      showToast("Wyznacz trasę i sprawdź datę przed kopiowaniem planu.");
      return;
    }
    const profile = metrics.profile?.name ?? metrics.name ?? vehicle;
    const brigadeTitle = formatBrigadeTitle(brigade);
    const text = [
      `${APP_NAME}${brigadeTitle ? ` · ${brigadeTitle}` : ""} · plan podróży`,
      ...(brigadeTitle ? [`Brygada: ${brigadeTitle}`] : []),
      routeStops(waypoints)
        .map((point) => point.short)
        .join(" → "),
      `Profil: ${profile}`,
      `Dystans: ${formatDistance(metrics.distance)}`,
      `Czas: ${formatDuration(metrics.duration)}`,
      ...scheduleSummaryLines(metrics.journey),
      window.location.href,
    ].join("\n");
    const copied = await copyToClipboard(text);
    showToast(copied ? "Podsumowanie trasy skopiowane do schowka." : "Nie udało się skopiować.");
  };

  const handleSpeedChange = (speed: number | undefined) => {
    if (speed !== undefined && !isValidSpeed(speed)) return;
    setSpeeds((current) => {
      const next = { ...current };
      if (speed === undefined) delete next[vehicle];
      else next[vehicle] = speed;
      return next;
    });
  };

  const handleScheduleChange = (next: ScheduleSettings) => {
    stopNavigation();
    refreshClockNow();
    setSchedule(next);
  };

  const openPdf = useCallback(() => {
    if (!routeReady) {
      showToast("Zakończ zaznaczanie i poczekaj na aktualną trasę przed eksportem.");
      return;
    }
    if (!metrics.journey) {
      showToast("Popraw datę i godzinę w planie przejazdu przed eksportem.");
      return;
    }
    setPdfOpen(true);
  }, [routeReady, metrics, showToast]);

  const handleFocusStep = (step: RouteStep) => {
    if (!step.location) {
      showToast("Dla tego manewru nie ma zapisanej lokalizacji.");
      return;
    }
    setFocus({
      lat: step.location[0],
      lon: step.location[1],
      zoom: 14,
      nonce: Date.now(),
    });
    setStepsOpen(false);
  };

  // Store zapisuje wybór, ustawia klasę na <html> i dopasowuje styl mapy
  // (satelita nie ma wariantu jasny/ciemny, więc zostaje bez zmian).
  const toggleTheme = rolePreferenceActions.toggleTheme;
  const stepTextScale = rolePreferenceActions.stepTextScale;

  const currentStepInfo = useMemo(
    () => currentStepForProgress(navigationRoute, navProgress),
    [navigationRoute, navProgress],
  );
  const suggestedStepIndex = useMemo(() => {
    const index = activeRoute.steps.findIndex((step) => step.maneuver !== "depart");
    return index >= 0 ? index : 0;
  }, [activeRoute]);
  const hudStepIndex = navActive ? currentStepInfo.index : suggestedStepIndex;
  const hudStep = navigationRoute.steps[hudStepIndex];
  const hudRemainingDistance = navActive
    ? metrics.distance * (1 - navProgress)
    : (hudStep?.distance ?? 0);
  const hudRemainingTime = navActive
    ? metrics.duration * (1 - navProgress)
    : (hudStep?.duration ?? 0);
  const navCoord = useMemo<[number, number] | null>(() => {
    if (courseNavState) return courseNavState.position;
    return navActive ? pointAtProgress(activeRoute, navProgress) : null;
  }, [courseNavState, navActive, activeRoute, navProgress]);

  const panelProps = {
    brigade,
    onBrigadeChange: setBrigade,
    savedBrigades,
    onSaveBrigade: handleSaveBrigadePlan,
    onLoadBrigade: handleLoadBrigadePlan,
    onDeleteBrigade: handleDeleteBrigadePlan,
    waypoints,
    vehicle,
    avoid,
    route: activeRoute,
    metrics,
    comparisons,
    isRouting,
    routingError,
    routeReady,
    exportReady,
    schedule,
    scheduleEvaluation,
    clockNow,
    signalCount: trafficSignals.length,
    signalsLoading,
    turnaroundCount: turnaroundSpots.length,
    turnaroundLengthM: activeVehicle?.lengthM ?? 0,
    liveTraffic,
    onScheduleChange: handleScheduleChange,
    speeds,
    addMode,
    automaticSpeed: estimateAverageSpeed(activeRoute.distance, metrics.automaticDuration),
    onSpeedChange: handleSpeedChange,
    onSaveVehicleAverageSpeed: handleSaveVehicleAverageSpeed,
    onToggleAddMode: handleToggleAddMode,
    onOpenPdf: openPdf,
    navPlaying,
    pickTarget,
    clearNonce,
    onSelectPlace: handleSelectPlace,
    onRemovePoint: handleRemovePoint,
    onClearEndpoint: handleClearEndpoint,
    onClearRoute: handleClearRoute,
    onAddVia: handleAddVia,
    onSwap: handleSwap,
    onPick: handlePick,
    onVehicleChange: handleVehicleChange,
    onAvoidChange: handleAvoidChange,
    onRecalculate: handleRecalculate,
    onOpenFleet: () => setFleetOpen(true),
    onOpenSettings: openInformation,
    onOpenSteps: () => setStepsOpen(true),
    onToggleNavigation: toggleNavigation,
    onSave: handleSaveRoute,
    onShare: handleShare,
    onSelectVehicle: handleVehicleChange,
    onOpenReport: () => setReportOpen(true),
    busStops,
    busLoading,
    busError,
    busQuery,
    stopScope,
    nearRoute,
    selectedStopId: selectedStop?.id ?? null,
    selectedStop,
    usedStopKeys,
    busScopeLabel: busScope,
    busSeconds,
    onBusQuery: setBusQuery,
    onBusScope: setStopScope,
    onRefreshBusStops: refreshBusStops,
    onSelectBusStop: (stop: BusStop) => selectBusStop(stop, true),
    onAddBusStop: (stop: BusStop) => addBusStop(stop, "via"),
    onAddStopsAlongRoute: addStopsAlongRoute,
    onOpenKursowka: handleOpenKursowkaFromItem,
    onOpenLineEditor: () => openLineRouteEditor(null, null),
    editedRoutesCount,
    onOpenScheduleDiff: () => openScheduleDiff("default"),
    onOpenNsNhDiff: () => openScheduleDiff("ns-nh"),
    onOpenRouteAudit: () => setRouteAuditOpen(true),
    onOpenCustomGtfsBuilder: () => setCustomGtfsBuilderOpen(true),
    onOpenNewRoutes: () => sidebarActions.setView("newRoutes"),
    onPreviewCourse: handlePreviewCourse,
    // Wozy z GPS zasilają sekcję „Przewoźnik wozów”. Bierzemy pełną listę
    // (bez filtra mapy), bo ręczne przypisanie dotyczy konkretnego numeru
    // taborowego, a nie tego, co akurat widać po filtrze.
    liveBuses: liveVehicles,
    onSetOperator: isPlanner ? handleSetOperator : undefined,
    mapStyle,
    onFit: () =>
      lineEditorOpen && lineEditorMapState
        ? mapRef.current?.fitLineEditor()
        : kursowkaOverlay
          ? mapRef.current?.fitOverlay()
          : mapRef.current?.fitRoute(),
  };

  const anyDialogOpen =
    plannerLoginOpen ||
    userAccountsOpen ||
    scheduleDiffOpen ||
    routeAuditOpen ||
    customGtfsBuilderOpen ||
    stepsOpen ||
    fleetOpen ||
    settingsOpen ||
    reportOpen ||
    pdfOpen;

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.repeat ||
        event.defaultPrevented ||
        event.isComposing ||
        anyDialogOpen ||
        contextMenu ||
        lineEditorOpen ||
        customGtfsMapSession ||
        document.querySelector('dialog[open], [aria-modal="true"]')
      )
        return;
      if (
        event.target instanceof window.HTMLElement &&
        event.target.closest("input, textarea, select, [contenteditable=true]")
      )
        return;
      // The geometry hook owns Escape so a selection is cleared before the
      // whole map-editing session is closed.
      if (newRouteGeometryMapActive) return;
      if (newRoutePick || newRouteViaPick || editingOnMap) {
        setEditingOnMap(false);
        setNewRouteGeometryMapActive(false);
        setNewRouteGeometryEditor(null);
        newRouteGeometryHandlersRef.current = null;
        event.preventDefault();
        setNewRoutePick(false);
        setNewRouteViaPick(false);
        setNewRouteViaEditIndex(null);
        return;
      }
      if (tripPick || pickTarget || addMode) {
        event.preventDefault();
        setTripPick(null);
        setPickTarget(null);
        setAddMode(false);
        return;
      }
      if (!mapSidebarOpen && hasMapContent) {
        event.preventDefault();
        clearMapContent();
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  });

  /* — Stabilne handlery dla komponentów w `memo` ————————————————————————
   * MapInfoSidebar, MapQuickBar, LiveFleetControl i CourseNavigationHud są
   * opakowane w `React.memo`, ale dotychczas dostawały od rodzica strzałki
   * tworzone inline w JSX — nową tożsamość przy KAŻDYM renderze MapPlanerApp
   * (77 × useState, odświeżanie floty co kilkanaście sekund). `memo` porównuje
   * propsy shallow, więc był nieustannie unieważniany. Poniższe callbacki
   * zachowują identyczne zamknięcia (te same setter-y, ta sama logika), ale
   * mają tożsamość stałą przy niezmienionych zależnościach — dzięki temu
   * memo faktycznie pomija render przy ticku GPS. */
  const handleSidebarOpenChange = useCallback<NonNullable<MapInfoSidebarProps["onOpenChange"]>>(
    (nextOpen) => {
      sidebarActions.setOpen(nextOpen);
      if (!nextOpen) {
        setKursowkiOpen(false);
        setLinesOpen(false);
        if (sidebarView === "course") {
          setCourseSidebarOpen(false);
        }
      }
    },
    [sidebarView],
  );

  const handleSidebarClose = useCallback(() => {
    sidebarActions.setOpen(false);
    setKursowkiOpen(false);
    setLinesOpen(false);
    if (sidebarView === "course") {
      setCourseSidebarOpen(false);
    }
  }, [sidebarView]);

  const handleSidebarViewChange = useCallback<NonNullable<MapInfoSidebarProps["onViewChange"]>>(
    (nextView) => {
      sidebarActions.setView(nextView);
      setLinesOpen(nextView === "lines");
      setKursowkiOpen(nextView === "kursowki");
      if (nextView === "trip") {
        setTripOpen(true);
      }
      if (sidebarView === "course" && nextView !== "course") {
        setCourseSidebarOpen(false);
      }
    },
    [sidebarView, setTripOpen],
  );

  const openKursowkiFromSidebar = useCallback(() => {
    setLinesOpen(false);
    setKursowkaDeepLink({});
    setKursowkiOpen(true);
    sidebarActions.setView("kursowki");
    sidebarActions.setOpen(true);
  }, []);

  const openLinesFromSidebar = useCallback(() => {
    setKursowkiOpen(false);
    setLinesOpen(true);
    sidebarActions.setView("lines");
    sidebarActions.setOpen(true);
  }, []);

  const openPlannerFromSidebar = useCallback(() => {
    setKursowkiOpen(false);
    setLinesOpen(false);
    sidebarActions.setView("planner");
    sidebarActions.setOpen(true);
  }, []);

  const openStaffLogin = useCallback(() => {
    // Logowanie otwieramy z Ustawień i zostawiamy je pod oknem dialogowym,
    // żeby po anulowaniu użytkownik wrócił do tego samego widoku.
    sidebarActions.setView("settings");
    setPlannerLoginOpen(true);
  }, []);

  const openMileageFromSidebar = useCallback(() => {
    setKursowkiOpen(false);
    setLinesOpen(false);
    sidebarActions.setView("mileage");
    sidebarActions.setOpen(true);
  }, []);

  const openStepsDialog = useCallback(() => setStepsOpen(true), []);
  const openFleetDialog = useCallback(() => setFleetOpen(true), []);
  const openReportDialog = useCallback(() => setReportOpen(true), []);
  const openUserAccountsDialog = useCallback(() => setUserAccountsOpen(true), []);

  const openTripPlannerFromSidebar = useCallback(() => {
    setTripPick(null);
    setTripOpen(true);
    sidebarActions.setView("trip");
    sidebarActions.setOpen(true);
  }, [setTripOpen, setTripPick]);

  const toggleLiveBusesVisibility = useCallback(() => {
    rolePreferenceActions.toggleVisibility("liveBuses");
  }, []);

  const refreshLiveBuses = useCallback(() => void fetchLiveBuses(true), [fetchLiveBuses]);

  const handleVisibilityChange = useCallback<
    NonNullable<MapInfoSidebarProps["onVisibilityChange"]>
  >(
    (patch) => {
      if (patch.stops === "route" && activeRoute.coords.length < 2) {
        showToast("Wyznacz trasę, aby pokazać przystanki przy niej.");
        return;
      }
      rolePreferenceActions.updateVisibility(patch);
      queueUserSettingsSync({ visibility: patch });
    },
    [activeRoute, showToast],
  );

  const sidebarVisibility = useMemo(
    () => ({ ...visibility, stops: stopDisplay }),
    [visibility, stopDisplay],
  );

  const handleOperatorFilterToggle = useCallback(
    (operator: "mzuk" | "ska") =>
      setOperatorFilter((current) => ({ ...current, [operator]: !current[operator] })),
    [setOperatorFilter],
  );

  const fleetForControl = useMemo(
    () =>
      favoritesOnlyFleet
        ? availableLiveBuses.filter((bus) => favoriteBusIds.has(bus.vehicleId))
        : availableLiveBuses,
    [favoritesOnlyFleet, availableLiveBuses, favoriteBusIds],
  );

  const stopCourseNavigationAction = useCallback(() => {
    cancelDuty();
    stopCourseNavigation();
  }, [cancelDuty, stopCourseNavigation]);

  /* Węzły treści sidebara (TripPlanner, LinesDialog, KursowkiDialog) w `useMemo`:
   * bez memo ich elementy powstawałyby od nowa przy każdym renderze rodzica
   * i unieważniałyby `MapInfoSidebar` w `memo`. Warunki `sidebarView === ...`
   * leżą w depach, więc przy tyknięciu floty tożsamość węzła się nie zmienia.
   * Panele montujemy przy **pierwszej** aktywacji widoku i zostawiamy zamontowane
   * (wewnętrzny stan przetrwa zamknięcie); wcześniej renderowały się od startu
   * aplikacji, więc ich leniwe chunki — m.in. 92 kB `KursowkiDialog` — pobierały
   * się, choć użytkownik nigdy nie otworzył tych widoków. */
  const [tripViewSeen, setTripViewSeen] = useState(() => sidebarView === "trip");
  const [linesViewSeen, setLinesViewSeen] = useState(() => sidebarView === "lines");
  const [kursowkiViewSeen, setKursowkiViewSeen] = useState(() => sidebarView === "kursowki");
  useEffect(() => {
    if (sidebarView === "trip") setTripViewSeen(true);
    if (sidebarView === "lines") setLinesViewSeen(true);
    if (sidebarView === "kursowki") setKursowkiViewSeen(true);
  }, [sidebarView]);

  const tripContentNode = useMemo(
    () =>
      tripViewSeen ? (
        <Suspense fallback={null}>
          <TripPlannerPanel
            embedded
            buses={sidebarView === "trip" ? fleetVisibleBuses : EMPTY_LIVE_VEHICLES}
            origin={tripOrigin}
            destination={tripDest}
            onOriginChange={updateTripOrigin}
            onDestinationChange={updateTripDest}
            onSwap={handleSwapTripPoints}
            onClearAll={handleClearTripPoints}
            savedPlaces={savedPlaces}
            onDeleteSavedPlace={handleDeleteSavedPlace}
            lastSavedTrip={lastSavedTrip}
            onRestoreLastTrip={handleRestoreLastTrip}
            pickTarget={tripPick}
            onPickTargetChange={setTripPick}
            onSelectBus={handleSelectBus}
            onCenter={(lat, lon, zoom = 15) => mapRef.current?.centerOn(lat, lon, zoom)}
            onPreview={setTripPreview}
            onRefresh={() => setTripNonce((value) => value + 1)}
            onClose={() => {
              setTripOpen(false);
              setTripPick(null);
              sidebarActions.setView("home");
            }}
            refreshNonce={tripNonce}
          />
        </Suspense>
      ) : null,
    [
      tripViewSeen,
      sidebarView,
      fleetVisibleBuses,
      tripOrigin,
      tripDest,
      updateTripOrigin,
      updateTripDest,
      handleSwapTripPoints,
      handleClearTripPoints,
      savedPlaces,
      handleDeleteSavedPlace,
      lastSavedTrip,
      handleRestoreLastTrip,
      tripPick,
      handleSelectBus,
      setTripPreview,
      tripNonce,
      setTripNonce,
      setTripOpen,
      setTripPick,
    ],
  );

  const linesContentNode = useMemo(
    () =>
      linesViewSeen ? (
        <Suspense fallback={null}>
          <LinesDialog
            open={sidebarView === "lines"}
            embedded
            isPlanner={isStaff}
            favoriteLines={favoriteLines}
            onToggleFavoriteLine={toggleFavoriteLine}
            onActiveFavoriteLineChange={setActiveFavoriteLine}
            focusLineShortName={focusFavoriteLine}
            onFavoriteLineFocusHandled={() => setFocusFavoriteLine(null)}
            onClose={() => {
              setLinesOpen(false);
              sidebarActions.setView("home");
            }}
            onEditLineRoute={
              isPlanner
                ? (lineShort, variantKey) => {
                    openLineRouteEditor(lineShort, variantKey ?? null);
                  }
                : undefined
            }
            onShowShapeOverlay={(overlay) => {
              if (overlayEpoch !== overlayEpochRef.current) return;
              cancelDuty();
              stopCourseNavigation();
              setKursowkaOverlay(overlay);
              collapseMobileDrawersForNav();
              showToast(
                overlay.unresolvedGaps
                  ? `${overlay.unresolvedGaps} odcinków poprowadzono w linii prostej (brak geometrii dróg). Wyświetlono przebieg: ${overlay.title}.`
                  : `Wyświetlono przebieg: ${overlay.title}.`,
              );
            }}
            onStartLineNavigation={(overlay) => {
              if (overlayEpoch !== overlayEpochRef.current) return;
              setKursowkaOverlay(overlay);
              startCourseNavigation(overlay);
            }}
          />
        </Suspense>
      ) : null,
    [
      linesViewSeen,
      sidebarView,
      isStaff,
      isPlanner,
      favoriteLines,
      focusFavoriteLine,
      toggleFavoriteLine,
      openLineRouteEditor,
      overlayEpoch,
      cancelDuty,
      stopCourseNavigation,
      setKursowkaOverlay,
      collapseMobileDrawersForNav,
      showToast,
      startCourseNavigation,
    ],
  );

  const kursowkiContentNode = useMemo(
    () =>
      kursowkiViewSeen ? (
        <Suspense fallback={null}>
          <KursowkiDialog
            onSimulate={simulateDuty}
            open={sidebarView === "kursowki"}
            embedded
            initialKursowkaId={kursowkaDeepLink.id}
            initialKursowkaCode={kursowkaDeepLink.code}
            onClose={() => {
              setKursowkiOpen(false);
              sidebarActions.setView("home");
            }}
            onOpenNsNhDiff={
              isPlanner
                ? () => {
                    openScheduleDiff("ns-nh");
                  }
                : undefined
            }
            liveVehicles={sidebarView === "kursowki" ? liveVehicles : EMPTY_LIVE_VEHICLES}
            onSelectBus={handleSelectBus}
            onShowShapeOverlay={(overlay) => {
              if (overlayEpoch !== overlayEpochRef.current) return;
              cancelDuty();
              stopCourseNavigation();
              setKursowkaOverlay(overlay);
              collapseMobileDrawersForNav();
              showToast(
                overlay.unresolvedGaps
                  ? `${overlay.unresolvedGaps} odcinków poprowadzono w linii prostej (brak geometrii dróg). Wyświetlono przebieg: ${overlay.title}.`
                  : `Wyświetlono przebieg: ${overlay.title}.`,
              );
            }}
            onPreviewCourse={handlePreviewCourse}
            onLoadTripToPlanner={(payload) => {
              handleLoadTripToPlanner(payload);
              setKursowkiOpen(false);
              sidebarActions.setView("planner");
              sidebarActions.setOpen(true);
            }}
            canLoadToPlanner={isPlanner}
            isPlanner={isStaff}
            showDepotLegs={isPlanner}
          />
        </Suspense>
      ) : null,
    [
      kursowkiViewSeen,
      sidebarView,
      simulateDuty,
      kursowkaDeepLink.id,
      kursowkaDeepLink.code,
      isPlanner,
      isStaff,
      openScheduleDiff,
      liveVehicles,
      handleSelectBus,
      overlayEpoch,
      cancelDuty,
      stopCourseNavigation,
      setKursowkaOverlay,
      collapseMobileDrawersForNav,
      showToast,
      handlePreviewCourse,
      handleLoadTripToPlanner,
    ],
  );

  const activeLineEditorHandlersRef = newRouteGeometryEditor
    ? newRouteGeometryHandlersRef
    : customGtfsMapSession
      ? customGtfsMapHandlersRef
      : lineEditorHandlersRef;

  /* — Handlery mapy dla `MapView` w `memo` ————————————————————————————
   * Te same zamknięcia, które wcześniej były strzałkami inline w JSX,
   * ze stałą tożsamością przy niezmienionych zależnościach. Dzięki temu
   * `memo(MapView)` faktycznie pomija render przy tyknięciach niezwiązanych
   * z mapą (toast, zegar planera, zmiana skali tekstu…). Handlery edytora
   * linii delegują przez ref, więc są stabilne niezależnie od trybu. */
  const selectedLiveBusId = selectedLiveBus?.vehicleId ?? null;

  const handleMapBusStopClick = useCallback(
    (stop: BusStop) => {
      /*
       * Planer nowych tras: kliknięty przystanek jest punktem trasy,
       * chyba że planista wskazuje właśnie osobny punkt dla OSRM.
       */
      if (newRouteViaPick) {
        createNewRouteVia(stop.lat, stop.lon);
        return;
      }
      if (handleNewRouteStopClick(stop)) return;
      if (isPlanner && lineEditorOpen && lineEditorMapState) {
        if (
          lineEditorMapState.mode === "draw" ||
          (lineEditorMapState.mode === "segment" &&
            lineEditorMapState.segmentStartIndex !== null &&
            lineEditorMapState.segmentEndIndex !== null)
        ) {
          lineEditorHandlersRef.current?.onMapClick(stop.lat, stop.lon);
          return;
        }
      }
      if (tripPick) {
        const point: TripPoint = {
          lat: stop.lat,
          lon: stop.lon,
          label: stop.name,
          stopId: stop.gtfsId,
          stopIds: stop.gtfsIds,
        };
        if (tripPick === "origin") {
          updateTripOrigin(point);
          showToast("Punkt startowy ustawiony na przystanku.");
        } else {
          updateTripDest(point);
          showToast("Cel ustawiony na przystanku.");
        }
        setTripPick(null);
        return;
      }
      if (pickTarget) {
        assignStopToPoint(pickTarget, stop);
        return;
      }
      if (addMode) {
        addBusStop(stop, "via");
        return;
      }
      selectBusStop(stop, false);
    },
    [
      newRouteViaPick,
      createNewRouteVia,
      handleNewRouteStopClick,
      isPlanner,
      lineEditorOpen,
      lineEditorMapState,
      tripPick,
      updateTripOrigin,
      updateTripDest,
      showToast,
      pickTarget,
      assignStopToPoint,
      addMode,
      addBusStop,
      selectBusStop,
      setTripPick,
    ],
  );

  const handleMapLiveBusClick = useCallback(
    (bus: LiveBusVehicle) => {
      // Klik w ten sam autobus zamyka kartę i chowa jego trasę;
      // klik w inny otwiera kartę i rysuje trasę jego kursu.
      if (liveBusTap(selectedLiveBusId, bus.vehicleId) === "close") {
        closeLiveBus();
        return;
      }
      handleSelectBus(bus);
    },
    [selectedLiveBusId, closeLiveBus, handleSelectBus],
  );

  const handleTripOriginPick = useCallback(() => {
    setTripPick("origin");
    setSelectedStop(null);
    showToast("Przeciągnij start lub kliknij nowe miejsce na mapie. Esc anuluje wybór.");
  }, [showToast, setTripPick]);

  const handleTripOriginMove = useCallback(
    (lat: number, lon: number) => {
      setTripOpen(true);
      updateTripOrigin({
        lat,
        lon,
        label: `Start (${lat.toFixed(5)}, ${lon.toFixed(5)})`,
      });
      resolveTripPointAddress("origin", lat, lon);
      setTripPick(null);
      showToast("Start przesunięty. Przeliczam połączenia i dojścia piesze.");
    },
    [updateTripOrigin, resolveTripPointAddress, showToast, setTripPick, setTripOpen],
  );

  const handleTripDestinationPick = useCallback(() => {
    setTripPick("destination");
    setSelectedStop(null);
    showToast("Przeciągnij cel lub kliknij nowe miejsce na mapie. Esc anuluje wybór.");
  }, [showToast, setTripPick]);

  const handleTripDestinationMove = useCallback(
    (lat: number, lon: number) => {
      setTripOpen(true);
      updateTripDest({ lat, lon, label: `Cel (${lat.toFixed(5)}, ${lon.toFixed(5)})` });
      resolveTripPointAddress("destination", lat, lon);
      setTripPick(null);
      showToast("Cel przesunięty. Przeliczam połączenia i dojścia piesze.");
    },
    [updateTripDest, resolveTripPointAddress, showToast, setTripPick, setTripOpen],
  );

  const handleUserPan = useCallback(() => {
    userPannedRef.current = true;
    setFollowUser(false);
    if (courseNavRoute) setCourseNavFollowCamera(false);
  }, [courseNavRoute, setCourseNavFollowCamera]);

  const handlePlannerMapClick = useCallback(
    (lat: number, lon: number) => {
      if (editingOnMap) return;
      if (newRouteViaPick) {
        createNewRouteVia(lat, lon);
        return;
      }
      if (newRoutePick) {
        if (customStopName) {
          createStopHere(lat, lon);
          return;
        }
        const stop = nearestStop(lat, lon, 35);
        if (stop) handleNewRouteStopClick(stop);
        else showToast("Kliknij bliżej przystanku lub dodaj go po nazwie.");
        return;
      }
      if (mapOverlay?.onAdjust) return;
      if (!seekMap(lat, lon)) handleMapClick(lat, lon);
    },
    [
      editingOnMap,
      newRouteViaPick,
      createNewRouteVia,
      newRoutePick,
      customStopName,
      createStopHere,
      nearestStop,
      handleNewRouteStopClick,
      showToast,
      mapOverlay,
      seekMap,
      handleMapClick,
    ],
  );

  const handleLineEditorVertexMove = useCallback(
    (index: number, lat: number, lon: number) =>
      activeLineEditorHandlersRef.current?.onVertexMove(index, lat, lon),
    [activeLineEditorHandlersRef],
  );

  const handleLineEditorVertexInsert = useCallback(
    (lat: number, lon: number) => activeLineEditorHandlersRef.current?.onVertexInsert(lat, lon),
    [activeLineEditorHandlersRef],
  );

  const handleLineEditorVertexRemove = useCallback(
    (index: number) => activeLineEditorHandlersRef.current?.onVertexRemove(index),
    [activeLineEditorHandlersRef],
  );

  const handleLineEditorMapClick = useCallback(
    (lat: number, lon: number) => activeLineEditorHandlersRef.current?.onMapClick(lat, lon),
    [activeLineEditorHandlersRef],
  );

  const handleLineEditorSegmentPickVertex = useCallback(
    (index: number) => activeLineEditorHandlersRef.current?.onSegmentPickVertex(index),
    [activeLineEditorHandlersRef],
  );

  const handleLineEditorBoxSelect = useCallback(
    (indices: number[], additive: boolean) =>
      activeLineEditorHandlersRef.current?.onBoxSelect(indices, additive),
    [activeLineEditorHandlersRef],
  );

  const handleLineEditorToggleSelectVertex = useCallback(
    (index: number) => activeLineEditorHandlersRef.current?.onToggleSelectVertex(index),
    [activeLineEditorHandlersRef],
  );

  const handleLineEditorDeleteSelected = useCallback(
    () => activeLineEditorHandlersRef.current?.onDeleteSelected(),
    [activeLineEditorHandlersRef],
  );

  const handleLineEditorClearSelection = useCallback(
    () => activeLineEditorHandlersRef.current?.onClearSelection(),
    [activeLineEditorHandlersRef],
  );

  return (
    <div className="flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-canvas text-ink">
      <PerfHud />

      <div className="flex min-h-0 flex-1">
        <main
          ref={mapAreaRef}
          className="relative min-h-0 min-w-0 flex-1 select-none overflow-hidden bg-[#dfe6d9] dark:bg-[#232932]"
        >
          <Suspense
            fallback={
              <div
                className="flex h-full w-full items-center justify-center text-body text-mute"
                role="status"
                aria-live="polite"
                data-map-loading={mapReady ? "false" : "true"}
              >
                Ładowanie mapy…
              </div>
            }
          >
            <MapView
              ref={setMapHandle}
              route={newRouteViewActive ? EMPTY_ROUTE : activeRoute}
              waypoints={isPlanner && !newRouteViewActive ? waypoints : EMPTY_WAYPOINTS}
              mapStyle={mapStyle}
              theme={theme}
              fitNonce={fitNonce}
              pickMode={Boolean(pickTarget) || addMode || tripPick !== null || newRouteViaPick}
              draftMode={addMode}
              pickingRouteStops={newRoutePick || newRouteViaPick}
              busStops={mapStops}
              selectedStopId={selectedStop?.id ?? null}
              nearRouteIds={nearRouteIds}
              usedStopKeys={usedStopKeys}
              onBusStopClick={handleMapBusStopClick}
              liveBuses={mapVehicles}
              showLiveBuses={showLiveBuses}
              busLabelKursowka={visibility.busKursowka}
              busLabelVehicleNumber={visibility.busVehicleNumber}
              busLabelSpeed={visibility.busSpeed}
              busLabelDirection={visibility.busDirection}
              favoriteBusIds={favoriteBusIds}
              selectedLiveBusId={selectedLiveBusId}
              onLiveBusClick={handleMapLiveBusClick}
              trafficSignals={trafficSignals}
              showTrafficSignals={showTrafficSignals}
              turnaroundSpots={turnaroundSpots}
              showTurnarounds={showTurnarounds}
              kursowkaOverlay={mapOverlay}
              onCourseStopClick={!isPlanner ? handleCourseStopClick : undefined}
              courseSidebarOpen={courseSidebarOpen}
              onRouteProgressStatusChange={setRouteProgressStatus}
              bottomSheetOpen={Boolean(selectedLiveBus) && busOverlay}
              tripPlan={kursowkaOverlay ? null : tripMapPlan}
              tripOriginEditing={tripPick === "origin"}
              onTripOriginPick={handleTripOriginPick}
              onTripOriginMove={handleTripOriginMove}
              tripDestinationEditing={tripPick === "destination"}
              onTripDestinationPick={handleTripDestinationPick}
              onTripDestinationMove={handleTripDestinationMove}
              navBearing={courseNavState?.bearing}
              navCoord={navCoord}
              followNav={courseNavState ? courseNavFollowCamera : navActive && navPlaying}
              courseNavProgress={courseNavProgressOverlay}
              focus={focus}
              userLocation={userLocation}
              followUser={followUser}
              centerUserNonce={centerUserNonce}
              onUserPan={handleUserPan}
              onLineClick={handleLineClick}
              onMarkerDrag={handleMarkerDrag}
              onMapClick={handlePlannerMapClick}
              onMapContextMenu={handleMapContextMenu}
              lineRouteEditor={
                isPlanner && newRouteGeometryEditor
                  ? newRouteGeometryEditor
                  : isPlanner && customGtfsMapSession
                    ? customGtfsMapState
                    : isPlanner && lineEditorOpen
                      ? lineEditorMapState
                      : null
              }
              onLineEditorVertexMove={handleLineEditorVertexMove}
              onLineEditorVertexInsert={handleLineEditorVertexInsert}
              onLineEditorVertexRemove={handleLineEditorVertexRemove}
              onLineEditorMapClick={handleLineEditorMapClick}
              onLineEditorSegmentPickVertex={handleLineEditorSegmentPickVertex}
              onLineEditorBoxSelect={handleLineEditorBoxSelect}
              onLineEditorToggleSelectVertex={handleLineEditorToggleSelectVertex}
              onLineEditorDeleteSelected={handleLineEditorDeleteSelected}
              onLineEditorClearSelection={handleLineEditorClearSelection}
            />
          </Suspense>

          <div
            className="pointer-events-none absolute inset-0 select-none"
            style={{ zIndex: LAYERS.mapHud }}
          >
            <div
              data-testid="map-controls-hud"
              className={`pointer-events-none absolute right-2.5 top-3 flex max-h-[calc(100%-24px)] flex-col items-start gap-2 ${
                isRailViewport
                  ? mapSidebarOpen
                    ? "left-[calc(var(--map-sidebar-width,360px)+60px)]"
                    : "left-[60px]"
                  : "left-[60px] top-2.5"
              }`}
            >
              {gtfsPreviewStatus.active && (
                <div
                  role="status"
                  data-testid="gtfs-preview-banner"
                  className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-500/45 bg-surface/96 px-2.5 py-1.5 text-mini font-bold text-ink shadow-[0_10px_28px_rgba(13,42,28,0.22)]"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                  <span className="max-w-[240px] truncate font-extrabold text-emerald-700 dark:text-emerald-300">
                    Podgląd GTFS: {gtfsPreviewStatus.label}
                  </span>
                  {isPlanner && (
                    <button
                      type="button"
                      onClick={() => setCustomGtfsBuilderOpen(true)}
                      className="rounded-md border border-line bg-raised px-2 py-0.5 text-tiny font-extrabold text-ink hover:border-brand/50"
                    >
                      Kreator
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="gtfs-preview-restore"
                    onClick={() => {
                      void restoreOriginalGtfsArchive().then(() => {
                        setKursowkaOverlay(null);
                        setSelectedStop(null);
                        showToast("Przywrócono oryginalny rozkład GTFS Wałbrzych.");
                      });
                    }}
                    className="rounded-md border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-tiny font-extrabold text-amber-800 hover:bg-amber-500/25 dark:text-amber-200"
                  >
                    Wróć do oryginału
                  </button>
                </div>
              )}
              {isPlanner && customGtfsMapSession ? (
                <Suspense fallback={null}>
                  <CustomGtfsMapDrawToolbar
                    session={customGtfsMapSession}
                    onMapStateChange={setCustomGtfsMapState}
                    handlersRef={customGtfsMapHandlersRef}
                    onApplyRoute={(lineId, variantId, drawnPath) => {
                      void (async () => {
                        const { loadCustomGtfsLines, upsertCustomGtfsLine } =
                          await import("@/lib/engine/customGtfsLines");
                        const all = await loadCustomGtfsLines();
                        const target = all.find((l) => l.id === lineId);
                        if (target) {
                          const updated = {
                            ...target,
                            updatedAt: new Date().toISOString(),
                            variants: target.variants.map((v) =>
                              v.id === variantId ? { ...v, path: drawnPath } : v,
                            ),
                          };
                          await upsertCustomGtfsLine(updated);
                        }
                        const km = (polylineLengthMeters(drawnPath) / 1000).toFixed(2);
                        setCustomGtfsMapSession(null);
                        setCustomGtfsMapState(null);
                        setCustomGtfsResumeTarget({
                          lineId,
                          variantId,
                          tab: "stops",
                          nonce: Date.now(),
                        });
                        setCustomGtfsBuilderOpen(true);
                        showToast(`Zapisano trasę na mapie (${drawnPath.length} pkt · ${km} km).`);
                      })();
                    }}
                    onPickStopCoords={(lineId, variantId, lat, lon) => {
                      setCustomGtfsMapSession(null);
                      setCustomGtfsMapState(null);
                      setCustomGtfsResumeTarget({
                        lineId,
                        variantId,
                        tab: "stops",
                        pickedCoords: { lat, lon },
                        nonce: Date.now(),
                      });
                      setCustomGtfsBuilderOpen(true);
                      showToast(
                        `Wskazano lokalizację przystanku: ${lat.toFixed(5)}, ${lon.toFixed(5)}.`,
                      );
                    }}
                    onCancel={() => {
                      const prev = customGtfsMapSession;
                      setCustomGtfsMapSession(null);
                      setCustomGtfsMapState(null);
                      setCustomGtfsResumeTarget({
                        lineId: prev.lineId,
                        variantId: prev.variantId,
                        tab: "stops",
                        nonce: Date.now(),
                      });
                      setCustomGtfsBuilderOpen(true);
                    }}
                    onToast={showToast}
                  />
                </Suspense>
              ) : addMode ? (
                <MapDrawingBanner
                  count={assignedCount}
                  onDone={() => setAddMode(false)}
                  onUndo={handleUndoLastPoint}
                />
              ) : pickTarget ? (
                <PickBanner
                  target={
                    pickTarget === plannerStops[0]?.id
                      ? "start"
                      : pickTarget === plannerStops[plannerStops.length - 1]?.id
                        ? "meta"
                        : "punkt"
                  }
                  onCancel={() => setPickTarget(null)}
                />
              ) : (
                <div className="pointer-events-none flex min-h-0 flex-col items-start gap-1.5">
                  <div
                    className={
                      selectedLiveBus || courseDrawerOpen ? "hidden sm:contents" : "contents"
                    }
                  >
                    {(!mapSidebarOpen || (isRailViewport && sidebarView !== "home")) && (
                      <MapQuickBar
                        sidebarOpen={mapSidebarOpen}
                        onToggleSidebar={sidebarActions.toggleOpen}
                        showLiveBuses={showLiveBuses}
                        hasLiveBuses={favoritesOnlyFleet ? fleetBusCount > 0 : hasLiveBuses}
                        busStops={busStops}
                        onSelectBus={handleSelectBus}
                        onSelectStop={selectStopFromFinder}
                        isPlanner={isStaff}
                        hideToggle={true}
                        onOpenTripPlanner={openTripPlannerFromSidebar}
                      />
                    )}
                  </div>
                  {/* Na telefonie (<768px) karta autobusu zostaje jako wygodna dolna szuflada nad mapą */}
                  {!isRailViewport && selectedLiveBus && (
                    <LiveBusCard
                      isPlanner={isStaff}
                      bus={selectedLiveBus}
                      isFavorite={isFavoriteBus(selectedLiveBus.vehicleId)}
                      onToggleFavorite={() => toggleFavoriteBus(selectedLiveBus)}
                      isFavoriteNotify={
                        favoriteBuses.find((b) => b.vehicleId === selectedLiveBus.vehicleId)
                          ?.notifyOnActive ?? false
                      }
                      onToggleFavoriteNotify={() =>
                        handleToggleFavoriteBusNotify(selectedLiveBus.vehicleId)
                      }
                      favoriteLog={
                        favoriteBuses.find((bus) => bus.vehicleId === selectedLiveBus.vehicleId)
                          ?.sightings
                      }
                      onClose={closeLiveBus}
                      onOpenKursowka={(code) => handleOpenKursowkaFromItem("", code)}
                      onSetOperator={handleSetOperator}
                      onCenter={() =>
                        mapRef.current?.centerOn(selectedLiveBus.lat, selectedLiveBus.lon, 16)
                      }
                    />
                  )}
                </div>
              )}
              {dutyRun?.loading && (
                <div
                  role="status"
                  className="pointer-events-auto flex items-center justify-between rounded-xl bg-surface p-3 text-sm2"
                >
                  Wczytywanie kursu {dutyRun.index + 1}/{dutyRun.ids.length}…{" "}
                  <button
                    className="rounded-lg bg-soft p-2"
                    onClick={() => {
                      cancelDuty();
                      stopCourseNavigation();
                    }}
                  >
                    Anuluj
                  </button>
                </div>
              )}
              {!dutyRun?.loading && courseNavRoute && courseNavState && (
                <Suspense fallback={null}>
                  <CourseNavigationHud
                    route={courseNavRoute}
                    state={courseNavState}
                    startedAtMs={courseNavStartedAt}
                    mode={courseNavMode}
                    onModeChange={handleNavModeChange}
                    simPlaying={courseNavSimPlaying}
                    onToggleSimPlay={handleToggleSimPlay}
                    simMode={simMode}
                    onSimMode={setSimMode}
                    simKmh={simKmh}
                    simSpeedMultiplier={courseNavSimSpeed}
                    onSimSpeedChange={setCourseNavSimSpeed}
                    gpsAvailable={Boolean(userLocation)}
                    gpsSpeedKmh={userLocation?.speedKmh ?? null}
                    followingCamera={courseNavFollowCamera}
                    onRecenterCamera={handleRecenterNavCamera}
                    punctualityMode={courseNavPunctualityMode}
                    onTogglePunctualityMode={handleTogglePunctualityMode}
                    onStepStop={handleStepNavStop}
                    onJumpToStop={handleJumpToNavStop}
                    onStopNavigation={stopCourseNavigationAction}
                    dutyProgress={
                      dutyRun && dutyRun.ids.length > 1
                        ? `Kurs ${dutyRun.index + 1}/${dutyRun.ids.length}`
                        : undefined
                    }
                  />
                </Suspense>
              )}
              {kursowkaOverlay && !kursowkaOverlay.course && !courseNavRoute && (
                <ShapeOverlayControl
                  title={kursowkaOverlay.title}
                  progress={Boolean(kursowkaOverlay.liveVehicleId)}
                  progressStatus={routeProgressStatus}
                  dark={theme === "dark"}
                  onClear={() => {
                    busOverlayRequestRef.current = null;
                    setBusOverlay(false);
                    cancelDuty();
                    stopCourseNavigation();
                    setKursowkaOverlay(null);
                  }}
                />
              )}
              {(!networkOnline ||
                Boolean(busError) ||
                (stopDisplay !== "off" && (showingSnapshotStops || busCacheInfo?.stale))) && (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="stop-data-status"
                  className="pointer-events-auto w-fit max-w-[min(320px,100%)] rounded-xl border border-line bg-surface/95 px-3 py-2 text-sm2 font-semibold leading-snug text-ink shadow-[0_8px_24px_rgba(13,42,28,0.14)]"
                >
                  {!networkOnline
                    ? "Brak połączenia z internetem. Pokazuję ostatnie zapisane przystanki lub migawkę Wałbrzycha."
                    : busError ||
                      (busLoading
                        ? "Pokazuję zapisaną migawkę przystanków. Wczytuję aktualny rozkład…"
                        : busCacheInfo?.stale
                          ? "Pokazuję starszą kopię przystanków, dopóki nie uda się jej odświeżyć."
                          : "Przystanki pochodzą z zapisanej migawki i mogą być nieaktualne.")}
                  {busCacheInfo && (busCacheInfo.stale || !networkOnline) && (
                    <span className="ml-1 font-medium text-mute">
                      Zapisano {formatCacheAge(busCacheInfo.ageMs)} ({busCacheInfo.stopCount}{" "}
                      przystanków).
                    </span>
                  )}
                  {(busError || !networkOnline || (busCacheInfo?.stale && !busLoading)) && (
                    <button
                      type="button"
                      disabled={!networkOnline || busLoading}
                      onClick={() =>
                        void loadBusStops(WALBRZYCH_BOUNDS, "Wałbrzych i okolice", true)
                      }
                      className="ml-1.5 font-extrabold text-brand-ink underline underline-offset-2 disabled:opacity-45"
                    >
                      Ponów
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="pointer-events-none absolute right-2.5 top-2.5 flex flex-col items-end gap-1.5">
              {!courseNavRoute && (
                <LiveFleetControl
                  isPlanner={isStaff}
                  isAdministrator={isAdministrator}
                  hideSearch
                  showLiveBuses={showLiveBuses}
                  onToggleLiveBuses={toggleLiveBusesVisibility}
                  operatorFilter={operatorFilter}
                  onOperatorFilter={handleOperatorFilterToggle}
                  liveVehicles={fleetForControl}
                  favoritesOnly={favoritesOnlyFleet}
                  busStops={busStops}
                  liveTraffic={liveTraffic}
                  onRefreshLive={refreshLiveBuses}
                  liveSource={liveSource}
                  onSelectBus={handleSelectBus}
                  onSelectStop={selectStopFromFinder}
                />
              )}
              <MapControls
                mapStyle={mapStyle}
                onMapStyle={setMapStyle}
                onZoomIn={() => mapRef.current?.zoomIn()}
                onZoomOut={() => mapRef.current?.zoomOut()}
                onFit={() =>
                  lineEditorOpen && lineEditorMapState
                    ? mapRef.current?.fitLineEditor()
                    : mapOverlay
                      ? mapRef.current?.fitOverlay()
                      : mapRef.current?.fitRoute()
                }
                showFit={Boolean(
                  routeReady || mapOverlay || (lineEditorOpen && lineEditorMapState),
                )}
                onLocate={centerOnMe}
                locateState={
                  locationStatus === "denied" || locationStatus === "unavailable"
                    ? "denied"
                    : userLocation
                      ? followUser
                        ? "following"
                        : "active"
                      : locationStatus === "requesting"
                        ? "requesting"
                        : "idle"
                }
              />
            </div>

            {routeReady && (
              <div className="pointer-events-none absolute bottom-3 left-2.5 hidden lg:block">
                <NavigationHud
                  active={navActive}
                  playing={navPlaying}
                  progress={navProgress}
                  step={hudStep}
                  stepIndex={hudStepIndex}
                  totalSteps={activeRoute.steps.length}
                  remainingDistance={hudRemainingDistance}
                  remainingTime={hudRemainingTime}
                  vehicle={vehicle}
                  vehicleShort={metrics.short}
                  onStart={startNavigation}
                  onToggle={toggleNavigation}
                  onStop={stopNavigation}
                  onOpenSteps={openStepsDialog}
                />
              </div>
            )}

            {routeReady && (
              <div className="pointer-events-none absolute bottom-5 right-2.5 hidden xl:block">
                <QuickComparison
                  metrics={comparisons}
                  activeVehicle={vehicle}
                  onSelectVehicle={handleVehicleChange}
                  onOpenReport={openReportDialog}
                />
              </div>
            )}
          </div>

          {(newRoutePick || newRouteViaPick || editingOnMap) && !isRailViewport && (
            <button
              type="button"
              data-testid="new-route-map-mode-toggle"
              title={
                newRouteViaPick && !editingOnMap
                  ? "Zakończ wskazywanie punktów i przeciągnij linię, aby zmienić przebieg"
                  : undefined
              }
              className="fixed bottom-8 left-1/2 max-w-[calc(100vw-2rem)] -translate-x-1/2 whitespace-normal rounded-xl bg-brand px-4 py-3 text-center text-body font-bold text-on-brand shadow-lg"
              style={{ zIndex: LAYERS.modal }}
              onClick={() => {
                // Via picking intentionally stays active for several clicks.
                // Its explicit exit action also enters route editing, so the
                // user does not have to reopen the panel to drag the line.
                const editAfterViaPick = newRouteViaPick && !editingOnMap;
                setNewRouteGeometryMapActive(false);
                setNewRouteGeometryEditor(null);
                newRouteGeometryHandlersRef.current = null;
                setEditingOnMap(editAfterViaPick ? !isRailViewport : false);
                setNewRoutePick(false);
                setNewRouteViaPick(false);
                setNewRouteViaEditIndex(null);
                if (editAfterViaPick) {
                  setNewRouteEditNonce((value) => value + 1);
                  mapRef.current?.fitOverlay();
                }
              }}
            >
              {newRouteViaPick && !editingOnMap
                ? `Edytuj trasę · ${newRouteStopCount} przyst.`
                : `Wróć do trasy · ${newRouteStopCount} przyst.`}
            </button>
          )}
          <MapInfoSidebar
            open={
              mapSidebarOpen &&
              (!(newRoutePick || newRouteViaPick || editingOnMap) || isRailViewport)
            }
            onOpenChange={handleSidebarOpenChange}
            onClose={handleSidebarClose}
            view={sidebarView}
            onViewChange={handleSidebarViewChange}
            showRail={isRailViewport}
            role={role}
            isPlanner={isPlanner}
            isDispatcher={isDispatcher}
            theme={theme}
            onToggleTheme={toggleTheme}
            textScale={textScale}
            onStepTextScale={stepTextScale}
            kursowkiOpen={kursowkiOpen}
            linesOpen={linesOpen}
            onOpenKursowki={openKursowkiFromSidebar}
            onOpenLines={openLinesFromSidebar}
            onOpenPlanner={openPlannerFromSidebar}
            onOpenStaffLogin={openStaffLogin}
            onLogoutStaff={handleStaffLogout}
            onOpenMileage={openMileageFromSidebar}
            onOpenSteps={openStepsDialog}
            onOpenFleet={openFleetDialog}
            onOpenReport={openReportDialog}
            onOpenUserAccounts={openUserAccountsDialog}
            onOpenPdf={openPdf}
            pdfDisabled={!exportReady}
            isRouting={isRouting}
            busStops={busStops}
            favoriteStops={favoriteStops}
            favoriteBuses={favoriteBuses}
            favoriteLines={favoriteLines}
            activeFavoriteStop={selectedStop}
            activeFavoriteStopIsSaved={Boolean(selectedStop && isFavoriteStop(selectedStop))}
            activeFavoriteBus={selectedLiveBus}
            activeFavoriteLine={activeFavoriteLine}
            onToggleFavoriteStop={toggleFavoriteStop}
            onToggleFavoriteBus={toggleFavoriteBus}
            onToggleFavoriteBusItem={toggleFavoriteBusItem}
            onToggleFavoriteBusNotify={handleToggleFavoriteBusNotify}
            onAddFavoriteBusNotify={handleAddFavoriteBusNotify}
            onToggleFavoriteLine={toggleFavoriteLine}
            onSelectFavoriteBus={selectFavoriteBus}
            onSelectFavoriteLine={openFavoriteLine}
            onSelectBus={handleSelectBus}
            onSelectStop={selectStopFromFinder}
            liveVehicles={fleetVisibleBuses}
            showLiveBuses={showLiveBuses}
            onToggleLiveBuses={toggleLiveBusesVisibility}
            favoritesOnly={favoritesOnlyFleet}
            onRefreshLive={refreshLiveBuses}
            mapStopCount={mapStops.length}
            busLoading={busLoading}
            onRefreshBusStops={refreshBusStops}
            visibility={sidebarVisibility}
            onVisibilityChange={handleVisibilityChange}
            signalCount={trafficSignals.length}
            turnaroundCount={turnaroundSpots.length}
            onMapStyle={setMapStyle}
            locationStatus={locationStatus}
            userLocation={userLocation}
            followingUser={followUser}
            onLocate={centerOnMe}
            onRetryLocation={startLocation}
            tripOpen={tripOpen}
            hasTripOrigin={Boolean(tripOrigin)}
            hasTripDest={Boolean(tripDest)}
            onOpenTripPlanner={openTripPlannerFromSidebar}
            routeReady={routeReady}
            engineLabel={isPlanner ? readableEngine(activeRoute.engine) : undefined}
            plannerContent={
              isPlanner ? (
                <Suspense
                  fallback={
                    <div className="flex flex-1 items-center justify-center p-4 text-body text-mute">
                      Ładowanie planera…
                    </div>
                  }
                >
                  {lineEditorOpen ? (
                    <LineRouteEditorPanel
                      initialLineShort={lineEditorTarget.lineShort}
                      initialVariantKey={lineEditorTarget.variantKey}
                      onClose={() => {
                        setLineEditorOpen(false);
                        setLineEditorMapState(null);
                      }}
                      onMapStateChange={setLineEditorMapState}
                      handlersRef={lineEditorHandlersRef}
                      onToast={showToast}
                    />
                  ) : (
                    <PlanningPanel {...panelProps} />
                  )}
                </Suspense>
              ) : null
            }
            mileageContent={
              isStaff && sidebarView === "mileage" ? (
                <Suspense
                  fallback={
                    <div className="flex flex-1 items-center justify-center p-4 text-body text-mute">
                      Ładowanie kalkulatora kilometrów…
                    </div>
                  }
                >
                  <DutyMileageCalculator onPreviewCourse={handlePreviewCourse} compact />
                </Suspense>
              ) : null
            }
            analyticsContent={
              isPlanner && sidebarView === "analytics" ? (
                <Suspense
                  fallback={
                    <div className="flex flex-1 items-center justify-center p-4 text-body text-mute">
                      Ładowanie analityki…
                    </div>
                  }
                >
                  <AnalyticsPanel
                    vehicles={fleetVisibleBuses}
                    isPlanner={isPlanner}
                    initialHistoryLine={analyticsHistoryLine}
                    onOpenHistory={(line) => {
                      setTripsHistoryLine(line);
                      sidebarActions.setView("history");
                    }}
                    onSelectVehicle={(bus) => {
                      handleSelectBus(bus);
                      mapRef.current?.centerOn(bus.lat, bus.lon, 15);
                    }}
                  />
                </Suspense>
              ) : null
            }
            newRoutesContent={
              sidebarView === "newRoutes" ? (
                <Suspense
                  fallback={
                    <div className="flex flex-1 items-center justify-center p-4 text-body text-mute">
                      Ładowanie planera tras…
                    </div>
                  }
                >
                  <NewRoutesPanel
                    slug={newRouteSlug}
                    basePath={import.meta.env.BASE_URL}
                    isPlanner={isPlanner}
                    pickActive={newRoutePick}
                    viaPickActive={newRouteViaPick}
                    viaEditIndex={newRouteViaEditIndex}
                    editMapNonce={newRouteEditNonce}
                    mapEditingActive={newRouteGeometryMapActive}
                    geometryHandlersRef={newRouteGeometryHandlersRef}
                    onGeometryEditorStateChange={setNewRouteGeometryEditor}
                    onEditMap={() => {
                      setNewRouteEditNonce((value) => value + 1);
                      setNewRouteGeometryMapActive(false);
                      setNewRouteGeometryEditor(null);
                      newRouteGeometryHandlersRef.current = null;
                      setNewRoutePick(false);
                      setNewRouteViaPick(false);
                      setNewRouteViaEditIndex(null);
                      setEditingOnMap(!isRailViewport);
                      mapRef.current?.fitOverlay();
                    }}
                    onGeometryEditMap={() => {
                      setNewRouteEditNonce((value) => value + 1);
                      setNewRouteGeometryMapActive(true);
                      setNewRoutePick(false);
                      setNewRouteViaPick(false);
                      setNewRouteViaEditIndex(null);
                      setEditingOnMap(false);
                      mapRef.current?.fitOverlay();
                    }}
                    onPickActiveChange={(active, name) => {
                      setEditingOnMap(false);
                      setNewRouteGeometryMapActive(false);
                      setNewRouteGeometryEditor(null);
                      newRouteGeometryHandlersRef.current = null;
                      setNewRouteViaPick(false);
                      setNewRouteViaEditIndex(null);
                      setCustomStopName(name ?? "");
                      setNewRoutePick(active);
                      if (name) showToast(`Wskaż na mapie: ${name}`);
                    }}
                    onViaPickActiveChange={(active, editIndex = null) => {
                      setEditingOnMap(false);
                      setNewRouteGeometryMapActive(false);
                      setNewRouteGeometryEditor(null);
                      newRouteGeometryHandlersRef.current = null;
                      setNewRoutePick(false);
                      setCustomStopName("");
                      setNewRouteViaPick(active);
                      setNewRouteViaEditIndex(active ? editIndex : null);
                    }}
                    onPreviewRoute={handleNewRoutePreview}
                    onSimulateRoute={handleSimulateNewRoute}
                    onToast={showToast}
                  />
                </Suspense>
              ) : null
            }
            historyContent={
              isStaff && sidebarView === "history" ? (
                <Suspense
                  fallback={
                    <div className="flex flex-1 items-center justify-center p-4 text-body text-mute">
                      Ładowanie historii kursów…
                    </div>
                  }
                >
                  <TripsHistoryPanel
                    liveCount={fleetVisibleBuses.length}
                    isPlanner={isPlanner}
                    initialLine={tripsHistoryLine}
                    onOpenAnalytics={
                      isPlanner
                        ? (line) => {
                            setAnalyticsHistoryLine(line);
                            sidebarActions.setView("analytics");
                          }
                        : undefined
                    }
                  />
                </Suspense>
              ) : null
            }
            tripContent={tripContentNode}
            linesContent={linesContentNode}
            kursowkiContent={kursowkiContentNode}
            stopContent={
              selectedStop ? (
                <BusStopCard
                  embedded
                  stop={selectedStop}
                  isPlanner={isPlanner}
                  alreadyInRoute={selectedStopInRoute}
                  canAdd={waypoints.length < MAX_WAYPOINTS}
                  isFavorite={isFavoriteStop(selectedStop)}
                  onToggleFavorite={() => toggleFavoriteStop(selectedStop)}
                  onClose={() => {
                    setSelectedStop(null);
                    sidebarActions.setView("home");
                    if (!isRailViewport) sidebarActions.setOpen(false);
                  }}
                  onAddVia={() => addBusStop(selectedStop, "via")}
                  onSetStart={() => addBusStop(selectedStop, "start")}
                  onSetEnd={() => addBusStop(selectedStop, "end")}
                  onSetTripStart={() => setTravelerStopEndpoint(selectedStop, "origin")}
                  onSetTripEnd={() => setTravelerStopEndpoint(selectedStop, "destination")}
                  onCenter={() => mapRef.current?.centerOn(selectedStop.lat, selectedStop.lon, 16)}
                  onOpenKursowka={handleOpenKursowkaFromItem}
                />
              ) : null
            }
            busContent={
              isRailViewport && selectedLiveBus ? (
                <LiveBusCard
                  embedded
                  isPlanner={isStaff}
                  bus={selectedLiveBus}
                  isFavorite={isFavoriteBus(selectedLiveBus.vehicleId)}
                  onToggleFavorite={() => toggleFavoriteBus(selectedLiveBus)}
                  isFavoriteNotify={
                    favoriteBuses.find((b) => b.vehicleId === selectedLiveBus.vehicleId)
                      ?.notifyOnActive ?? false
                  }
                  onToggleFavoriteNotify={() =>
                    handleToggleFavoriteBusNotify(selectedLiveBus.vehicleId)
                  }
                  favoriteLog={
                    favoriteBuses.find((bus) => bus.vehicleId === selectedLiveBus.vehicleId)
                      ?.sightings
                  }
                  onClose={closeLiveBus}
                  onOpenKursowka={(code) => handleOpenKursowkaFromItem("", code)}
                  onSetOperator={handleSetOperator}
                  onCenter={() =>
                    mapRef.current?.centerOn(selectedLiveBus.lat, selectedLiveBus.lon, 16)
                  }
                />
              ) : null
            }
            courseContent={
              isRailViewport && kursowkaOverlay?.course && !busOverlay ? (
                <Suspense fallback={null}>
                  <CoursePreviewCard
                    key={`${kursowkaOverlay.course.tripId}|${kursowkaOverlay.course.dateId}`}
                    embedded
                    course={kursowkaOverlay.course}
                    onClose={() => {
                      setCourseDrawerOpen(false);
                      setCourseSidebarOpen(false);
                      cancelDuty();
                      stopCourseNavigation();
                      setKursowkaOverlay(null);
                      sidebarActions.setView("home");
                    }}
                    onFit={() => mapRef.current?.fitOverlay()}
                    onBack={() => {
                      setKursowkaDeepLink({ code: kursowkaOverlay.course?.dutyCode || null });
                      setKursowkiOpen(true);
                      sidebarActions.setView("kursowki");
                    }}
                    onStartNavigation={() => {
                      if (kursowkaOverlay?.course) {
                        startCourseNavigation(kursowkaOverlay.course);
                      }
                    }}
                    targetStopIndex={courseTargetStop}
                    focusStopIndex={courseTargetStop}
                    focusNonce={courseFocusNonce}
                    onSelectRouteTarget={toggleCourseTarget}
                    onOpenStop={openStopFromCourse}
                    onSelectStop={(lat, lon) => mapRef.current?.centerOn(lat, lon, 16)}
                  />
                </Suspense>
              ) : null
            }
          />

          {/* Na telefonie (<768px) podgląd kursu startuje zwinięty z uchwytem po prawej, aby od razu odsłonić całą trasę */}
          {!isRailViewport && kursowkaOverlay?.course && !busOverlay && (
            <Suspense fallback={null}>
              <CoursePreviewCard
                key={`${kursowkaOverlay.course.tripId}|${kursowkaOverlay.course.dateId}`}
                course={kursowkaOverlay.course}
                onClose={() => {
                  setCourseDrawerOpen(false);
                  setCourseSidebarOpen(false);
                  cancelDuty();
                  stopCourseNavigation();
                  setKursowkaOverlay(null);
                }}
                onFit={() => mapRef.current?.fitOverlay()}
                onBack={() => {
                  setKursowkaDeepLink({ code: kursowkaOverlay.course?.dutyCode || null });
                  setKursowkiOpen(true);
                  sidebarActions.setView("kursowki");
                  sidebarActions.setOpen(true);
                }}
                onStartNavigation={() => {
                  if (kursowkaOverlay?.course) {
                    startCourseNavigation(kursowkaOverlay.course);
                  }
                }}
                targetStopIndex={courseTargetStop}
                focusStopIndex={courseTargetStop}
                focusNonce={courseFocusNonce}
                onSelectRouteTarget={toggleCourseTarget}
                onOpenStop={openStopFromCourse}
                onSelectStop={(lat, lon) => mapRef.current?.centerOn(lat, lon, 16)}
                onDrawerOpenChange={(open) => {
                  setCourseDrawerOpen(open);
                  setCourseSidebarOpen(open);
                  if (open) sidebarActions.setOpen(false);
                }}
              />
            </Suspense>
          )}

          {contextMenu && (
            <div
              className="pointer-events-none absolute inset-0"
              style={{ zIndex: LAYERS.contextMenu }}
            >
              <MapContextMenu
                ref={contextMenuRef}
                lat={contextMenu.lat}
                lon={contextMenu.lon}
                left={contextMenu.left}
                top={contextMenu.top}
                isPlanner={isPlanner}
                stopName={contextMenu.stop ? stopDisplayName(contextMenu.stop) : null}
                addressLabel={contextMenu.addressLabel}
                hasOrigin={Boolean(tripOrigin)}
                hasDestination={Boolean(tripDest)}
                onSetStart={() => setContextCoordinate("start")}
                onSetEnd={() => setContextCoordinate("end")}
                onSavePlace={
                  !isPlanner ? () => void handleSaveContextPlace(contextMenu) : undefined
                }
                onSwap={!isPlanner ? handleSwapTripPoints : undefined}
                onClear={!isPlanner ? handleClearTripPoints : undefined}
              />
            </div>
          )}

          {isRouting && (
            <div
              className="pointer-events-none absolute left-0 top-0 h-[3px] w-full overflow-hidden bg-brand/15"
              style={{ zIndex: LAYERS.mapProgress }}
            >
              <div className="route-progress h-full w-1/3 rounded-full bg-highlight" />
            </div>
          )}
        </main>
      </div>

      {anyDialogOpen && (
        <Suspense fallback={null}>
          <WorkspaceDialogs
            isPlanner={isStaff}
            plannerLoginOpen={plannerLoginOpen}
            onClosePlannerLogin={() => setPlannerLoginOpen(false)}
            onSuccessPlannerLogin={(matchedRole) => {
              setPlannerLoginOpen(false);
              handleRoleChange(matchedRole);
              const session = getVerifiedStaffSession();
              if (
                session?.token &&
                (!session.settings || Object.keys(session.settings).length === 0)
              ) {
                queueUserSettingsSync({
                  favoriteBuses,
                  favoriteLines,
                  favoriteStops,
                  visibility: sidebarVisibility,
                });
              }
            }}
            userAccountsOpen={userAccountsOpen}
            onCloseUserAccounts={() => setUserAccountsOpen(false)}
            scheduleDiffOpen={scheduleDiffOpen}
            scheduleDiffPreset={scheduleDiffPreset}
            onCloseScheduleDiff={() => setScheduleDiffOpen(false)}
            routeAuditOpen={routeAuditOpen}
            onCloseRouteAudit={() => setRouteAuditOpen(false)}
            onFixInEditor={(lineShort, variantKey) => {
              openLineRouteEditor(lineShort, variantKey);
            }}
            onShowOverlayOnMap={(overlay) => {
              setKursowkaOverlay(overlay);
              showToast(`Wyświetlono na mapie: ${overlay.title}.`);
            }}
            customGtfsBuilderOpen={customGtfsBuilderOpen}
            onCloseCustomGtfsBuilder={() => setCustomGtfsBuilderOpen(false)}
            onStartCustomGtfsMapSession={(session) => {
              setLineEditorOpen(false);
              setCustomGtfsBuilderOpen(false);
              setCustomGtfsMapSession(session);
              showToast(
                session.kind === "pick-stop"
                  ? `Kliknij na mapie miejsce nowego przystanku dla linii ${session.lineShort}.`
                  : `Klikaj na mapie punkty trasy linii ${session.lineShort} (Po drogach OSRM włączone).`,
              );
            }}
            customGtfsResumeTarget={customGtfsResumeTarget}
            stepsOpen={stepsOpen}
            onCloseSteps={() => setStepsOpen(false)}
            navigationRoute={navigationRoute}
            activeRoute={activeRoute}
            waypoints={waypoints}
            metrics={metrics}
            comparisons={comparisons}
            vehicle={vehicle}
            brigade={brigade}
            fleet={fleet}
            onFocusStep={handleFocusStep}
            onStartNavigation={startNavigation}
            fleetOpen={fleetOpen}
            onCloseFleet={() => setFleetOpen(false)}
            onVehicleChange={handleVehicleChange}
            onFleetChange={handleFleetChange}
            settingsOpen={settingsOpen}
            onCloseSettings={() => setSettingsOpen(false)}
            reportOpen={reportOpen}
            onCloseReport={() => setReportOpen(false)}
            onOpenPdf={openPdf}
            exportReady={exportReady}
            pdfOpen={pdfOpen}
            onClosePdf={() => setPdfOpen(false)}
            showToast={showToast}
          />
        </Suspense>
      )}
      {toastMessage && <Toast message={toastMessage} onClose={closeToast} />}
    </div>
  );
}
