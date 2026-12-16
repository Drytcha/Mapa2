/**
 * Sesja pełnej edycji przebiegu trasy (5.9) — cała logika starego panelu
 * `LineRouteEditorPanel.tsx` (c276e5a): tryby vertices/draw/segment/delete,
 * historia cofania/ponawiania (Ctrl+Z/Y, max 50), przyciąganie do dróg
 * (OSRM, domyślnie włączone) i narzędzia (Uprość, Końce do przyst.,
 * Odwróć, Rysuj od zera, Poprowadź po przystankach).
 *
 * Hook trzyma jedyny stan sesji; App woła `handleEscape` przy Esc,
 * MapView przez callbacki (move/remove/insert/pick/mapClick),
 * LineFixPanel przez akcje narzędzi i zapis.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  commitShapePath,
  deleteVertex,
  insertVertex,
  moveVertex,
  redoShapePath,
  resetSegmentSelection,
  undoShapePath,
  type EditorMode,
  type ShapeEditPath,
  type ShapeEditSession,
  type ShapeEditStop,
} from "../engine/routeEditorCore";
import {
  replacePathSegment,
  roundCoord,
  routeSegmentViaOsrm,
  routeThroughStopsViaOsrm,
  sanitizePath,
  simplifyPath,
  snapEndsToStops,
} from "../engine/routeEditorGeometry";

export interface ShapeEditInput {
  /** Ścieżka robocza (decymowana przy wejściu w tryb edycji). */
  path: ShapeEditPath;
  /** Oryginał wariantu (pełny) — tło. */
  original: ShapeEditPath;
  stops: ShapeEditStop[];
  /** Tryb startowy (domyślnie „vertices"; nowa trasa zaczyna od rysowania). */
  mode?: EditorMode;
}

export interface ShapeEditorApi {
  session: ShapeEditSession | null;
  begin(input: ShapeEditInput): void;
  cancel(): void;
  setMode(mode: EditorMode): void;
  undo(): void;
  redo(): void;
  toggleSnapToRoads(v: boolean): void;
  toggleShowOriginal(v: boolean): void;
  /** Mapa: drag wierzchołka (vertices). */
  moveVertex(index: number, lat: number, lon: number): void;
  /** Mapa: klik w wierzchołek (delete / PPM / Shift+klik w vertices). */
  removeVertex(index: number): void;
  /** Mapa: klik w linię (vertices) — wstaw wierzchołek na odcinku. */
  insertVertexAt(index: number, lat: number, lon: number): void;
  /** Mapa: klik w wierzchołek w trybie Fragment A→B (3-stanowy wybór). */
  pickSegmentVertex(index: number): void;
  /** Mapa: klik w mapę (draw = dopisz; segment z A+B = punkt pośredni). */
  mapClick(lat: number, lon: number): void;
  /** Podmiana listy przystanków w trakcie edycji (nowa trasa: wybór z listy). */
  updateStops(stops: ShapeEditStop[]): void;
  applySegment(): void;
  cancelSegment(): void;
  undoViaPoint(): void;
  simplify(): void;
  snapEnds(): void;
  reverse(): void;
  clearToDraw(): void;
  routeThroughStops(): Promise<void>;
  /** Esc: true = skonsumowane (wyczyszczono wybór A→B), false = nic. */
  handleEscape(): boolean;
}

const ABORT_ERR = "AbortError";

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === ABORT_ERR;
}

export function useShapeEditSession(showToast: (msg: string) => void): ShapeEditorApi {
  const [session, setSession] = useState<ShapeEditSession | null>(null);
  const sessionRef = useRef<ShapeEditSession | null>(null);
  sessionRef.current = session;
  const osrmAbortRef = useRef<AbortController | null>(null);
  const segmentAbortRef = useRef<AbortController | null>(null);

  const begin = useCallback((input: ShapeEditInput): void => {
    osrmAbortRef.current?.abort();
    segmentAbortRef.current?.abort();
    osrmAbortRef.current = null;
    segmentAbortRef.current = null;
    setSession({
      path: sanitizePath(input.path),
      original: input.original,
      mode: input.mode ?? "vertices",
      history: [],
      future: [],
      snapToRoads: true,
      showOriginal: true,
      segmentStart: null,
      segmentEnd: null,
      segmentDraft: [],
      segmentPreview: [],
      busy: null,
      stops: input.stops,
    });
  }, []);

  const updateStops = useCallback((stops: ShapeEditStop[]): void => {
    setSession((s) => (s ? { ...s, stops } : s));
  }, []);

  const cancel = useCallback((): void => {
    osrmAbortRef.current?.abort();
    segmentAbortRef.current?.abort();
    osrmAbortRef.current = null;
    segmentAbortRef.current = null;
    setSession(null);
  }, []);

  const commit = useCallback((next: ShapeEditPath): void => {
    setSession((s) => (s ? commitShapePath(s, next) : s));
  }, []);

  const undo = useCallback((): void => {
    setSession((s) => (s ? undoShapePath(s) : s));
  }, []);

  const redo = useCallback((): void => {
    setSession((s) => (s ? redoShapePath(s) : s));
  }, []);

  const setMode = useCallback((mode: EditorMode): void => {
    segmentAbortRef.current?.abort();
    setSession((s) => (s ? resetSegmentSelection({ ...s, mode }) : s));
  }, []);

  const toggleSnapToRoads = useCallback((v: boolean): void => {
    setSession((s) => (s ? { ...s, snapToRoads: v } : s));
  }, []);

  const toggleShowOriginal = useCallback((v: boolean): void => {
    setSession((s) => (s ? { ...s, showOriginal: v } : s));
  }, []);

  // ── Mapa: wierzchołki ──────────────────────────────────────────────────────

  const moveVertexAt = useCallback(
    (index: number, lat: number, lon: number): void => {
      const s = sessionRef.current;
      if (!s) return;
      const current = s.path;
      const moved = moveVertex(current, index, lat, lon);
      // Krańce i „bez OSRM" — tylko przesunięcie (bez dopasowywania).
      if (!s.snapToRoads || current.length < 3 || index <= 0 || index >= current.length - 1) {
        commit(moved);
        return;
      }
      commit(moved);
      osrmAbortRef.current?.abort();
      const controller = new AbortController();
      osrmAbortRef.current = controller;
      const prevIdx = Math.max(0, index - 1);
      const nextIdx = Math.min(current.length - 1, index + 1);
      setSession((x) => (x ? { ...x, busy: "Dopasowywanie zakrętu do dróg (OSRM)…" } : x));
      void routeSegmentViaOsrm(
        [current[prevIdx], roundCoord([lat, lon]), current[nextIdx]],
        controller.signal,
      )
        .then(({ path, snapped }) => {
          if (controller.signal.aborted || !snapped || path.length < 2) return;
          // Scalenie w locie — bez pushu do historii (jak stary panel).
          const merged = replacePathSegment(current, prevIdx, nextIdx, path);
          setSession((x) => (x ? { ...x, path: merged } : x));
        })
        .catch(() => {
          /* przerwane / brak sieci — już pokazany stan lokalny */
        })
        .finally(() => {
          if (osrmAbortRef.current === controller) {
            osrmAbortRef.current = null;
            setSession((x) => (x ? { ...x, busy: null } : x));
          }
        });
    },
    [commit],
  );

  const removeVertexAt = useCallback(
    (index: number): void => {
      const s = sessionRef.current;
      if (!s) return;
      if (s.path.length <= 2) {
        showToast("Trasa musi mieć co najmniej 2 punkty.");
        return;
      }
      commit(deleteVertex(s.path, index));
    },
    [commit, showToast],
  );

  const insertVertexAt = useCallback(
    (index: number, lat: number, lon: number): void => {
      const s = sessionRef.current;
      if (!s) return;
      commit(insertVertex(s.path, index, lat, lon));
    },
    [commit],
  );

  // ── Mapa: tryb Fragment A→B ────────────────────────────────────────────────

  const pickSegmentVertex = useCallback((index: number): void => {
    setSession((s) => {
      if (!s || s.mode !== "segment") return s;
      if (s.segmentStart === null) {
        return { ...s, segmentStart: index, segmentEnd: null, segmentDraft: [] };
      }
      if (s.segmentEnd === null) {
        if (index === s.segmentStart) return s; // klik w A — ignoruj
        return { ...s, segmentEnd: index, segmentDraft: [] };
      }
      // oba wybrany → nowy początek (jak stary panel)
      return { ...s, segmentStart: index, segmentEnd: null, segmentDraft: [] };
    });
  }, []);

  const applySegment = useCallback((): void => {
    const s = sessionRef.current;
    if (!s) return;
    if (s.segmentStart === null || s.segmentEnd === null || s.segmentPreview.length < 2) return;
    const next = replacePathSegment(s.path, s.segmentStart, s.segmentEnd, s.segmentPreview);
    commit(next);
    setSession((x) => (x ? resetSegmentSelection(x) : x));
    showToast("Zastąpiono zaznaczony fragment trasy.");
  }, [commit, showToast]);

  const cancelSegment = useCallback((): void => {
    segmentAbortRef.current?.abort();
    setSession((s) => (s ? resetSegmentSelection(s) : s));
  }, []);

  const undoViaPoint = useCallback((): void => {
    setSession((s) =>
      s && s.segmentDraft.length > 0 ? { ...s, segmentDraft: s.segmentDraft.slice(0, -1) } : s,
    );
  }, []);

  // ── Mapa: klik (draw / segment) ────────────────────────────────────────────

  const mapClick = useCallback(
    (lat: number, lon: number): void => {
      const s = sessionRef.current;
      if (!s) return;
      const clickPt = roundCoord([lat, lon]);
      if (s.mode === "segment") {
        // Klik na mapie dopiero po wybraniu A i B = punkt pośredni.
        if (s.segmentStart !== null && s.segmentEnd !== null) {
          setSession((x) => (x ? { ...x, segmentDraft: [...x.segmentDraft, clickPt] } : x));
        }
        return;
      }
      if (s.mode !== "draw") return;
      const current = s.path;
      if (current.length === 0 || !s.snapToRoads) {
        commit([...current, clickPt]);
        return;
      }
      const tail = current[current.length - 1];
      osrmAbortRef.current?.abort();
      const controller = new AbortController();
      osrmAbortRef.current = controller;
      setSession((x) => (x ? { ...x, busy: "Prowadzenie odcinka po drogach (OSRM)…" } : x));
      void routeSegmentViaOsrm([tail, clickPt], controller.signal)
        .then(({ path }) => {
          if (controller.signal.aborted) return;
          const appended =
            path.length >= 2 ? [...current, ...path.slice(1)] : [...current, clickPt];
          commit(appended);
        })
        .catch(() => {
          /* przerwane / brak sieci */
        })
        .finally(() => {
          if (osrmAbortRef.current === controller) {
            osrmAbortRef.current = null;
            setSession((x) => (x ? { ...x, busy: null } : x));
          }
        });
    },
    [commit],
  );

  // ── Podgląd fragmentu A→B (efekt jak w starym panelu) ─────────────────────
  const mode = session?.mode;
  const segmentStart = session?.segmentStart;
  const segmentEnd = session?.segmentEnd;
  const segmentDraft = session?.segmentDraft;
  const path = session?.path;
  const snapToRoads = session?.snapToRoads;

  useEffect(() => {
    segmentAbortRef.current?.abort();
    if (
      !session ||
      session.mode !== "segment" ||
      session.segmentStart === null ||
      session.segmentEnd === null ||
      session.segmentStart === session.segmentEnd ||
      session.segmentStart >= session.path.length ||
      session.segmentEnd >= session.path.length
    ) {
      if (session && session.segmentPreview.length > 0) {
        setSession((x) => (x ? { ...x, segmentPreview: [] } : x));
      }
      return;
    }
    const waypoints: ShapeEditPath = [
      session.path[session.segmentStart],
      ...session.segmentDraft,
      session.path[session.segmentEnd],
    ];
    const straight = sanitizePath(waypoints);
    if (!session.snapToRoads) {
      setSession((x) => (x ? { ...x, segmentPreview: straight } : x));
      return;
    }
    // Prosty podgląd natychmiast; po OSRM podmiana na geometrię dróg.
    setSession((x) => (x ? { ...x, segmentPreview: straight } : x));
    const controller = new AbortController();
    segmentAbortRef.current = controller;
    setSession((x) => (x ? { ...x, busy: "Dopasowywanie fragmentu do ulic (OSRM)…" } : x));
    void routeSegmentViaOsrm(waypoints, controller.signal)
      .then(({ path: routed }) => {
        if (!controller.signal.aborted && routed.length >= 2) {
          setSession((x) => (x ? { ...x, segmentPreview: routed } : x));
        }
      })
      .catch(() => {
        /* przerwane / brak sieci — zostaje podgląd prosty */
      })
      .finally(() => {
        if (segmentAbortRef.current === controller) {
          segmentAbortRef.current = null;
          setSession((x) => (x ? { ...x, busy: null } : x));
        }
      });
    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tylko pola wpływające na wybór A→B; busy/segmentPreview poza deps, żeby nie zapętlać efektu
  }, [mode, segmentStart, segmentEnd, segmentDraft, path, snapToRoads]);

  // ── Narzędzia ──────────────────────────────────────────────────────────────

  const simplify = useCallback((): void => {
    const s = sessionRef.current;
    if (!s) return;
    if (s.path.length <= 4) {
      showToast("Trasa ma już bardzo mało punktów.");
      return;
    }
    const simplified = simplifyPath(s.path, 8);
    commit(simplified);
    showToast(
      `Uproszczono trasę: ${s.path.length} → ${simplified.length} punktów (łatwiejsza edycja wierzchołków).`,
    );
  }, [commit, showToast]);

  const snapEnds = useCallback((): void => {
    const s = sessionRef.current;
    if (!s || s.path.length < 2 || s.stops.length < 2) return;
    commit(snapEndsToStops(s.path, s.stops[0], s.stops[s.stops.length - 1]));
    showToast("Dopasowano początek i koniec linii do skrajnych przystanków.");
  }, [commit, showToast]);

  const reverse = useCallback((): void => {
    const s = sessionRef.current;
    if (!s || s.path.length < 2) return;
    commit([...s.path].reverse());
    showToast("Odwrócono kierunek trasy.");
  }, [commit, showToast]);

  const clearToDraw = useCallback((): void => {
    commit([]);
    setMode("draw");
    showToast("Wyczyszczono ścieżkę — klikaj na mapie, aby narysować trasę od nowa.");
  }, [commit, setMode, showToast]);

  const routeThroughStops = useCallback(async (): Promise<void> => {
    const s = sessionRef.current;
    if (!s) return;
    if (s.stops.length < 2) {
      showToast("Brak wystarczającej liczby przystanków dla tego wariantu.");
      return;
    }
    osrmAbortRef.current?.abort();
    const controller = new AbortController();
    osrmAbortRef.current = controller;
    const totalStops = s.stops.length;
    setSession((x) =>
      x ? { ...x, busy: `Wyznaczanie trasy przez ${totalStops} przystanków (OSRM)…` } : x,
    );
    try {
      const {
        path: routed,
        snappedChunks,
        totalChunks,
      } = await routeThroughStopsViaOsrm(s.stops, controller.signal, (done, total) => {
        setSession((x) =>
          x ? { ...x, busy: `Wyznaczanie po drogach: ${done}/${total} odcinków…` } : x,
        );
      });
      if (controller.signal.aborted) return;
      if (routed.length >= 2) {
        commit(routed);
        showToast(
          snappedChunks === totalChunks
            ? `Poprowadzono trasę po drogach przez ${totalStops} przystanków.`
            : `Poprowadzono trasę (${snappedChunks}/${totalChunks} odcinków po drogach; pozostałe można poprawić ręcznie).`,
        );
      }
    } catch (err) {
      if (!isAbortError(err)) showToast("Nie udało się wyznaczyć trasy po drogach.");
    } finally {
      if (osrmAbortRef.current === controller) {
        osrmAbortRef.current = null;
        setSession((x) => (x ? { ...x, busy: null } : x));
      }
    }
  }, [commit, showToast]);

  // ── Klawiatura: Ctrl+Z / Ctrl+Y (jak stary panel; Esc obsługuje App) ──────
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!sessionRef.current) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && key === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undo, redo]);

  const handleEscape = useCallback((): boolean => {
    const s = sessionRef.current;
    if (!s) return false;
    if (s.segmentStart !== null || s.segmentEnd !== null || s.segmentDraft.length > 0) {
      cancelSegment();
      return true;
    }
    return false;
  }, [cancelSegment]);

  return useMemo(
    () => ({
      session,
      begin,
      cancel,
      setMode,
      undo,
      redo,
      toggleSnapToRoads,
      toggleShowOriginal,
      moveVertex: moveVertexAt,
      removeVertex: removeVertexAt,
      insertVertexAt,
      pickSegmentVertex,
      mapClick,
      updateStops,
      applySegment,
      cancelSegment,
      undoViaPoint,
      simplify,
      snapEnds,
      reverse,
      clearToDraw,
      routeThroughStops,
      handleEscape,
    }),
    [
      session,
      begin,
      cancel,
      setMode,
      undo,
      redo,
      toggleSnapToRoads,
      toggleShowOriginal,
      moveVertexAt,
      removeVertexAt,
      insertVertexAt,
      pickSegmentVertex,
      mapClick,
      updateStops,
      applySegment,
      cancelSegment,
      undoViaPoint,
      simplify,
      snapEnds,
      reverse,
      clearToDraw,
      routeThroughStops,
      handleEscape,
    ],
  );
}
