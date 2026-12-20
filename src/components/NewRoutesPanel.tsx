import CustomStop from "./CustomStop";
import { SOMETIMES_STOP_LABEL } from "@/lib/types";
import { useLocalRoutes } from "@/lib/hooks/useLocalRoutes";
import { useRouteDrafts } from "@/lib/hooks/useRouteDrafts";
import { validPath } from "@/lib/routeDrag";
import StopTiles from "./StopTiles";
import { useRoadEditor } from "./RouteTools";
import { useNewRouteGeometryEditor } from "./useNewRouteGeometryEditor";
import type { LineEditorMapHandlers } from "./LineRouteEditorPanel";
import type { LineRouteEditorMapState } from "./MapView";
import { newRouteGeometryAnchors } from "@/lib/newRouteGeometryEditor";
import CopyGtfsCourse from "./CopyGtfsCourse";
import { searchGtfsStops } from "@/lib/engine/gtfsStore";
import PrivateLines from "./PrivateLines";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlertTriangle,
  ArrowLeft,
  BoxSelect,
  BusFront,
  Check,
  Copy,
  Download,
  FileDown,
  GripVertical,
  History,
  Link2,
  Loader2,
  MapPin,
  MousePointerClick,
  Pencil,
  Play,
  Plus,
  QrCode as QrCodeIcon,
  Redo2,
  RefreshCw,
  Route as RouteIcon,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
} from "lucide-react";
import { cn } from "@/utils/cn";
import {
  NEW_ROUTES_GROUP,
  MAX_NEW_ROUTE_VIA_POINTS,
  NEW_ROUTE_POINT_EVENT,
  NEW_ROUTE_VIA_POINT_EVENT,
  isNewRoutePoint,
  isNewRouteViaPoint,
  sanitizeNewRouteViaPoints,
  NEW_ROUTES_NOTICE,
  NEW_ROUTE_STATUS_LABEL,
  deleteNewRoute,
  loadNewRoute,
  loadNewRoutes,
  newRouteShareUrl,
  newRoutesApiBase,
  readPlannerKey,
  saveNewRoute,
  saveNewRouteOrder,
  writePlannerKey,
  type NewRoutePoint,
  type NewRoutePreview,
  type NewRouteRecord,
} from "@/lib/newRoutes";
import {
  buildRouteBetweenPoints,
  formatRouteLength,
  nearestRouteLegIndex,
  normalizeRouteDraftGeometry,
  orderRouteViaPoints,
  reverseRouteViaPoints,
  remapRouteViaPoints,
  routeLengthMeters,
  type BuiltRoute,
  type NewRouteViaPoint,
} from "@/lib/newRouteGeometry";
import { encodeQr, qrSvgPath } from "@/lib/qrCode";
import { buildNewRoutePdfData } from "@/lib/newRoutePdf";
import { placeRouteStop, routeStops, routeWithStopOrder } from "@/lib/routePointModel";
import {
  groupSometimesStopBranches,
  totalVariantLengthMeters,
  type VariantBranchPath,
} from "@/lib/sometimesRouteSegments";

const PdfExportDialog = lazy(() => import("./PdfExportDialog"));

export interface NewRoutesPanelProps {
  /** Kod trasy z adresu — nowego `/nowe-trasy/?slug=<kod>` lub starszego `/nowe-trasy/<kod>`. */
  slug?: string | null;
  /** Bazowy adres aplikacji (`/Mapa2`), żeby link do udostępnienia był pełny. */
  basePath: string;
  isPlanner: boolean;
  /** Podgląd trasy na mapie — korzysta z istniejącej nakładki kursówki. */
  onPreviewRoute: (route: NewRoutePreview | null) => void;
  /** Symulacja jazdy po publicznej, nieautoryzowanej trasie. */
  onSimulateRoute?: (route: NewRoutePreview) => void;
  /** Wejście w tryb zaznaczania przystanków na mapie. */
  pickActive: boolean;
  /** Zaznaczanie punktu pośredniego OSRM bez dodawania przystanku. */
  viaPickActive?: boolean;
  /** Existing via being moved; null means that the next map click adds a new one. */
  viaEditIndex?: number | null;
  /** Incremented when map editing is requested, including from the mobile map bar. */
  editMapNonce?: number;
  onEditMap: () => void;
  onPickActiveChange: (active: boolean, name?: string) => void;
  onViaPickActiveChange?: (active: boolean, editIndex?: number | null) => void;
  onToast: (message: string) => void;
  /** True while the parent has the geometry-only map session active. */
  mapEditingActive?: boolean;
  /** Opens the geometry-only map session while keeping the panel available. */
  onGeometryEditMap?: () => void;
  geometryHandlersRef?: MutableRefObject<LineEditorMapHandlers | null>;
  onGeometryEditorStateChange?: (state: LineRouteEditorMapState | null) => void;
}

type LoadState =
  | { state: "loading" }
  | { state: "ready"; routes: NewRouteRecord[]; remoteAvailable: boolean; dbConfigured: boolean }
  | { state: "error" };

interface Draft {
  path?: [number, number][];
  /** Independent trimmed polylines for `sometimes` variant stop groups. */
  variantPaths?: VariantBranchPath[];
  viaPoints: NewRouteViaPoint[];
  slug?: string;
  label?: string;
  line: string;
  note: string;
  /** Raw routing sequence; `isStop:false` entries are geometry-only anchors. */
  points: NewRoutePoint[];
}

const emptyDraft = (): Draft => ({ line: "", note: "", points: [], viaPoints: [] });
const ignoreGeometryEditorState = () => {};

function isRouteCoordinate(value: unknown): value is { lat: number; lon: number } {
  if (!value || typeof value !== "object") return false;
  const coordinate = value as Record<string, unknown>;
  return (
    typeof coordinate.lat === "number" &&
    typeof coordinate.lon === "number" &&
    Number.isFinite(coordinate.lat) &&
    Number.isFinite(coordinate.lon) &&
    Math.abs(coordinate.lat) <= 90 &&
    Math.abs(coordinate.lon) <= 180
  );
}

/** Kod QR jako SVG — bez `data:` (CSP) i bez zewnętrznej biblioteki. */
function QrCodeView({ url, size = 168 }: { url: string; size?: number }) {
  const qr = useMemo(() => {
    try {
      return encodeQr(url);
    } catch {
      return null;
    }
  }, [url]);
  if (!qr) return null;
  return (
    <svg
      viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}
      width={size}
      height={size}
      role="img"
      aria-label="Kod QR z linkiem do trasy"
      shapeRendering="crispEdges"
      className="rounded-lg bg-white p-1"
    >
      <rect x={-2} y={-2} width={qr.size + 4} height={qr.size + 4} fill="#fff" />
      <path d={qrSvgPath(qr)} fill="#000" />
    </svg>
  );
}

function formatDate(ms: number): string {
  if (!ms) return "—";
  try {
    return new Intl.DateTimeFormat("pl-PL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return "—";
  }
}

const ROUTE_SWIPE_MAX_PX = 64;
const ROUTE_SWIPE_REVEAL_PX = 40;
const ROUTE_SWIPE_SLOP_PX = 6;

interface RouteSwipeGesture {
  pointerId: number;
  startX: number;
  startY: number;
  startOffset: number;
  horizontal: boolean;
}

function NewRouteCard({
  route,
  isPlanner,
  disabled,
  deleting,
  onSelect: onSelectRoute,
  onDelete,
}: {
  route: NewRouteRecord;
  isPlanner: boolean;
  disabled: boolean;
  deleting: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const stops = routeStops(route.points);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: route.slug, disabled: !isPlanner || disabled });
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const swipeOffsetRef = useRef(0);
  const gestureRef = useRef<RouteSwipeGesture | null>(null);
  const suppressClickRef = useRef(false);
  const revealDelete = swipeOffset >= ROUTE_SWIPE_REVEAL_PX;

  const updateSwipeOffset = (offset: number) => {
    swipeOffsetRef.current = offset;
    setSwipeOffset(offset);
  };
  const releasePointerCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  const onSwipePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      !isPlanner ||
      disabled ||
      event.isPrimary === false ||
      event.button !== 0 ||
      (event.target as Element | null)?.closest?.("[data-testid='new-route-card-handle']")
    )
      return;
    suppressClickRef.current = false;
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOffset: swipeOffsetRef.current,
      horizontal: false,
    };
    setSwiping(false);
  };
  const onSwipePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.horizontal) {
      if (Math.abs(dx) < ROUTE_SWIPE_SLOP_PX && Math.abs(dy) < ROUTE_SWIPE_SLOP_PX) return;
      if (Math.abs(dy) >= Math.abs(dx)) {
        gestureRef.current = null;
        setSwiping(false);
        if (gesture.startOffset > 0) {
          suppressClickRef.current = true;
          updateSwipeOffset(0);
        }
        return;
      }
      gesture.horizontal = true;
      setSwiping(true);
      // Capture only after a horizontal gesture is detected, so a normal tap
      // still reaches the route button and vertical scrolling remains native.
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    event.preventDefault();
    updateSwipeOffset(Math.max(0, Math.min(ROUTE_SWIPE_MAX_PX, gesture.startOffset + dx)));
  };
  const onSwipePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    releasePointerCapture(event);
    setSwiping(false);
    if (!gesture.horizontal) {
      // Tapping an already revealed card closes it instead of opening the route.
      if (gesture.startOffset > 0) {
        suppressClickRef.current = true;
        updateSwipeOffset(0);
      }
      return;
    }
    // A swipe never deletes by itself. It only reveals the explicit red button.
    suppressClickRef.current = true;
    updateSwipeOffset(swipeOffsetRef.current >= ROUTE_SWIPE_REVEAL_PX ? ROUTE_SWIPE_MAX_PX : 0);
  };
  const onSwipePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    releasePointerCapture(event);
    setSwiping(false);
    if (gesture.horizontal || swipeOffsetRef.current > 0) {
      suppressClickRef.current = true;
      updateSwipeOffset(0);
    }
  };
  const onSelect = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (swipeOffsetRef.current > 0) {
      updateSwipeOffset(0);
      return;
    }
    onSelectRoute();
  };

  return (
    <li
      ref={setNodeRef}
      data-testid="new-route-card-tile"
      data-route-slug={route.slug}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "relative min-w-0 overflow-hidden rounded-xl border border-line bg-surface",
        isDragging && "z-10 border-brand shadow-xl ring-2 ring-brand",
      )}
    >
      {isPlanner && (
        <div className="absolute inset-y-0 left-0 flex w-16 items-stretch bg-red-600">
          <button
            type="button"
            data-testid="new-route-card-delete"
            data-swipe-delete="true"
            aria-label={`Usuń udostępnioną trasę: ${route.label || `linia ${route.line}`}`}
            aria-hidden={!revealDelete}
            tabIndex={revealDelete ? 0 : -1}
            title="Kliknij, aby trwale usunąć trasę i unieważnić link"
            disabled={disabled || !revealDelete}
            onClick={(event) => {
              event.stopPropagation();
              if (revealDelete && !disabled) onDelete();
            }}
            className={cn(
              "flex w-full items-center justify-center bg-red-600 text-white hover:bg-red-700 disabled:cursor-wait",
              revealDelete ? "opacity-100" : "pointer-events-none opacity-0",
            )}
          >
            {deleting ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Trash2 className="h-5 w-5" />
            )}
          </button>
        </div>
      )}
      <div
        data-testid="new-route-card-swipe"
        className="relative z-10 flex min-w-0 touch-pan-y items-stretch gap-1 rounded-xl bg-surface p-1.5"
        style={{
          transform: `translateX(${swipeOffset}px)`,
          transition: swiping ? "none" : "transform 180ms ease",
        }}
        onPointerDown={onSwipePointerDown}
        onPointerMove={onSwipePointerMove}
        onPointerUp={onSwipePointerUp}
        onPointerCancel={onSwipePointerCancel}
      >
        {isPlanner && (
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            disabled={disabled}
            aria-label={`Przeciągnij trasę: ${route.label || `linia ${route.line}`}`}
            title="Przeciągnij, aby zmienić kolejność tras"
            data-testid="new-route-card-handle"
            className="touch-none cursor-grab rounded-lg px-1 text-mute hover:bg-raised active:cursor-grabbing disabled:cursor-wait"
          >
            <GripVertical className="h-5 w-5" />
          </button>
        )}
        <button
          type="button"
          data-testid="new-route-card"
          onClick={onSelect}
          className="min-w-0 flex-1 rounded-lg p-2 text-left transition-colors hover:bg-raised/60"
        >
          <span className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand">
              <BusFront className="h-3.5 w-3.5" />
            </span>
            <span className="metric rounded-md bg-brand px-1.5 py-0.5 text-tiny font-extrabold text-on-brand">
              {route.line}
            </span>
            <strong className="min-w-0 flex-1 truncate text-2sm text-ink">
              {route.label || `Linia ${route.line}`}
            </strong>
          </span>
          <span className="mt-1.5 flex items-center gap-1 text-tiny text-mute">
            <MapPin className="h-3 w-3" /> {stops.length} przystanków
            {(route.viaPoints?.length ?? 0) > 0 &&
              ` · ${route.viaPoints?.length} punktów pośrednich OSRM`}
            {` · ${formatDate(route.updatedAt)}`}
          </span>
          <span className="mt-1 block truncate text-tiny text-ink-soft">
            {stops[0]?.name} → {stops[stops.length - 1]?.name}
          </span>
          {route.note && (
            <span className="mt-1 block truncate text-tiny text-brand-ink">{route.note}</span>
          )}
          <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 text-tiny font-bold text-amber-900 dark:bg-amber-900/50 dark:text-amber-100">
            <History className="h-3 w-3" /> {NEW_ROUTE_STATUS_LABEL}
          </span>
        </button>
      </div>
    </li>
  );
}

export default function NewRoutesPanel({
  slug = null,
  basePath,
  isPlanner,
  onPreviewRoute,
  onSimulateRoute,
  pickActive,
  viaPickActive = false,
  viaEditIndex = null,
  editMapNonce,
  onEditMap,
  onPickActiveChange,
  onViaPickActiveChange = () => {},
  onToast,
  mapEditingActive,
  onGeometryEditMap,
  geometryHandlersRef,
  onGeometryEditorStateChange = ignoreGeometryEditorState,
}: NewRoutesPanelProps) {
  const [load, setLoad] = useState<LoadState>({ state: "loading" });
  const [selected, setSelected] = useState<NewRouteRecord | null>(null);
  const [viewing, setViewing] = useState<NewRouteRecord | null>(null);
  const [undo, setUndo] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const draftStopEntries = useMemo(
    () =>
      draft.points.flatMap((point, sourceIndex) =>
        (point as { isStop?: boolean }).isStop === false ? [] : [{ point, sourceIndex }],
      ),
    [draft.points],
  );
  const draftStops = useMemo(() => draftStopEntries.map(({ point }) => point), [draftStopEntries]);
  const viewingStops = useMemo(() => (viewing ? routeStops(viewing.points) : []), [viewing]);
  const localGeometryHandlersRef = useRef<LineEditorMapHandlers | null>(null);
  const geometryMapHandlersRef = geometryHandlersRef ?? localGeometryHandlersRef;
  const [editing, setEditing] = useState(false);
  const [draftId, setDraftId] = useState("");
  const validLocal: (d: Draft) => boolean = (d) =>
    typeof d?.line === "string" &&
    typeof d.note === "string" &&
    Array.isArray(d.points) &&
    d.points.every(isNewRoutePoint) &&
    (d.viaPoints === undefined ||
      (Array.isArray(d.viaPoints) &&
        d.viaPoints.every(
          (via) => isNewRouteViaPoint(via) && via.legIndex < routeStops(d.points).length - 1,
        ))) &&
    (!d.path || validPath(d.path));
  const local = useLocalRoutes("public", validLocal);
  const backup = useRouteDrafts("public", draftId, isPlanner && editing ? draft : null, validLocal);
  function resume(id: string, value: Draft) {
    reset();
    setUndo(null);
    setDraftId(id);
    const geometry = normalizeRouteDraftGeometry(value.points, value.viaPoints);
    setDraft({
      ...value,
      points: geometry.points,
      viaPoints: sanitizeNewRouteViaPoints(geometry.viaPoints, routeStops(geometry.points).length),
    });
    setEditing(true);
    setSaved(null);
    setSelected(null);
    setViewing(null);
    onPickActiveChange(false);
    if (!value.path && routeStops(geometry.points).length >= 2) recalc();
  }

  const [plannerKey, setPlannerKey] = useState(() => readPlannerKey());
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [saved, setSaved] = useState<NewRouteRecord | null>(null);
  const [preview, setPreview] = useState<BuiltRoute | null>(null);
  const [previewRoute, setPreviewRoute] = useState<NewRouteRecord | null>(null);
  const [routing, setRouting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<NewRoutePoint[]>([]);
  const [viaLegIndex, setViaLegIndex] = useState<number | "auto">("auto");
  const routeSortSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const {
    controls,
    placement,
    action,
    setAction,
    recalc,
    recalcWithRoad,
    setRoadMode,
    roadMode,
    reset,
    pending,
    snapped: roadSnapped,
  } = useRoadEditor(
    draft.points,
    draft.path,
    (path) =>
      setDraft((d) =>
        d.points.some((point) => point.isStop !== false && point.sometimes === true)
          ? d
          : { ...d, path },
      ),
    draft.viaPoints ?? [],
    (draft.viaPoints?.length ?? 0) > 0 ? false : true,
    true,
  );

  const geometryAnchors = useMemo(
    () => newRouteGeometryAnchors(draft.points, draft.viaPoints ?? []),
    [draft.points, draft.viaPoints],
  );
  const geometryStops = useMemo<LineRouteEditorMapState["stops"]>(
    () =>
      routeStops(draft.points).map((point, index) => ({
        id: point.stopId ?? `new-route-stop-${index}`,
        name: point.name,
        lat: point.lat,
        lon: point.lon,
        sequence: index + 1,
      })),
    [draft.points],
  );
  const applyGeometryPath = useCallback(
    (nextPath: [number, number][] | undefined) => {
      setDraft((current) => ({ ...current, path: nextPath }));
      // Geometry edits are deliberately freehand. A late OSRM result must not
      // overwrite the curve the planner just arranged.
      setRoadMode(false);
    },
    [setRoadMode],
  );
  const exitGeometryMap = useCallback(() => onPickActiveChange(false), [onPickActiveChange]);
  const geometryEditor = useNewRouteGeometryEditor({
    enabled: editing && isPlanner && draftStops.length >= 2,
    mapActive: mapEditingActive ?? true,
    path: draft.path,
    anchors: geometryAnchors,
    stops: geometryStops,
    fitKey: draft.slug ?? "new-route-draft",
    lineShort: draft.line || "Nowa trasa",
    onRequestMapActive: onGeometryEditMap ?? onEditMap,
    onExitMapActive: exitGeometryMap,
    onRecalculate: recalcWithRoad,
    onPathChange: applyGeometryPath,
    onToast,
    onMapStateChange: onGeometryEditorStateChange,
    handlersRef: geometryMapHandlersRef,
  });

  const previousEditMapNonce = useRef(editMapNonce);
  useEffect(() => {
    // Entering map editing is an explicit request for freehand geometry.
    // Adding via points can still switch road routing back on explicitly.
    if (editMapNonce === undefined || editMapNonce === previousEditMapNonce.current) return;
    previousEditMapNonce.current = editMapNonce;
    if (editMapNonce > 0) setRoadMode(false);
  }, [editMapNonce, setRoadMode]);
  const addPoint = useCallback(
    (point: NewRoutePoint) => {
      setUndo(draft);
      setDraft((current) => {
        const geometry = normalizeRouteDraftGeometry(current.points, current.viaPoints ?? []);
        const points = placeRouteStop(geometry.points, point, action);
        return {
          ...current,
          path: undefined,
          points,
          viaPoints: remapRouteViaPoints(
            routeStops(geometry.points),
            routeStops(points),
            geometry.viaPoints,
          ),
        };
      });
      recalc();
      if (action !== "append") {
        setAction("append");
        onPickActiveChange(false);
      }
    },
    [draft, action, recalc, setAction, onPickActiveChange],
  );
  function changeOrder(points: NewRoutePoint[]) {
    setUndo(draft);
    setDraft({
      ...draft,
      points,
      path: undefined,
      variantPaths: undefined,
      viaPoints: remapRouteViaPoints(
        routeStops(draft.points),
        routeStops(points),
        draft.viaPoints ?? [],
      ),
    });
    setAction("append");
    recalc();
  }
  const reverseStops = () => {
    if (draftStops.length < 2) return;
    setUndo(draft);
    setDraft((current) => ({
      ...current,
      points: [...current.points].reverse(),
      // The old road shape belongs to the old direction. Recalculate it from
      // the reversed stops instead of displaying a backwards, stale shape.
      path: undefined,
      variantPaths: undefined,
      viaPoints: reverseRouteViaPoints(
        routeStops(current.points),
        orderRouteViaPoints(
          routeStops(current.points),
          current.viaPoints ?? [],
          current.path,
          true,
        ),
      ),
    }));
    setAction("append");
    setViaLegIndex("auto");
    onPickActiveChange(false);
    onViaPickActiveChange(false);
    recalcWithRoad();
    onToast("Odwrócono kolejność przystanków w tym szkicu i przeliczono trasę.");
  };
  const startViaPick = useCallback(
    (editIndex: number | null = null) => {
      if (editIndex !== null) {
        const via = draft.viaPoints?.[editIndex];
        setViaLegIndex(via?.legIndex ?? "auto");
      }
      onViaPickActiveChange(true, editIndex);
    },
    [draft.viaPoints, onViaPickActiveChange],
  );
  const addViaPoint = useCallback(
    (coordinate: { lat: number; lon: number }) => {
      const vias = draft.viaPoints ?? [];
      const editingIndex = viaEditIndex !== null && vias[viaEditIndex] ? viaEditIndex : null;
      if (viaEditIndex !== null && editingIndex === null) {
        onViaPickActiveChange(false);
        return;
      }
      if (draftStops.length < 2) {
        onToast("Punkt pośredni wymaga co najmniej dwóch przystanków.");
        onViaPickActiveChange(false);
        return;
      }
      if (editingIndex === null && vias.length >= MAX_NEW_ROUTE_VIA_POINTS) {
        onToast(`Osiągnięto limit ${MAX_NEW_ROUTE_VIA_POINTS} punktów pośrednich.`);
        onViaPickActiveChange(false);
        return;
      }
      const legIndex =
        viaLegIndex === "auto"
          ? nearestRouteLegIndex(routeStops(draft.points), coordinate, draft.path).legIndex
          : viaLegIndex;
      if (legIndex < 0 || legIndex >= draftStops.length - 1) {
        onToast("Wybierz prawidłowy odcinek między przystankami.");
        return;
      }
      const isEditing = editingIndex !== null;
      const willReachLimit = !isEditing && vias.length + 1 >= MAX_NEW_ROUTE_VIA_POINTS;
      setUndo(draft);
      setDraft((current) => {
        const nextVias = [...(current.viaPoints ?? [])];
        const via = { lat: coordinate.lat, lon: coordinate.lon, legIndex };
        if (editingIndex === null) nextVias.push(via);
        else nextVias[editingIndex] = via;
        return {
          ...current,
          path: undefined,
          // Within a leg the array is the planner's click order. Keeping it
          // here (and in the routing hook) prevents a stale road shape from
          // silently reversing several consecutively selected points.
          viaPoints: orderRouteViaPoints(routeStops(current.points), nextVias, draft.path, true),
        };
      });
      // The first via also turns road routing back on if the planner had
      // switched to a manual, straight-line draft.
      recalcWithRoad();
      if (isEditing || willReachLimit) onViaPickActiveChange(false);
      if (isEditing) setViaLegIndex("auto");
      onToast(
        (isEditing
          ? `Przesunięto punkt pośredni OSRM na odcinek: ${draftStops[legIndex]?.name} → ${draftStops[legIndex + 1]?.name}.`
          : `Dodano punkt pośredni OSRM na odcinku: ${draftStops[legIndex]?.name} → ${draftStops[legIndex + 1]?.name}. Nie jest przystankiem.`) +
          (!isEditing && !willReachLimit ? " Możesz wskazać kolejny punkt." : ""),
      );
    },
    [draft, draftStops, viaEditIndex, viaLegIndex, recalcWithRoad, onToast, onViaPickActiveChange],
  );
  const removeViaPoint = useCallback(
    (index: number) => {
      setUndo(draft);
      setDraft((current) => ({
        ...current,
        path: undefined,
        viaPoints: orderRouteViaPoints(
          routeStops(current.points),
          (current.viaPoints ?? []).filter((_, viaIndex) => viaIndex !== index),
          draft.path,
          true,
        ),
      }));
      recalcWithRoad();
      if (viaEditIndex !== null) onViaPickActiveChange(false);
      setViaLegIndex("auto");
    },
    [draft, viaEditIndex, recalcWithRoad, onViaPickActiveChange],
  );
  const apiBase = useMemo(() => newRoutesApiBase(), []);

  const selectRoute = useCallback(
    async (route: NewRouteRecord) => {
      setSaved(null);
      // `summary=1` celowo nie zawiera geometrii. Jeśli lista pochodzi z
      // takiej odpowiedzi, najpierw pobieramy zapisany rekord po slug, żeby
      // mapa nie zaczęła od nowa liczyć przebiegu przez OSRM.
      if (!route.path) {
        const result = await loadNewRoute(apiBase, route.slug);
        if (result.state === "found") {
          setSelected(result.route);
          setViewing(result.route);
          return;
        }
        if (result.state === "unavailable") {
          onToast("Nie udało się pobrać zapisanej geometrii trasy. Spróbuj ponownie.");
          return;
        }
      }
      setSelected(route);
      setViewing(route);
    },
    [apiBase, onToast],
  );

  const refresh = useCallback(async () => {
    setLoad({ state: "loading" });
    const result = await loadNewRoutes(apiBase);
    setLoad({
      state: result.remoteAvailable ? "ready" : "error",
      routes: result.routes,
      remoteAvailable: result.remoteAvailable,
      dbConfigured: result.dbConfigured,
    });
  }, [apiBase]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Trasa z linku: użytkownik, który zeskanował QR, ma zobaczyć od razu tę trasę.
  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    void loadNewRoute(apiBase, slug).then((result) => {
      if (cancelled) return;
      if (result.state === "found") {
        setSelected(result.route);
        setViewing(result.route);
      } else if (result.state === "missing") {
        onToast("Nie ma trasy pod tym linkiem. Może została usunięta.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [slug, apiBase, onToast]);

  // Compute two-layer geometry (main fixed-stop path + trimmed variant branches)
  // whenever an editing draft contains any `sometimes` stop and road mode is on.
  const draftHasSometimes = useMemo(
    () => draftStops.some((point) => point.sometimes === true),
    [draftStops],
  );
  const draftFixedCount = useMemo(
    () => draftStops.filter((point) => point.sometimes !== true).length,
    [draftStops],
  );
  const draftAllVariant = draftHasSometimes && draftFixedCount <= 1;
  const draftPointsKey = useMemo(
    () =>
      draft.points
        .map(
          (point) =>
            `${point.isStop === false ? "v" : point.sometimes === true ? "s" : "f"}:${point.lat.toFixed(6)},${point.lon.toFixed(6)}`,
        )
        .join("|"),
    [draft.points],
  );
  const draftViaKey = useMemo(
    () =>
      (draft.viaPoints ?? [])
        .map((via) => `${via.legIndex}:${via.lat.toFixed(6)},${via.lon.toFixed(6)}`)
        .join("|"),
    [draft.viaPoints],
  );
  const lastLayeredKeyRef = useRef("");
  useEffect(() => {
    if (!editing || !draftHasSometimes || !roadMode || draftStops.length < 2) {
      lastLayeredKeyRef.current = "";
      return;
    }
    const key = `${draftPointsKey}#${draftViaKey}`;
    if (lastLayeredKeyRef.current === key && (draft.variantPaths?.length ?? 0) > 0) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void buildRouteBetweenPoints(
        draft.points,
        controller.signal,
        draft.viaPoints ?? [],
        draft.path,
        true,
      ).then((built) => {
        if (cancelled) return;
        lastLayeredKeyRef.current = key;
        setDraft((current) => ({
          ...current,
          path: built.path,
          variantPaths: built.variantBranches ?? [],
        }));
      });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    editing,
    draftHasSometimes,
    roadMode,
    draftStops.length,
    draftPointsKey,
    draftViaKey,
    draft.points,
    draft.viaPoints,
    draft.path,
    draft.variantPaths?.length,
  ]);

  // Szkic przelicza useRoadEditor. Zapisany przebieg ma pierwszeństwo przed ponownym routingiem.
  useEffect(() => {
    if (editing) {
      onPreviewRoute({
        line: draft.line,
        label: "Szkic",
        points: draft.points,
        path: draft.path,
        variantPaths: draft.variantPaths,
        allVariant: draftAllVariant,
        viaPoints: draft.viaPoints ?? [],
        estimated: draft.path ? roadSnapped !== true : true,
        onAdjustVariant: (branchId, change) => {
          setUndo(draft);
          setDraft((current) => {
            const existing = current.variantPaths?.length
              ? current.variantPaths
              : groupSometimesStopBranches(routeStops(current.points)).branches.map((branch) => ({
                  id: branch.id,
                  startStopIndex: branch.startStopIndex,
                  endStopIndex: branch.endStopIndex,
                  prevFixedStopIndex: branch.prevFixedStopIndex,
                  nextFixedStopIndex: branch.nextFixedStopIndex,
                  path: branch.routingStops.map((stop): [number, number] => [stop.lat, stop.lon]),
                  overlapsMainOnly: false,
                  snapped: false,
                }));
            return {
              ...current,
              variantPaths: existing.map((branch) =>
                branch.id === branchId
                  ? { ...branch, path: change.path, overlapsMainOnly: false }
                  : branch,
              ),
            };
          });
        },
        onAdjust: (change) => {
          const { stop, position, path } = change;
          setUndo(draft);
          const original = change.original ?? draft.path;
          const manualGeometry = !roadMode;
          const coordinate = { lat: position[0], lon: position[1] };
          const draggedVertex =
            original && change.vertex !== undefined ? original[change.vertex] : undefined;
          const existingViaIndex =
            stop === undefined && original && path.length === original.length && draggedVertex
              ? (draft.viaPoints ?? []).findIndex(
                  (via) =>
                    Math.abs(via.lat - draggedVertex[0]) < 1e-6 &&
                    Math.abs(via.lon - draggedVertex[1]) < 1e-6,
                )
              : -1;
          if (stop === undefined && original && draftStops.length >= 2) {
            const embeddedAnchorIndex =
              draggedVertex && change.vertex !== undefined
                ? draft.points.findIndex(
                    (point) =>
                      point.isStop === false &&
                      Math.abs(point.lat - draggedVertex[0]) < 1e-6 &&
                      Math.abs(point.lon - draggedVertex[1]) < 1e-6,
                  )
                : -1;
            if (embeddedAnchorIndex >= 0) {
              const anchorLegIndex =
                routeStops(draft.points.slice(0, embeddedAnchorIndex)).length - 1;
              const edgeAnchor = anchorLegIndex < 0 || anchorLegIndex >= draftStops.length - 1;
              const dragVia = edgeAnchor ? undefined : { ...coordinate, legIndex: anchorLegIndex };
              setDraft((current) => ({
                ...current,
                path,
                points: current.points.map((point, index) =>
                  index === embeddedAnchorIndex
                    ? { ...point, lat: position[0], lon: position[1] }
                    : point,
                ),
                viaPoints: (current.viaPoints ?? []).map((via, index) =>
                  index === existingViaIndex && dragVia ? { ...via, ...dragVia } : via,
                ),
              }));
              if (!manualGeometry) {
                if (dragVia) recalc({ ...change, via: dragVia });
                else recalc();
              }
              return;
            }
            if (manualGeometry && existingViaIndex >= 0) {
              // Moving an existing anchor in freehand mode must move it with the
              // line. Otherwise the anchor validation would reject the manual path.
              const dragVia = {
                ...coordinate,
                legIndex: draft.viaPoints?.[existingViaIndex]?.legIndex ?? 0,
              };
              setDraft((current) => ({
                ...current,
                path,
                viaPoints: (current.viaPoints ?? []).map((via, index) =>
                  index === existingViaIndex ? { ...via, ...dragVia } : via,
                ),
              }));
              return;
            }
            if (!manualGeometry) {
              const canAddVia =
                existingViaIndex >= 0 || (draft.viaPoints?.length ?? 0) < MAX_NEW_ROUTE_VIA_POINTS;
              const { legIndex } = nearestRouteLegIndex(
                routeStops(draft.points),
                coordinate,
                original,
              );
              if (canAddVia && legIndex >= 0) {
                const dragVia = { ...coordinate, legIndex };
                setDraft((current) => {
                  const viaPoints = [...(current.viaPoints ?? [])];
                  if (existingViaIndex >= 0) {
                    viaPoints[existingViaIndex] = {
                      ...viaPoints[existingViaIndex],
                      ...dragVia,
                    };
                  } else {
                    viaPoints.push(dragVia);
                  }
                  return {
                    ...current,
                    path,
                    viaPoints: orderRouteViaPoints(
                      routeStops(current.points),
                      viaPoints,
                      original,
                      true,
                    ),
                  };
                });
                // The anchor is now part of the draft. Mark it on the adjustment
                // so the partial leg recalculation does not add it a second time.
                recalc({ ...change, via: dragVia });
                return;
              }
            }
          }
          // In freehand mode recalc is intentionally a no-op. The supplied path
          // is the user's geometry and must not be replaced by an OSRM result.
          recalc(change);
          setDraft((current) => {
            const stopSourceIndex =
              stop === undefined
                ? -1
                : (current.points.flatMap((point, index) =>
                    (point as { isStop?: boolean }).isStop === false ? [] : [index],
                  )[stop] ?? -1);
            return {
              ...current,
              path,
              points: current.points.map((point, index) =>
                index === stopSourceIndex
                  ? { ...point, lat: position[0], lon: position[1] }
                  : point,
              ),
            };
          });
        },
      });
      return;
    }
    const route = viewing ?? saved;
    if (!route) {
      setPreview(null);
      setPreviewRoute(null);
      setRouting(false);
      onPreviewRoute(null);
      return;
    }
    onPreviewRoute(route);
    const hasSometimes = routeStops(route.points).some((stop) => stop.sometimes === true);
    const hasSavedVariants = route.variantPaths !== undefined;
    if (route.path && (!hasSometimes || hasSavedVariants)) {
      setRouting(false);
      const mainLengthMeters = routeLengthMeters(route.path);
      const variantLengthMeters = totalVariantLengthMeters(route.variantPaths);
      const grouped = hasSometimes ? groupSometimesStopBranches(routeStops(route.points)) : null;
      const allVariant = Boolean(grouped?.allVariant && route.path.length < 2);
      setPreview({
        path: route.path,
        variantBranches: route.variantPaths ?? [],
        allVariant,
        points: route.points,
        snapped: true,
        lengthMeters: allVariant ? variantLengthMeters : mainLengthMeters,
        mainLengthMeters,
        variantLengthMeters,
      });
      setPreviewRoute(route);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setPreview(null);
    setPreviewRoute(null);
    setRouting(true);
    void buildRouteBetweenPoints(
      route.points,
      controller.signal,
      route.viaPoints ?? [],
      route.path,
      true,
    )
      .then((built) => {
        if (!cancelled) {
          setPreview(built);
          setPreviewRoute(route);
          // Always publish the complete layered geometry, including fallback branches.
          onPreviewRoute({
            ...route,
            path: built.path,
            variantPaths: built.variantBranches ?? [],
            allVariant: built.allVariant,
            estimated: !built.snapped,
          });
        }
      })
      .finally(() => {
        if (!cancelled) setRouting(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    viewing,
    saved,
    onPreviewRoute,
    editing,
    draft,
    draftAllVariant,
    draftStops.length,
    recalc,
    roadSnapped,
    roadMode,
  ]);

  useEffect(() => {
    if (!editing || !pickActive || !isPlanner) return;
    const handler = (event: Event) => {
      const point = (event as CustomEvent<unknown>).detail;
      if (isNewRoutePoint(point)) addPoint(point);
    };
    window.addEventListener(NEW_ROUTE_POINT_EVENT, handler);
    return () => window.removeEventListener(NEW_ROUTE_POINT_EVENT, handler);
  }, [editing, pickActive, isPlanner, addPoint]);
  useEffect(() => {
    if (!editing || !viaPickActive || !isPlanner) return;
    const handler = (event: Event) => {
      const coordinate = (event as CustomEvent<unknown>).detail;
      if (isRouteCoordinate(coordinate)) addViaPoint(coordinate);
    };
    window.addEventListener(NEW_ROUTE_VIA_POINT_EVENT, handler);
    return () => window.removeEventListener(NEW_ROUTE_VIA_POINT_EVENT, handler);
  }, [editing, viaPickActive, isPlanner, addViaPoint]);
  useEffect(() => {
    if (!editing || query.trim().length < 2) {
      setMatches([]);
      return;
    }
    let current = true;
    void searchGtfsStops(query, 15)
      .then((rows) => {
        if (current)
          setMatches(rows.map((s) => ({ name: s.name, lat: s.lat, lon: s.lon, stopId: s.id })));
      })
      .catch(() => {
        if (current) onToast("Nie udało się wczytać przystanków.");
      });
    return () => {
      current = false;
    };
  }, [query, editing, onToast]);

  const shareUrl = useMemo(() => {
    const route = saved ?? viewing ?? selected;
    if (!route) return "";
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return newRouteShareUrl(basePath, route.slug, origin);
  }, [saved, viewing, selected, basePath]);

  const copyLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      onToast("Link skopiowany — możesz go wysłać.");
      setTimeout(() => setCopied(false), 2500);
    } catch {
      onToast("Nie udało się skopiować. Zaznacz link i skopiuj ręcznie.");
    }
  };

  const downloadQr = () => {
    const route = saved ?? viewing ?? selected;
    if (!route || !shareUrl) return;
    try {
      const qr = encodeQr(shareUrl);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${qr.size + 8} ${qr.size + 8}" width="512" height="512"><rect x="-4" y="-4" width="${qr.size + 8}" height="${qr.size + 8}" fill="#fff"/><path d="${qrSvgPath(qr)}" fill="#000"/></svg>`;
      const blob = new Blob([svg], { type: "image/svg+xml" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `trasa-${route.line.replace(/[^\w-]+/g, "_")}-${route.slug}.svg`;
      anchor.click();
      URL.revokeObjectURL(url);
      onToast("Kod QR pobrany jako SVG.");
    } catch {
      onToast("Nie udało się przygotować kodu QR.");
    }
  };

  const startNew = () => {
    setDraftId(crypto.randomUUID());
    reset();
    setUndo(null);
    setDraft(emptyDraft());
    setEditing(true);
    setSaved(null);
    setSelected(null);
    setViewing(null);
    onPickActiveChange(window.matchMedia("(min-width: 768px)").matches);
  };

  const startEdit = (route: NewRouteRecord) => {
    const previous = backup.records.find((r) => r.value.slug === route.slug);
    if (previous) {
      resume(previous.id, previous.value);
      return;
    }
    setDraftId(crypto.randomUUID());
    reset();
    setUndo(null);
    const geometry = normalizeRouteDraftGeometry(route.points, route.viaPoints ?? []);
    setDraft({
      path: route.path,
      variantPaths: route.variantPaths,
      viaPoints: sanitizeNewRouteViaPoints(geometry.viaPoints, routeStops(geometry.points).length),
      slug: route.slug,
      label: route.label,
      line: route.line,
      note: route.note,
      points: geometry.points,
    });
    setEditing(true);
    setSaved(null);
    setViewing(route);
    onPickActiveChange(window.matchMedia("(min-width: 768px)").matches);
    if (!route.path && routeStops(geometry.points).length >= 2) recalc();
  };

  const startCopy = (route: NewRouteRecord) => {
    // Do not reuse `draftId` or `slug`: both identify the original draft/route.
    // A fresh id protects an existing local draft and a missing slug makes the
    // server create a new route instead of updating the source record.
    const geometry = normalizeRouteDraftGeometry(route.points, route.viaPoints ?? []);
    const copy: Draft = {
      path: route.path?.map((point) => [...point] as [number, number]),
      variantPaths: route.variantPaths?.map((branch) => ({
        ...branch,
        path: branch.path.map((point) => [...point] as [number, number]),
      })),
      viaPoints: sanitizeNewRouteViaPoints(
        geometry.viaPoints,
        routeStops(geometry.points).length,
      ).map((via) => ({ ...via })),
      line: route.line,
      label: route.label,
      note: route.note,
      points: geometry.points.map((point) => ({ ...point })),
    };
    setDraftId(crypto.randomUUID());
    reset();
    setUndo(null);
    setDraft(copy);
    setEditing(true);
    setSaved(null);
    setSelected(null);
    setViewing(null);
    onPickActiveChange(false);
    onViaPickActiveChange(false);
    setViaLegIndex("auto");
    if (!copy.path && routeStops(copy.points).length >= 2) recalcWithRoad();
    onToast("Utworzono kopię jako nowy szkic. Oryginalna trasa pozostała bez zmian.");
  };

  const submit = async () => {
    if (!plannerKey.trim()) {
      setShowKey(true);
      onToast("Najpierw wpisz klucz planisty — bez niego zapis jest zablokowany.");
      return;
    }
    setSaving(true);
    const result = await saveNewRoute(apiBase, draft, plannerKey);
    setSaving(false);
    if (result.state === "saved") {
      /*
       * Po zapisie od razu pokazujemy gotową trasę z linkiem i kodem QR.
       * Wcześniej panel zostawał w edytorze i wyglądało to tak, jakby zapis
       * się nie udał — a to link jest tu całym celem.
       */
      if (!backup.discard(draftId, draft)) {
        onToast("Zapisano wcześniejszą wersję. Nowsze zmiany pozostają w szkicu.");
        return;
      }
      setSaved(result.route);
      setViewing(result.route);
      setDraft({
        slug: result.route.slug,
        line: result.route.line,
        note: result.route.note,
        points: result.route.points,
        path: result.route.path,
        variantPaths: result.route.variantPaths,
        viaPoints: result.route.viaPoints ?? [],
      });
      setEditing(false);
      onPickActiveChange(false);
      onToast(`Trasa zapisana. Link: ${result.route.slug}`);
      void refresh();
      return;
    }
    if (result.state === "unauthorized") {
      setShowKey(true);
      onToast("Klucz planisty został odrzucony.");
      return;
    }
    if (result.state === "not-configured") {
      onToast("Zapis tras nie jest skonfigurowany na serwerze (PLANNER_WRITE_KEY).");
      return;
    }
    onToast(`Nie udało się zapisać trasy: ${result.message}`);
  };

  const removeSharedRoute = async (route: NewRouteRecord, confirmed = false) => {
    if (!isPlanner || deletingSlug) return;
    if (!plannerKey.trim()) {
      setShowKey(true);
      onToast("Wpisz klucz planisty, aby usunąć udostępnioną trasę.");
      return;
    }
    const label = route.label || `Linia ${route.line}`;
    const clearsCurrentRoute =
      viewing?.slug === route.slug ||
      selected?.slug === route.slug ||
      saved?.slug === route.slug ||
      (editing && draft.slug === route.slug);
    // Klik w czerwony kosz po przesunięciu kafelka jest już potwierdzeniem.
    // Przycisk w szczegółach zachowuje dodatkowy natywny komunikat.
    if (
      !confirmed &&
      !confirm(`Usunąć udostępnioną trasę „${label}”?\n\nLink i kod QR przestaną działać.`)
    )
      return;
    setDeletingSlug(route.slug);
    const result = await deleteNewRoute(apiBase, route.slug, plannerKey);
    setDeletingSlug(null);
    if (result.state === "unauthorized") {
      setShowKey(true);
      onToast("Klucz planisty został odrzucony. Udostępniona trasa nie została usunięta.");
      return;
    }
    if (result.state === "not-configured") {
      onToast("Usuwanie tras nie jest skonfigurowane na serwerze (PLANNER_WRITE_KEY).");
      return;
    }
    if (result.state === "error") {
      onToast(`Nie udało się usunąć trasy: ${result.message}`);
      void refresh();
      return;
    }

    setLoad((current) =>
      current.state === "ready"
        ? { ...current, routes: current.routes.filter((item) => item.slug !== route.slug) }
        : current,
    );
    if (clearsCurrentRoute) {
      setSelected(null);
      setViewing(null);
      setSaved(null);
      setEditing(false);
      setDraft(emptyDraft());
      setPreview(null);
      setPreviewRoute(null);
      setPrintOpen(false);
      setCopied(false);
      setShowKey(false);
      reset();
      onPreviewRoute(null);
      onPickActiveChange(false);
      onViaPickActiveChange(false);
    }
    onToast(`Usunięto udostępnioną trasę „${label}”. Link i kod QR już nie działają.`);
    void refresh();
  };

  const removePoint = (index: number) => changeOrder(draft.points.filter((_, i) => i !== index));
  const changeDraftStopOrder = (nextStops: typeof draftStops) => {
    changeOrder(routeWithStopOrder(draft.points, nextStops));
  };
  const moveDraftStop = (fromIndex: number, toIndex: number) => {
    if (!draftStops[fromIndex] || !draftStops[toIndex]) return;
    const reordered = [...draftStops];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);
    changeDraftStopOrder(reordered);
  };
  const routes = load.state === "ready" ? load.routes : [];
  const currentPreview = viewing && previewRoute === viewing ? preview : null;
  // Prefer the freshly computed layered preview over `viewing.path`: legacy
  // saved routes still carry a pre-PR#313 single zig-zag polyline on the record.
  const activeMainPath = currentPreview?.path ?? viewing?.path ?? null;
  const activeVariantPaths = currentPreview?.variantBranches ?? viewing?.variantPaths;
  const activeVariantLength = totalVariantLengthMeters(activeVariantPaths);
  const simulationPath = activeMainPath;
  const simulationHasVariant =
    activeVariantPaths?.some((branch) => !branch.overlapsMainOnly && branch.path.length >= 2) ??
    false;
  const printData = useMemo(
    () =>
      viewing ? buildNewRoutePdfData(viewing, activeMainPath, shareUrl, activeVariantPaths) : null,
    [viewing, activeMainPath, shareUrl, activeVariantPaths],
  );
  const persistRouteOrder = async (ordered: NewRouteRecord[]) => {
    if (savingOrder || deletingSlug) return;
    if (!plannerKey.trim()) {
      setShowKey(true);
      onToast("Wpisz klucz planisty, aby zapisać kolejność kafelków dla wszystkich.");
      return;
    }
    setLoad((current) => (current.state === "ready" ? { ...current, routes: ordered } : current));
    setSavingOrder(true);
    const result = await saveNewRouteOrder(
      apiBase,
      ordered.map((route) => route.slug),
      plannerKey,
    );
    setSavingOrder(false);
    if (result.state === "saved") {
      onToast("Zapisano kolejność tras — będzie taka sama dla wszystkich.");
      return;
    }
    if (result.state === "unauthorized") {
      setShowKey(true);
      onToast("Klucz planisty został odrzucony. Kolejność tras nie została zmieniona.");
    } else if (result.state === "not-configured") {
      onToast("Zapis kolejności nie jest skonfigurowany na serwerze.");
    } else {
      onToast(`Nie udało się zapisać kolejności: ${result.message}`);
    }
    void refresh();
  };

  return (
    <div
      data-testid="new-routes-panel"
      className="scroll-area flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-canvas p-3"
    >
      {/* Baner grupy — komunikat obowiązkowy dla każdego wejścia z linku. */}
      <div
        data-testid="new-routes-notice"
        role="note"
        className="rounded-xl border border-amber-500/70 bg-amber-50 p-3 text-tiny text-ink dark:bg-amber-950/40"
      >
        <p className="flex items-center gap-1.5 text-2sm font-extrabold uppercase tracking-wide">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          {NEW_ROUTES_NOTICE}
        </p>
        <p className="mt-1">
          Trasy zaproponowane przez planistę. <strong>Nie są zatwierdzone</strong> przez przewoźnika
          ani BKM (Biuro Komunikacji Miejskiej) — nie są rozkładem jazdy.
        </p>
      </div>

      {/* ─────── Podgląd trasy z linku / QR ─────── */}
      {viewing && !editing ? (
        <div className="flex flex-col gap-3" data-testid="new-route-detail">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setViewing(null);
                setSaved(null);
                onPreviewRoute(null);
              }}
              className="flex items-center gap-1 rounded-lg bg-raised px-2 py-1.5 text-2sm font-bold text-ink"
            >
              <ArrowLeft className="h-4 w-4" /> Lista tras
            </button>
            <div className="flex flex-wrap items-center gap-1.5">
              {isPlanner && (
                <button
                  type="button"
                  onClick={() => startEdit(viewing)}
                  className="flex items-center gap-1 rounded-lg bg-raised px-2 py-1.5 text-2sm font-bold text-ink"
                >
                  <Pencil className="h-3.5 w-3.5" /> Edytuj
                </button>
              )}
              {isPlanner && (
                <button
                  type="button"
                  data-testid="new-route-copy"
                  onClick={() => startCopy(viewing)}
                  className="flex items-center gap-1 rounded-lg bg-raised px-2 py-1.5 text-2sm font-bold text-ink"
                >
                  <Copy className="h-3.5 w-3.5" /> Kopiuj trasę
                </button>
              )}
              {onSimulateRoute && (
                <button
                  type="button"
                  data-testid="new-route-simulate"
                  disabled={
                    routing ||
                    viewingStops.length < 2 ||
                    ((simulationPath?.length ?? 0) < 2 && !simulationHasVariant)
                  }
                  title="Uruchom symulację trasy — to nie jest zatwierdzony rozkład jazdy"
                  onClick={() =>
                    onSimulateRoute({
                      line: viewing.line,
                      label: viewing.label,
                      points: viewing.points,
                      path: simulationPath ?? undefined,
                      variantPaths: activeVariantPaths,
                      allVariant: currentPreview?.allVariant,
                      viaPoints: viewing.viaPoints ?? [],
                    })
                  }
                  className="flex items-center gap-1 rounded-lg bg-brand px-2 py-1.5 text-2sm font-bold text-on-brand disabled:cursor-wait disabled:opacity-50"
                >
                  {routing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" fill="currentColor" />
                  )}
                  Symuluj przejazd
                </button>
              )}
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                disabled={routing || !printData}
                data-testid="new-route-print"
                title="Pobierz PDF w formacie A4 lub A3"
                className="flex items-center gap-1 rounded-lg bg-raised px-2 py-1.5 text-2sm font-bold text-ink disabled:cursor-wait disabled:opacity-50"
              >
                {routing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileDown className="h-3.5 w-3.5" />
                )}
                PDF A4/A3
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-surface p-3">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand">
                <BusFront className="h-4 w-4" />
              </span>
              <span className="metric rounded-md bg-brand px-2 py-1 font-extrabold text-on-brand">
                {viewing.line}
              </span>
              <strong className="min-w-0 truncate">
                {viewing.label || `Linia ${viewing.line}`}
              </strong>
            </div>
            <p className="mt-2 inline-flex rounded-md bg-amber-100 px-2 py-0.5 text-tiny font-bold text-amber-900 dark:bg-amber-900/50 dark:text-amber-100">
              {NEW_ROUTE_STATUS_LABEL}
            </p>
            {viewing.note && <p className="mt-2 text-tiny text-mute">{viewing.note}</p>}
            <dl className="mt-3 grid grid-cols-2 gap-2 text-tiny">
              <div>
                <dt className="text-mute">Przystanki</dt>
                <dd className="metric font-bold text-ink">{viewingStops.length}</dd>
              </div>
              <div>
                <dt className="text-mute">Długość</dt>
                <dd className="metric font-bold text-ink">
                  {routing
                    ? "…"
                    : formatRouteLength(
                        currentPreview?.allVariant
                          ? activeVariantLength
                          : activeMainPath
                            ? routeLengthMeters(activeMainPath)
                            : (currentPreview?.mainLengthMeters ??
                              currentPreview?.lengthMeters ??
                              0),
                      )}
                  {!routing && !currentPreview?.allVariant && activeVariantLength > 0 && (
                    <span className="block text-mini font-semibold text-mute">
                      (+ {formatRouteLength(activeVariantLength)} warianty)
                    </span>
                  )}
                </dd>
              </div>
            </dl>
            {currentPreview && !currentPreview.snapped && (
              <p className="mt-2 text-tiny text-mute">
                Trasa narysowana odcinkami prostymi — nie udało się dopasować do ulic.
              </p>
            )}
          </div>

          {/* Przystanki po kolei — to jest „jak przebiega trasa”. */}
          <ol className="rounded-xl border border-line bg-surface p-3 text-2sm">
            {viewingStops.map((point, index) => (
              <li
                key={`${point.name}-${index}`}
                className={cn("flex items-start gap-2 py-1", point.sometimes && "opacity-65")}
              >
                <span className="metric mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-tiny font-extrabold text-brand-ink">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 text-ink">{point.name}</span>
                {point.sometimes && (
                  <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-mini text-mute">
                    {SOMETIMES_STOP_LABEL}
                  </span>
                )}
              </li>
            ))}
          </ol>

          {/* Udostępnianie: link + QR. */}
          <div
            className="rounded-xl border border-line bg-surface p-3"
            data-testid="new-route-share"
          >
            <p className="flex items-center gap-1.5 text-2sm font-extrabold text-ink">
              <QrCodeIcon className="h-4 w-4 text-brand-ink" /> Udostępnij trasę
            </p>
            <div className="mt-2 flex items-center justify-center">
              <QrCodeView url={shareUrl} />
            </div>
            <div className="mt-2 flex items-center gap-1 rounded-lg bg-raised px-2 py-1.5">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-mute" />
              <code className="min-w-0 flex-1 truncate text-tiny text-ink">{shareUrl}</code>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => void copyLink()}
                className="flex items-center justify-center gap-1 rounded-lg bg-brand px-2 py-1.5 text-tiny font-extrabold text-on-brand"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Skopiowano" : "Kopiuj link"}
              </button>
              <button
                type="button"
                onClick={downloadQr}
                className="flex items-center justify-center gap-1 rounded-lg bg-raised px-2 py-1.5 text-tiny font-bold text-ink"
              >
                <Download className="h-3.5 w-3.5" /> Pobierz QR
              </button>
            </div>
            {isPlanner && (showKey || !plannerKey) && (
              <label className="mt-3 grid gap-1 text-tiny font-bold text-ink">
                Klucz planisty do usunięcia
                <input
                  type="password"
                  value={plannerKey}
                  onChange={(event) => setPlannerKey(event.target.value)}
                  onBlur={() => writePlannerKey(plannerKey)}
                  placeholder="wklej klucz planisty"
                  data-testid="new-route-planner-key"
                  className="w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-body font-normal text-ink"
                />
              </label>
            )}
            {isPlanner && (
              <div className="mt-3 border-t border-line pt-3">
                <p className="text-tiny text-mute">
                  Usunięcie jest trwałe. Link i kod QR przestaną działać dla wszystkich.
                </p>
                <button
                  type="button"
                  data-testid="new-route-delete"
                  disabled={deletingSlug !== null}
                  onClick={() => void removeSharedRoute(viewing)}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-tiny font-extrabold text-white disabled:opacity-45"
                >
                  {deletingSlug === viewing.slug ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  {deletingSlug === viewing.slug ? "Usuwanie…" : "Usuń udostępnioną trasę"}
                </button>
              </div>
            )}
            <p className="mt-2 text-tiny text-mute">
              Każdy z tym linkiem zobaczy trasę i ostrzeżenie o braku autoryzacji.
            </p>
          </div>

          {saved && saved.slug === viewing.slug && (
            <p className="rounded-lg bg-emerald-50 p-2 text-tiny font-bold text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
              Zmiany zapisane. Link pozostaje ten sam.
            </p>
          )}
        </div>
      ) : editing ? (
        /* ─────── Rysowanie nowej trasy ─────── */
        <div className="flex flex-col gap-3" data-testid="new-route-editor">
          <button
            type="button"
            onClick={() => {
              reset();
              if (!draftStops.length && !draft.line && !draft.note) backup.discard(draftId);
              setEditing(false);
              setViewing(null);
              setSaved(null);
              onPickActiveChange(false);
            }}
            className="flex w-fit items-center gap-1 rounded-lg bg-raised px-2 py-1.5 text-2sm font-bold text-ink"
          >
            <ArrowLeft className="h-4 w-4" /> Wróć do listy
          </button>
          <p className="text-mini text-mute">{backup.notice}</p>
          <label className="flex flex-col gap-1 text-tiny font-bold text-ink">
            Linia (numer lub nazwa)
            <input
              value={draft.line}
              onChange={(event) =>
                setDraft((current) => ({ ...current, line: event.target.value }))
              }
              placeholder="np. 30"
              data-testid="new-route-line"
              className="ctl-h-9 rounded-lg border border-line bg-surface px-2 text-body font-normal text-ink"
            />
          </label>
          <label className="flex flex-col gap-1 text-tiny font-bold text-ink">
            Opis (opcjonalny)
            <textarea
              value={draft.note}
              onChange={(event) =>
                setDraft((current) => ({ ...current, note: event.target.value }))
              }
              rows={2}
              placeholder="np. propozycja połączenia Wałbrzych – Świebodzice"
              className="rounded-lg border border-line bg-surface px-2 py-1 text-body font-normal text-ink"
            />
          </label>

          <CopyGtfsCourse
            onCopy={({ line, stops, path }) => {
              if (draftStops.length && !confirm("Zastąpić przystanki szkicu całym kursem?")) return;
              setDraft((d) => ({
                ...d,
                line: d.line || line,
                path,
                points: stops.map(({ id, name, lat, lon }) => ({ stopId: id, name, lat, lon })),
                viaPoints: [],
              }));
              reset();
              if (!path) recalc();
              setUndo(null);
              onPickActiveChange(false);
              onToast(`Skopiowano ${stops.length} przystanków linii ${line}.`);
            }}
          />
          {draftStops.length >= 2 && (
            <button
              type="button"
              data-testid="new-route-reverse-stops"
              onClick={reverseStops}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-raised px-3 py-2 text-2sm font-extrabold text-ink"
              title="Odwraca przystanki w tym szkicu; zapisana trasa pozostaje bez zmian"
            >
              <RefreshCw className="h-4 w-4" /> Odwróć kolejność przystanków
            </button>
          )}
          {!geometryEditor.active && draftStops.length >= 2 && (
            <button
              type="button"
              data-testid="new-route-geometry-edit"
              onClick={() => {
                setRoadMode(false);
                geometryEditor.start();
              }}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-brand/40 bg-brand-soft px-3 py-2 text-2sm font-extrabold text-brand-ink"
            >
              <MousePointerClick className="h-4 w-4" /> Edytuj punkty geometrii (zakręty)
            </button>
          )}
          {geometryEditor.active && (
            <section
              className="grid gap-2 rounded-xl border border-brand/30 bg-surface p-3"
              aria-label="Edycja punktów geometrii trasy"
              data-testid="new-route-geometry-editor"
            >
              <div>
                <h3 className="text-2sm font-extrabold text-ink">Punkty geometrii trasy</h3>
                <p className="text-tiny text-mute">
                  Zaznacz wiele wierzchołków zakrętu ramką, usuń je lub przesuń. Przystanki, punkty
                  pośrednie OSRM i końce trasy są fioletowe i chronione.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  data-testid="new-route-geometry-mode-vertices"
                  aria-pressed={geometryEditor.mode === "vertices"}
                  onClick={() => geometryEditor.changeMode("vertices")}
                  className={cn(
                    "flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-tiny font-bold",
                    geometryEditor.mode === "vertices"
                      ? "bg-brand text-on-brand"
                      : "bg-raised text-ink",
                  )}
                >
                  <MousePointerClick className="h-3.5 w-3.5" /> Przesuń
                </button>
                <button
                  type="button"
                  data-testid="new-route-geometry-mode-delete"
                  aria-pressed={geometryEditor.mode === "delete"}
                  onClick={() => geometryEditor.changeMode("delete")}
                  className={cn(
                    "flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-tiny font-bold",
                    geometryEditor.mode === "delete"
                      ? "bg-red-600 text-white"
                      : "bg-raised text-ink",
                  )}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Usuń
                </button>
                <button
                  type="button"
                  data-testid="new-route-geometry-mode-box-delete"
                  aria-pressed={geometryEditor.mode === "box-delete"}
                  onClick={() => geometryEditor.changeMode("box-delete")}
                  className={cn(
                    "flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-tiny font-bold",
                    geometryEditor.mode === "box-delete"
                      ? "bg-red-600 text-white"
                      : "bg-raised text-ink",
                  )}
                >
                  <BoxSelect className="h-3.5 w-3.5" /> Ramka
                </button>
              </div>
              <p className="text-tiny text-mute">
                {geometryEditor.mode === "vertices"
                  ? "Przeciągnij zwykły punkt, aby ułożyć zakręt. Kliknij linię, aby dodać punkt."
                  : geometryEditor.mode === "delete"
                    ? "Kliknij punkt, aby go usunąć. Shift + ramka zaznacza wiele punktów."
                    : "Przeciągnij ramkę po mapie. Shift + ramka dodaje do zaznaczenia; Delete usuwa, Esc odznacza."}
              </p>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  data-testid="new-route-geometry-simplify"
                  disabled={(draft.path?.length ?? geometryAnchors.length) <= 4}
                  onClick={geometryEditor.simplify}
                  className="flex items-center justify-center gap-1 rounded-lg border border-line bg-raised px-2 py-2 text-tiny font-bold text-ink disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Uprość geometrię (8 m)
                </button>
                <button
                  type="button"
                  onClick={geometryEditor.fit}
                  className="rounded-lg border border-line bg-raised px-2 py-2 text-tiny font-bold text-ink"
                >
                  Dopasuj widok
                </button>
                <button
                  type="button"
                  data-testid="new-route-geometry-undo"
                  disabled={!geometryEditor.canUndo}
                  onClick={geometryEditor.undo}
                  className="flex items-center justify-center gap-1 rounded-lg border border-line bg-raised px-2 py-2 text-tiny font-bold text-ink disabled:opacity-40"
                >
                  <Undo2 className="h-3.5 w-3.5" /> Cofnij ({geometryEditor.historyCount})
                </button>
                <button
                  type="button"
                  data-testid="new-route-geometry-redo"
                  disabled={!geometryEditor.canRedo}
                  onClick={geometryEditor.redo}
                  className="flex items-center justify-center gap-1 rounded-lg border border-line bg-raised px-2 py-2 text-tiny font-bold text-ink disabled:opacity-40"
                >
                  <Redo2 className="h-3.5 w-3.5" /> Ponów
                </button>
              </div>
              <button
                type="button"
                data-testid="new-route-geometry-rebuild"
                onClick={() => {
                  geometryEditor.exit();
                  recalcWithRoad();
                }}
                className="rounded-lg border border-brand/30 bg-brand-soft px-3 py-2 text-tiny font-extrabold text-brand-ink"
              >
                Ułóż geometrię według przystanków (OSRM)
              </button>
              {geometryEditor.selected.length > 0 && (
                <button
                  type="button"
                  data-testid="new-route-geometry-delete-selected"
                  onClick={geometryEditor.deleteSelected}
                  className="flex items-center justify-center gap-1 rounded-lg bg-red-600 px-3 py-2 text-2sm font-extrabold text-white"
                >
                  <Trash2 className="h-4 w-4" /> Usuń zaznaczone ({geometryEditor.selected.length})
                </button>
              )}
              <button
                type="button"
                data-testid="new-route-geometry-exit"
                onClick={geometryEditor.exit}
                className="rounded-lg bg-raised px-3 py-2 text-2sm font-bold text-ink"
              >
                Zakończ edycję geometrii
              </button>
            </section>
          )}
          {controls}
          <section
            className="grid gap-2 rounded-xl border border-line bg-surface p-3"
            aria-label="Punkty pośrednie dla OSRM"
            data-testid="new-route-via-points"
          >
            <div>
              <h3 className="text-2sm font-extrabold">Punkty pośrednie OSRM</h3>
              <p className="text-tiny text-mute">
                Prowadzą trasę przez wybrane miejsca w kolejności wskazywania, ale nie są
                przystankami. Możesz dodawać wiele punktów i przesuwać istniejące. Po zakończeniu
                wybierania przeciągnij linię na mapie, aby zmienić przebieg trasy.
              </p>
            </div>
            <label className="grid gap-1 text-tiny font-bold text-ink">
              Odcinek dla punktu z mapy
              <select
                data-testid="new-route-via-leg"
                className="rounded-lg border border-line bg-surface p-2 text-2sm font-normal"
                value={String(viaLegIndex)}
                onChange={(event) =>
                  setViaLegIndex(
                    event.target.value === "auto" ? "auto" : Number(event.target.value),
                  )
                }
              >
                <option value="auto">Automatycznie — według rzeczywistej trasy</option>
                {draftStops.slice(0, -1).map((stop, index) => (
                  <option key={index} value={index}>
                    {index + 1}. {stop.name} → {draftStops[index + 1].name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              data-testid="new-route-via-pick-toggle"
              aria-pressed={viaPickActive}
              disabled={
                draftStops.length < 2 ||
                (!viaPickActive &&
                  viaEditIndex === null &&
                  (draft.viaPoints ?? []).length >= MAX_NEW_ROUTE_VIA_POINTS)
              }
              onClick={() => {
                if (viaPickActive) {
                  onViaPickActiveChange(false);
                  setViaLegIndex("auto");
                  // Finishing via selection must also make the route draggable.
                  // On mobile onEditMap opens the map editing mode; on desktop
                  // it keeps the sidebar available while re-enabling the line.
                  setRoadMode(false);
                  onEditMap();
                  return;
                }
                onPickActiveChange(false);
                startViaPick(null);
                onToast(
                  "Kliknij na mapie miejsca, przez które ma prowadzić OSRM. Tryb dodawania pozostanie aktywny.",
                );
              }}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-2sm font-extrabold disabled:opacity-50",
                viaPickActive ? "bg-brand text-on-brand" : "bg-raised text-ink",
              )}
            >
              <MapPin className="h-4 w-4" />
              {viaPickActive
                ? viaEditIndex === null
                  ? "Zakończ punkty i edytuj trasę"
                  : "Zakończ przesuwanie i edytuj trasę"
                : "Dodaj punkt z mapy"}
            </button>
            {(draft.viaPoints ?? []).length >= MAX_NEW_ROUTE_VIA_POINTS && (
              <p className="text-tiny text-mute">
                Osiągnięto limit {MAX_NEW_ROUTE_VIA_POINTS} punktów pośrednich.
              </p>
            )}
            {(draft.viaPoints ?? []).length > 0 && (
              <ul className="grid gap-1.5">
                {(draft.viaPoints ?? []).map((via, index) => {
                  const start = draftStops[via.legIndex];
                  const end = draftStops[via.legIndex + 1];
                  return (
                    <li
                      key={`${via.legIndex}-${via.lat}-${via.lon}-${index}`}
                      className="flex items-center gap-2 rounded-lg bg-raised px-2 py-1.5 text-tiny"
                    >
                      <span className="min-w-0 flex-1">
                        <b>Punkt {index + 1}</b> · {start?.name ?? "przystanek"} →{" "}
                        {end?.name ?? "przystanek"}
                        <span className="block text-mute">
                          {via.lat.toFixed(5)}, {via.lon.toFixed(5)} · tylko OSRM
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-label={`Przesuń punkt pośredni ${index + 1}`}
                        title="Kliknij, a potem wskaż nowe miejsce na mapie"
                        onClick={() => {
                          onPickActiveChange(false);
                          startViaPick(index);
                          onToast("Kliknij na mapie nową lokalizację punktu pośredniego.");
                        }}
                        className="rounded-md p-1 text-mute hover:text-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Usuń punkt pośredni ${index + 1}`}
                        onClick={() => removeViaPoint(index)}
                        className="rounded-md p-1 text-mute hover:text-ink"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {placement}
          <CustomStop onPick={onPickActiveChange} onAdd={addPoint} />
          <input
            className="rounded-lg border border-line bg-surface p-2 text-body"
            placeholder="Wyszukaj przystanek po nazwie"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {matches.map((p) => (
            <button
              type="button"
              key={p.stopId}
              className="rounded-lg bg-raised p-2 text-left text-2sm"
              onClick={() => {
                addPoint(p);
                setQuery("");
              }}
            >
              + {p.name} · {p.stopId}
            </button>
          ))}
          <button
            type="button"
            onClick={() => onPickActiveChange(!pickActive)}
            data-testid="new-route-pick-toggle"
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-2sm font-extrabold",
              pickActive ? "bg-brand text-on-brand" : "bg-raised text-ink",
            )}
          >
            <MapPin className="h-4 w-4" />
            {pickActive ? "Zakończ zaznaczanie" : "Zaznacz przystanki na mapie"}
          </button>
          <p className="-mt-1 text-tiny text-mute">
            Przystanki: {draftStops.length}. „Zacznij tutaj” i „Zakończ tutaj” skracają kurs do
            wskazanego przystanku.
          </p>

          <p className="text-mini">
            Otwórz opcje przystanku i zaznacz „{SOMETIMES_STOP_LABEL}”, aby wyróżnić odpowiednie
            odcinki na mapie i w PDF. Przeciągnij numer przystanku lub chwyć linię między
            przystankami, aby poprawić przebieg.
          </p>
          {draftStops.length >= 2 && (
            <button
              type="button"
              data-testid="new-route-edit-map"
              className="rounded-lg bg-brand p-2 text-2sm font-bold text-on-brand"
              onClick={() => {
                if (geometryEditor.active) geometryEditor.exit();
                setRoadMode(false);
                onEditMap();
              }}
            >
              Edytuj przebieg na mapie
            </button>
          )}
          {undo && !geometryEditor.active && (
            <button
              type="button"
              onClick={() => {
                reset();
                setDraft((d) => ({
                  ...d,
                  points: undo.points,
                  path: undo.path,
                  viaPoints: undo.viaPoints ?? [],
                }));
                setUndo(null);
              }}
            >
              Cofnij zmianę
            </button>
          )}
          {draftStopEntries.length === 0 ? (
            <p className="text-tiny text-mute">
              Dodaj pierwszy przystanek z mapy lub wyszukiwarki.
            </p>
          ) : (
            <StopTiles
              items={draftStops}
              onChange={changeDraftStopOrder}
              testId="new-route-draft-point"
            >
              {(point, index) => (
                <>
                  {[-1, 1].map((delta) => (
                    <button
                      key={delta}
                      className="p-2 disabled:opacity-30"
                      type="button"
                      disabled={!draftStopEntries[index + delta]}
                      aria-label={delta < 0 ? "Przesuń wyżej" : "Przesuń niżej"}
                      onClick={() => moveDraftStop(index, index + delta)}
                    >
                      {delta < 0 ? "↑" : "↓"}
                    </button>
                  ))}
                  <button
                    type="button"
                    aria-label={`Usuń przystanek ${point.name}`}
                    onClick={() => removePoint(draftStopEntries[index]?.sourceIndex ?? index)}
                    className="rounded-md p-1 text-mute hover:text-ink"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                  <label className="flex items-center gap-1.5 text-mini font-semibold text-ink">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-brand"
                      data-testid="new-route-stop-sometimes"
                      aria-label={`Oznacz przystanek ${point.name}: ${SOMETIMES_STOP_LABEL}`}
                      checked={point.sometimes === true}
                      onChange={() => {
                        setUndo(draft);
                        setDraft((current) => ({
                          ...current,
                          path: undefined,
                          variantPaths: undefined,
                          points: current.points.map((candidate, pointIndex) =>
                            pointIndex === (draftStopEntries[index]?.sourceIndex ?? index)
                              ? { ...candidate, sometimes: !candidate.sometimes }
                              : candidate,
                          ),
                        }));
                        recalc();
                      }}
                    />
                    {SOMETIMES_STOP_LABEL}
                  </label>
                  {index > 0 && index < draftStops.length - 1 && (
                    <div className="flex w-full justify-end gap-3 text-mini text-brand-ink">
                      <button
                        type="button"
                        onClick={() =>
                          changeOrder(
                            draft.points.slice(draftStopEntries[index]?.sourceIndex ?? index),
                          )
                        }
                      >
                        Zacznij tutaj
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          changeOrder(
                            draft.points.slice(
                              0,
                              (draftStopEntries[index]?.sourceIndex ?? index) + 1,
                            ),
                          )
                        }
                      >
                        Zakończ tutaj
                      </button>
                    </div>
                  )}
                </>
              )}
            </StopTiles>
          )}

          <button
            type="button"
            data-testid="save-local-route"
            className="rounded-lg bg-brand p-3 text-2sm font-bold text-on-brand disabled:opacity-50"
            disabled={pending || saving || draftStops.length < 2 || !draft.line.trim()}
            onClick={() => {
              if (!local.save(draftId, draft)) {
                onToast("Nie udało się zapisać trasy. Sprawdź wolne miejsce w przeglądarce.");
                return;
              }
              backup.discard(draftId);
              setEditing(false);
              setViewing(null);
              setSaved(null);
              onPickActiveChange(false);
              onToast("Zapisano na urządzeniu. Trasa nie została udostępniona.");
            }}
          >
            Zapisz bez udostępniania
          </button>
          <p className="text-mini text-mute">Tylko w tej przeglądarce. Bez klucza i bez linku.</p>
          <details>
            <summary className="cursor-pointer text-2sm font-bold">
              Publikacja dla wszystkich
            </summary>
            <div className="mt-2 grid gap-2">
              {showKey || !plannerKey ? (
                <div className="rounded-xl border border-line bg-surface p-3">
                  <p className="flex items-center gap-1.5 text-tiny font-extrabold text-ink">
                    <Unlock className="h-3.5 w-3.5" /> Klucz planisty
                  </p>
                  <p className="mt-1 text-tiny text-mute">
                    Klucz planisty to sekret serwera Cloudflare (PLANNER_WRITE_KEY). Potrzebujesz go
                    do publikacji, nie do zapisu na urządzeniu.
                  </p>
                  <input
                    type="password"
                    value={plannerKey}
                    onChange={(event) => setPlannerKey(event.target.value)}
                    onBlur={() => writePlannerKey(plannerKey)}
                    placeholder="wklej klucz planisty"
                    data-testid="new-route-planner-key"
                    className="mt-2 w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-body text-ink"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowKey(true)}
                  className="w-fit text-tiny text-mute underline"
                >
                  Zmień klucz planisty
                </button>
              )}

              <button
                type="button"
                onClick={() => void submit()}
                disabled={pending || saving || draftStops.length < 2 || !draft.line.trim()}
                data-testid="new-route-save"
                className="flex items-center justify-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-2sm font-extrabold text-on-brand disabled:opacity-45"
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                {draft.slug ? "Opublikuj zmiany" : "Opublikuj i utwórz link"}
              </button>
            </div>
          </details>
          {draftStops.length < 2 && (
            <p className="text-tiny text-mute">Potrzebne są co najmniej dwa przystanki.</p>
          )}
        </div>
      ) : (
        /* ─────── Lista tras ─────── */
        <div className="flex flex-col gap-2">
          {isPlanner && local.routes.length > 0 && (
            <section className="grid gap-2">
              <h3 className="font-bold text-2sm">Moje trasy · na urządzeniu</h3>
              {local.routes.map(({ id, value }) => {
                const stops = routeStops(value.points);
                return (
                  <div key={id} className="flex gap-2 rounded-xl border border-line p-2 text-2sm">
                    <button
                      type="button"
                      className="flex-1 text-left font-bold text-brand-ink"
                      onClick={() => {
                        const newer = backup.records.find((x) => x.id === id);
                        resume(id, newer?.value ?? value);
                      }}
                    >
                      Edytuj · {value.line} · {stops.length} przyst.
                      <br />
                      {stops[0]?.name} → {stops.at(-1)?.name}
                    </button>
                    <button
                      type="button"
                      aria-label="Usuń lokalną trasę"
                      onClick={() => local.remove(id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </section>
          )}
          {isPlanner &&
            backup.records.map(({ id, value }) => {
              const stops = routeStops(value.points);
              return (
                <div
                  key={id}
                  className="flex items-center gap-2 rounded-xl border border-line bg-surface p-2"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 break-words p-2 text-left text-2sm font-bold text-brand-ink"
                    onClick={() => resume(id, value)}
                  >
                    Wznów szkic · {value.line || "Bez nazwy"} · {stops.length} przyst.
                    <br />
                    {stops[0]?.name} → {stops.at(-1)?.name}
                  </button>
                  <button
                    type="button"
                    aria-label="Usuń lokalny szkic"
                    className="p-2"
                    onClick={() => {
                      if (confirm("Usunąć szkic z urządzenia? Nie zmieni to opublikowanej trasy."))
                        backup.discard(id);
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          {isPlanner && showKey && (
            <label className="grid gap-1 rounded-xl border border-line bg-surface p-3 text-tiny font-bold text-ink">
              Klucz planisty do usuwania
              <input
                type="password"
                value={plannerKey}
                onChange={(event) => setPlannerKey(event.target.value)}
                onBlur={() => {
                  writePlannerKey(plannerKey);
                  if (plannerKey.trim()) setShowKey(false);
                }}
                placeholder="wklej klucz planisty"
                data-testid="new-route-planner-key"
                className="w-full rounded-lg border border-line bg-raised px-2 py-1.5 text-body font-normal text-ink"
              />
            </label>
          )}
          {isPlanner && (
            <button
              type="button"
              onClick={startNew}
              data-testid="new-route-create"
              className="flex items-center justify-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-2sm font-extrabold text-on-brand"
            >
              <Plus className="h-4 w-4" /> Narysuj nową trasę
            </button>
          )}

          {isPlanner && (
            <PrivateLines
              base={apiBase}
              initialKey={plannerKey}
              onPreview={onPreviewRoute}
              onMap={onEditMap}
              pickActive={pickActive}
              onPick={onPickActiveChange}
            />
          )}
          {load.state === "loading" && (
            <p className="flex items-center justify-center gap-1.5 p-4 text-2sm text-mute">
              <Loader2 className="h-4 w-4 animate-spin" /> Wczytywanie tras…
            </p>
          )}

          {load.state === "error" && (
            <div
              role="alert"
              data-testid="new-routes-unavailable"
              className="rounded-xl border border-amber-500/70 bg-amber-50 p-3 text-tiny text-ink dark:bg-amber-950/40"
            >
              <p className="font-bold">Nie udało się pobrać listy tras z serwera.</p>
              <p className="mt-1">
                Link do konkretnej trasy nadal może działać — spróbuj go otworzyć albo odśwież.
              </p>
              <button
                type="button"
                onClick={() => void refresh()}
                className="mt-2 flex items-center gap-1 font-bold underline"
              >
                <RefreshCw className="h-3 w-3" /> Spróbuj ponownie
              </button>
            </div>
          )}

          {load.state === "ready" && !load.dbConfigured && (
            <div className="rounded-xl border border-line bg-surface p-3 text-tiny text-mute">
              Serwer nie ma podpiętej bazy, więc trasy nie są nigdzie zapisywane.
            </div>
          )}

          {load.state === "ready" && routes.length === 0 && (
            <div className="rounded-xl border border-line bg-surface p-5 text-center">
              <RouteIcon className="mx-auto h-7 w-7 text-mute/60" />
              <p className="mt-2 text-2sm font-bold text-ink">Nie ma jeszcze żadnej nowej trasy</p>
              <p className="mt-1 text-tiny text-mute">
                {isPlanner
                  ? "Narysuj pierwszą trasę i udostępnij ją linkiem lub kodem QR."
                  : "Gdy planista opublikuje trasę, pojawi się tutaj."}
              </p>
            </div>
          )}

          {routes.length > 0 && (
            <>
              <p className="text-tiny text-mute" data-testid="new-routes-group">
                Grupa: {NEW_ROUTES_GROUP} · {routes.length}{" "}
                {routes.length === 1 ? "trasa" : "trasy"}
              </p>
              {isPlanner && (
                <p className="-mt-1 text-mini text-mute">
                  Przeciągnij uchwyt, aby zmienić kolejność. Przesuń kafelek w prawo, aby odsłonić
                  czerwony kosz — kliknij go, aby trwale usunąć trasę.
                </p>
              )}
              <DndContext
                sensors={routeSortSensors}
                collisionDetection={closestCenter}
                accessibility={{
                  screenReaderInstructions: {
                    draggable:
                      "Spacja rozpoczyna przenoszenie trasy. Użyj strzałek i zatwierdź spacją. Escape anuluje.",
                  },
                  announcements: {
                    onDragStart: ({ active }) =>
                      `Przenosisz trasę ${routes.find((route) => route.slug === String(active.id))?.line ?? ""}.`,
                    onDragOver: ({ over }) =>
                      over
                        ? `Pozycja ${routes.findIndex((route) => route.slug === String(over.id)) + 1}`
                        : undefined,
                    onDragEnd: ({ over }) =>
                      over
                        ? `Nowa pozycja: ${routes.findIndex((route) => route.slug === String(over.id)) + 1}`
                        : "Bez zmian",
                    onDragCancel: () => "Anulowano przenoszenie.",
                  },
                }}
                onDragEnd={({ active, over }) => {
                  if (!over || active.id === over.id || savingOrder || deletingSlug) return;
                  const from = routes.findIndex((route) => route.slug === String(active.id));
                  const to = routes.findIndex((route) => route.slug === String(over.id));
                  if (from < 0 || to < 0) return;
                  void persistRouteOrder(arrayMove(routes, from, to));
                }}
              >
                <SortableContext
                  items={routes.map((route) => route.slug)}
                  strategy={verticalListSortingStrategy}
                >
                  <ol className="grid gap-2">
                    {routes.map((route) => (
                      <NewRouteCard
                        key={route.slug}
                        route={route}
                        isPlanner={isPlanner}
                        disabled={savingOrder || deletingSlug !== null}
                        deleting={deletingSlug === route.slug}
                        onSelect={() => {
                          void selectRoute(route);
                        }}
                        onDelete={() => void removeSharedRoute(route, true)}
                      />
                    ))}
                  </ol>
                </SortableContext>
              </DndContext>
            </>
          )}

          {isPlanner && routes.length > 0 && (
            <button
              type="button"
              onClick={() => void refresh()}
              className="mt-1 flex items-center justify-center gap-1 text-tiny text-mute underline"
            >
              <RefreshCw className="h-3 w-3" /> Odśwież listę
            </button>
          )}

          {routes.length > 0 && !isPlanner && (
            <p className="text-tiny text-mute">
              Wybierz trasę, żeby zobaczyć jej przebieg na mapie.
            </p>
          )}
        </div>
      )}
      {printOpen && printData && (
        <Suspense fallback={null}>
          <PdfExportDialog
            open={printOpen}
            onClose={() => setPrintOpen(false)}
            route={printData.route}
            waypoints={printData.waypoints}
            metrics={printData.metrics}
            vehicle={printData.vehicle}
            routeReady={Boolean(printData)}
            documentContext={printData.documentContext}
          />
        </Suspense>
      )}
    </div>
  );
}
