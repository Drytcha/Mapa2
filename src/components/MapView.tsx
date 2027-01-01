"use client";
import { bindRouteDrag, type Adjustment } from "@/lib/routeDrag";

import { stopsVisibleAtZoom } from "@/lib/stopVisibilityZoom";

import { forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
// CSS Leafleta musi tutaj, a nie w `globals.css`: `MapView` jest leniwym
// chunkiem, więc arkusz (3,5 kB gzip) nie powinien lecieć w preloadzie entry.
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { coordKey } from "@/lib/core/spatial";
import { subscribeSharedClock } from "@/lib/core/runtimeHub";
import { getStopNumberBadgeOffsets } from "@/lib/stopNumberBadges";
import {
  MAIN_ROUTE_COLOR,
  MAIN_ROUTE_COLOR_DARK,
  SOMETIMES_ROUTE_COLOR,
  SOMETIMES_ROUTE_COLOR_DARK,
  SOMETIMES_ROUTE_OPACITY,
  VARIANT_ARROW_MIN_LENGTH_M,
  VARIANT_ROUTE_DASH_ARRAY,
  VARIANT_ROUTE_WEIGHT,
  deriveFallbackVariantBranches,
  polylineMeters,
  type VariantBranchPath,
} from "@/lib/sometimesRouteSegments";
import { SOMETIMES_STOP_LABEL } from "@/lib/types";
import { ON_REQUEST_STOP_COLOR, ON_REQUEST_STOP_LABEL, isOnRequestStop } from "@/lib/courseStops";
import { escapeHtml } from "@/lib/core/text";
import { createDarkTileLayer } from "@/lib/mapTiles";
import { TILES } from "@/lib/services";
import { isWaypointSet } from "@/lib/data";
import { routeStops } from "@/lib/routePointModel";
import { buildBusMarker } from "@/lib/busMarker";
import {
  BusMotionInterpolator,
  indexRoutePolyline,
  type IndexedRoutePolyline,
} from "@/lib/busInterpolation";
import { COURSE_SIDEBAR_WIDTH } from "@/lib/courseRoute";
import {
  FUTURE_ROUTE_COLOR,
  liveStopProgress,
  pastRouteColor,
  splitRouteAtBus,
  splitRouteAtLastPassedStop,
  routeStopAnchors,
  stopSegmentRange,
} from "@/lib/routeProgress";
import { WALBRZYCH_CENTER, WALBRZYCH_ZOOM } from "@/lib/busStops";
import { cachedStopDirectionIndex, getStopBearing, stopMapLabel } from "@/lib/stopMapInfo";
import { routeArrowIconHtml, routeArrowIconSize, routeArrowPoints } from "@/lib/routeArrows";
import {
  findVerticesInBounds,
  nearestVertexOnPath,
  visibleRouteVertexIndices,
} from "@/lib/routeEditorGeometry";
import type {
  BusStop,
  LiveBusVehicle,
  MapStyle,
  RouteData,
  ThemeMode,
  TrafficSignalIntersection,
  Waypoint,
} from "@/lib/types";
import type { TurnaroundSpot } from "@/lib/engine/turnarounds";
// `gtfsStore` jest już w grafie startowym (przez `MapPlanerApp`), więc
// dynamiczny import nie dawał splitu — tylko odraczał wywołanie. Importujemy
// statycznie, a wywołania nadal odkładamy (timeout/void), żeby nie blokować
// rysowania mapy seedowaniem bazy.
import {
  ensureGtfsSeeded,
  getVehicleDestinations,
  type CoursePreview,
  type CoursePreviewStop,
} from "@/lib/engine/gtfsStore";
import { formatWarsawClock } from "@/lib/core/time";
import { LAYERS } from "@/config/ui";

/**
 * Przystanki rysujemy tylko wokół widoku: przy ~550 przystankach cała warstwa
 * w DOM (plus hit-testowanie przy każdym ruchu myszy) to najdroższa część mapy.
 * `SHOW` to zasięg dodawania, `KEEP` — bufor, żeby markery nie migały na krawędzi.
 */
const STOP_SHOW_PAD = 0.12;
const STOP_KEEP_PAD = 0.5;
const STOP_ADD_PER_FRAME = 90;
/** Odstęp panelu kursu od prawej krawędzi mapy (px). */
const COURSE_PANEL_RIGHT = 54;

export interface MapUserLocation {
  lat: number;
  lon: number;
  accuracy: number;
  heading: number | null;
}

export interface MapHandle {
  fitRoute: () => void;
  fitOverlay: () => void;
  fitLineEditor: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  centerOn: (lat: number, lon: number, zoom?: number) => void;
  getBounds: () => { south: number; west: number; north: number; east: number } | null;
}

export type LineEditorMode = "vertices" | "draw" | "segment" | "delete" | "box-delete";

export interface LineRouteEditorMapState {
  fitKey: string;
  fitNonce: number;
  lineShort: string;
  color: string;
  path: [number, number][];
  originalPath: [number, number][];
  showOriginal: boolean;
  stops: Array<{ id: string; name: string; lat: number; lon: number; sequence: number }>;
  showStops: boolean;
  mode: LineEditorMode;
  segmentStartIndex: number | null;
  segmentEndIndex: number | null;
  segmentDraftPoints: [number, number][];
  segmentPreviewPath: [number, number][];
  selectedVertexIndices: number[];
  /** Stops/via anchors which geometry-only editors must not remove or move. */
  protectedVertexIndices?: number[];
}

/**
 * „Trasa do przystanku”: przebieg kursu przycięty do wybranego przystanku.
 * Podróżny chce sprawdzić dojazd do swojego przystanku, a nie do pętli.
 */
export interface CourseRouteTarget {
  stopIndex: number;
  stopName: string;
  /** Geometria od startu kursu do wybranego przystanku. */
  path: [number, number][];
  meters: number;
  /** Czas jazdy według rozkładu (ms). */
  rideMs: number;
  departMs: number;
  arriveMs: number;
}

export interface KursowkaShapeOverlay {
  onAdjust?: (change: Adjustment) => void;
  /** Drag/edit callback for an individual variant branch polyline (P11: B). */
  onAdjustVariant?: (branchId: string, change: Adjustment) => void;
  lineShort?: string;
  strokeStyles?: Array<{ color: string; main: boolean }>;
  title: string;
  color: string;
  polylines: [number, number][][];
  /** Independent trimmed variant branches rendered as dashed secondary polylines. */
  variantPolylines?: readonly VariantBranchPath[];
  /** True when <= 1 fixed stops exist and the whole route is drawn as variant. */
  allVariant?: boolean;
  unresolvedGaps?: number;
  stops: Array<{
    name: string;
    lat: number;
    lon: number;
    sequence?: number;
    sometimes?: boolean;
    isStop?: boolean;
    onRequest?: boolean;
  }>;
  /** Separate, unnumbered routing anchors; they are not bus stops. */
  viaPoints?: readonly { lat: number; lon: number; legIndex?: number }[];
  /** Present only when previewing one scheduled course, not a whole brigade. */
  course?: CoursePreview;
  /**
   * Gdy ustawione, mapa pokazuje tylko dojazd do tego przystanku, a reszta
   * kursu jest wygaszona (widoczna, ale nie wyróżniona).
   */
  courseTarget?: CourseRouteTarget | null;
  /**
   * Autobus, którego kurs właśnie oglądamy. Gdy jest podany, część trasy za
   * pojazdem rysujemy na szaro (już przejechana), a część przed nim na zielono.
   */
  liveVehicleId?: string | null;
  /** Kurs wywnioskowany z rozkładu, bez potwierdzenia GPS. */
  estimated?: boolean;
  /** Nieautoryzowana trasa nowych tras: można ją symulować, ale nie uruchamiać na GPS. */
  simulationOnly?: boolean;
  /** Różnica numeracji GPS i rozkładu dla wybranego kursu. */
  liveSequenceOffset?: number;
}

export type LiveRouteProgressStatus = "gps" | "stops" | "unknown";

export interface TripMapPoint {
  lat: number;
  lon: number;
  label: string;
}

export interface TripMapLeg {
  kind: "walk" | "bus";
  path: [number, number][];
  color?: string;
  label?: string;
}

export interface TripMapMarker {
  kind: "board" | "alight";
  lat: number;
  lon: number;
  label: string;
  routeShort?: string;
  color?: string;
  textColor?: string;
}

/** Geometria planu podróży pasażera rysowana na mapie (start, odcinki, przesiadki, cel). */
export interface TripMapPlan {
  origin: TripMapPoint | null;
  destination: TripMapPoint | null;
  legs: TripMapLeg[];
  markers: TripMapMarker[];
  key?: string;
}

interface MapViewProps {
  route: RouteData;
  waypoints: Waypoint[];
  mapStyle: MapStyle;
  theme: ThemeMode;
  fitNonce: number;
  pickMode?: boolean;
  draftMode?: boolean;
  pickingRouteStops?: boolean;
  busStops?: BusStop[];
  selectedStopId?: string | null;
  nearRouteIds?: Set<string>;
  usedStopKeys?: Set<string>;
  onBusStopClick?: (stop: BusStop) => void;
  liveBuses?: LiveBusVehicle[];
  showLiveBuses?: boolean;
  /** Optional marker details; line and delay remain visible. */
  busLabelKursowka?: boolean;
  busLabelVehicleNumber?: boolean;
  busLabelSpeed?: boolean;
  /** Kierunek jako osobny mały rząd etykiety; domyślnie wyłączony. */
  busLabelDirection?: boolean;
  /** Identyfikatory ulubionych autobusów — ich pigułka dostaje serduszko. */
  favoriteBusIds?: ReadonlySet<string>;
  selectedLiveBusId?: string | null;
  onLiveBusClick?: (bus: LiveBusVehicle) => void;
  trafficSignals?: TrafficSignalIntersection[];
  showTrafficSignals?: boolean;
  turnaroundSpots?: TurnaroundSpot[];
  showTurnarounds?: boolean;
  kursowkaOverlay?: KursowkaShapeOverlay | null;
  /**
   * Klik w przystanek oglądanego kursu na mapie: podróżny chce dojechać do
   * tego przystanku (a nie do końca kursu).
   */
  onCourseStopClick?: (stop: CoursePreviewStop) => void;
  /**
   * Panel kursu otwarty (na telefonie startuje zwinięty). Gdy jest zwinięty,
   * trasa dostaje całą szerokość ekranu, zamiast marginesu na niewidoczny panel.
   */
  courseSidebarOpen?: boolean | null;
  onRouteProgressStatusChange?: (status: LiveRouteProgressStatus | null) => void;
  /** Na telefonie karta autobusu zajmuje dół ekranu — dopasowanie trasy musi to uwzględnić. */
  bottomSheetOpen?: boolean;
  tripPlan?: TripMapPlan | null;
  tripOriginEditing?: boolean;
  onTripOriginPick?: () => void;
  onTripOriginMove?: (lat: number, lon: number) => void;
  tripDestinationEditing?: boolean;
  onTripDestinationPick?: () => void;
  onTripDestinationMove?: (lat: number, lon: number) => void;
  navBearing?: number;
  navCoord?: [number, number] | null;
  followNav?: boolean;
  /** Podział trasy i zaliczone przystanki podczas aktywnej nawigacji po kursie linii. */
  courseNavProgress?: {
    passed: [number, number][];
    remaining: [number, number][];
    passedStopCount: number;
  } | null;
  focus?: { lat: number; lon: number; zoom?: number; nonce: number } | null;
  /** Pozycja GPS użytkownika (kropka + okrąg dokładności). */
  userLocation?: MapUserLocation | null;
  /** Gdy true, mapa podąża za użytkownikiem; ręczne przesunięcie mapy to wyłącza. */
  followUser?: boolean;
  /** Każda zmiana wycentrowuje mapę na użytkowniku. */
  centerUserNonce?: number;
  onUserPan?: () => void;
  onLineClick: (point: [number, number]) => void;
  onMarkerDrag: (id: string, lat: number, lon: number) => void;
  onMapClick: (lat: number, lon: number) => void;
  onMapContextMenu: (
    lat: number,
    lon: number,
    clientX: number,
    clientY: number,
    stop?: BusStop,
  ) => void;
  lineRouteEditor?: LineRouteEditorMapState | null;
  onLineEditorVertexMove?: (index: number, lat: number, lon: number) => void;
  onLineEditorVertexInsert?: (lat: number, lon: number) => void;
  onLineEditorVertexRemove?: (index: number) => void;
  onLineEditorMapClick?: (lat: number, lon: number) => void;
  onLineEditorSegmentPickVertex?: (index: number) => void;
  onLineEditorBoxSelect?: (indices: number[], additive: boolean) => void;
  onLineEditorToggleSelectVertex?: (index: number) => void;
  onLineEditorDeleteSelected?: () => void;
  onLineEditorClearSelection?: () => void;
}

const vehicleSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2.6 3.9 21l8.1-4.7 8.1 4.7L12 2.6Z" fill="currentColor"/></svg>`;

const busGlyph = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 17V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11"/><path d="M4 11h16"/><path d="M4 17h16"/><circle cx="7.5" cy="19.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="16.5" cy="19.5" r="1.2" fill="currentColor" stroke="none"/></svg>`;

function computeStopVisualState(
  stop: BusStop,
  selectedStopId: string | null,
  nearRouteIds?: Set<string>,
  usedStopKeys?: Set<string>,
): string {
  return [
    stop.id === selectedStopId ? "on" : "",
    nearRouteIds?.has(stop.id) ? "route" : "",
    usedStopKeys?.has(coordKey(stop.lat, stop.lon, 5)) ? "used" : "",
    stop.source === "osm" ? "osm" : "",
  ].join("|");
}

function createStopDivIcon(id: string, state: string, bearing: number | null = null): L.DivIcon {
  return L.divIcon({
    className: "pin-wrap",
    html: `<span class="bus-stop${state.includes("on") ? " bus-stop--on" : ""}${
      state.includes("route") ? " bus-stop--route" : ""
    }${state.includes("used") ? " bus-stop--used" : ""}${
      state.includes("osm") ? " bus-stop--osm" : ""
    }" data-stop-id="${escapeHtml(id)}" aria-hidden="true">${busGlyph}${bearing === null ? "" : `<span class="bus-stop-direction" style="--stop-bearing:${bearing}deg"></span>`}</span>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

interface LiveBusMarkerEntry {
  marker: L.Marker;
  arrowElement: HTMLElement | null;
  templateKey: string;
  tooltip: string;
  selected: boolean;
  lastLat: number;
  lastLon: number;
  lastBearing: number | null;
}

const MapView = forwardRef<MapHandle, MapViewProps>(function MapView(
  {
    route,
    waypoints,
    mapStyle,
    theme,
    fitNonce,
    pickMode = false,
    draftMode = false,
    pickingRouteStops = false,
    busStops = [],
    selectedStopId = null,
    nearRouteIds,
    usedStopKeys,
    onBusStopClick,
    liveBuses = [],
    showLiveBuses = true,
    busLabelKursowka = false,
    busLabelVehicleNumber = false,
    busLabelSpeed = false,
    busLabelDirection = false,
    favoriteBusIds,
    selectedLiveBusId = null,
    onLiveBusClick,
    trafficSignals = [],
    showTrafficSignals = true,
    turnaroundSpots = [],
    showTurnarounds = true,
    kursowkaOverlay = null,
    onCourseStopClick,
    courseSidebarOpen = null,
    onRouteProgressStatusChange,
    bottomSheetOpen = false,
    tripPlan = null,
    tripOriginEditing = false,
    onTripOriginPick,
    onTripOriginMove,
    tripDestinationEditing = false,
    onTripDestinationPick,
    onTripDestinationMove,
    navBearing,
    navCoord,
    followNav = false,
    courseNavProgress = null,
    focus,
    userLocation = null,
    followUser = false,
    centerUserNonce = 0,
    onUserPan,
    onLineClick,
    onMarkerDrag,
    onMapClick,
    onMapContextMenu,
    lineRouteEditor = null,
    onLineEditorVertexMove,
    onLineEditorVertexInsert,
    onLineEditorVertexRemove,
    onLineEditorMapClick,
    onLineEditorSegmentPickVertex,
    onLineEditorBoxSelect,
    onLineEditorToggleSelectVertex,
    onLineEditorDeleteSelected,
    onLineEditorClearSelection,
  },
  ref,
) {
  const stopAnchors = useMemo(() => {
    if (!kursowkaOverlay?.liveVehicleId || !kursowkaOverlay.polylines[0]) return null;
    return routeStopAnchors(kursowkaOverlay.polylines[0], routeStops(kursowkaOverlay.stops));
  }, [kursowkaOverlay]);
  const indexedLiveRoutes = useMemo<ReadonlyMap<string, IndexedRoutePolyline>>(() => {
    const map = new Map<string, IndexedRoutePolyline>();
    if (kursowkaOverlay?.liveVehicleId && kursowkaOverlay.polylines[0]?.length >= 2) {
      const indexed = indexRoutePolyline(kursowkaOverlay.polylines[0]);
      if (indexed) {
        map.set(kursowkaOverlay.liveVehicleId, indexed);
      }
    }
    return map;
  }, [kursowkaOverlay]);
  const badgeLiveBus = useMemo(
    () =>
      kursowkaOverlay?.liveVehicleId
        ? (liveBuses.find((item) => item.vehicleId === kursowkaOverlay.liveVehicleId) ?? null)
        : null,
    [kursowkaOverlay?.liveVehicleId, liveBuses],
  );
  const [vehicleViewportVersion, setVehicleViewportVersion] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer[]>([]);
  const routeGroupRef = useRef<L.LayerGroup | null>(null);
  const kursowkaGroupRef = useRef<L.LayerGroup | null>(null);
  const courseStopLabelGroupRef = useRef<L.LayerGroup | null>(null);
  const lineEditorGroupRef = useRef<L.LayerGroup | null>(null);
  const lineEditorHandlesGroupRef = useRef<L.LayerGroup | null>(null);
  const lastLineEditorFitKeyRef = useRef<string>("");
  const lastLineEditorFitNonceRef = useRef<number>(-1);
  const routeDoneGroupRef = useRef<L.LayerGroup | null>(null);
  /** Ostatni odcinek podziału „przejechane / przed nami” — ciągłość przy pętli. */
  const routeDoneIndexRef = useRef<Map<string, number>>(new Map());
  const tripGroupRef = useRef<L.LayerGroup | null>(null);
  const tripOriginRef = useRef<L.Marker | null>(null);
  const tripDestinationRef = useRef<L.Marker | null>(null);
  const lastTripFitRef = useRef("");
  const tripOriginPickRef = useRef(onTripOriginPick);
  const tripOriginMoveRef = useRef(onTripOriginMove);
  const tripDestinationPickRef = useRef(onTripDestinationPick);
  const tripDestinationMoveRef = useRef(onTripDestinationMove);
  const signalGroupRef = useRef<L.LayerGroup | null>(null);
  const turnaroundGroupRef = useRef<L.LayerGroup | null>(null);
  const vehicleGroupRef = useRef<L.LayerGroup | null>(null);
  const liveBusMarkersRef = useRef<Map<string, LiveBusMarkerEntry>>(new Map());
  const busTooltipRef = useRef<{ id: string; tooltip: L.Tooltip } | null>(null);
  const liveBusByIdRef = useRef<Map<string, LiveBusVehicle>>(new Map());
  const busInterpolatorRef = useRef<BusMotionInterpolator>(new BusMotionInterpolator());
  const busAnimRafRef = useRef<number>(0);
  const startBusAnimLoopRef = useRef<(() => void) | null>(null);
  const markerGroupRef = useRef<L.LayerGroup | null>(null);
  const stopGroupRef = useRef<L.LayerGroup | null>(null);
  const stopMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const stopBearingsRef = useRef<Map<string, number>>(new Map());
  const stopStateRef = useRef<Map<string, string>>(new Map());
  const navMarkerRef = useRef<L.Marker | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const userCircleRef = useRef<L.Circle | null>(null);
  const userPanRef = useRef(onUserPan);
  const flyingRef = useRef(false);
  const gpsZoomRef = useRef(false);
  const gpsFlightRef = useRef(0);
  const lastCenterNonceRef = useRef(0);
  const hasFittedRef = useRef(false);
  const lastFitNonceRef = useRef(-1);

  const pickModeRef = useRef(pickMode);
  const lineClickRef = useRef(onLineClick);
  const dragRef = useRef(onMarkerDrag);
  const mapClickRef = useRef(onMapClick);
  const contextMenuRef = useRef(onMapContextMenu);
  const stopClickRef = useRef(onBusStopClick);
  const stopVisualRef = useRef({ selectedStopId, nearRouteIds, usedStopKeys });
  const liveBusClickRef = useRef(onLiveBusClick);
  const routeRef = useRef(route);
  const overlayRef = useRef(kursowkaOverlay);
  const lineEditorActive = Boolean(lineRouteEditor);
  const refreshStopNumberBadgesRef = useRef<(() => void) | null>(null);
  const courseStopClickRef = useRef(onCourseStopClick);
  const lineEditorRef = useRef(lineRouteEditor);
  const lineEditorMoveRef = useRef(onLineEditorVertexMove);
  const lineEditorInsertRef = useRef(onLineEditorVertexInsert);
  const lineEditorRemoveRef = useRef(onLineEditorVertexRemove);
  const lineEditorMapClickRef = useRef(onLineEditorMapClick);
  const lineEditorSegmentPickRef = useRef(onLineEditorSegmentPickVertex);
  const lineEditorBoxSelectRef = useRef(onLineEditorBoxSelect);
  const lineEditorToggleSelectRef = useRef(onLineEditorToggleSelectVertex);
  /** Trasa do wybranego przystanku: osobna warstwa NAD linią całego kursu. */
  const courseTargetGroupRef = useRef<L.LayerGroup | null>(null);
  const [selectionBox, setSelectionBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    count: number;
  } | null>(null);
  useEffect(() => {
    pickModeRef.current = pickMode;
    stopClickRef.current = onBusStopClick;
    stopVisualRef.current = { selectedStopId, nearRouteIds, usedStopKeys };
    liveBusClickRef.current = onLiveBusClick;
    lineClickRef.current = onLineClick;
    dragRef.current = onMarkerDrag;
    mapClickRef.current = onMapClick;
    contextMenuRef.current = onMapContextMenu;
    routeRef.current = route;
    overlayRef.current = kursowkaOverlay;
    courseStopClickRef.current = onCourseStopClick;
    lineEditorRef.current = lineRouteEditor;
    lineEditorMoveRef.current = onLineEditorVertexMove;
    lineEditorInsertRef.current = onLineEditorVertexInsert;
    lineEditorRemoveRef.current = onLineEditorVertexRemove;
    lineEditorMapClickRef.current = onLineEditorMapClick;
    lineEditorSegmentPickRef.current = onLineEditorSegmentPickVertex;
    lineEditorBoxSelectRef.current = onLineEditorBoxSelect;
    lineEditorToggleSelectRef.current = onLineEditorToggleSelectVertex;
    tripOriginPickRef.current = onTripOriginPick;
    tripOriginMoveRef.current = onTripOriginMove;
    tripDestinationPickRef.current = onTripDestinationPick;
    tripDestinationMoveRef.current = onTripDestinationMove;
    userPanRef.current = onUserPan;
  });

  const dispatchContextMenu = (
    event: L.LeafletMouseEvent,
    lat = event.latlng.lat,
    lon = event.latlng.lng,
    stop?: BusStop,
  ) => {
    const original = event.originalEvent as MouseEvent | undefined;
    if (original) L.DomEvent.stop(original);
    const container = containerRef.current;
    const map = mapRef.current;
    if (!container || !map) return;
    const rect = container.getBoundingClientRect();
    const pt = event.containerPoint ?? map.latLngToContainerPoint([lat, lon]);
    const clientX =
      !original || (original.clientX === 0 && original.clientY === 0)
        ? rect.left + pt.x
        : original.clientX;
    const clientY =
      !original || (original.clientX === 0 && original.clientY === 0)
        ? rect.top + pt.y
        : original.clientY;
    contextMenuRef.current(lat, lon, clientX, clientY, stop);
  };

  const fitBounds = () => {
    const map = mapRef.current;
    if (!map) return;
    const coords = routeRef.current.coords;
    if (!coords.length) return;
    const bounds = L.latLngBounds(coords);
    const size = map.getSize();
    const narrow = window.innerWidth < 1024;
    const leftPad = narrow ? 32 : Math.min(480, Math.max(96, size.x - 280));
    map.fitBounds(bounds, {
      paddingTopLeft: [leftPad, narrow ? 110 : 72],
      paddingBottomRight: narrow ? [32, 190] : [70, 120],
      maxZoom: 15,
      animate: true,
      duration: 0.8,
    });
  };

  const fitOverlayMap = () => {
    const map = mapRef.current;
    const overlay = overlayRef.current;
    if (!map || !overlay) {
      fitBounds();
      return;
    }
    const targetPath = overlay.courseTarget?.path ?? null;
    // Trasa do przystanku: dopasowujemy sam wycinek, a nie cały kurs.
    // Cały kurs: jak dotąd, ale bez przystanków za wybranym celem.
    const targetStopIndex = overlay.courseTarget?.stopIndex ?? null;
    const courseStops = overlay.course?.stops ?? null;
    const visibleStops =
      targetStopIndex != null && courseStops
        ? courseStops
            .slice(0, targetStopIndex + 1)
            .map((stop): [number, number] => [stop.lat, stop.lon])
        : routeStops(overlay.stops).map((stop): [number, number] => [stop.lat, stop.lon]);
    const allCoords: [number, number][] =
      targetPath && targetPath.length >= 2
        ? targetPath
        : [
            ...overlay.polylines.flat(),
            ...(overlay.variantPolylines?.flatMap((branch) =>
              branch.overlapsMainOnly ? [] : branch.path,
            ) ?? []),
            ...visibleStops,
            ...(overlay.viaPoints ?? []).map((via): [number, number] => [via.lat, via.lon]),
          ];
    if (allCoords.length < 2) return;
    const size = map.getSize();
    // Na telefonie trasa musi zmieścić się NAD dolną kartą autobusu, inaczej
    // po kliknięciu w pojazd widać tylko panel, a nie jego trasę.
    const narrow = size.x < 640;
    const sheetInset = narrow && bottomSheetOpen ? Math.round(size.y * 0.5) : 0;
    // Panel kursu jest widoczny tylko gdy otwarty (na telefonie startuje
    // zwinięty). Dopóki karta nie zgłosiła stanu, zostawiamy miejsce na panel —
    // przy pierwszym kadrze domyślnie jest on otwarty.
    const sidebarVisible = overlay.course ? courseSidebarOpen !== false : true;

    // Wszystkie panele (kurs, linia, autobus, przystanek) otwierają się w lewym
    // sidebarze obok paska ikon, więc rezerwujemy miejsce po lewej stronie
    // (`paddingTopLeft`), aby trasa wypadała na środku odsłoniętej części mapy.
    let paddingTopLeft: [number, number];
    let paddingBottomRight: [number, number];
    let maxZoom: number;
    if (!narrow && sidebarVisible) {
      const panel = Math.min(
        COURSE_SIDEBAR_WIDTH + COURSE_PANEL_RIGHT + 60,
        Math.max(0, size.x - 260),
      );
      paddingTopLeft = [panel, 48];
      paddingBottomRight = [56, overlay.courseTarget ? 56 : 72];
      maxZoom = targetPath ? 16 : 15;
    } else if (narrow) {
      paddingTopLeft = [16, 72];
      paddingBottomRight = [16, 24 + sheetInset];
      maxZoom = 15;
    } else {
      paddingTopLeft = [56, 56];
      paddingBottomRight = [56, 56];
      maxZoom = 15;
    }
    map.fitBounds(L.latLngBounds(allCoords), {
      paddingTopLeft,
      paddingBottomRight,
      maxZoom,
      animate: true,
      duration: 0.8,
    });
  };

  const fitLineEditorMap = () => {
    const map = mapRef.current;
    const editor = lineEditorRef.current;
    if (!map || !editor) return;
    const allCoords: [number, number][] = [
      ...(editor.path.length >= 2 ? editor.path : editor.originalPath),
      ...editor.stops.map((stop): [number, number] => [stop.lat, stop.lon]),
    ];
    if (allCoords.length < 2) return;
    const size = map.getSize();
    const narrow = window.innerWidth < 1024;
    const leftPad = narrow ? 24 : Math.min(480, Math.max(96, size.x - 280));
    map.fitBounds(L.latLngBounds(allCoords), {
      paddingTopLeft: [leftPad, 72],
      paddingBottomRight: narrow ? [24, 180] : [56, 72],
      maxZoom: 15,
      animate: true,
      duration: 0.7,
    });
  };

  useImperativeHandle(ref, () => ({
    fitRoute: () => {
      userPanRef.current?.();
      fitBounds();
    },
    fitOverlay: () => {
      userPanRef.current?.();
      fitOverlayMap();
    },
    fitLineEditor: () => {
      userPanRef.current?.();
      fitLineEditorMap();
    },
    zoomIn: () => mapRef.current?.zoomIn(),
    zoomOut: () => mapRef.current?.zoomOut(),
    centerOn: (lat, lon, zoom = 13) => {
      // Inne wycentrowanie (przystanek, autobus, Wałbrzych) przerywa śledzenie GPS.
      userPanRef.current?.();
      mapRef.current?.flyTo([lat, lon], zoom, { duration: 0.8 });
    },
    getBounds: () => {
      const bounds = mapRef.current?.getBounds();
      if (!bounds) return null;
      return {
        south: bounds.getSouth(),
        west: bounds.getWest(),
        north: bounds.getNorth(),
        east: bounds.getEast(),
      };
    },
  }));

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      zoomControl: false,
      attributionControl: true,
      minZoom: 4,
      maxZoom: 19,
      zoomSnap: 0.5,
      preferCanvas: false,
    }).setView(WALBRZYCH_CENTER, WALBRZYCH_ZOOM);
    (container as HTMLElement & { __map?: L.Map }).__map = map;
    map.attributionControl.setPrefix(
      '<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>',
    );
    map.attributionControl.addAttribution(
      'Trasy piesze: <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">OSRM / FOSSGIS</a>',
    );
    mapRef.current = map;

    /**
     * Warstwy Leafleta — kolejność od dołu do góry ma znaczenie funkcjonalne,
     * dlatego trzymamy ją w jednym miejscu i w jednej tabeli. Wcześniej liczby
     * były wpisane przy każdym `createPane`, więc łatwo było przypadkiem
     * położyć klikalną warstwę pod inną (tak zniknęła obsługa edytora tras).
     */
    const MAP_PANES: Array<{
      name: string;
      z: string;
      /** Wizualna warstwa: nie może przechwytywać kliknięć mapy. */
      passive?: boolean;
    }> = [
      { name: "labels", z: "250", passive: true },
      // The casing and selected-course variants sit below the default overlay
      // pane (400). The complete standard route is painted above both of them.
      { name: "routeCasing", z: "380", passive: true },
      { name: "kursowkaUnderlay", z: "390", passive: true },
      { name: "routeArrows", z: "450", passive: true },
      { name: "kursowka", z: "510" },
      { name: "routeDone", z: "512", passive: true },
      // Segment „trasa do przystanku” leży nad linią kursu, ale pod kropkami
      // przystanków (540), żeby te pozostały klikalne.
      { name: "courseTarget", z: "520", passive: true },
      { name: "stops", z: "540" },
      { name: "signals", z: "550" },
      { name: "trip", z: "575" },
      { name: "courseStops", z: "625" },
      { name: "courseStopLabels", z: "626", passive: true },
      { name: "lineEditor", z: "640" },
      { name: "lineEditorHandles", z: "660" },
      { name: "vehicles", z: "680" },
      { name: "user", z: "690", passive: true },
      { name: "vehicleTooltips", z: "720" },
    ];
    for (const pane of MAP_PANES) {
      const layerPane = map.createPane(pane.name);
      layerPane.style.zIndex = pane.z;
      if (pane.passive) layerPane.style.pointerEvents = "none";
    }

    routeGroupRef.current = L.layerGroup().addTo(map);
    kursowkaGroupRef.current = L.layerGroup().addTo(map);
    courseStopLabelGroupRef.current = L.layerGroup().addTo(map);
    routeDoneGroupRef.current = L.layerGroup().addTo(map);
    courseTargetGroupRef.current = L.layerGroup().addTo(map);
    lineEditorGroupRef.current = L.layerGroup().addTo(map);
    lineEditorHandlesGroupRef.current = L.layerGroup().addTo(map);
    tripGroupRef.current = L.layerGroup().addTo(map);
    stopGroupRef.current = L.layerGroup().addTo(map);
    signalGroupRef.current = L.layerGroup().addTo(map);
    turnaroundGroupRef.current = L.layerGroup().addTo(map);
    vehicleGroupRef.current = L.layerGroup().addTo(map);
    markerGroupRef.current = L.layerGroup().addTo(map);

    // Dragging or zooming is an explicit map interaction. Ignore the zoom
    // generated by our own GPS flyTo so it doesn't cancel follow mode.
    map.on("dragstart", () => userPanRef.current?.());
    map.on("zoomstart", () => {
      if (!gpsZoomRef.current) userPanRef.current?.();
    });
    map.on("click", (event: L.LeafletMouseEvent) => {
      if (lineEditorRef.current) {
        lineEditorMapClickRef.current?.(event.latlng.lat, event.latlng.lng);
        return;
      }
      mapClickRef.current(event.latlng.lat, event.latlng.lng);
    });
    map.on("contextmenu", (event: L.LeafletMouseEvent) => {
      if (lineEditorRef.current) return;
      dispatchContextMenu(event);
    });

    // W trakcie ruchu mapy wstrzymujemy animacje markerów (patrz `map-busy`
    // w globals.css) — i tak są wtedy niewidoczne, a kosztują klatki.
    const setBusy = (busy: boolean) => () => {
      container.classList.toggle("map-busy", busy);
    };
    const syncZoomTier = () => {
      const z = map.getZoom();
      const tier = z < 12.5 ? "far" : z < 14.5 ? "city" : "close";
      container.dataset.zoomTier = tier;
      // Bieżący widok w DOM: testy E2E mogą sprawdzić, że mapa naprawdę
      // przybliżyła się i wycentrowała na wskazanym punkcie (np. klik w
      // przystanek w przebiegu kursu) bez sięgania do API Leafleta.
      const center = map.getCenter();
      container.dataset.zoom = z.toFixed(2);
      container.dataset.center = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`;
    };
    syncZoomTier();
    const syncBadgeZoom = () => refreshStopNumberBadgesRef.current?.();
    map.on("movestart zoomstart", setBusy(true));
    map.on("moveend zoomend", setBusy(false));
    map.on("moveend zoomend", syncZoomTier);
    map.on("zoomend", syncBadgeZoom);

    const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    observer.observe(container);

    // Refy kopiowane do zmiennych lokalnych tuż przed zwrotką: cleanup nie może
    // czytać `.current` w momencie wykonywania (react-hooks/exhaustive-deps),
    // bo między rejestracją a sprzątaniem referencja mogła już wskazać inny
    // obiekt. Ten efekt tworzy i usuwa mapę dokładnie raz, więc kopia jest
    // tożsama z tym, co cleanup czytałby z `.current`.
    const busInterpolator = busInterpolatorRef.current;
    const stopMarkers = stopMarkersRef.current;
    const stopState = stopStateRef.current;
    const liveBusMarkers = liveBusMarkersRef.current;
    const liveBusById = liveBusByIdRef.current;

    return () => {
      observer.disconnect();
      map.off("zoomend", syncBadgeZoom);
      if (busAnimRafRef.current) {
        cancelAnimationFrame(busAnimRafRef.current);
        busAnimRafRef.current = 0;
      }
      busInterpolator.clear();
      tileRef.current = [];
      stopMarkers.clear();
      stopState.clear();
      liveBusMarkers.clear();
      liveBusById.clear();
      delete (container as HTMLElement & { __map?: L.Map }).__map;
      map.remove();
      mapRef.current = null;
      routeGroupRef.current = null;
      kursowkaGroupRef.current = null;
      courseStopLabelGroupRef.current = null;
      routeDoneGroupRef.current = null;
      courseTargetGroupRef.current = null;
      lineEditorGroupRef.current = null;
      lineEditorHandlesGroupRef.current = null;
      tripGroupRef.current = null;
      tripOriginRef.current = null;
      tripDestinationRef.current = null;
      lastTripFitRef.current = "";
      signalGroupRef.current = null;
      turnaroundGroupRef.current = null;
      vehicleGroupRef.current = null;
      markerGroupRef.current = null;
      stopGroupRef.current = null;
      navMarkerRef.current = null;
      userMarkerRef.current = null;
      userCircleRef.current = null;
      flyingRef.current = false;
      gpsZoomRef.current = false;
      gpsFlightRef.current += 1;
      hasFittedRef.current = false;
    };
  }, []);

  /* Base tiles + labels */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    tileRef.current.forEach((layer) => layer.remove());
    const config = TILES[mapStyle];
    const baseOptions: L.TileLayerOptions = {
      attribution: config.attribution,
      maxZoom: 19,
      maxNativeZoom: config.maxZoom,
      detectRetina: false,
      crossOrigin: true,
      // Kafle podmieniamy dopiero po animacji zoomu — w trakcie wystarczy
      // przeskalowany raster, a mniej zapytań to płynniejsze przybliżanie.
      updateWhenZooming: false,
      className: `basemap-layer basemap-${mapStyle}`,
    };
    // Ciemne kafle przyciemniamy w kanwie przy wczytywaniu, a nie filtrem CSS —
    // filtr na kilkudziesięciu kaflach kosztuje kompozycję w każdej klatce.
    const base =
      mapStyle === "dark"
        ? createDarkTileLayer(config.base, baseOptions)
        : L.tileLayer(config.base, baseOptions);
    base.addTo(map);
    const layers = [base];
    if (config.labels) {
      const labels = L.tileLayer(config.labels, {
        maxZoom: 19,
        maxNativeZoom: config.maxZoom,
        detectRetina: false,
        crossOrigin: true,
        updateWhenZooming: false,
        pane: "labels",
        className: "basemap-labels",
        opacity: mapStyle === "satellite" ? 0.85 : 1,
      });
      labels.addTo(map);
      layers.push(labels);
    }
    tileRef.current = layers;
  }, [mapStyle]);

  /* Active planned route */
  useEffect(() => {
    const map = mapRef.current;
    const group = routeGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    const drawableVariants = (route.variantBranches ?? []).filter(
      (branch) => !branch.overlapsMainOnly && branch.path.length >= 2,
    );
    const hasMain = route.coords.length >= 2;
    if (!hasMain && drawableVariants.length === 0) return;

    const darkTiles = mapStyle === "dark" || mapStyle === "satellite";
    const main = darkTiles ? MAIN_ROUTE_COLOR_DARK : MAIN_ROUTE_COLOR;
    const variantColor = darkTiles ? SOMETIMES_ROUTE_COLOR_DARK : SOMETIMES_ROUTE_COLOR;
    const casing = darkTiles ? "#0a1712" : "#ffffff";

    // Legacy fallback: when route came from an older single-path snapshot without
    // pre-computed variantBranches, derive trimmed branches from stop flags.
    const effectiveVariants =
      route.variantBranches !== undefined
        ? drawableVariants
        : hasMain && routeStops(waypoints).some((stop) => stop.sometimes === true)
          ? deriveFallbackVariantBranches(route.coords, routeStops(waypoints), route.coords).filter(
              (branch) => !branch.overlapsMainOnly && branch.path.length >= 2,
            )
          : [];

    if (hasMain) {
      L.polyline(route.coords, {
        color: casing,
        weight: 11,
        opacity: 0.96,
        lineCap: "round",
        lineJoin: "round",
        pane: "routeCasing",
        interactive: false,
      }).addTo(group);
    }

    // Independent variant branches are drawn as thinner dashed lines in a
    // distinct amber hue without a thick casing at junctions so they never
    // visually interrupt the solid base line.
    for (const branch of effectiveVariants) {
      L.polyline(branch.path, {
        color: variantColor,
        weight: VARIANT_ROUTE_WEIGHT,
        opacity: SOMETIMES_ROUTE_OPACITY,
        dashArray: VARIANT_ROUTE_DASH_ARRAY,
        lineCap: "round",
        lineJoin: "round",
        pane: "kursowkaUnderlay",
        interactive: false,
      }).addTo(group);
    }

    if (hasMain) {
      L.polyline(route.coords, {
        color: main,
        weight: 5.2,
        opacity: 1,
        lineCap: "round",
        lineJoin: "round",
        className: "route-main",
        interactive: false,
      }).addTo(group);
    }

    // Kierunek pokazują statyczne strzałki (skręty, odcinki w obie strony,
    // długie proste) na głównej trasie oraz mniejsze na odgałęzieniach > 150 m.
    let arrowFrame = requestAnimationFrame(() => {
      arrowFrame = 0;
      if (hasMain) {
        for (const arrow of routeArrowPoints(route.coords, route.steps)) {
          const size = routeArrowIconSize(arrow);
          L.marker([arrow.lat, arrow.lon], {
            icon: L.divIcon({
              className: "pin-wrap route-arrow-wrap",
              html: routeArrowIconHtml(arrow),
              iconSize: [size, size],
              iconAnchor: [size / 2, size / 2],
            }),
            pane: "routeArrows",
            interactive: false,
            keyboard: false,
          }).addTo(group);
        }
      }
      for (const branch of effectiveVariants) {
        if (polylineMeters(branch.path) < VARIANT_ARROW_MIN_LENGTH_M) continue;
        const arrows = routeArrowPoints(branch.path, [], {
          maxArrows: 10,
          straightMaxGapMeters: 350,
          minGapMeters: 160,
        });
        for (const arrow of arrows) {
          const size = Math.max(12, Math.round(routeArrowIconSize(arrow) * 0.78));
          L.marker([arrow.lat, arrow.lon], {
            icon: L.divIcon({
              className: "pin-wrap route-arrow-wrap route-arrow-wrap--variant",
              html: routeArrowIconHtml(arrow),
              iconSize: [size, size],
              iconAnchor: [size / 2, size / 2],
            }),
            pane: "routeArrows",
            interactive: false,
            keyboard: false,
          }).addTo(group);
        }
      }
    });

    const hitArea = L.polyline(hasMain ? route.coords : effectiveVariants[0].path, {
      color: "#000000",
      weight: 20,
      opacity: 0.001,
      lineCap: "round",
    }).addTo(group);

    // A DOM click on the path always follows the mousedown gesture below, which already
    // inserted the point on mouseup — keep the synthetic click handler inert (except in
    // pick mode, where mousedown returns early and the click is the only signal).
    const suppressClick = true;

    hitArea.on("mousedown", (event: L.LeafletMouseEvent) => {
      const mapInstance = mapRef.current;
      if (
        !mapInstance ||
        !event.originalEvent ||
        event.originalEvent.button !== 0 ||
        pickModeRef.current
      ) {
        return;
      }
      L.DomEvent.stop(event.originalEvent);
      const ghost = L.marker(event.latlng, {
        icon: L.divIcon({
          className: "pin-wrap",
          html: '<div class="pin pin--via" style="box-shadow:0 0 0 6px rgba(13,79,59,.16), 0 6px 18px rgba(5,30,20,.28)">+</div>',
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        }),
        interactive: false,
        zIndexOffset: 1500,
      }).addTo(mapInstance);
      mapInstance.dragging.disable();
      let finished = false;
      let lastLatLng: L.LatLng | null = event.latlng;

      const finish = (latlng: L.LatLng | null) => {
        if (finished) return;
        finished = true;
        mapInstance.off("mousemove", move);
        mapInstance.off("mouseup", up);
        window.removeEventListener("mouseup", documentUp);
        mapInstance.removeLayer(ghost);
        mapInstance.dragging.enable();
        // Fall back to the last on-map position so releasing the button outside the map
        // still drops the point where the ghost pin was shown.
        const target = latlng ?? lastLatLng;
        if (target) lineClickRef.current([target.lat, target.lng]);
      };
      const move = (moveEvent: L.LeafletMouseEvent) => {
        lastLatLng = moveEvent.latlng;
        ghost.setLatLng(moveEvent.latlng);
      };
      const up = (upEvent: L.LeafletMouseEvent) => finish(upEvent.latlng);
      const documentUp = () => finish(null);

      mapInstance.on("mousemove", move);
      mapInstance.on("mouseup", up);
      // Bubble phase: Leaflet's map "mouseup" (bound to the map container) fires first for
      // releases over the map; only releases outside the map reach this listener.
      window.addEventListener("mouseup", documentUp);
    });

    hitArea.on("click", (event: L.LeafletMouseEvent) => {
      L.DomEvent.stopPropagation(event.originalEvent);
      if (pickModeRef.current) {
        mapClickRef.current(event.latlng.lat, event.latlng.lng);
        return;
      }
      if (suppressClick) return;
      lineClickRef.current([event.latlng.lat, event.latlng.lng]);
    });
    hitArea.bindTooltip("Przeciągnij lub kliknij, aby dodać punkt geometrii", {
      sticky: true,
      direction: "top",
      className: "waypoint-tooltip waypoint-tooltip--hint",
      offset: [0, -8],
    });
    hitArea.bringToFront();

    let fitTimer: number | undefined;
    if (!hasFittedRef.current || lastFitNonceRef.current !== fitNonce) {
      hasFittedRef.current = true;
      lastFitNonceRef.current = fitNonce;
      fitTimer = window.setTimeout(fitBounds, 140);
    }
    return () => {
      if (fitTimer !== undefined) window.clearTimeout(fitTimer);
      if (arrowFrame) cancelAnimationFrame(arrowFrame);
    };
  }, [route, waypoints, mapStyle, fitNonce]);

  const editingGeometry = useRef(false);
  /* GTFS overlays: an entire brigade, or one exact course with timed stop markers. */
  useEffect(() => {
    const map = mapRef.current;
    const group = kursowkaGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    const wasEditing = editingGeometry.current;
    editingGeometry.current = !!kursowkaOverlay?.onAdjust;
    if (!kursowkaOverlay) return;

    // Stop-chain routing is approximate; unresolved gaps are intentionally omitted.
    const lineColor = kursowkaOverlay.liveVehicleId
      ? FUTURE_ROUTE_COLOR
      : kursowkaOverlay.color || "#0d4f3b";
    const casingWeight = kursowkaOverlay.course ? 9 : 8;
    const lineWeight = kursowkaOverlay.course ? 5 : 4.5;
    // Trasa do przystanku: cały kurs zostaje na mapie jako tło (wygaszony), a
    // odcinek do wybranego przystanku rysuje osobna warstwa `courseTarget`.
    // Kadrowanie robi wyłącznie ta warstwa — pełny kurs nie nadpisuje kadru.
    const targetDimmed = Boolean(kursowkaOverlay.courseTarget);
    const approximate = Boolean(kursowkaOverlay.course?.approximate);
    // Przystanek obsługiwany tylko wybranymi kursami wyznacza wariant przejazdu.
    // Taki wariant jest dodatkowym, mniej wyrazistym podkładem; pełna trasa
    // standardowa pozostaje nad nim z kolorem głównym i pełnym kryciem.
    const darkTiles = mapStyle === "dark" || mapStyle === "satellite";
    const variantColor = darkTiles ? SOMETIMES_ROUTE_COLOR_DARK : SOMETIMES_ROUTE_COLOR;
    const serviceStops = routeStops(kursowkaOverlay.stops);
    const hasSometimesStop = serviceStops.some((stop) => stop.sometimes === true);
    const lineOpacity = targetDimmed ? 0.28 : approximate ? 0.72 : 0.96;
    const casingOpacity = targetDimmed ? 0.35 : 0.85;
    const variantOpacity = Math.min(lineOpacity, SOMETIMES_ROUTE_OPACITY);
    const overlayPane = "kursowka";
    const drawable = kursowkaOverlay.polylines.filter((line) => line.length >= 2);
    const explicitVariants = (kursowkaOverlay.variantPolylines ?? []).filter(
      (branch) => !branch.overlapsMainOnly && branch.path.length >= 2,
    );
    const variantBranches: readonly VariantBranchPath[] =
      kursowkaOverlay.variantPolylines !== undefined
        ? explicitVariants
        : hasSometimesStop && !kursowkaOverlay.strokeStyles && drawable.length === 1
          ? deriveFallbackVariantBranches(drawable[0], serviceStops, drawable[0]).filter(
              (branch) => !branch.overlapsMainOnly && branch.path.length >= 2,
            )
          : [];

    // Pass 1: white casing for base main polylines only (no thick casing on
    // variant branches so junctions stay visually clean).
    const strokes = drawable.map((path) => {
      const style = kursowkaOverlay.strokeStyles?.[kursowkaOverlay.polylines.indexOf(path)];
      return {
        path,
        opacity: lineOpacity,
        color: style?.color ?? lineColor,
        weight: style ? (style.main ? 6 : 3) : lineWeight,
      };
    });
    for (const { path, weight } of strokes) {
      L.polyline(path, {
        color: "#ffffff",
        weight: kursowkaOverlay.strokeStyles ? weight + 3 : casingWeight,
        opacity: casingOpacity,
        lineCap: "round",
        lineJoin: "round",
        pane: overlayPane,
        interactive: false,
      }).addTo(group);
    }

    // Pass 2: independent dashed variant branches in the underlay pane.
    if (!kursowkaOverlay.liveVehicleId) {
      for (const branch of variantBranches) {
        L.polyline(branch.path, {
          color: variantColor,
          weight: VARIANT_ROUTE_WEIGHT,
          opacity: variantOpacity,
          dashArray: VARIANT_ROUTE_DASH_ARRAY,
          lineCap: "round",
          lineJoin: "round",
          pane: "kursowkaUnderlay",
          interactive: false,
        }).addTo(group);
      }
    }

    // Pass 3: solid base main lines on top so they always take priority at junctions.
    for (const { path, opacity, color, weight } of kursowkaOverlay.liveVehicleId ? [] : strokes) {
      L.polyline(path, {
        color,
        weight,
        opacity: hasSometimesStop && !targetDimmed && !approximate ? 1 : opacity,
        lineCap: "round",
        lineJoin: "round",
        pane: overlayPane,
        interactive: false,
      }).addTo(group);
    }

    if (kursowkaOverlay.lineShort || kursowkaOverlay.course) {
      const arrows = strokes.flatMap(({ path }) => routeArrowPoints(path, []));
      const stride = Math.max(1, Math.ceil(arrows.length / 80));
      for (let i = 0; i < arrows.length; i += stride) {
        const arrow = arrows[i];
        const size = routeArrowIconSize(arrow);
        L.marker([arrow.lat, arrow.lon], {
          icon: L.divIcon({
            className: "pin-wrap route-arrow-wrap",
            html: routeArrowIconHtml(arrow),
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
          }),
          pane: "routeArrows",
          interactive: false,
          keyboard: false,
        }).addTo(group);
      }
      // Smaller, sparser direction arrows on variant branches longer than 150 m (P9: B).
      for (const branch of variantBranches) {
        if (polylineMeters(branch.path) < VARIANT_ARROW_MIN_LENGTH_M) continue;
        const variantArrows = routeArrowPoints(branch.path, [], {
          maxArrows: 10,
          straightMaxGapMeters: 350,
          minGapMeters: 160,
        });
        for (const arrow of variantArrows) {
          const size = Math.max(12, Math.round(routeArrowIconSize(arrow) * 0.78));
          L.marker([arrow.lat, arrow.lon], {
            icon: L.divIcon({
              className: "pin-wrap route-arrow-wrap route-arrow-wrap--variant",
              html: routeArrowIconHtml(arrow),
              iconSize: [size, size],
              iconAnchor: [size / 2, size / 2],
            }),
            pane: "routeArrows",
            interactive: false,
            keyboard: false,
          }).addTo(group);
        }
      }
    }
    if (kursowkaOverlay.course) {
      const course = kursowkaOverlay.course;
      const target = kursowkaOverlay.courseTarget ?? null;
      course.stops.forEach((stop, index) => {
        const stopNum = index + 1;
        const isFirst = index === 0;
        const isLast = index === course.stops.length - 1;
        const isTarget = target ? index === target.stopIndex : false;
        // Gdy wybrano przystanek docelowy, przystanki za nim blakną — trasa
        // prowadzi tylko do wybranego miejsca.
        const faded = Boolean(target && index > target.stopIndex);
        const onRequest = isOnRequestStop(stop);
        const kind = isFirst
          ? `Start (#1)`
          : isLast
            ? `Koniec (#${stopNum})`
            : `Przystanek #${stopNum}`;
        const time = formatWarsawClock(isLast ? stop.arrivalMs : stop.departureMs);
        const tooltip = `<b>${kind} · ${escapeHtml(time)}${stop.afterMidnight ? " (+1 dzień)" : ""}</b><br>${escapeHtml(stop.name)}${
          onRequest ? `<br><i>${escapeHtml(ON_REQUEST_STOP_LABEL)}</i>` : ""
        }${isTarget ? "<br><i>Jedziesz tutaj — trasa kończy się na tym przystanku</i>" : ""}`;
        const fillColor = isTarget
          ? "#7c3aed"
          : faded
            ? "#94a3b8"
            : isFirst
              ? "#0891b2"
              : isLast
                ? "#e11d48"
                : course.color;
        const marker = L.circleMarker([stop.lat, stop.lon], {
          pane: "courseStops",
          radius: isTarget ? 11 : isFirst || isLast ? 10 : 9,
          weight: isTarget || onRequest ? 3 : 2,
          color: isTarget ? "#7c3aed" : onRequest ? ON_REQUEST_STOP_COLOR : "#ffffff",
          fillColor,
          fillOpacity: faded ? 0.45 : 1,
          bubblingMouseEvents: false,
          // Klik w kropkę na mapie = „chcę dojechać tutaj”. Ten sam przystanek
          // drugi raz wraca do całej trasy kursu.
          className:
            [
              courseStopClickRef.current ? "course-stop--tappable" : "",
              onRequest ? "course-stop--on-request" : "",
            ]
              .filter(Boolean)
              .join(" ") || undefined,
        })
          .bindTooltip(tooltip, {
            direction: isLast ? "bottom" : "top",
            offset: isLast ? [0, 12] : [0, -12],
            permanent: isTarget,
            className: isTarget ? "waypoint-tooltip waypoint-tooltip--target" : "waypoint-tooltip",
          })
          .addTo(group);
        if (courseStopClickRef.current) {
          const routeStop = stop;
          marker.on("click", (event) => {
            if (event.originalEvent) L.DomEvent.stop(event.originalEvent);
            courseStopClickRef.current?.(routeStop);
          });
        }
      });
    }
    // Podgląd całej linii / brygady: numerowane kółka przystanków 1, 2, 3… z nazwą po najechaniu.
    if (!kursowkaOverlay.course && !kursowkaOverlay.liveVehicleId) {
      serviceStops.forEach((stop, index) => {
        const stopNum = index + 1;
        const isFirst = index === 0;
        const isLast = index === serviceStops.length - 1;
        const sometimes = stop.sometimes === true;
        L.circleMarker([stop.lat, stop.lon], {
          pane: "courseStops",
          radius: isFirst || isLast ? 10 : 9,
          weight: 2,
          color: "#ffffff",
          opacity: 1,
          fillColor: sometimes
            ? variantColor
            : isFirst
              ? "#0891b2"
              : isLast
                ? "#e11d48"
                : lineColor,
          fillOpacity: 1,
          interactive: !pickingRouteStops,
          bubblingMouseEvents: false,
        })
          .bindTooltip(
            `<b>#${stopNum}${sometimes ? ` · ${SOMETIMES_STOP_LABEL}` : ""}</b> · ${escapeHtml(stop.name)}`,
            {
              direction: "top",
              offset: [0, -10],
              className: "waypoint-tooltip",
            },
          )
          .addTo(group);
      });
    }
    (kursowkaOverlay.viaPoints ?? []).forEach((via, index) => {
      const marker = L.circleMarker([via.lat, via.lon], {
        pane: "courseStops",
        radius: 7,
        weight: 2,
        color: "#ffffff",
        fillColor: "#7c3aed",
        fillOpacity: 1,
        interactive: !pickingRouteStops,
        bubblingMouseEvents: false,
      })
        .bindTooltip(`<b>Punkt pośredni ${index + 1} · OSRM</b><br>Nie jest przystankiem`, {
          direction: "top",
          offset: [0, -9],
          className: "waypoint-tooltip",
        })
        .addTo(group);
      if (!pickingRouteStops) {
        marker.on("click", (event) => {
          if (event.originalEvent) L.DomEvent.stop(event.originalEvent);
        });
      }
    });
    if (
      !pickingRouteStops &&
      !lineEditorActive &&
      !kursowkaOverlay.courseTarget &&
      !(wasEditing && kursowkaOverlay.onAdjust)
    )
      fitOverlayMap();
    if (
      !pickingRouteStops &&
      !lineEditorActive &&
      (kursowkaOverlay.onAdjust || kursowkaOverlay.onAdjustVariant)
    ) {
      const cleanups: Array<() => void> = [];
      if (kursowkaOverlay.onAdjust && kursowkaOverlay.polylines[0]?.length >= 2) {
        cleanups.push(
          bindRouteDrag(
            L,
            map,
            kursowkaOverlay.polylines[0],
            kursowkaOverlay.stops,
            kursowkaOverlay.onAdjust,
          ),
        );
      }
      if (kursowkaOverlay.onAdjustVariant && kursowkaOverlay.variantPolylines?.length) {
        for (const branch of kursowkaOverlay.variantPolylines) {
          if (branch.overlapsMainOnly || branch.path.length < 2) continue;
          const branchStops = serviceStops.slice(branch.startStopIndex, branch.endStopIndex + 1);
          cleanups.push(
            bindRouteDrag(L, map, branch.path, branchStops, (change) =>
              kursowkaOverlay.onAdjustVariant?.(branch.id, change),
            ),
          );
        }
      }
      if (cleanups.length) {
        return () => {
          for (const cleanup of cleanups) cleanup();
        };
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitOverlayMap czyta tylko refy i arkusz nakładki; dopisanie niestabilnej funkcji przebudowałoby warstwy przy każdym renderze
  }, [kursowkaOverlay, pickingRouteStops, lineEditorActive, mapStyle]);

  /* Numery są osobną warstwą: układamy ich plakietki w pikselach mapy,
     żeby współrzędne wspólne i bliskie przystanki nie przykrywały numerów. */
  useEffect(() => {
    const map = mapRef.current;
    const group = courseStopLabelGroupRef.current;
    if (!map || !group) return;
    const renderStopNumberBadges = () => {
      group.clearLayers();
      if (!kursowkaOverlay) return;

      const stops = kursowkaOverlay.course
        ? kursowkaOverlay.course.stops
        : routeStops(kursowkaOverlay.stops);
      const offsets = getStopNumberBadgeOffsets(
        stops.map((stop) => {
          const point = map.latLngToContainerPoint([stop.lat, stop.lon]);
          return { x: point.x, y: point.y };
        }),
      );
      const isCoursePreview = Boolean(kursowkaOverlay.course);
      const addStopNumberBadge = (
        stop: { lat: number; lon: number; name?: string; onRequest?: boolean },
        stopNumber: number,
        offset: readonly [number, number],
        faded = false,
        textColor = "#ffffff",
      ) => {
        const isOffset = offset[0] !== 0 || offset[1] !== 0;
        const onRequest = isCoursePreview && isOnRequestStop(stop);
        const classNames = [
          "course-stop-num",
          faded ? "course-stop-num--faded" : "",
          isOffset ? "course-stop-num--offset" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const requestClass = onRequest ? " course-stop-num-wrap--request" : "";
        const requestData = onRequest ? ' data-course-stop-request="true"' : "";
        L.marker([stop.lat, stop.lon], {
          pane: "courseStopLabels",
          interactive: false,
          icon: L.divIcon({
            className: "pin-wrap pin-wrap--passive",
            html: `<div class="course-stop-num-wrap${requestClass}"${requestData}><span class="${classNames}" style="color:${isOffset ? "#0f172a" : escapeHtml(textColor)}" data-course-stop-num="${stopNumber}">${stopNumber}</span></div>`,
            iconSize: [22, 22],
            iconAnchor: [11 - offset[0], 11 - offset[1]],
          }),
        }).addTo(group);
      };

      if (kursowkaOverlay.course) {
        const targetStopIndex = kursowkaOverlay.courseTarget?.stopIndex ?? null;
        stops.forEach((stop, index) => {
          const isFirst = index === 0;
          const isLast = index === stops.length - 1;
          const faded = targetStopIndex !== null && index > targetStopIndex;
          const isTarget = index === targetStopIndex;
          const textColor =
            !isTarget && !faded && !isFirst && !isLast
              ? kursowkaOverlay.course?.textColor || "#ffffff"
              : "#ffffff";
          addStopNumberBadge(stop, index + 1, offsets[index], faded, textColor);
        });
        return;
      }

      if (!kursowkaOverlay.liveVehicleId) {
        stops.forEach((stop, index) => {
          addStopNumberBadge(stop, index + 1, offsets[index], false);
        });
        return;
      }

      const nextSequence = badgeLiveBus?.upcomingStops[0]?.sequence;
      const adjustedSequence =
        nextSequence == null ? undefined : nextSequence + (kursowkaOverlay.liveSequenceOffset ?? 0);
      stops.forEach((stop, index) => {
        const status = liveStopProgress(stop.sequence, adjustedSequence);
        addStopNumberBadge(stop, index + 1, offsets[index], status === "passed");
      });
    };
    refreshStopNumberBadgesRef.current = renderStopNumberBadges;
    renderStopNumberBadges();
    return () => {
      if (refreshStopNumberBadgesRef.current === renderStopNumberBadges) {
        refreshStopNumberBadgesRef.current = null;
      }
    };
  }, [kursowkaOverlay, badgeLiveBus]);

  /* Trasa do wybranego przystanku: kolorowy odcinek od startu kursu do
     przystanku docelowego, z ta sama obwodka co caly kurs. Reszta kursu jest
     wygaszona w warstwie `kursowka`, wiec nic sie nie naklada. */
  const targetFitKey = kursowkaOverlay?.courseTarget
    ? `${kursowkaOverlay.course?.tripId ?? ""}|${kursowkaOverlay.courseTarget.stopIndex}`
    : "";
  const lastTargetFitKeyRef = useRef("");
  useEffect(() => {
    const map = mapRef.current;
    const group = courseTargetGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    const target = kursowkaOverlay?.courseTarget;
    if (!target || target.path.length < 2) {
      lastTargetFitKeyRef.current = "";
      return;
    }

    L.polyline(target.path, {
      color: "#ffffff",
      weight: 11,
      opacity: 0.9,
      lineCap: "round",
      lineJoin: "round",
      pane: "courseTarget",
      interactive: false,
    }).addTo(group);
    L.polyline(target.path, {
      color: "#7c3aed",
      weight: 6,
      opacity: 1,
      lineCap: "round",
      lineJoin: "round",
      pane: "courseTarget",
      interactive: false,
    }).addTo(group);

    // Kadr tylko przy zmianie celu — ruch GPS i odświeżenia nie mogą szarpać mapą.
    if (lastTargetFitKeyRef.current !== targetFitKey) {
      lastTargetFitKeyRef.current = targetFitKey;
      fitOverlayMap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kadr celowo zależy tylko od celu i nakładki; fitOverlayMap jest niestabilne (czyta refy), a odświeżanie go przerywałoby kadrowanie
  }, [kursowkaOverlay, targetFitKey]);

  // Indeksy dotyczą konkretnej geometrii, nie tylko numeru pojazdu.
  useEffect(() => {
    routeDoneIndexRef.current.clear();
  }, [kursowkaOverlay]);

  /* Panel kursu otwarty/zamknięty zmienia miejsce, które trasa ma zająć na
     mapie (na telefonie panel startuje zwinięty). Kadrujemy tylko wtedy, gdy
     zmienia się widoczność panelu — nie przy każdym odczycie GPS. */
  const sidebarVisibleForFit = kursowkaOverlay?.course ? courseSidebarOpen !== false : true;
  const lastSidebarFitRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!kursowkaOverlay?.course) {
      lastSidebarFitRef.current = null;
      return;
    }
    if (lastSidebarFitRef.current === sidebarVisibleForFit) return;
    lastSidebarFitRef.current = sidebarVisibleForFit;
    if (!kursowkaOverlay.courseTarget) {
      // Bez wybranego przystanku dopasowanie robi główny efekt kursu; tu tylko
      // reagujemy na zmianę stanu panelu.
      fitOverlayMap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- j.w.: fitOverlayMap niestabilne, efekt ma reagować tylko na widoczność panelu i nakładkę
  }, [sidebarVisibleForFit, kursowkaOverlay]);

  /* Osobne odcinki na jednym pane: zielony rysowany po szarym, dzięki czemu
     przejechany fragment nie zakrywa przyszłej trasy na wspólnej ulicy. */
  useEffect(() => {
    const group = routeDoneGroupRef.current;
    if (!group) return;
    group.clearLayers();
    const overlay = kursowkaOverlay;
    if (courseNavProgress && overlay && !overlay.liveVehicleId) {
      const drawNav = (points: [number, number][], color: string, weight = 6) => {
        if (points.length < 2) return;
        L.polyline(points, {
          color,
          weight,
          opacity: 1,
          lineCap: "round",
          lineJoin: "round",
          pane: "routeDone",
          interactive: false,
        }).addTo(group);
      };
      drawNav(courseNavProgress.passed, pastRouteColor(theme === "dark"), 6);
      drawNav(courseNavProgress.remaining, FUTURE_ROUTE_COLOR, 6);

      const stopsToMark = overlay.course ? overlay.course.stops : routeStops(overlay.stops);
      for (
        let idx = 0;
        idx < Math.min(courseNavProgress.passedStopCount, stopsToMark.length);
        idx += 1
      ) {
        const stop = stopsToMark[idx];
        L.circleMarker([stop.lat, stop.lon], {
          pane: "courseStops",
          radius: idx === 0 ? 10 : 9,
          weight: 2,
          color: "#ffffff",
          fillColor: pastRouteColor(theme === "dark"),
          fillOpacity: 1,
          interactive: false,
        }).addTo(group);
      }
      return;
    }

    const vehicleId = overlay?.liveVehicleId;
    if (!overlay || !vehicleId || !overlay.polylines.length) {
      onRouteProgressStatusChange?.(null);
      return;
    }
    const bus = liveBuses.find((item) => item.vehicleId === vehicleId);
    const nextSequence = bus?.upcomingStops[0]?.sequence;
    const adjustedSequence =
      nextSequence == null ? undefined : nextSequence + (overlay.liveSequenceOffset ?? 0);
    routeStops(overlay.stops).forEach((stop, idx) => {
      const stopNum = idx + 1;
      const status = liveStopProgress(stop.sequence, adjustedSequence);
      const fillColor =
        status === "passed"
          ? pastRouteColor(theme === "dark")
          : status === "upcoming"
            ? FUTURE_ROUTE_COLOR
            : "#94a3b8";
      const label =
        status === "passed"
          ? "przejechany"
          : status === "upcoming"
            ? "przed autobusem"
            : "brak danych o postępie";
      L.circleMarker([stop.lat, stop.lon], {
        pane: "courseStops",
        radius: 9.5,
        weight: 2,
        color: "#ffffff",
        fillColor,
        fillOpacity: 1,
        bubblingMouseEvents: false,
      })
        .bindTooltip(`<b>#${stopNum}</b> · ${escapeHtml(stop.name)} · ${label}`, {
          direction: "top",
          offset: [0, -10],
          className: "waypoint-tooltip",
        })
        .addTo(group);
    });

    const path = overlay.polylines[0];
    const serviceStops = routeStops(overlay.stops);
    const range = stopSegmentRange(serviceStops, stopAnchors, adjustedSequence);
    const options = {
      nearIndex: routeDoneIndexRef.current.get(vehicleId) ?? null,
      ...(range ?? {}),
    };
    const gpsSplit = bus && !overlay.estimated ? splitRouteAtBus(path, bus, options) : null;
    const stopSplit =
      gpsSplit || overlay.estimated
        ? null
        : splitRouteAtLastPassedStop(path, serviceStops, adjustedSequence, {
            nearIndex: range?.minIndex ?? options.nearIndex,
          });
    const split = gpsSplit ?? stopSplit;
    onRouteProgressStatusChange?.(gpsSplit ? "gps" : stopSplit ? "stops" : "unknown");
    if (gpsSplit) routeDoneIndexRef.current.set(vehicleId, gpsSplit.index);

    const draw = (points: [number, number][], color: string) => {
      if (points.length < 2) return;
      L.polyline(points, {
        color,
        weight: 5,
        opacity: 1,
        lineCap: "round",
        lineJoin: "round",
        pane: "routeDone",
        interactive: false,
      }).addTo(group);
    };
    if (split) {
      draw(split.passed, pastRouteColor(theme === "dark"));
      draw(split.remaining, FUTURE_ROUTE_COLOR);
    } else {
      // Bez wiarygodnego podziału nie oznaczamy całej trasy jako przyszłej.
      draw(path, "#94a3b8");
    }
    // Dodatkowych niepołączonych fragmentów nie da się pewnie przyporządkować.
    for (const extra of overlay.polylines.slice(1)) draw(extra, "#94a3b8");
  }, [
    kursowkaOverlay,
    liveBuses,
    theme,
    onRouteProgressStatusChange,
    stopAnchors,
    courseNavProgress,
  ]);

  /* Planer podróży pasażera: start, odcinki piesze/autobusowe, przesiadki i cel */
  useEffect(() => {
    const map = mapRef.current;
    const group = tripGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    tripOriginRef.current = null;
    tripDestinationRef.current = null;
    if (!tripPlan || (!tripPlan.origin && !tripPlan.destination)) {
      lastTripFitRef.current = "";
      return;
    }

    const points: [number, number][] = [];

    const endpointIcon = (kind: "origin" | "destination", text: string) => {
      const inner =
        kind === "origin"
          ? `<span class="trip-marker trip-marker--origin"><span class="trip-marker-ring"></span><span class="trip-marker-core"></span></span>`
          : `<span class="trip-marker trip-marker--destination"><span class="trip-marker-pin"></span></span>`;
      return L.divIcon({
        className: "pin-wrap pin-wrap--grabbable",
        html: `<div class="trip-marker-wrap">${inner}<span class="trip-marker-label">${escapeHtml(text)}</span></div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
    };

    const stopIcon = (marker: TripMapMarker) => {
      const inner =
        marker.kind === "board"
          ? `<span class="trip-marker trip-marker--board" style="background:${escapeHtml(marker.color || "#0d4f3b")};color:${escapeHtml(marker.textColor || "#ffffff")}">${escapeHtml(marker.routeShort || "")}</span>`
          : `<span class="trip-marker trip-marker--alight"></span>`;
      return L.divIcon({
        className: "pin-wrap",
        html: `<div class="trip-marker-wrap">${inner}<span class="trip-marker-label">${escapeHtml(marker.label)}</span></div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
    };

    const walkStyle: L.PolylineOptions = {
      color: theme === "dark" ? "#5eead4" : "#0f766e",
      weight: 3,
      opacity: 0.9,
      dashArray: "2 7",
      lineCap: "round",
      pane: "trip",
      interactive: false,
    };

    for (const leg of tripPlan.legs) {
      if (leg.path.length < 2) continue;
      points.push(...leg.path);
      if (leg.kind === "walk") {
        L.polyline(leg.path, walkStyle).addTo(group);
        continue;
      }
      L.polyline(leg.path, {
        color: "#ffffff",
        weight: 9,
        opacity: 0.92,
        lineCap: "round",
        lineJoin: "round",
        pane: "trip",
        interactive: false,
      }).addTo(group);
      const line = L.polyline(leg.path, {
        color: leg.color || "#0d4f3b",
        weight: 5,
        opacity: 0.98,
        lineCap: "round",
        lineJoin: "round",
        pane: "trip",
        interactive: Boolean(leg.label),
      }).addTo(group);
      if (leg.label) {
        line.bindTooltip(escapeHtml(leg.label), { sticky: true, className: "waypoint-tooltip" });
      }
    }

    for (const marker of tripPlan.markers) {
      points.push([marker.lat, marker.lon]);
      L.marker([marker.lat, marker.lon], {
        icon: stopIcon(marker),
        pane: "trip",
        interactive: true,
        zIndexOffset: marker.kind === "board" ? 450 : 420,
      })
        .bindTooltip(
          `${marker.kind === "board" ? "Wsiadanie" : "Wysiadanie"}: ${escapeHtml(marker.label)}`,
          {
            direction: "top",
            offset: [0, -14],
            className: "waypoint-tooltip",
          },
        )
        .addTo(group);
    }

    const emitMarkerContextMenu = (event: L.LeafletMouseEvent) => {
      dispatchContextMenu(event);
    };

    const endpoints: Array<[TripMapPoint | null, "origin" | "destination", string]> = [
      [tripPlan.origin, "origin", "Start"],
      [tripPlan.destination, "destination", "Cel"],
    ];
    for (const [point, kind, text] of endpoints) {
      if (!point) continue;
      points.push([point.lat, point.lon]);
      const isDest = kind === "destination";
      const marker = L.marker([point.lat, point.lon], {
        icon: endpointIcon(kind, text),
        pane: "trip",
        interactive: true,
        draggable: true,
        autoPan: true,
        bubblingMouseEvents: false,
        keyboard: true,
        title: isDest
          ? "Cel podróży: przeciągnij lub kliknij i wskaż nowe miejsce"
          : "Start podróży: przeciągnij lub kliknij i wskaż nowe miejsce",
        zIndexOffset: isDest ? 510 : 500,
      })
        .bindTooltip(
          `${text}: ${escapeHtml(point.label)}<br>Przeciągnij lub kliknij i wskaż nowe miejsce.`,
          {
            direction: "top",
            offset: [0, -14],
            className: "waypoint-tooltip",
          },
        )
        .addTo(group);

      marker.on("contextmenu", emitMarkerContextMenu);
      marker.on("dragstart", () => marker.closeTooltip());

      if (isDest) {
        tripDestinationRef.current = marker;
        marker.getElement()?.setAttribute("data-testid", "trip-destination-marker");
        marker
          .getElement()
          ?.setAttribute("aria-label", "Cel podróży: kliknij, aby zmienić miejsce");
        marker.on("click", (event: L.LeafletMouseEvent) => {
          if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
          tripDestinationPickRef.current?.();
        });
        marker.on("dragend", () => {
          const position = marker.getLatLng();
          tripDestinationMoveRef.current?.(position.lat, position.lng);
        });
      } else {
        tripOriginRef.current = marker;
        marker.getElement()?.setAttribute("data-testid", "trip-origin-marker");
        marker
          .getElement()
          ?.setAttribute("aria-label", "Start podróży: kliknij, aby zmienić miejsce");
        marker.on("click", (event: L.LeafletMouseEvent) => {
          if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
          tripOriginPickRef.current?.();
        });
        marker.on("dragend", () => {
          const position = marker.getLatLng();
          tripOriginMoveRef.current?.(position.lat, position.lng);
        });
      }
    }

    const fitKey = JSON.stringify([
      tripPlan.origin ? [tripPlan.origin.lat, tripPlan.origin.lon] : null,
      tripPlan.destination ? [tripPlan.destination.lat, tripPlan.destination.lon] : null,
      tripPlan.key,
    ]);
    if (lastTripFitRef.current === fitKey) return;
    lastTripFitRef.current = fitKey;
    if (points.length >= 2) {
      map.fitBounds(L.latLngBounds(points), {
        paddingTopLeft: map.getSize().x > 760 ? [360, 90] : [35, 90],
        paddingBottomRight: [60, 80],
        maxZoom: 15,
        animate: true,
      });
    } else if (points.length === 1) {
      const visibleBounds = map.getBounds().pad(-0.08);
      if (!visibleBounds.contains(points[0])) {
        map.setView(points[0], Math.max(map.getZoom(), 15), { animate: true });
      }
    }
  }, [tripPlan, theme]);

  useEffect(() => {
    const originEl = tripOriginRef.current?.getElement();
    originEl?.classList.toggle("trip-origin-editing", tripOriginEditing);
    originEl?.setAttribute("aria-pressed", String(tripOriginEditing));
    const destEl = tripDestinationRef.current?.getElement();
    destEl?.classList.toggle("trip-destination-editing", tripDestinationEditing);
    destEl?.setAttribute("aria-pressed", String(tripDestinationEditing));
  }, [tripPlan, tripOriginEditing, tripDestinationEditing]);

  /* Traffic signal intersections along route */
  useEffect(() => {
    const group = signalGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showTrafficSignals || !trafficSignals.length) return;

    for (const sig of trafficSignals) {
      const icon = L.divIcon({
        className: "pin-wrap",
        html: `<div class="signal-badge" title="Sygnalizacja świetlna"><span class="signal-dot signal-dot--r"></span><span class="signal-dot signal-dot--y"></span><span class="signal-dot signal-dot--g"></span></div>`,
        iconSize: [14, 24],
        iconAnchor: [7, 12],
      });
      const marker = L.marker([sig.lat, sig.lon], {
        icon,
        pane: "signals",
        interactive: true,
        zIndexOffset: 320,
      });
      marker.bindTooltip(
        `Sygnalizacja świetlna (${(sig.routeOffsetMeters / 1000).toFixed(2)} km trasy)`,
        { direction: "top", offset: [0, -10], className: "waypoint-tooltip" },
      );
      marker.addTo(group);
    }
  }, [trafficSignals, showTrafficSignals]);

  /* Bus turn-around spots (only detected for vehicles 12 m and longer) */
  useEffect(() => {
    const group = turnaroundGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showTurnarounds || !turnaroundSpots.length) return;

    const uTurnArrow =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>';

    for (const spot of turnaroundSpots) {
      const kindLabel =
        spot.kind === "roundabout"
          ? "rondo"
          : spot.arms > 4
            ? "skrzyżowanie 5-kierunkowe"
            : "duże skrzyżowanie";
      const icon = L.divIcon({
        className: "pin-wrap",
        html: `<div class="turnaround-badge${spot.kind === "roundabout" ? " turnaround-badge--round" : ""}" title="Miejsce na zawrócenie autobusu">${uTurnArrow}</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      const marker = L.marker([spot.lat, spot.lon], {
        icon,
        pane: "signals",
        interactive: true,
        zIndexOffset: 260,
      });
      marker.bindTooltip(
        `Miejsce na zawrócenie autobusu — ${kindLabel} (${(spot.routeOffsetMeters / 1000).toFixed(2)} km trasy)`,
        { direction: "top", offset: [0, -10], className: "waypoint-tooltip" },
      );
      marker.addTo(group);
    }
  }, [turnaroundSpots, showTurnarounds]);

  /**
   * Kierunek autobusów z rozkładu (ostatni przystanek kursu), a nie z tablicy
   * kierunkowej GPS. Liczone raz na zmianę zestawu kursów, poza cyklem rysowania
   * markera, żeby aktualizacje GPS co 10 s nie odpytywały rozkładu od nowa.
   */
  const tripDestinationKey = useMemo(
    () =>
      liveBuses
        .map((bus) =>
          JSON.stringify([
            bus.vehicleId,
            bus.routeName,
            bus.tripId,
            bus.dutyCode,
            bus.dutyStatus,
            bus.headsign,
            bus.upcomingStops[0]?.sequence,
            bus.upcomingStops[0]?.scheduledDeparture,
            ...(!bus.headsign && !bus.upcomingStops.length
              ? [bus.lat, bus.lon, bus.timestamp, bus.delaySeconds]
              : []),
          ]),
        )
        .sort()
        .join(","),
    [liveBuses],
  );
  const [tripDestinations, setTripDestinations] = useState<Map<string, string>>(new Map());
  const [destinationTick, setDestinationTick] = useState(0);
  useEffect(() => {
    // Wspólny zegar: w tle ticki są pomijane (jak reszta zegarów aplikacji).
    return subscribeSharedClock(30_000, () => setDestinationTick((tick) => tick + 1));
  }, []);
  useEffect(() => {
    if (!showLiveBuses || !liveBuses.length) {
      setTripDestinations((prev) => (prev.size ? new Map() : prev));
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void getVehicleDestinations(liveBuses)
        .then((next) => {
          if (!cancelled) setTripDestinations(next);
        })
        .catch(() => undefined);
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // Pozycja jest uwzględniona tylko, gdy kurs może być szacowany z rozkładu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripDestinationKey, showLiveBuses, destinationTick]);

  /* Wspólna, ograniczona do 30 kl./s pętla ruchu widocznych autobusów GPS */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    let lastFrameAtMs = 0;
    let mapBusySinceMs = 0;
    const TARGET_FRAME_INTERVAL_MS = 1000 / 30;

    const applyPose = (
      entry: LiveBusMarkerEntry,
      lat: number,
      lon: number,
      bearingDeg: number | null,
    ) => {
      if (Math.abs(entry.lastLat - lat) > 1e-7 || Math.abs(entry.lastLon - lon) > 1e-7) {
        entry.marker.setLatLng([lat, lon]);
        const openTooltip = busTooltipRef.current;
        if (openTooltip && liveBusMarkersRef.current.get(openTooltip.id) === entry) {
          openTooltip.tooltip.setLatLng([lat, lon]);
        }
        entry.lastLat = lat;
        entry.lastLon = lon;
      }
      // Bearings do not need a DOM write for every sub-degree interpolation step.
      if (
        bearingDeg !== null &&
        (entry.lastBearing === null || Math.abs(entry.lastBearing - bearingDeg) > 0.8)
      ) {
        const arrow = entry.arrowElement;
        if (arrow) {
          arrow.style.transform = `rotate(${bearingDeg.toFixed(1)}deg)`;
          entry.lastBearing = bearingDeg;
        }
      }
    };

    const stepFrame = (nowMs: number) => {
      busAnimRafRef.current = 0;
      if (typeof document !== "undefined" && document.hidden) return;
      // During pan/zoom Leaflet is already repainting the whole viewport; pause
      // vehicle DOM writes, then compensate the interpolation clock on moveend.
      if (map.getContainer().classList.contains("map-busy")) {
        if (!mapBusySinceMs) mapBusySinceMs = nowMs;
        return;
      }
      if (nowMs - lastFrameAtMs < TARGET_FRAME_INTERVAL_MS) {
        busAnimRafRef.current = requestAnimationFrame(stepFrame);
        return;
      }
      lastFrameAtMs = nowMs;

      const interpolator = busInterpolatorRef.current;
      const activeIds = interpolator.activeVehicleIds(nowMs);
      if (!activeIds.length) return;
      const entries = liveBusMarkersRef.current;
      const area = map.getBounds().pad(0.18);
      let anyAnimatingInView = false;

      // Settled vehicles are skipped entirely while other buses are still moving.
      for (const id of activeIds) {
        const entry = entries.get(id);
        if (!entry) continue;
        const inView = entry.selected || area.contains([entry.lastLat, entry.lastLon]);
        if (!inView) continue;
        const sample = interpolator.sample(id, nowMs);
        if (!sample) continue;
        applyPose(entry, sample.lat, sample.lon, sample.bearingDeg);
        if (!sample.settled) anyAnimatingInView = true;
      }

      if (anyAnimatingInView) {
        busAnimRafRef.current = requestAnimationFrame(stepFrame);
      }
    };

    const ensureLoopRunning = () => {
      if (busAnimRafRef.current) return;
      if (typeof document !== "undefined" && document.hidden) return;
      busAnimRafRef.current = requestAnimationFrame(stepFrame);
    };

    const onViewportOrVisibility = () => {
      if (typeof document !== "undefined" && document.hidden) {
        if (busAnimRafRef.current) {
          cancelAnimationFrame(busAnimRafRef.current);
          busAnimRafRef.current = 0;
        }
        return;
      }
      const nowMs = performance.now();
      if (mapBusySinceMs) {
        busInterpolatorRef.current.resumeAfterPause(mapBusySinceMs, nowMs);
        mapBusySinceMs = 0;
        lastFrameAtMs = 0;
      }
      stepFrame(nowMs);
    };

    startBusAnimLoopRef.current = ensureLoopRunning;
    map.on("moveend zoomend", onViewportOrVisibility);
    document.addEventListener("visibilitychange", onViewportOrVisibility);

    return () => {
      startBusAnimLoopRef.current = null;
      map.off("moveend zoomend", onViewportOrVisibility);
      document.removeEventListener("visibilitychange", onViewportOrVisibility);
      if (busAnimRafRef.current) {
        cancelAnimationFrame(busAnimRafRef.current);
        busAnimRafRef.current = 0;
      }
    };
  }, []);

  // Po przesunięciu albo zoomie dołączamy pojazdy, które weszły w kadr.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let frame = 0;
    const onViewport = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setVehicleViewportVersion((v) => v + 1);
      });
    };
    map.on("moveend zoomend", onViewport);
    return () => {
      map.off("moveend zoomend", onViewport);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  /* Live GPS Wałbrzych buses (reconciled in-place with budgeted GPS interpolation) */
  useEffect(() => {
    const group = vehicleGroupRef.current;
    if (!group) return;

    const map = mapRef.current;
    const existing = liveBusMarkersRef.current;
    const interpolator = busInterpolatorRef.current;
    if (!map) return;
    if (!showLiveBuses || !liveBuses.length) {
      if (busAnimRafRef.current) {
        cancelAnimationFrame(busAnimRafRef.current);
        busAnimRafRef.current = 0;
      }
      interpolator.clear();
      if (busTooltipRef.current) map.closeTooltip(busTooltipRef.current.tooltip);
      busTooltipRef.current = null;
      group.clearLayers();
      existing.clear();
      liveBusByIdRef.current.clear();
      return;
    }

    const nowMs = performance.now();
    interpolator.syncFleet(liveBuses, nowMs, indexedLiveRoutes);

    const activeIds = new Set<string>();
    const visibleBounds = map.getBounds().pad(0.25);
    liveBusByIdRef.current.clear();

    for (const bus of liveBuses) {
      liveBusByIdRef.current.set(bus.vehicleId, bus);

      const sample = interpolator.sample(bus.vehicleId, nowMs);
      const renderLat = sample ? sample.lat : bus.lat;
      const renderLon = sample ? sample.lon : bus.lon;
      const renderBearing = sample?.bearingDeg ?? bus.bearing;
      const effectiveBus = renderBearing !== bus.bearing ? { ...bus, bearing: renderBearing } : bus;

      const selected = bus.vehicleId === selectedLiveBusId;
      if (
        !selected &&
        !visibleBounds.contains([renderLat, renderLon]) &&
        !visibleBounds.contains([bus.lat, bus.lon])
      )
        continue;
      activeIds.add(bus.vehicleId);
      const { html, tooltip, templateKey, labelRows } = buildBusMarker(
        effectiveBus,
        {
          kursowka: busLabelKursowka,
          vehicleNumber: busLabelVehicleNumber,
          speed: busLabelSpeed,
          showDirection: busLabelDirection,
          destination: tripDestinations.get(bus.vehicleId) ?? null,
          favorite: favoriteBusIds?.has(bus.vehicleId) ?? false,
        },
        selected,
      );
      // Etykieta ma 1 rząd (linia|…|opóźnienie), 2 (z prędkością albo
      // kierunkiem) albo 3 (z oboma) — ikona musi mieć tyle wysokości, ile
      // zajmuje pigułka, inaczej obetnie/rozjedzie środek.
      const busIconHeight = labelRows >= 3 ? 58 : labelRows === 2 ? 40 : 28;

      const prev = existing.get(bus.vehicleId);
      if (prev) {
        if (
          Math.abs(prev.lastLat - renderLat) > 1e-7 ||
          Math.abs(prev.lastLon - renderLon) > 1e-7
        ) {
          prev.marker.setLatLng([renderLat, renderLon]);
          prev.lastLat = renderLat;
          prev.lastLon = renderLon;
        }
        if (prev.templateKey !== templateKey) {
          prev.marker.setIcon(
            L.divIcon({
              className: "pin-wrap pin-wrap--passive",
              html,
              iconSize: [160, busIconHeight],
              iconAnchor: [80, busIconHeight / 2],
            }),
          );
          prev.arrowElement =
            prev.marker.getElement()?.querySelector<HTMLElement>(".live-bus-arrow") ?? null;
          prev.templateKey = templateKey;
          prev.lastBearing = renderBearing;
        } else if (
          renderBearing !== null &&
          (prev.lastBearing === null || Math.abs(prev.lastBearing - renderBearing) > 0.15)
        ) {
          if (prev.arrowElement) {
            prev.arrowElement.style.transform = `rotate(${renderBearing.toFixed(1)}deg)`;
            prev.lastBearing = renderBearing;
          }
        }
        if (prev.selected !== selected) {
          prev.marker.setZIndexOffset(selected ? 2500 : 900);
          prev.selected = selected;
        }
        if (prev.tooltip !== tooltip) {
          prev.tooltip = tooltip;
          if (busTooltipRef.current?.id === bus.vehicleId)
            busTooltipRef.current.tooltip.setContent(tooltip);
        }
      } else {
        const icon = L.divIcon({
          className: "pin-wrap pin-wrap--passive",
          html,
          iconSize: [160, busIconHeight],
          iconAnchor: [80, busIconHeight / 2],
        });
        const marker = L.marker([renderLat, renderLon], {
          icon,
          pane: "vehicles",
          zIndexOffset: selected ? 2500 : 900,
          riseOnHover: false,
        });
        marker.addTo(group);
        existing.set(bus.vehicleId, {
          marker,
          arrowElement: marker.getElement()?.querySelector<HTMLElement>(".live-bus-arrow") ?? null,
          templateKey,
          tooltip,
          selected,
          lastLat: renderLat,
          lastLon: renderLon,
          lastBearing: renderBearing,
        });
      }
    }

    for (const [id, entry] of existing) {
      const vehicle = liveBusByIdRef.current.get(id);
      if (vehicle) entry.marker.setOpacity(Date.now() - vehicle.timestamp >= 60_000 ? 0.5 : 1);
      if (!activeIds.has(id)) {
        if (busTooltipRef.current?.id === id) {
          map.closeTooltip(busTooltipRef.current.tooltip);
          busTooltipRef.current = null;
        }
        group.removeLayer(entry.marker);
        existing.delete(id);
      }
    }
    if (interpolator.hasActiveAnimations(nowMs)) {
      startBusAnimLoopRef.current?.();
    }
  }, [
    liveBuses,
    showLiveBuses,
    selectedLiveBusId,
    busLabelKursowka,
    busLabelVehicleNumber,
    busLabelSpeed,
    busLabelDirection,
    favoriteBusIds,
    tripDestinations,
    indexedLiveRoutes,
    vehicleViewportVersion,
  ]);

  /* Klik w autobus: delegacja na pane'cie pojazdów.
     Ikona ma `pointer-events: none` na opakowaniu (żeby przezroczysty prostokąt
     160×32 nie zasłaniał mapy), więc polegamy na bąbelkowaniu z widocznej
     pigułki do kontenera panu — a nie na wewnętrznym dispatchcie Leafleta. */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const pane = map.getPane("vehicles");
    if (!pane) return;
    const onPaneClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const holder = target?.closest?.("[data-vehicle-id]") as HTMLElement | null;
      if (!holder) return;
      const id = holder.dataset.vehicleId;
      const bus = id ? liveBusByIdRef.current.get(id) : null;
      if (!bus) return;
      L.DomEvent.stopPropagation(event);
      event.preventDefault();
      liveBusClickRef.current?.(bus);
    };
    // Jeden dymek dla całej floty, zamiast osobnych listenerów i obiektów na każdym markerze.
    const tooltip = L.tooltip({
      direction: "top",
      offset: [0, -12],
      className: "waypoint-tooltip live-bus-tooltip",
      pane: "vehicleTooltips",
    });
    let hoveredId: string | null = null;
    const onHover = (event: MouseEvent) => {
      const holder = (event.target as HTMLElement | null)?.closest?.(
        "[data-vehicle-id]",
      ) as HTMLElement | null;
      const id = holder?.dataset.vehicleId;
      if (!id || (id === hoveredId && busTooltipRef.current?.id === id)) return;
      const entry = liveBusMarkersRef.current.get(id);
      if (!entry) return;
      hoveredId = id;
      busTooltipRef.current = { id, tooltip };
      tooltip.setLatLng(entry.marker.getLatLng()).setContent(entry.tooltip).addTo(map);
    };
    const onOut = (event: MouseEvent) => {
      const next = (event.relatedTarget as HTMLElement | null)?.closest?.(
        "[data-vehicle-id]",
      ) as HTMLElement | null;
      if (next?.dataset.vehicleId === hoveredId) return;
      hoveredId = null;
      busTooltipRef.current = null;
      map.closeTooltip(tooltip);
    };
    pane.addEventListener("click", onPaneClick);
    pane.addEventListener("mouseover", onHover);
    pane.addEventListener("mouseout", onOut);
    return () => {
      pane.removeEventListener("click", onPaneClick);
      pane.removeEventListener("mouseover", onHover);
      pane.removeEventListener("mouseout", onOut);
      map.closeTooltip(tooltip);
      busTooltipRef.current = null;
    };
  }, []);

  /* Draggable waypoint pins */
  useEffect(() => {
    const group = markerGroupRef.current;
    if (!group) return;
    group.clearLayers();
    const assigned = waypoints.filter(isWaypointSet);
    if (draftMode && assigned.length >= 2) {
      L.polyline(
        assigned.map((point) => [point.lat, point.lon] as [number, number]),
        { color: "#5f866e", weight: 2, dashArray: "5 7", interactive: false },
      ).addTo(group);
    }

    const stops = routeStops(waypoints);
    const stopIndexes = new Map(stops.map((point, index) => [point.id, index]));
    waypoints.forEach((waypoint) => {
      if (!isWaypointSet(waypoint)) return;
      const geometryOnly = waypoint.isStop === false;
      const stopIndex = stopIndexes.get(waypoint.id);
      const isStart = !geometryOnly && stopIndex === 0;
      const isEnd = !geometryOnly && stopIndex === stops.length - 1;
      const label = geometryOnly ? "+" : isStart ? "A" : isEnd ? "B" : String(stopIndex);
      const modifier = isStart ? "start" : isEnd ? "end" : "via";
      const icon = L.divIcon({
        className: "pin-wrap",
        html: `<div class="pin pin--${modifier}" aria-label="${escapeHtml(waypoint.short)}">${label}</div>`,
        iconSize: isStart || isEnd ? [32, 32] : [26, 26],
        iconAnchor: isStart || isEnd ? [16, 16] : [13, 13],
      });
      const marker = L.marker([waypoint.lat, waypoint.lon], {
        icon,
        draggable: true,
        autoPan: true,
        riseOnHover: true,
        zIndexOffset: geometryOnly ? 300 : isStart || isEnd ? 600 : 400,
        title: geometryOnly ? "Punkt geometrii — nie jest przystankiem" : waypoint.label,
      });
      marker.bindTooltip(
        geometryOnly ? "Punkt geometrii<br>Nie jest przystankiem" : escapeHtml(waypoint.short),
        {
          permanent: !geometryOnly && (isStart || isEnd || stops.length <= 6),
          direction: "bottom",
          offset: [0, isStart || isEnd ? 18 : 14],
          className: "waypoint-tooltip",
        },
      );
      marker.on("dragend", () => {
        const position = marker.getLatLng();
        dragRef.current(waypoint.id, position.lat, position.lng);
      });
      marker.addTo(group);
    });
  }, [waypoints, draftMode]);

  // Start picking at a zoom where both Leaflet and the stylesheet expose platforms.
  useEffect(() => {
    const map = mapRef.current;
    if (pickingRouteStops && map && !stopsVisibleAtZoom(map.getZoom()))
      map.setZoom(15, { animate: false });
  }, [pickingRouteStops]);

  /* Bus stops layer — rysujemy tylko przystanki wokół widoku. */
  useEffect(() => {
    const group = stopGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;

    // Nazwy przystanków to najdroższa część warstwy: każdy otwarty tooltip to
    // osobny element DOM pozycjonowany przy każdym ruchu mapy. Dlatego trzymamy
    // ograniczoną listę etykiet (najbliżej środka widoku) i aktualizujemy tylko
    // te, które faktycznie zmieniły stan.
    const MAX_STOP_LABELS = 80;
    const labelled = new Set<string>();
    const tabbable = new Set<string>();

    group.clearLayers();
    stopMarkersRef.current.clear();
    stopStateRef.current.clear();
    if (!busStops.length) return;

    const byId = new Map<string, BusStop>(busStops.map((stop) => [stop.id, stop] as const));

    const refreshLabels = () => {
      const showNames = map.getZoom() >= 16;
      const area = map.getBounds().pad(0.05);
      const center = map.getCenter();

      // Tylko widoczne przystanki są w porządku tabulacji (atrybut zapisujemy
      // wyłącznie przy zmianie stanu — 500 zapisów na ruch mapy to za dużo).
      stopMarkersRef.current.forEach((marker, id) => {
        const inView = area.contains(marker.getLatLng());
        if (tabbable.has(id) === inView) return;
        marker.getElement()?.setAttribute("tabindex", inView ? "0" : "-1");
        if (inView) tabbable.add(id);
        else tabbable.delete(id);
      });

      if (!showNames) {
        if (labelled.size) {
          labelled.forEach((id) => closeStopLabel(stopMarkersRef.current.get(id)));
          labelled.clear();
        }
        return;
      }

      const candidates: Array<{ id: string; marker: L.Marker; distance: number }> = [];
      stopMarkersRef.current.forEach((marker, id) => {
        const latLng = marker.getLatLng();
        if (!area.contains(latLng)) return;
        candidates.push({
          id,
          marker,
          distance: latLng.distanceTo(center),
        });
      });

      if (candidates.length > MAX_STOP_LABELS) {
        candidates.sort((a, b) => a.distance - b.distance);
        candidates.length = MAX_STOP_LABELS;
      }

      const wanted = new Set(candidates.map((item) => item.id));
      labelled.forEach((id) => {
        if (wanted.has(id)) return;
        closeStopLabel(stopMarkersRef.current.get(id));
        labelled.delete(id);
      });
      for (const item of candidates) {
        if (labelled.has(item.id)) continue;
        openStopLabel(item.marker);
        labelled.add(item.id);
      }
    };

    let cancelled = false;
    stopBearingsRef.current = new Map();
    for (const stop of busStops) {
      const explicit = getStopBearing(stop, new Map());
      if (explicit !== null) stopBearingsRef.current.set(stop.id, explicit);
    }
    // Geometria kierunku to tylko orientacyjny wektor do następnego przystanku GTFS.
    // Gdy linie odjeżdżają w różne strony lub nie można bezpiecznie dopasować ID,
    // nie pokazujemy strzałki zamiast zgadywać.
    void ensureGtfsSeeded()
      .then(({ base }) => {
        if (cancelled) return;
        const index = cachedStopDirectionIndex(base);
        if (cancelled) return;
        for (const stop of busStops) {
          const angle = getStopBearing(stop, index, base.stopsById);
          if (angle === null) continue;
          stopBearingsRef.current.set(stop.id, angle);
          const marker = stopMarkersRef.current.get(stop.id);
          if (marker)
            marker.setIcon(
              createStopDivIcon(stop.id, stopStateRef.current.get(stop.id) ?? "", angle),
            );
        }
      })
      .catch(() => {
        /* brak GTFS — nazwa i identyfikator nadal działają */
      });
    let labelFrame = 0;
    let addFrame = 0;
    const queue: BusStop[] = [];

    // moveend + zoomend potrafią przyjść w jednej klatce — etykiety liczymy raz.
    const scheduleLabels = () => {
      if (labelFrame) return;
      labelFrame = requestAnimationFrame(() => {
        labelFrame = 0;
        refreshLabels();
      });
    };

    /**
     * Etykiety przystanków otwieramy/zamykamy przy każdym `moveend`. Leaflet przy
     * `openTooltip()` na już otwartym tooltipie ponownie mierzy i wstawia DOM —
     * dla 80 etykiet to kilkadziesiąt wymuszonych przeliczeń layoutu na ruch mapy.
     * Flaga na markerze pozwala pominąć powtórne wywołania.
     */
    const labelState = new WeakMap<L.Marker, boolean>();
    const openStopLabel = (marker: L.Marker | undefined) => {
      if (!marker || labelState.get(marker)) return;
      marker.openTooltip();
      labelState.set(marker, true);
    };
    const closeStopLabel = (marker: L.Marker | undefined) => {
      if (!marker || !labelState.get(marker)) return;
      marker.closeTooltip();
      labelState.set(marker, false);
    };

    const createStopMarker = (stop: BusStop) => {
      const visual = stopVisualRef.current;
      const state = computeStopVisualState(
        stop,
        visual.selectedStopId,
        visual.nearRouteIds,
        visual.usedStopKeys,
      );
      const marker = L.marker([stop.lat, stop.lon], {
        icon: createStopDivIcon(stop.id, state, stopBearingsRef.current.get(stop.id) ?? null),
        pane: "stops",
        title: `Przystanek ${stopMapLabel(stop)}`,
        keyboard: true,
        riseOnHover: true,
        zIndexOffset: state.includes("on") ? 900 : state.includes("used") ? 400 : 0,
      });
      marker.bindTooltip(escapeHtml(stopMapLabel(stop)), {
        direction: "right",
        offset: [14, 0],
        className: "stop-name-label",
        opacity: 1,
      });
      marker.on("click", (event: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(event.originalEvent);
        stopClickRef.current?.(stop);
      });
      marker.on("keydown", (event: L.LeafletKeyboardEvent) => {
        const key = event.originalEvent;
        if ((key.key === "Enter" || key.key === " ") && !key.repeat) {
          L.DomEvent.stop(key);
          stopClickRef.current?.(stop);
        }
      });
      marker.on("contextmenu", (event: L.LeafletMouseEvent) => {
        dispatchContextMenu(event, stop.lat, stop.lon, stop);
      });
      marker.addTo(group);
      marker.getElement()?.setAttribute("aria-label", `Przystanek ${stopMapLabel(stop)}`);
      stopMarkersRef.current.set(stop.id, marker);
      stopStateRef.current.set(stop.id, state);
    };

    const addChunk = () => {
      addFrame = 0;
      if (cancelled || !stopsVisibleAtZoom(map.getZoom())) return;
      const slice = queue.splice(0, STOP_ADD_PER_FRAME);
      for (const stop of slice) {
        if (stopMarkersRef.current.has(stop.id)) continue;
        createStopMarker(stop);
      }
      if (queue.length) addFrame = requestAnimationFrame(addChunk);
      else scheduleLabels();
    };

    const syncStops = () => {
      if (cancelled) return;
      const showBounds = map.getBounds().pad(STOP_SHOW_PAD);
      const keepBounds = map.getBounds().pad(STOP_KEEP_PAD);
      const selectedId = stopVisualRef.current.selectedStopId;

      // Usuń markery, które wypadły daleko poza widok.
      for (const [id, marker] of [...stopMarkersRef.current]) {
        if (id === selectedId) continue;
        if (keepBounds.contains(marker.getLatLng())) continue;
        group.removeLayer(marker);
        labelState.delete(marker);
        stopMarkersRef.current.delete(id);
        stopStateRef.current.delete(id);
        labelled.delete(id);
        tabbable.delete(id);
      }

      // Dołóż brakujące przystanki z widoku (z zapasem na przesunięcie mapy).
      queue.length = 0;
      for (const stop of byId.values()) {
        if (stopMarkersRef.current.has(stop.id)) continue;
        if (!showBounds.contains(L.latLng(stop.lat, stop.lon))) continue;
        queue.push(stop);
      }
      if (queue.length && !addFrame) addFrame = requestAnimationFrame(addChunk);
      scheduleLabels();
    };

    // Pełne ikony dopiero od 14.5. Poniżej nie tworzymy też niewidocznych
    // markerów, tooltipów ani punktów przechwytujących dotyk i klawiaturę.
    const renderStops = () => {
      if (!stopsVisibleAtZoom(map.getZoom())) {
        if (addFrame) cancelAnimationFrame(addFrame);
        addFrame = 0;
        queue.length = 0;
        group.clearLayers();
        stopMarkersRef.current.clear();
        stopStateRef.current.clear();
        labelled.clear();
        tabbable.clear();
        return;
      }
      syncStops();
    };

    let syncFrame = 0;
    const scheduleSync = () => {
      if (syncFrame) return;
      syncFrame = requestAnimationFrame(() => {
        syncFrame = 0;
        renderStops();
      });
    };

    map.on("moveend zoomend", scheduleSync);
    renderStops();

    return () => {
      cancelled = true;
      if (labelFrame) cancelAnimationFrame(labelFrame);
      if (addFrame) cancelAnimationFrame(addFrame);
      if (syncFrame) cancelAnimationFrame(syncFrame);
      map.off("moveend zoomend", scheduleSync);
    };
  }, [busStops]);

  useEffect(() => {
    if (!busStops.length) return;
    for (const stop of busStops) {
      const marker = stopMarkersRef.current.get(stop.id);
      if (!marker) continue;
      const state = computeStopVisualState(stop, selectedStopId, nearRouteIds, usedStopKeys);
      if (stopStateRef.current.get(stop.id) === state) continue;
      stopStateRef.current.set(stop.id, state);
      marker.setIcon(
        createStopDivIcon(stop.id, state, stopBearingsRef.current.get(stop.id) ?? null),
      );
      marker.setZIndexOffset(state.includes("on") ? 900 : state.includes("used") ? 400 : 0);
    }
  }, [selectedStopId, nearRouteIds, usedStopKeys, busStops]);

  /* Navigation vehicle marker */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!navCoord) {
      if (navMarkerRef.current) {
        map.removeLayer(navMarkerRef.current);
        navMarkerRef.current = null;
      }
      return;
    }
    if (!navMarkerRef.current) {
      const icon = L.divIcon({
        className: "pin-wrap",
        html: `<div class="nav-vehicle">${vehicleSvg}</div>`,
        iconSize: [38, 38],
        iconAnchor: [19, 19],
      });

      navMarkerRef.current = L.marker(navCoord, {
        icon,
        zIndexOffset: 1200,
        interactive: false,
      }).addTo(map);
    } else {
      navMarkerRef.current.setLatLng(navCoord);
    }
    const arrow = navMarkerRef.current.getElement()?.querySelector("svg");
    if (arrow) arrow.style.transform = `rotate(${navBearing ?? 0}deg)`;
    if (followNav) {
      map.panInside(navCoord, {
        paddingTopLeft: [90, 120],
        paddingBottomRight: [90, 170],
        animate: true,
        duration: 0.45,
      });
    }
  }, [navCoord, followNav, navBearing]);

  /* Kropka lokalizacji użytkownika + okrąg dokładności */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!userLocation) {
      userMarkerRef.current?.remove();
      userCircleRef.current?.remove();
      userMarkerRef.current = null;
      userCircleRef.current = null;
      return;
    }
    const latlng: [number, number] = [userLocation.lat, userLocation.lon];
    const radius = Math.max(userLocation.accuracy, 1);
    if (!userCircleRef.current) {
      userCircleRef.current = L.circle(latlng, {
        radius,
        pane: "user",
        interactive: false,
        color: "#1a73e8",
        weight: 1,
        opacity: 0.45,
        fillColor: "#1a73e8",
        fillOpacity: 0.12,
      }).addTo(map);
    } else {
      userCircleRef.current.setLatLng(latlng).setRadius(radius);
    }
    if (!userMarkerRef.current) {
      userMarkerRef.current = L.marker(latlng, {
        pane: "user",
        interactive: false,
        keyboard: false,
        zIndexOffset: 1000,
        icon: L.divIcon({
          className: "user-location-wrap",
          html:
            '<div class="user-location" data-testid="user-location-marker"><span class="user-location-pulse"></span><span class="user-location-heading">' +
            '<svg width="46" height="46" viewBox="0 0 46 46" aria-hidden="true"><path d="M23 1 31 15H15L23 1Z" fill="currentColor"/></svg></span><span class="user-location-dot"></span></div>',
          iconSize: [46, 46],
          iconAnchor: [23, 23],
        }),
      }).addTo(map);
    } else {
      userMarkerRef.current.setLatLng(latlng);
    }
    const element = userMarkerRef.current
      .getElement()
      ?.querySelector<HTMLElement>(".user-location");
    if (element) {
      const heading = userLocation.heading;
      element.classList.toggle("user-location--heading", heading !== null);
      element.style.setProperty("--user-heading", `${heading ?? 0}deg`);
    }
  }, [userLocation]);

  /* Podążanie za użytkownikiem w trakcie ruchu */
  useEffect(() => {
    const map = mapRef.current;
    // The nonce effect below handles an explicit/initial flyTo; starting a
    // simultaneous pan would cancel it and can falsely look like user input.
    if (
      !map ||
      !followUser ||
      !userLocation ||
      flyingRef.current ||
      centerUserNonce !== lastCenterNonceRef.current
    )
      return;
    map.panTo([userLocation.lat, userLocation.lon], { animate: true, duration: 0.5 });
  }, [userLocation, followUser, centerUserNonce]);

  /* Wycentrowanie na użytkowniku (przycisk / pierwszy odczyt) */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userLocation || centerUserNonce === lastCenterNonceRef.current) return;
    lastCenterNonceRef.current = centerUserNonce;
    const flight = ++gpsFlightRef.current;
    flyingRef.current = true;
    const done = () => {
      if (gpsFlightRef.current === flight) flyingRef.current = false;
    };
    // Leaflet emits zoomstart synchronously in flyTo. An earlier pan may emit
    // moveend during that call, so attach this flight's completion afterwards.
    gpsZoomRef.current = true;
    try {
      map.flyTo([userLocation.lat, userLocation.lon], Math.max(map.getZoom(), 15), {
        duration: 0.8,
      });
    } finally {
      gpsZoomRef.current = false;
    }
    map.once("moveend", done);
    // Zabezpieczenie, gdyby ruch się nie odbył (mapa już wycentrowana).
    window.setTimeout(done, 1500);
  }, [centerUserNonce, userLocation]);

  useEffect(() => {
    if (!focus || !mapRef.current) return;
    userPanRef.current?.();
    mapRef.current.flyTo([focus.lat, focus.lon], focus.zoom ?? 14, { duration: 0.9 });
  }, [focus]);

  /* Interaktywny edytor przebiegu trasy linii (moduł Planisty). */
  useEffect(() => {
    const map = mapRef.current;
    const baseGroup = lineEditorGroupRef.current;
    const handlesGroup = lineEditorHandlesGroupRef.current;
    if (!map || !baseGroup || !handlesGroup) return;

    baseGroup.clearLayers();
    handlesGroup.clearLayers();

    if (!lineRouteEditor) {
      lastLineEditorFitKeyRef.current = "";
      return;
    }

    const {
      fitKey,
      fitNonce: editorFitNonce,
      color,
      path,
      originalPath,
      showOriginal,
      stops,
      showStops,
      mode,
      segmentStartIndex,
      segmentEndIndex,
      segmentDraftPoints,
      segmentPreviewPath,
      selectedVertexIndices,
      protectedVertexIndices = [],
    } = lineRouteEditor;

    const selectedSet = new Set(selectedVertexIndices);
    const protectedSet = new Set(protectedVertexIndices);
    const lineColor = color || "#0d4f3b";

    // 1. Oryginał GTFS w tle (ciągła półprzezroczysta linia — bez dashArray).
    if (showOriginal && originalPath.length >= 2) {
      L.polyline(originalPath, {
        color: "#64748b",
        weight: 5,
        opacity: 0.36,
        lineCap: "round",
        lineJoin: "round",
        pane: "lineEditor",
        interactive: false,
      }).addTo(baseGroup);
    }

    // 2. Edytowana trasa: biały kontur + właściwa linia + szeroka strefa kliknięcia.
    let casingLine: L.Polyline | null = null;
    let mainLine: L.Polyline | null = null;
    let hitLine: L.Polyline | null = null;
    const liveCoords: [number, number][] = path.map(([lat, lon]) => [lat, lon]);

    if (liveCoords.length >= 2) {
      casingLine = L.polyline(liveCoords, {
        color: "#ffffff",
        weight: 10,
        opacity: 0.92,
        lineCap: "round",
        lineJoin: "round",
        pane: "lineEditor",
        interactive: false,
      }).addTo(baseGroup);

      mainLine = L.polyline(liveCoords, {
        color: lineColor,
        weight: 5.5,
        opacity: 0.96,
        lineCap: "round",
        lineJoin: "round",
        pane: "lineEditor",
        interactive: false,
      }).addTo(baseGroup);

      if (mode === "vertices" || mode === "segment") {
        hitLine = L.polyline(liveCoords, {
          color: lineColor,
          weight: 20,
          opacity: 0.001,
          pane: "lineEditor",
          interactive: true,
        }).addTo(baseGroup);

        hitLine.on("click", (event: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(event);
          if (mode === "vertices") {
            lineEditorInsertRef.current?.(event.latlng.lat, event.latlng.lng);
          } else if (mode === "segment") {
            const nearest = nearestVertexOnPath(liveCoords, [event.latlng.lat, event.latlng.lng]);
            if (nearest.index >= 0) {
              lineEditorSegmentPickRef.current?.(nearest.index);
            }
          }
        });
      }

      // Statyczne strzałki kierunku trasy (ta sama logika co w nawigacji).
      for (const arrow of routeArrowPoints(liveCoords)) {
        const size = routeArrowIconSize(arrow);
        L.marker([arrow.lat, arrow.lon], {
          icon: L.divIcon({
            className: "route-arrow-wrap",
            html: routeArrowIconHtml(arrow),
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
          }),
          pane: "lineEditor",
          interactive: false,
          keyboard: false,
        }).addTo(baseGroup);
      }
    }

    // 3. Podgląd zastępowanego fragmentu A -> B (tryb "segment").
    if (mode === "segment") {
      if (
        segmentStartIndex !== null &&
        segmentEndIndex !== null &&
        segmentStartIndex >= 0 &&
        segmentEndIndex >= 0 &&
        segmentStartIndex < liveCoords.length &&
        segmentEndIndex < liveCoords.length &&
        segmentStartIndex !== segmentEndIndex
      ) {
        const lo = Math.min(segmentStartIndex, segmentEndIndex);
        const hi = Math.max(segmentStartIndex, segmentEndIndex);
        const replacedSlice = liveCoords.slice(lo, hi + 1);
        if (replacedSlice.length >= 2) {
          L.polyline(replacedSlice, {
            color: "#f59e0b",
            weight: 9,
            opacity: 0.52,
            lineCap: "round",
            lineJoin: "round",
            pane: "lineEditor",
            interactive: false,
          }).addTo(baseGroup);
        }
      }

      if (segmentPreviewPath.length >= 2) {
        L.polyline(segmentPreviewPath, {
          color: "#ffffff",
          weight: 9,
          opacity: 0.9,
          lineCap: "round",
          lineJoin: "round",
          pane: "lineEditor",
          interactive: false,
        }).addTo(baseGroup);
        L.polyline(segmentPreviewPath, {
          color: "#10b981",
          weight: 5,
          opacity: 0.98,
          lineCap: "round",
          lineJoin: "round",
          pane: "lineEditor",
          interactive: false,
        }).addTo(baseGroup);
      }

      segmentDraftPoints.forEach(([lat, lon], idx) => {
        L.marker([lat, lon], {
          pane: "lineEditorHandles",
          interactive: false,
          icon: L.divIcon({
            className: "line-editor-pin-wrap",
            html: `<span style="display:grid;place-items:center;width:20px;height:20px;border-radius:9999px;background:#10b981;color:#fff;font-size:calc(10px * var(--text-scale));font-weight:800;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.35);">${idx + 1}</span>`,
            iconSize: [20, 20],
            iconAnchor: [10, 10],
          }),
        }).addTo(baseGroup);
      });

      const badgePin = (idx: number | null, label: string, bg: string) => {
        if (idx === null || idx < 0 || idx >= liveCoords.length) return;
        const [lat, lon] = liveCoords[idx];
        L.marker([lat, lon], {
          pane: "lineEditorHandles",
          interactive: false,
          icon: L.divIcon({
            className: "line-editor-pin-wrap",
            html: `<span style="display:grid;place-items:center;width:24px;height:24px;border-radius:9999px;background:${bg};color:#fff;font-size:calc(11px * var(--text-scale));font-weight:900;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.4);">${label}</span>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          }),
        }).addTo(baseGroup);
      };
      badgePin(segmentStartIndex, "A", "#0891b2");
      badgePin(segmentEndIndex, "B", "#e11d48");
    }

    // 4. Przystanki wariantu jako punkt odniesienia.
    if (showStops && stops.length > 0) {
      stops.forEach((stop, index) => {
        const isFirst = index === 0;
        const isLast = index === stops.length - 1;
        L.circleMarker([stop.lat, stop.lon], {
          pane: "courseStops",
          radius: isFirst || isLast ? 7 : 4.5,
          weight: 2,
          color: "#ffffff",
          fillColor: isFirst ? "#0891b2" : isLast ? "#e11d48" : lineColor,
          fillOpacity: 0.95,
          interactive: true,
          bubblingMouseEvents: true,
        })
          .bindTooltip(`<b>#${index + 1}</b> · ${escapeHtml(stop.name)}`, {
            direction: "top",
            offset: [0, -8],
            className: "waypoint-tooltip",
          })
          .addTo(baseGroup);
      });
    }

    // 5. Uchwyty wierzchołków. W trybie edycji nie zagęszczamy ich sztucznie:
    // każdy punkt widoczny na mapie musi mieć własny, chwytalny znacznik.
    // Duża przezroczysta strefa ikonki jest celowo większa od samej kropki —
    // dzięki temu linia nie przechwytuje próby złapania wierzchołka.
    const syncHandles = () => {
      handlesGroup.clearLayers();
      if (liveCoords.length === 0) return;

      const bounds = map.getBounds().pad(0.25);
      const hitSize = 32;
      const handleIndices = visibleRouteVertexIndices(
        liveCoords,
        (point) => bounds.contains(point),
        selectedSet,
      );

      for (const i of handleIndices) {
        const isStart = i === 0;
        const isEnd = i === liveCoords.length - 1;
        const isSelected = selectedSet.has(i);
        const isProtected = protectedSet.has(i);
        const [lat, lon] = liveCoords[i];

        const size = isSelected
          ? 18
          : isProtected
            ? 16
            : isStart || isEnd
              ? 17
              : mode === "delete" || mode === "box-delete"
                ? 15
                : 14;
        const fill = isSelected
          ? "#dc2626"
          : isProtected
            ? "#7c3aed"
            : mode === "delete"
              ? "#ef4444"
              : isStart
                ? "#0891b2"
                : isEnd
                  ? "#e11d48"
                  : "#ffffff";
        const border = isSelected
          ? "#fef08a"
          : isProtected || mode === "delete"
            ? "#ffffff"
            : isStart || isEnd
              ? "#ffffff"
              : lineColor;
        const ring = isSelected
          ? "0 0 0 2px #dc2626, 0 2px 6px rgba(0,0,0,0.45)"
          : "0 1px 4px rgba(0,0,0,0.42)";
        const cursor = isProtected
          ? "not-allowed"
          : mode === "vertices"
            ? "grab"
            : mode === "delete" || mode === "box-delete" || mode === "segment"
              ? "pointer"
              : "default";

        const marker = L.marker([lat, lon], {
          pane: "lineEditorHandles",
          draggable: mode === "vertices" && !isProtected,
          bubblingMouseEvents: false,
          riseOnHover: true,
          zIndexOffset: isSelected ? 1000 : isStart || isEnd ? 500 : 100,
          icon: L.divIcon({
            className: "line-editor-vertex-wrap",
            html: `<span style="display:block;box-sizing:border-box;width:${size}px;height:${size}px;border-radius:9999px;background:${fill};border:2.5px solid ${border};box-shadow:${ring};"></span>`,
            iconSize: [hitSize, hitSize],
            iconAnchor: [hitSize / 2, hitSize / 2],
          }),
        });

        const vertexIndex = i;
        if (isProtected) {
          marker.bindTooltip("Przystanek lub punkt pośredni — chroniony", {
            direction: "top",
            className: "waypoint-tooltip",
          });
        }
        if (mode === "vertices") {
          marker.on("drag", () => {
            const pos = marker.getLatLng();
            liveCoords[vertexIndex] = [pos.lat, pos.lng];
            casingLine?.setLatLngs(liveCoords);
            mainLine?.setLatLngs(liveCoords);
            hitLine?.setLatLngs(liveCoords);
          });
          marker.on("dragend", () => {
            const pos = marker.getLatLng();
            lineEditorMoveRef.current?.(vertexIndex, pos.lat, pos.lng);
          });
          marker.on("contextmenu", (event: L.LeafletMouseEvent) => {
            L.DomEvent.stop(event);
            lineEditorRemoveRef.current?.(vertexIndex);
          });
          marker.on("click", (event: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(event);
            const orig = event.originalEvent as MouseEvent | undefined;
            if (orig?.shiftKey) {
              lineEditorRemoveRef.current?.(vertexIndex);
            }
          });
        } else if (mode === "delete") {
          marker.on("click", (event: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(event);
            lineEditorRemoveRef.current?.(vertexIndex);
          });
        } else if (mode === "box-delete") {
          marker.on("click", (event: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(event);
            lineEditorToggleSelectRef.current?.(vertexIndex);
          });
        } else if (mode === "segment") {
          marker.on("click", (event: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(event);
            lineEditorSegmentPickRef.current?.(vertexIndex);
          });
        }

        marker.addTo(handlesGroup);
        const element = marker.getElement();
        if (element) {
          element.dataset.vertexIndex = String(i);
          element.dataset.testid = "line-editor-vertex";
          element.setAttribute("aria-label", `Punkt trasy ${i + 1}`);
          element.style.cursor = cursor;
        }
      }
    };

    syncHandles();
    map.on("moveend zoomend", syncHandles);

    if (
      fitKey !== lastLineEditorFitKeyRef.current ||
      editorFitNonce !== lastLineEditorFitNonceRef.current
    ) {
      lastLineEditorFitKeyRef.current = fitKey;
      lastLineEditorFitNonceRef.current = editorFitNonce;
      fitLineEditorMap();
    }

    return () => {
      map.off("moveend zoomend", syncHandles);
    };
  }, [lineRouteEditor]);

  /* Zaznaczanie wielu punktów trasy prostokątem (ramką) do zbiorczego usunięcia. */
  const boxSelectMode =
    lineRouteEditor?.mode === "box-delete" || lineRouteEditor?.mode === "delete";
  const boxSelectPrimary = lineRouteEditor?.mode === "box-delete";

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || !container) return;

    if (boxSelectPrimary) {
      map.dragging.disable();
    } else {
      map.dragging.enable();
    }

    if (!boxSelectMode) {
      setSelectionBox(null);
      return () => {
        map.dragging.enable();
      };
    }

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let additive = false;
    let pointerId: number | null = null;
    let temporarilyDisabledMapDrag = false;

    const toLocal = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
        y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
      };
    };

    const indicesForRect = (x1: number, y1: number, x2: number, y2: number) => {
      const editor = lineEditorRef.current;
      if (!editor || editor.path.length === 0) return [];
      const left = Math.min(x1, x2);
      const right = Math.max(x1, x2);
      const top = Math.min(y1, y2);
      const bottom = Math.max(y1, y2);
      const nw = map.containerPointToLatLng(L.point(left, top));
      const se = map.containerPointToLatLng(L.point(right, bottom));
      const indices = findVerticesInBounds(editor.path, {
        south: se.lat,
        west: nw.lng,
        north: nw.lat,
        east: se.lng,
      });
      if (!editor.protectedVertexIndices) return indices;
      const protectedSet = new Set(editor.protectedVertexIndices);
      return indices.filter(
        (index) => index > 0 && index < editor.path.length - 1 && !protectedSet.has(index),
      );
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      // Nie zaczynaj ramki po kliknięciu w przycisk/kontrolkę nad mapą lub w pojedynczy uchwyt punktu.
      if (target?.closest("button, a, input, .line-editor-vertex-wrap")) return;
      const editor = lineEditorRef.current;
      if (!editor) return;
      const startBox = editor.mode === "box-delete" || (editor.mode === "delete" && event.shiftKey);
      if (!startBox) return;

      if (editor.mode === "delete") {
        map.dragging.disable();
        temporarilyDisabledMapDrag = true;
      }

      const pt = toLocal(event);
      dragging = true;
      startX = pt.x;
      startY = pt.y;
      additive = event.shiftKey;
      pointerId = event.pointerId;
      try {
        container.setPointerCapture(event.pointerId);
      } catch {
        /* Optional pointer capture */
      }
      event.preventDefault();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!dragging || event.pointerId !== pointerId) return;
      const pt = toLocal(event);
      const width = Math.abs(pt.x - startX);
      const height = Math.abs(pt.y - startY);
      if (width < 5 && height < 5) {
        setSelectionBox(null);
        return;
      }
      const indices = indicesForRect(startX, startY, pt.x, pt.y);
      setSelectionBox({
        left: Math.min(startX, pt.x),
        top: Math.min(startY, pt.y),
        width,
        height,
        count: indices.length,
      });
    };

    const finishDrag = (event: PointerEvent, commit: boolean) => {
      if (!dragging || event.pointerId !== pointerId) return;
      dragging = false;
      pointerId = null;
      try {
        if (container.hasPointerCapture(event.pointerId)) {
          container.releasePointerCapture(event.pointerId);
        }
      } catch {
        /* Optional pointer capture */
      }
      if (temporarilyDisabledMapDrag) {
        map.dragging.enable();
        temporarilyDisabledMapDrag = false;
      }
      if (commit) {
        const pt = toLocal(event);
        const width = Math.abs(pt.x - startX);
        const height = Math.abs(pt.y - startY);
        if (width >= 5 || height >= 5) {
          const indices = indicesForRect(startX, startY, pt.x, pt.y);
          lineEditorBoxSelectRef.current?.(indices, additive);
        }
      }
      setSelectionBox(null);
    };

    const onPointerUp = (event: PointerEvent) => finishDrag(event, true);
    const onPointerCancel = (event: PointerEvent) => finishDrag(event, false);

    container.addEventListener("pointerdown", onPointerDown, true);
    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerup", onPointerUp);
    container.addEventListener("pointercancel", onPointerCancel);

    return () => {
      container.removeEventListener("pointerdown", onPointerDown, true);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointercancel", onPointerCancel);
      setSelectionBox(null);
      map.dragging.enable();
    };
  }, [boxSelectMode, boxSelectPrimary]);

  const tileTone = mapStyle === "satellite" ? "satellite" : theme;
  const mapCursor =
    pickMode ||
    lineRouteEditor?.mode === "draw" ||
    lineRouteEditor?.mode === "box-delete" ||
    (lineRouteEditor?.mode === "segment" &&
      lineRouteEditor.segmentStartIndex !== null &&
      lineRouteEditor.segmentEndIndex !== null)
      ? "crosshair"
      : undefined;

  const selectedCount = lineRouteEditor?.selectedVertexIndices.length ?? 0;

  return (
    <div className="relative h-full w-full select-none overflow-hidden">
      <div
        ref={containerRef}
        className="h-full w-full select-none outline-none"
        style={{ cursor: mapCursor }}
        role="application"
        aria-label="Interaktywna mapa trasy"
      />
      {selectionBox && (
        <div
          data-testid="line-editor-selection-box"
          className="pointer-events-none absolute rounded-sm border-2 border-dashed border-red-500 bg-red-500/15"
          style={{
            zIndex: LAYERS.mapSelection,
            left: `${selectionBox.left}px`,
            top: `${selectionBox.top}px`,
            width: `${selectionBox.width}px`,
            height: `${selectionBox.height}px`,
          }}
        >
          <span className="absolute -top-6 right-0 whitespace-nowrap rounded bg-red-600 px-1.5 py-0.5 text-2sm font-extrabold text-white shadow">
            {selectionBox.count} pkt
          </span>
        </div>
      )}
      {lineRouteEditor && selectedCount > 0 && (
        <div
          data-testid="line-editor-selection-bar"
          className="pointer-events-auto absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-red-500/40 bg-surface px-3 py-1.5 text-2sm font-extrabold text-ink shadow-[0_12px_32px_rgba(0,0,0,0.28)]"
          style={{ zIndex: LAYERS.mapSelectionBar }}
        >
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-2.5 w-2.5 rounded-full bg-red-600 ring-2 ring-yellow-200" />
            Zaznaczono {selectedCount} pkt
          </span>
          <button
            type="button"
            data-testid="map-delete-selected-vertices"
            onClick={() => onLineEditorDeleteSelected?.()}
            className="rounded-lg bg-red-600 px-2.5 py-1 text-2sm font-extrabold text-white transition-colors hover:bg-red-700"
          >
            Usuń zaznaczone
          </button>
          <button
            type="button"
            onClick={() => onLineEditorClearSelection?.()}
            className="rounded-lg border border-line bg-raised px-2 py-1 text-2sm font-bold text-ink-soft hover:text-ink"
          >
            Odznacz
          </button>
        </div>
      )}
      {mapStyle === "satellite" && (
        <div className="pointer-events-none absolute inset-0 bg-[#06110c]/20" aria-hidden="true" />
      )}
      <div
        className="pointer-events-none absolute inset-0 shadow-[inset_0_0_90px_rgba(7,35,24,0.1)] dark:shadow-[inset_0_0_48px_rgba(0,0,0,0.12)]"
        aria-hidden="true"
        data-tone={tileTone}
      />
    </div>
  );
});

// `memo` ma sens tylko przy stabilnych propsach z `MapPlanerApp` (handlery
// wyciągnięte do `useCallback`, stałe `EMPTY_*`): przy każdym tyknięciu
// niezwiązanym z mapą (toast, zegar planera, GPS przy innym stanie) porównanie
// propsów pozwala pominąć render 3,4k-liniowego komponentu i jego efekty.
// Tyki floty i tak zmieniają `liveBuses`, więc render wtedy zostaje — ale to
// render potrzebny, nie przypadkowy.
export default memo(MapView);
