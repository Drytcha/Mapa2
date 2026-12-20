import type L from "leaflet";
export type Coord = [number, number];
export type Adjustment = {
  vertex?: number;
  original?: Coord[];
  path: Coord[];
  stop?: number;
  position: Coord;
  /** Persisted OSRM anchor created or moved by this adjustment. */
  via?: { lat: number; lon: number; legIndex: number };
};
export function validPath(path: unknown): path is Coord[] {
  return (
    Array.isArray(path) &&
    path.length >= 2 &&
    path.length <= 20000 &&
    path.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every(Number.isFinite) &&
        Math.abs(p[0]) <= 90 &&
        Math.abs(p[1]) <= 180,
    )
  );
}
export function nearestSegment(
  points: { x: number; y: number }[],
  cursor: { x: number; y: number },
) {
  let best = { distance: Infinity, index: 0, t: 0 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      x = b.x - a.x,
      y = b.y - a.y;
    const t = Math.max(
      0,
      Math.min(1, ((cursor.x - a.x) * x + (cursor.y - a.y) * y) / (x * x + y * y || 1)),
    );
    const distance = Math.hypot(cursor.x - a.x - t * x, cursor.y - a.y - t * y);
    if (distance < best.distance) best = { distance, index: i - 1, t };
  }
  return best;
}
export function adjustPath(path: Coord[], vertex: number, insert: boolean, position: Coord) {
  const next = path.slice();
  next.splice(vertex, insert ? 0 : 1, position);
  return next;
}
// Capture the pointer before Leaflet starts panning. Commit once, on release.
export function bindRouteDrag(
  leaflet: typeof L,
  map: L.Map,
  path: Coord[],
  stops: { lat: number; lon: number; isStop?: boolean }[],
  commit: (change: Adjustment) => void,
) {
  const container = map.getContainer();
  let cancel: (() => void) | undefined;
  function down(e: PointerEvent) {
    if (
      !e.isPrimary ||
      e.button !== 0 ||
      cancel ||
      path.length < 2 ||
      (e.target as Element).closest(".leaflet-control,button,input")
    )
      return;
    const cursor = map.mouseEventToContainerPoint(e),
      pixels = path.map((p) => map.latLngToContainerPoint(p));
    const radius = e.pointerType === "touch" ? 19 : 12;
    const firstStop = stops.findIndex((stop) => stop.isStop !== false);
    let lastStop = stops.length - 1;
    while (lastStop >= 0 && stops[lastStop].isStop === false) lastStop -= 1;
    const stopVertex = (index: number) => {
      const target = map.latLngToContainerPoint([stops[index].lat, stops[index].lon]);
      let vertex = 0;
      let distance = Number.POSITIVE_INFINITY;
      pixels.forEach((pixel, pixelIndex) => {
        const candidate = pixel.distanceTo(target);
        if (candidate < distance) {
          distance = candidate;
          vertex = pixelIndex;
        }
      });
      return vertex;
    };
    let stop: number | undefined,
      dist = radius;
    stops.forEach((s, i) => {
      if (s.isStop === false) return;
      const d = cursor.distanceTo(map.latLngToContainerPoint([s.lat, s.lon]));
      if (d < dist) {
        dist = d;
        stop = i;
      }
    });
    const segment = nearestSegment(pixels, cursor);
    if (stop === undefined && segment.distance > radius) return;
    let vertex = segment.index + 1,
      insert = true;
    if (stop !== undefined && stop === firstStop) {
      vertex = firstStop === 0 ? 0 : stopVertex(stop);
      insert = false;
    } else if (stop !== undefined && stop === lastStop) {
      vertex = lastStop === stops.length - 1 ? path.length - 1 : stopVertex(stop);
      insert = false;
    } else {
      for (const i of [segment.index, segment.index + 1])
        if (
          cursor.distanceTo(pixels[i]) < 6 &&
          (stop !== undefined || (i > 0 && i < path.length - 1))
        ) {
          vertex = i;
          insert = false;
          break;
        }
    }
    e.preventDefault();
    e.stopPropagation();
    const id = e.pointerId;
    container.setPointerCapture(id);
    const pan = map.dragging.enabled();
    if (pan) map.dragging.disable();
    let preview: L.Polyline | undefined,
      dot: L.CircleMarker | undefined,
      change: Adjustment | undefined;
    function move(ev: PointerEvent) {
      if (
        ev.pointerId !== id ||
        (cursor.distanceTo(map.mouseEventToContainerPoint(ev)) < 4 && !change)
      )
        return;
      const ll = map.mouseEventToLatLng(ev),
        position: Coord = [ll.lat, ll.lng];
      change = {
        original: path,
        vertex,
        stop,
        position,
        path: adjustPath(path, vertex, insert, position),
      };
      if (!preview)
        preview = leaflet
          .polyline([], { pane: "lineEditor", color: "#0891b2", weight: 6, interactive: false })
          .addTo(map);
      preview.setLatLngs(change.path);
      if (!dot)
        dot = leaflet
          .circleMarker(ll, { pane: "lineEditorHandles", radius: 8, interactive: false })
          .addTo(map);
      dot.setLatLng(ll);
    }
    function cleanup() {
      cancel = undefined;
      preview?.remove();
      dot?.remove();
      if (pan) map.dragging.enable();
      container.removeEventListener("pointermove", move);
      container.removeEventListener("pointerup", end);
      container.removeEventListener("pointercancel", abort);
      container.removeEventListener("lostpointercapture", abort);
      if (container.hasPointerCapture(id)) container.releasePointerCapture(id);
    }
    function abort(ev: PointerEvent) {
      if (ev.pointerId === id) cleanup();
    }
    function end(ev: PointerEvent) {
      if (ev.pointerId !== id) return;
      move(ev);
      cleanup();
      if (!change) return;
      const swallow = (click: MouseEvent) => {
        click.stopImmediatePropagation();
        click.preventDefault();
      };
      container.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => container.removeEventListener("click", swallow, true), 300);
      commit(change);
    }
    cancel = cleanup;
    container.addEventListener("pointermove", move);
    container.addEventListener("pointerup", end);
    container.addEventListener("pointercancel", abort);
    container.addEventListener("lostpointercapture", abort);
  }
  container.addEventListener("pointerdown", down, true);
  return () => {
    cancel?.();
    container.removeEventListener("pointerdown", down, true);
  };
}
