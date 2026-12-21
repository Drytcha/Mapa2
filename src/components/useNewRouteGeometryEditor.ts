import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import type { LineEditorMapHandlers } from "./LineRouteEditorPanel";
import type { LineRouteEditorMapState } from "./MapView";
import {
  findNewRouteGeometryAnchorIndices,
  isNewRouteGeometryEditable,
  moveNewRouteGeometryVertex,
  removeNewRouteGeometryVertices,
  simplifyNewRouteGeometry,
} from "@/lib/newRouteGeometryEditor";
import { insertVertexOnPath, type LatLng } from "@/lib/routeEditorGeometry";

export type NewRouteGeometryMode = "vertices" | "delete" | "box-delete";

interface Options {
  enabled: boolean;
  mapActive: boolean;
  path: LatLng[] | undefined;
  anchors: LatLng[];
  stops: LineRouteEditorMapState["stops"];
  fitKey: string;
  lineShort: string;
  onRequestMapActive: () => void;
  onExitMapActive: () => void;
  onRecalculate: () => void;
  onPathChange: (path: LatLng[] | undefined) => void;
  onToast: (message: string) => void;
  onMapStateChange: (state: LineRouteEditorMapState | null) => void;
  handlersRef: MutableRefObject<LineEditorMapHandlers | null>;
}

function samePath(
  left: readonly LatLng[] | undefined,
  right: readonly LatLng[] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((point, index) => point[0] === right[index][0] && point[1] === right[index][1]);
}

/**
 * Geometry-only editing for the New Routes draft. Stops and via anchors remain
 * routing data; the shared Leaflet editor supplies handles, click and box
 * selection while this hook owns the draft path and its undo history.
 */
export function useNewRouteGeometryEditor({
  enabled,
  mapActive,
  path,
  anchors,
  stops,
  fitKey,
  lineShort,
  onRequestMapActive,
  onExitMapActive,
  onRecalculate,
  onPathChange,
  onToast,
  onMapStateChange,
  handlersRef,
}: Options) {
  const [mode, setMode] = useState<NewRouteGeometryMode | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [fitNonce, setFitNonce] = useState(0);
  const [history, setHistory] = useState<Array<LatLng[] | undefined>>([]);
  const [future, setFuture] = useState<Array<LatLng[] | undefined>>([]);
  const mapStateChangeRef = useRef(onMapStateChange);
  mapStateChangeRef.current = onMapStateChange;

  const geometryPath = path ?? anchors;
  const pathRef = useRef<LatLng[] | undefined>(path);
  const anchorsRef = useRef(anchors);
  const modeRef = useRef(mode);
  const selectedRef = useRef(selected);
  pathRef.current = path;
  anchorsRef.current = anchors;
  modeRef.current = mode;
  selectedRef.current = selected;

  const protectedIndices = useMemo(
    () => findNewRouteGeometryAnchorIndices(geometryPath, anchors, 2) ?? [],
    [geometryPath, anchors],
  );
  const protectedRef = useRef(protectedIndices);
  protectedRef.current = protectedIndices;
  const active = mode !== null && enabled && mapActive;

  useEffect(
    () => () => {
      handlersRef.current = null;
      mapStateChangeRef.current(null);
    },
    [handlersRef],
  );

  const commitPath = useCallback(
    (nextPath: LatLng[] | undefined, recordHistory = true) => {
      const current = pathRef.current;
      if (recordHistory && !samePath(current, nextPath)) {
        setHistory((previous) => [...previous.slice(-49), current]);
        setFuture([]);
      } else if (!recordHistory) {
        setHistory([]);
        setFuture([]);
      }
      pathRef.current = nextPath;
      onPathChange(nextPath);
      selectedRef.current = [];
      setSelected([]);
    },
    [onPathChange],
  );

  const deleteSelected = useCallback(() => {
    const current = pathRef.current ?? anchorsRef.current;
    const result = removeNewRouteGeometryVertices(current, selectedRef.current, anchorsRef.current);
    if (result.removedCount > 0) {
      commitPath(result.path);
      onToast(
        `Usunięto ${result.removedCount} ${result.removedCount === 1 ? "punkt" : "punkty"} geometrii` +
          (result.protectedCount > 0
            ? `; pominięto ${result.protectedCount} chronionych kotwic.`
            : ". Cofnij (Ctrl+Z) przywraca poprzedni przebieg."),
      );
      return;
    }
    if (selectedRef.current.length > 0) {
      onToast(
        result.protectedCount > 0
          ? "Wybrane punkty są przystankami, punktami pośrednimi lub końcami trasy."
          : "Trasa musi mieć co najmniej 2 punkty.",
      );
    }
  }, [commitPath, onToast]);

  const undo = useCallback(() => {
    if (history.length === 0) return;
    const previous = history[history.length - 1];
    const current = pathRef.current;
    setFuture((items) => [current, ...items].slice(0, 50));
    setHistory((items) => items.slice(0, -1));
    pathRef.current = previous;
    onPathChange(previous);
    selectedRef.current = [];
    setSelected([]);
  }, [history, onPathChange]);

  const redo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    const current = pathRef.current;
    setHistory((items) => [...items.slice(-49), current]);
    setFuture((items) => items.slice(1));
    pathRef.current = next;
    onPathChange(next);
    selectedRef.current = [];
    setSelected([]);
  }, [future, onPathChange]);

  const exit = useCallback(() => {
    setMode(null);
    selectedRef.current = [];
    setSelected([]);
    handlersRef.current = null;
    mapStateChangeRef.current(null);
    onExitMapActive();
  }, [handlersRef, onExitMapActive]);

  // A parent can exit map editing with Escape or the mobile map bar. In that
  // case the panel must also drop its local mode and publish a null map state.
  useEffect(() => {
    if (mode !== null && (!enabled || !mapActive)) {
      setMode(null);
      selectedRef.current = [];
      setSelected([]);
      handlersRef.current = null;
      mapStateChangeRef.current(null);
      return;
    }
    if (!active) {
      handlersRef.current = null;
      mapStateChangeRef.current(null);
      return;
    }
    mapStateChangeRef.current({
      fitKey,
      fitNonce,
      lineShort,
      color: "#f59e0b",
      path: geometryPath.map(([lat, lon]) => [lat, lon]),
      originalPath: geometryPath.map(([lat, lon]) => [lat, lon]),
      showOriginal: false,
      stops,
      showStops: false,
      mode,
      segmentStartIndex: null,
      segmentEndIndex: null,
      segmentDraftPoints: [],
      segmentPreviewPath: [],
      selectedVertexIndices: selected,
      protectedVertexIndices: protectedIndices,
    });
  }, [
    active,
    enabled,
    mapActive,
    mode,
    path,
    geometryPath,
    anchors,
    stops,
    fitKey,
    fitNonce,
    lineShort,
    selected,
    protectedIndices,
    handlersRef,
  ]);

  // Changing stops or via anchors invalidates geometry-only history.
  const anchorSignature = JSON.stringify(anchors);
  const previousAnchorSignature = useRef(anchorSignature);
  useEffect(() => {
    if (previousAnchorSignature.current === anchorSignature) return;
    previousAnchorSignature.current = anchorSignature;
    setHistory([]);
    setFuture([]);
    selectedRef.current = [];
    setSelected([]);
  }, [anchorSignature]);

  const start = useCallback(() => {
    if (!enabled || anchors.length < 2) {
      onToast("Dodaj co najmniej dwa przystanki, aby edytować geometrię.");
      return;
    }
    const current = pathRef.current;
    if (current && !isNewRouteGeometryEditable(current, anchors)) {
      onToast("Najpierw przelicz trasę przez wszystkie przystanki i punkty pośrednie.");
      onRecalculate();
      return;
    }
    if (!current) commitPath(anchors, false);
    // Start w trybie „Przeciągnij\" — tak jak edytor przebiegu linii: od razu
    // można przeciągać punkty i kliknąć linię, żeby dołożyć wierzchołek.
    // Tryb „Ramka\" jest dostępny przyciskiem obok.
    setMode("vertices");
    selectedRef.current = [];
    setSelected([]);
    setFitNonce((value) => value + 1);
    onRequestMapActive();
  }, [enabled, anchors, commitPath, onRequestMapActive, onRecalculate, onToast]);

  const changeMode = useCallback((nextMode: NewRouteGeometryMode) => {
    setMode(nextMode);
    selectedRef.current = [];
    setSelected([]);
  }, []);

  const simplify = useCallback(() => {
    const current = pathRef.current ?? anchorsRef.current;
    const result = simplifyNewRouteGeometry(current, anchorsRef.current, 8);
    if (result.blocked) {
      onToast("Nie można uprościć geometrii bez usunięcia przystanków lub punktów pośrednich.");
      return;
    }
    if (result.removedCount === 0) {
      onToast("Geometria jest już uproszczona przy tolerancji 8 m.");
      return;
    }
    commitPath(result.path);
    onToast(`Uproszczono geometrię: ${result.removedCount} mniej punktów. Kotwice pozostały.`);
  }, [commitPath, onToast]);

  const fit = useCallback(() => setFitNonce((value) => value + 1), []);

  const insertVertex = useCallback(
    (lat: number, lon: number) => {
      const current = pathRef.current ?? anchorsRef.current;
      const anchorIndices = findNewRouteGeometryAnchorIndices(current, anchorsRef.current, 2);
      if (!anchorIndices) {
        onToast("Nie można dodać punktu do geometrii, która omija przystanki.");
        return;
      }
      const inserted = insertVertexOnPath(current, [lat, lon]);
      const expectedAnchorIndices = anchorIndices.map((index) =>
        index >= inserted.insertedIndex ? index + 1 : index,
      );
      const nextAnchorIndices = findNewRouteGeometryAnchorIndices(
        inserted.nextPoints,
        anchorsRef.current,
        2,
      );
      if (
        !nextAnchorIndices ||
        expectedAnchorIndices.some((index) => !nextAnchorIndices.includes(index))
      ) {
        onToast("Ten punkt jest zbyt blisko przystanku lub punktu pośredniego.");
        return;
      }
      commitPath(inserted.nextPoints);
    },
    [commitPath, onToast],
  );

  useEffect(() => {
    if (!active) return;
    handlersRef.current = {
      onVertexMove: (index, lat, lon) => {
        const current = pathRef.current ?? anchorsRef.current;
        const result = moveNewRouteGeometryVertex(current, index, [lat, lon], anchorsRef.current);
        if (result.blocked) {
          onToast("Przesuń zwykły wierzchołek zakrętu; przystanki i końce trasy są chronione.");
          return;
        }
        commitPath(result.path);
      },
      onVertexInsert: insertVertex,
      onVertexRemove: (index) => {
        const current = pathRef.current ?? anchorsRef.current;
        const result = removeNewRouteGeometryVertices(current, [index], anchorsRef.current);
        if (result.removedCount > 0) commitPath(result.path);
        else onToast("Ten punkt jest przystankiem, końcem trasy lub nie można go usunąć.");
      },
      onMapClick: (lat, lon) => {
        if (modeRef.current === "vertices") insertVertex(lat, lon);
      },
      onSegmentPickVertex: () => {},
      onBoxSelect: (indices, additive) => {
        const current = pathRef.current ?? anchorsRef.current;
        const protectedSet = new Set(protectedRef.current);
        const last = current.length - 1;
        const allowed = indices.filter(
          (index) => index > 0 && index < last && !protectedSet.has(index),
        );
        if (allowed.length !== indices.length) {
          onToast("Pominięto przystanki, punkty pośrednie i końce trasy.");
        }
        selectedRef.current = additive
          ? [...new Set([...selectedRef.current, ...allowed])]
          : allowed;
        setSelected(selectedRef.current);
      },
      onToggleSelectVertex: (index) => {
        const current = pathRef.current ?? anchorsRef.current;
        const protectedSet = new Set(protectedRef.current);
        if (index <= 0 || index >= current.length - 1 || protectedSet.has(index)) {
          onToast("Ten punkt jest chroniony jako przystanek, punkt pośredni lub koniec trasy.");
          return;
        }
        selectedRef.current = selectedRef.current.includes(index)
          ? selectedRef.current.filter((candidate) => candidate !== index)
          : [...selectedRef.current, index];
        setSelected(selectedRef.current);
      },
      onDeleteSelected: deleteSelected,
      onClearSelection: () => {
        selectedRef.current = [];
        setSelected([]);
      },
    };
    return () => {
      handlersRef.current = null;
    };
  }, [active, commitPath, deleteSelected, handlersRef, insertVertex, onToast]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      )
        return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      } else if (
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedRef.current.length > 0
      ) {
        event.preventDefault();
        deleteSelected();
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (selectedRef.current.length > 0) {
          selectedRef.current = [];
          setSelected([]);
        } else {
          exit();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, deleteSelected, exit, redo, undo]);

  return {
    active,
    mode,
    selected,
    protectedIndices,
    canUndo: history.length > 0,
    canRedo: future.length > 0,
    historyCount: history.length,
    start,
    exit,
    changeMode,
    deleteSelected,
    simplify,
    undo,
    redo,
    fit,
  };
}
