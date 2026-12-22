import { useCallback, useEffect, useRef, useState } from "react";
import type { Adjustment, Coord } from "@/lib/routeDrag";
import { pathHasOrderedPoints, routeThroughStopsViaOsrm } from "@/lib/routeEditorGeometry";
import { distanceCoords } from "@/lib/core/spatial";
import { routeStopAnchors } from "@/lib/routeProgress";
import {
  normalizeRouteDraftGeometry,
  orderRouteViaPoints,
  type NewRouteViaPoint,
} from "@/lib/newRouteGeometry";
import { routeStops } from "@/lib/routePointModel";

type Stop = { name: string; lat?: number; lon?: number; isStop?: boolean };
type CompleteStop = Stop & { lat: number; lon: number };

function interleaveStopVias(
  stops: readonly { lat: number; lon: number }[],
  viaPoints: readonly NewRouteViaPoint[],
): Array<{ lat: number; lon: number }> {
  const ordered: Array<{ lat: number; lon: number }> = [];
  for (let index = 0; index < stops.length; index += 1) {
    ordered.push(stops[index]);
    if (index >= stops.length - 1) continue;
    for (const via of viaPoints) {
      if (via.legIndex === index) ordered.push({ lat: via.lat, lon: via.lon });
    }
  }
  return ordered;
}

function isCompleteStop(item: Stop): item is CompleteStop {
  return (
    typeof item.lat === "number" &&
    Number.isFinite(item.lat) &&
    typeof item.lon === "number" &&
    Number.isFinite(item.lon)
  );
}

/**
 * `useRoadEditor` works with real-stop legs, while the draft can also contain
 * embedded geometry anchors. Normalize only for routing; the caller keeps the
 * original raw array for Leaflet adjustments and persistence.
 */
function prepareRoadEditorItems(items: readonly Stop[], viaPoints: readonly NewRouteViaPoint[]) {
  if (!items.every(isCompleteStop)) {
    return { stops: routeStops(items), vias: [...viaPoints], raw: [...items] };
  }
  const normalized = normalizeRouteDraftGeometry(items, viaPoints);
  return {
    stops: routeStops(normalized.points),
    vias: normalized.viaPoints,
    raw: normalized.points,
  };
}

function nearestPathVertex(path: readonly Coord[], target: Coord): number {
  let nearest = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  path.forEach((point, index) => {
    const distance = distanceCoords(target[0], target[1], point[0], point[1]);
    if (distance < nearestDistance) {
      nearest = index;
      nearestDistance = distance;
    }
  });
  return nearest;
}

/** Join path pieces without dropping a road-snapped endpoint. */
function joinRoadPaths(parts: readonly (readonly Coord[])[]): Coord[] {
  const merged: Coord[] = [];
  for (const part of parts) {
    if (!part.length) continue;
    if (!merged.length) {
      merged.push(...part);
      continue;
    }
    const previous = merged[merged.length - 1];
    const first = part[0];
    const skip = distanceCoords(previous[0], previous[1], first[0], first[1]) < 0.5 ? 1 : 0;
    merged.push(...part.slice(skip));
  }
  return merged;
}

export function placeStop<T>(items: T[], item: T, action: string) {
  const next = items.slice();
  if (action === "start") next.splice(0, 1, item);
  else if (action === "end") next.splice(Math.max(0, next.length - 1), 1, item);
  else if (action === "prepend") next.unshift(item);
  else if (action.startsWith("after:")) next.splice(Number(action.slice(6)) + 1, 0, item);
  else next.push(item);
  return next;
}
// eslint-disable-next-line react-refresh/only-export-components -- wewnętrzny komponent zwracany jako element JSX z useRoadEditor; plik eksportuje tylko funkcje, HMR konsumentów przeładowuje cały moduł
function Placement({
  items,
  value,
  change,
}: {
  items: Stop[];
  value: string;
  change: (v: string) => void;
}) {
  return (
    <div className="grid min-w-0 gap-2">
      {items.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {["start", "end"].map((key, i) => (
            <button
              type="button"
              key={key}
              aria-pressed={value === key}
              className={
                value === key
                  ? "rounded-lg bg-brand p-2 text-2sm font-bold text-on-brand"
                  : "rounded-lg bg-raised p-2 text-2sm font-bold"
              }
              onClick={() => change(value === key ? "append" : key)}
            >
              {i ? "Zmień koniec" : "Zmień początek"}
            </button>
          ))}
        </div>
      )}
      <label className="grid min-w-0 gap-1 text-2sm font-bold">
        Co zrobić z wybranym przystankiem?
        <select
          className="w-full rounded-lg border border-line bg-surface p-2"
          value={value}
          onChange={(e) => change(e.target.value)}
        >
          <option value="append">Dodaj na końcu</option>
          <option value="prepend">Dodaj przed początkiem</option>
          {items.length > 0 && (
            <>
              <option value="start">Zmień początek: {items[0].name}</option>
              <option value="end">Zmień koniec: {items[items.length - 1].name}</option>
            </>
          )}
          {items.slice(0, -1).map((s, i) => (
            <option key={i} value={"after:" + i}>
              Wstaw po {i + 1}. {s.name}
            </option>
          ))}
        </select>
      </label>
      {(value === "start" || value === "end") && (
        <p className="text-mini text-brand-ink">
          Wyszukaj nowy przystanek lub wybierz go na mapie. Pozostałe przystanki zostaną na liście.
        </p>
      )}
    </div>
  );
}
export function useRoadEditor(
  items: Stop[],
  path: Coord[] | undefined,
  apply: (p: Coord[]) => void,
  viaPoints: readonly NewRouteViaPoint[] = [],
  continueStraight = true,
  preserveViaOrder = false,
) {
  const [mode, setMode] = useState(true),
    [action, setAction] = useState("append");
  const [request, setRequest] = useState<{ drag?: Adjustment } | null>(null);
  const [status, setStatus] = useState("");
  const [snapped, setSnapped] = useState<boolean | null>(null);
  const commit = useRef(apply);
  const pathRef = useRef(path);
  const snappedRef = useRef(snapped);
  pathRef.current = path;
  snappedRef.current = snapped;
  const requestSequence = useRef(0);
  useEffect(() => {
    commit.current = apply;
  }, [apply]);
  useEffect(() => {
    // A path supplied by a saved record or a GTFS shape is already geometry;
    // its quality is unknown until the next explicit recalculation.
    if (path && snapped === null) setSnapped(true);
  }, [path, snapped]);
  const prepared = prepareRoadEditorItems(items, viaPoints);
  const stopItems = prepared.stops;
  const signature = JSON.stringify({
    stops: stopItems.map((stop) => [stop.lat, stop.lon]),
    viaPoints: prepared.vias.map((via) => [via.lat, via.lon, via.legIndex]),
    raw: prepared.raw.map((point) => [point.lat, point.lon, point.isStop === false]),
  });
  const pending = !!request && mode && stopItems.length >= 2;
  useEffect(() => {
    if (!request || !mode) return;
    const snapshot = JSON.parse(signature) as {
      stops: Coord[];
      viaPoints: Array<[number, number, number]>;
      raw: Array<[number, number, boolean]>;
    };
    const coords = snapshot.stops;
    if (coords.length < 2) {
      setRequest(null);
      setStatus("");
      setSnapped(null);
      return;
    }
    if (
      coords.some((p) => !p.every(Number.isFinite)) ||
      snapshot.raw.some(([lat, lon]) => !Number.isFinite(lat) || !Number.isFinite(lon)) ||
      snapshot.viaPoints.some(([lat, lon]) => !Number.isFinite(lat) || !Number.isFinite(lon))
    ) {
      setRequest(null);
      setStatus("Brak współrzędnych przystanku. Wybierz go ponownie.");
      setSnapped(false);
      return;
    }
    const abort = new AbortController();
    const sequence = ++requestSequence.current;
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled || sequence !== requestSequence.current) return;
      const stops = coords.map(([lat, lon]) => ({ lat, lon }));
      const vias = snapshot.viaPoints.map(([lat, lon, legIndex]) => ({ lat, lon, legIndex }));
      const drag = request.drag;
      const draggedVia = drag?.via;
      const orderedVias = orderRouteViaPoints(
        stops,
        vias,
        drag?.original ?? pathRef.current ?? undefined,
        preserveViaOrder,
      );
      const rawStops = snapshot.raw.map(([lat, lon, geometryOnly]) => ({
        lat,
        lon,
        isStop: geometryOnly ? (false as const) : undefined,
      }));
      const firstRawStop = rawStops.findIndex((point) => point.isStop !== false);
      let lastRawStop = rawStops.length - 1;
      while (lastRawStop >= 0 && rawStops[lastRawStop].isStop === false) lastRawStop -= 1;
      const leading = firstRawStop > 0 ? rawStops.slice(0, firstRawStop) : [];
      const trailing = lastRawStop >= 0 ? rawStops.slice(lastRawStop + 1) : [];
      const allRouteStops = [...leading, ...interleaveStopVias(stops, orderedVias), ...trailing];
      const fullFallback = allRouteStops.map(({ lat, lon }): Coord => [lat, lon]);
      const hasGeometryAnchors =
        orderedVias.length > 0 || leading.length > 0 || trailing.length > 0;
      const requireOrderedAnchors = preserveViaOrder || hasGeometryAnchors;
      let routeStops = allRouteStops;
      let before: Coord[] = [],
        after: Coord[] = [];
      // Route just the affected stop leg when pulling a line, leaving other GTFS legs intact.
      if (drag && drag.stop === undefined) {
        const original = drag.original ?? drag.path;
        // Map drags always provide `vertex`; coordinate lookup keeps adjustments
        // from other callers compatible (array identity is not stable here).
        const movedVertex =
          drag.vertex ??
          drag.path.findIndex(
            ([lat, lon]) =>
              Math.abs(lat - drag.position[0]) < 1e-8 && Math.abs(lon - drag.position[1]) < 1e-8,
          );
        const k = Math.max(1, movedVertex);
        // During editing a freehand/snap-to-road preview may be farther from a
        // stop than the stricter 250 m limit used for live vehicle matching.
        // We still need ordered anchors so dragging any road segment can route
        // through the adjacent stops instead of becoming a no-op.
        const anchors = routeStopAnchors(original, stops, Number.POSITIVE_INFINITY);
        if (anchors) {
          // Anchors describe segment starts. A stop exactly on the next vertex
          // still belongs to the preceding leg when a via point is inserted.
          const vertices = anchors.map((n, i) => {
            const s = stops[i];
            const distance = (j: number) =>
              distanceCoords(s.lat, s.lon, original[j][0], original[j][1]);
            return distance(n + 1) < distance(n) ? n + 1 : n;
          });
          let right = vertices.findIndex((n, i) => i > 0 && n >= k);
          if (right < 0) right = stops.length - 1;
          let left = right - 1;
          if (
            draggedVia &&
            Number.isInteger(draggedVia.legIndex) &&
            draggedVia.legIndex >= 0 &&
            draggedVia.legIndex < stops.length - 1
          ) {
            left = draggedVia.legIndex;
            right = left + 1;
          }
          before = left === 0 ? [] : original.slice(0, vertices[left]);
          after = right === stops.length - 1 ? [] : original.slice(vertices[right] + 1);
          const segmentVias = orderedVias.filter(
            (via) =>
              via.legIndex === left &&
              (!draggedVia ||
                Math.abs(via.lat - draggedVia.lat) > 1e-8 ||
                Math.abs(via.lon - draggedVia.lon) > 1e-8 ||
                via.legIndex !== draggedVia.legIndex),
          );
          const segmentAnchors = [
            {
              point: [stops[left].lat, stops[left].lon] as Coord,
              pathIndex: vertices[left],
              order: 0,
            },
            ...segmentVias.map((via, index) => ({
              point: [via.lat, via.lon] as Coord,
              pathIndex: nearestPathVertex(original, [via.lat, via.lon]),
              order: index + 1,
            })),
            {
              point: drag.position,
              pathIndex: k,
              order: (draggedVia ? segmentVias.length : orderedVias.length) + 1,
            },
            {
              point: [stops[right].lat, stops[right].lon] as Coord,
              pathIndex: vertices[right],
              order: (draggedVia ? segmentVias.length : orderedVias.length) + 2,
            },
          ].sort((a, b) => a.pathIndex - b.pathIndex || a.order - b.order);
          routeStops = segmentAnchors.map(({ point }) => ({ lat: point[0], lon: point[1] }));
        } else {
          if (cancelled || sequence !== requestSequence.current) return;
          setStatus("Nie udało się ustalić przystanków trasy. Spróbuj przeliczyć całą trasę.");
          setSnapped(false);
          setRequest(null);
          return;
        }
      }
      const fallback = routeStops.map(({ lat, lon }): Coord => [lat, lon]);
      const previousPath = pathRef.current ? [...pathRef.current] : undefined;
      const previousSnapped = snappedRef.current;
      try {
        const result = await routeThroughStopsViaOsrm(routeStops, abort.signal, undefined, {
          continueStraight: continueStraight && !hasGeometryAnchors,
        });
        if (cancelled || abort.signal.aborted || sequence !== requestSequence.current) return;
        const complete = result.totalChunks > 0 && result.snappedChunks === result.totalChunks;
        const partial = result.snappedChunks > 0 && !complete;
        const keepPrevious = !drag && !complete && !partial && (previousPath?.length ?? 0) >= 2;
        const candidatePath =
          drag && !complete && !partial && drag.path.length >= 2
            ? drag.path
            : keepPrevious
              ? previousPath!
              : joinRoadPaths([before, result.path.length >= 2 ? result.path : fallback, after]);
        // Never keep an old road shape merely because OSRM failed: if it does
        // not visit the current stops and via anchors, use the complete straight
        // fallback which does. This also covers a via added in the same event.
        const nextPath =
          requireOrderedAnchors && !pathHasOrderedPoints(candidatePath, fullFallback)
            ? fullFallback
            : candidatePath;
        const usedFullFallback = nextPath !== candidatePath;
        if (nextPath.length >= 2) commit.current(nextPath);
        setSnapped(usedFullFallback ? false : keepPrevious ? previousSnapped : complete);
        setStatus(
          usedFullFallback
            ? "Przeliczono ciągły szkic przez wszystkie punkty; spróbuj ponownie, aby dopasować go do ulic."
            : complete
              ? "OSRM · przebieg dopasowany do ulic."
              : partial
                ? `OSRM · ${result.snappedChunks}/${result.totalChunks} fragmentów po drogach; pozostałe są orientacyjne.`
                : keepPrevious
                  ? "OSRM niedostępny · zachowano poprzedni przebieg."
                  : "OSRM niedostępny · zapisano ciągły szkic z odcinkami prostymi.",
        );
      } catch {
        if (cancelled || abort.signal.aborted || sequence !== requestSequence.current) return;
        // A routing failure must not leave the map empty. For an explicit
        // recalculation keep a valid previous path; for a new draft use the
        // editable straight-line fallback instead.
        const keepPrevious = !drag && (previousPath?.length ?? 0) >= 2;
        const candidatePath =
          drag && drag.path.length >= 2
            ? drag.path
            : keepPrevious
              ? previousPath!
              : joinRoadPaths([before, fallback, after]);
        const nextPath =
          requireOrderedAnchors && !pathHasOrderedPoints(candidatePath, fullFallback)
            ? fullFallback
            : candidatePath;
        const usedFullFallback = nextPath !== candidatePath;
        if (nextPath.length >= 2) commit.current(nextPath);
        if (!keepPrevious || usedFullFallback) setSnapped(false);
        setStatus(
          usedFullFallback
            ? "OSRM nie wyznaczył przejazdu · zapisano ciągły szkic przez wszystkie punkty."
            : keepPrevious
              ? "OSRM nie wyznaczył przejazdu · zachowano poprzedni przebieg."
              : "OSRM nie wyznaczył przejazdu · zapisano szkic. Spróbuj ponownie lub wybierz tryb ręczny.",
        );
      } finally {
        if (!cancelled && !abort.signal.aborted && sequence === requestSequence.current) {
          setRequest(null);
        }
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      abort.abort();
    };
  }, [request, mode, signature, continueStraight, preserveViaOrder]);
  const recalc = useCallback(
    (drag?: Adjustment) => {
      requestSequence.current += 1;
      setStatus("");
      setRequest(mode ? { drag } : null);
    },
    [mode],
  );
  /** Via anchors are routing data, so adding one also enables road routing. */
  const recalcWithRoad = useCallback(() => {
    requestSequence.current += 1;
    setMode(true);
    setStatus("");
    setRequest({});
  }, []);
  /** Switch between road routing and freehand geometry without a late OSRM overwrite. */
  const setRoadMode = useCallback((enabled: boolean) => {
    requestSequence.current += 1;
    setMode(enabled);
    setRequest(null);
    setStatus("");
    if (!enabled) setSnapped(false);
  }, []);
  function reset() {
    requestSequence.current += 1;
    setRequest(null);
    setStatus("");
    setSnapped(null);
    setAction("append");
  }
  const controls = (
    <div className="grid min-w-0 gap-2 rounded-xl border border-line bg-surface p-3 text-2sm">
      <b>
        {stopItems[0]?.name || "Wybierz początek"} →{" "}
        {stopItems.length > 1 ? stopItems[stopItems.length - 1].name : "Wybierz koniec"}
      </b>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={mode}
          onChange={(e) => {
            setMode(e.target.checked);
            reset();
            if (e.target.checked) setRequest({});
          }}
        />{" "}
        Prowadź ulicami (OSRM)
      </label>
      {mode && (
        <button
          type="button"
          className="rounded-lg bg-raised p-2 font-bold"
          disabled={stopItems.length < 2 || pending}
          onClick={() => recalc()}
        >
          Przelicz całą trasę po ulicach
        </button>
      )}
      <span role="status">
        {pending
          ? "Wyznaczanie przejazdu…"
          : status ||
            (!mode
              ? "Tryb ręczny · przeciągnij linię na mapie."
              : path
                ? "Zachowano przebieg. Zmiany będą liczone po ulicach."
                : stopItems.length >= 2
                  ? "Szkic bez dopasowania do ulic."
                  : "Wybierz co najmniej dwa przystanki.")}
      </span>
    </div>
  );
  return {
    controls,
    pending,
    snapped,
    action,
    setAction,
    recalc,
    recalcWithRoad,
    setRoadMode,
    roadMode: mode,
    reset,
    placement: <Placement items={stopItems} value={action} change={setAction} />,
  };
}
