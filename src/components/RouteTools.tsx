import { useCallback, useEffect, useRef, useState } from "react";
import type { Adjustment, Coord } from "@/lib/routeDrag";
import { routeThroughStopsViaOsrm } from "@/lib/routeEditorGeometry";
import { distanceCoords } from "@/lib/core/spatial";
import { routeStopAnchors } from "@/lib/routeProgress";
import type { NewRouteViaPoint } from "@/lib/newRouteGeometry";

type Stop = { name: string; lat?: number; lon?: number };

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

export function placeStop<T>(items: T[], item: T, action: string) {
  const next = items.slice();
  if (action === "start") next.splice(0, 1, item);
  else if (action === "end") next.splice(Math.max(0, next.length - 1), 1, item);
  else if (action === "prepend") next.unshift(item);
  else if (action.startsWith("after:")) next.splice(Number(action.slice(6)) + 1, 0, item);
  else next.push(item);
  return next;
}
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
) {
  const [mode, setMode] = useState(true),
    [action, setAction] = useState("append");
  const [request, setRequest] = useState<{ drag?: Adjustment } | null>(null);
  const [status, setStatus] = useState("");
  const commit = useRef(apply);
  useEffect(() => {
    commit.current = apply;
  }, [apply]);
  const signature = JSON.stringify({
    stops: items.map((stop) => [stop.lat, stop.lon]),
    viaPoints: viaPoints.map((via) => [via.lat, via.lon, via.legIndex]),
  });
  const pending = !!request && mode && items.length >= 2;
  useEffect(() => {
    if (!request || !mode) return;
    const snapshot = JSON.parse(signature) as {
      stops: Coord[];
      viaPoints: Array<[number, number, number]>;
    };
    const coords = snapshot.stops;
    if (coords.length < 2) {
      setRequest(null);
      setStatus("");
      return;
    }
    if (coords.some((p) => !p.every(Number.isFinite))) {
      setRequest(null);
      setStatus("Brak współrzędnych przystanku. Wybierz go ponownie.");
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      const stops = coords.map(([lat, lon]) => ({ lat, lon }));
      const vias = snapshot.viaPoints.map(([lat, lon, legIndex]) => ({ lat, lon, legIndex }));
      let routeStops = interleaveStopVias(stops, vias);
      let before: Coord[] = [],
        after: Coord[] = [];
      const drag = request.drag;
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
          const left = right - 1;
          before = left === 0 ? [] : original.slice(0, vertices[left]);
          after = right === stops.length - 1 ? [] : original.slice(vertices[right] + 1);
          const segmentAnchors = [
            {
              point: [stops[left].lat, stops[left].lon] as Coord,
              pathIndex: vertices[left],
              order: 0,
            },
            ...vias
              .filter((via) => via.legIndex === left)
              .map((via, index) => ({
                point: [via.lat, via.lon] as Coord,
                pathIndex: nearestPathVertex(original, [via.lat, via.lon]),
                order: index + 1,
              })),
            { point: drag.position, pathIndex: k, order: vias.length + 1 },
            {
              point: [stops[right].lat, stops[right].lon] as Coord,
              pathIndex: vertices[right],
              order: vias.length + 2,
            },
          ].sort((a, b) => a.pathIndex - b.pathIndex || a.order - b.order);
          routeStops = segmentAnchors.map(({ point }) => ({ lat: point[0], lon: point[1] }));
        } else {
          setStatus("Nie udało się ustalić przystanków trasy. Spróbuj przeliczyć całą trasę.");
          setRequest(null);
          return;
        }
      }
      try {
        const result = await routeThroughStopsViaOsrm(routeStops, abort.signal);
        if (abort.signal.aborted) return;
        if (!result.totalChunks || result.snappedChunks !== result.totalChunks) throw Error();
        commit.current([...before, ...result.path, ...after]);
        setStatus("OSRM · przebieg dopasowany do ulic.");
      } catch {
        if (!abort.signal.aborted)
          setStatus(
            "OSRM nie wyznaczył przejazdu. Widoczny jest szkic. Spróbuj ponownie lub wybierz tryb ręczny.",
          );
      } finally {
        if (!abort.signal.aborted) setRequest(null);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [request, mode, signature]);
  const recalc = useCallback(
    (drag?: Adjustment) => {
      setStatus("");
      setRequest(mode ? { drag } : null);
    },
    [mode],
  );
  function reset() {
    setRequest(null);
    setStatus("");
    setAction("append");
  }
  const controls = (
    <div className="grid min-w-0 gap-2 rounded-xl border border-line bg-surface p-3 text-2sm">
      <b>
        {items[0]?.name || "Wybierz początek"} →{" "}
        {items.length > 1 ? items[items.length - 1].name : "Wybierz koniec"}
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
          disabled={items.length < 2 || pending}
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
                : items.length >= 2
                  ? "Szkic bez dopasowania do ulic."
                  : "Wybierz co najmniej dwa przystanki.")}
      </span>
    </div>
  );
  return {
    controls,
    pending,
    action,
    setAction,
    recalc,
    reset,
    placement: <Placement items={items} value={action} change={setAction} />,
  };
}
