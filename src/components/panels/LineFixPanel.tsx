import { useEffect, useMemo, useState } from "react";
import {
  ensureGtfsSeeded,
  getGtfsLines,
  getGtfsStore,
  getLineVariantShapes,
  getVariantStopPoints,
  applyShapeEdits,
  type LineVariantShape,
} from "../../lib/engine/gtfsStore";
import { isServiceActive } from "../../lib/engine/gtfsArchiveParser";
import {
  loadTripShapeOverrides,
  setTripShapeOverride,
  setShapeEdit,
  newShapeEditId,
} from "../../lib/engine/routeEditorCore";
import { simplifyForEditing } from "../../lib/core/geo";
import { gtfsTimeToMs, formatClock, serviceDateId } from "../../lib/core/time";
import { useRolePreferences } from "../../lib/stores/rolePreferences";
import type { GtfsLineItem } from "../../lib/types";
import type { ShapeEditorApi } from "../../lib/hooks/useShapeEditSession";
import { Button, EmptyState, FieldLabel, Pill } from "../UI";
import { ShapeEditorToolbar } from "../ShapeEditorToolbar";

interface FixTrip {
  tripId: string;
  /** Zegar odjazdu z przystanku początkowego. */
  clock: string;
  headsign: string;
  /** Nadpisanie aktywne (trasa już poprawiona)? */
  overridden: boolean;
}

/**
 * Moduł „Poprawa trasy”: wybieram kursy → wskazuję nowy wariant (shape)
 * → Akceptuję. Kursy dostają nadpisanie tripId → shapeId, a mapa
 * (przebieg kursu, overlay trasy, linie) rysuje prawidłową trasę.
 * Druga ścieżka: „Edytuj przebieg” — pełna edycja przebiegu (stary panel
 * c276e5a): tryby wierzchołków/fragmentu/rysowania/usuwania, historia
 * Ctrl+Z/Y, narzędzia OSRM; zapis tworzy nadpisanie edit:… i przypisuje
 * je wybranym kursom. Wyłącznie dla planisty.
 */
export function LineFixPanel({
  onPreviewShape,
  onAccept,
  editor,
}: {
  /** Podgląd wybranego wariantu na mapie (overlay). */
  onPreviewShape: (coords: Array<[number, number]>, title: string) => void;
  /** Po akceptacji — odśwież aktywną trasę linii na mapie. */
  onAccept: (line: string) => void;
  /** Sesja pełnej edycji przebiegu (hook useShapeEditSession z App). */
  editor: ShapeEditorApi;
}) {
  const role = useRolePreferences((s) => s.role);
  const [lines, setLines] = useState<GtfsLineItem[]>([]);
  const [line, setLine] = useState("");
  const [trips, setTrips] = useState<FixTrip[]>([]);
  const [variants, setVariants] = useState<LineVariantShape[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [targetIdx, setTargetIdx] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (role !== "planner") return;
    void (async () => {
      const store = (await ensureGtfsSeeded()) ?? getGtfsStore();
      // Planista widzi tu też linie sezonowe S1–S4 (poprawa tras i wydruk).
      if (store) setLines(getGtfsLines(store, { includeSeasonal: true }));
    })();
  }, [role]);

  // Kursy wybranej linii (aktywne w dniu rozkładowym) + warianty docelowe.
  useEffect(() => {
    if (!line) {
      setTrips([]);
      setVariants([]);
      editor.cancel();
      return;
    }
    editor.cancel();
    let alive = true;
    void (async () => {
      const store = (await ensureGtfsSeeded()) ?? getGtfsStore();
      if (!store || !alive) return;
      const dateId = serviceDateId(Date.now());
      const overrides = loadTripShapeOverrides();
      const out: FixTrip[] = [];
      for (const [tripId, trip] of store.trips) {
        const route = store.routes.get(trip.routeId);
        if ((route?.routeShortName || trip.routeId) !== line) continue;
        if (!isServiceActive(store, trip.serviceId, dateId)) continue;
        const times = store.stopTimes.get(tripId);
        if (!times || times.length === 0) continue;
        out.push({
          tripId,
          clock: formatClock(gtfsTimeToMs(dateId, times[0].departure)),
          headsign: trip.headsign || "",
          overridden: Boolean(overrides[tripId]),
        });
      }
      out.sort((a, b) => a.clock.localeCompare(b.clock));
      if (!alive) return;
      setTrips(out);
      setVariants(getLineVariantShapes(store, line));
      setSelected(new Set());
      setTargetIdx("");
      setMsg(null);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line]);

  const targetVariant = variants[Number(targetIdx)] ?? null;
  const selectedCount = selected.size;
  const edit = editor.session;

  const toggle = (tripId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(tripId)) next.delete(tripId);
      else next.add(tripId);
      return next;
    });

  const apply = () => {
    if (!selectedCount || !targetVariant || !line) return;
    const idx = variants.indexOf(targetVariant) + 1;
    for (const tripId of selected) setTripShapeOverride(tripId, targetVariant.shapeId);
    setMsg(
      `Przeniesiono ${selectedCount} kurs(ów) na wariant ${idx} (${targetVariant.headsign || "bez kierunku"}). Trasa jest już prawidłowa na mapie.`,
    );
    onAccept(line);
  };

  const restore = () => {
    if (!selectedCount || !line) return;
    for (const tripId of selected) setTripShapeOverride(tripId, "");
    setMsg(`Przywrócono oryginalną trasę GTFS dla ${selectedCount} kurs(ów).`);
    onAccept(line);
  };

  // Wejście w tryb edycji: decymujemy kształt wariantu (≤120 wierzchołków),
  // żeby przeciąganie było czytelne — zapis i tak mieści się w <5 m odchylki.
  // Przystanki wariantu (kolejność kursu) — do narzędzi końców/przystanków.
  const startEdit = () => {
    if (!targetVariant) return;
    const store = getGtfsStore();
    const stops = store ? getVariantStopPoints(store, line, targetVariant.shapeId) : [];
    editor.begin({
      path: simplifyForEditing(targetVariant.coords, 120),
      original: targetVariant.coords,
      stops,
    });
  };

  // Zapis edycji: nowy shape edit:… → wstrzyknięcie do store → nadpisanie
  // wybranych kursów → lokalna aktualizacja list (bez async reload) →
  // przerysowanie trasy linii na mapie.
  const saveEdit = () => {
    if (!edit || edit.path.length < 2 || !selectedCount || !line) return;
    const store = getGtfsStore();
    if (!store) return;
    const editId = newShapeEditId();
    setShapeEdit(editId, edit.path);
    applyShapeEdits(store);
    for (const tripId of selected) setTripShapeOverride(tripId, editId);
    setTrips((prev) => prev.map((t) => (selected.has(t.tripId) ? { ...t, overridden: true } : t)));
    const editedVariant: LineVariantShape = {
      shapeId: editId,
      coords: edit.path,
      trips: selectedCount,
      headsign: targetVariant?.headsign ?? "",
    };
    const next = [...variants.filter((v) => v.shapeId !== editId), editedVariant];
    next.sort((a, b) => b.trips - a.trips);
    setVariants(next);
    // targetIdx liczone po sortowaniu — wskazujemy świeżo zapisany wariant.
    const newIdx = next.findIndex((v) => v.shapeId === editId);
    setTargetIdx(String(newIdx < 0 ? 0 : newIdx));
    editor.cancel();
    onAccept(line);
    setMsg(
      `Zapisano edytowany przebieg (${edit.path.length} pkt) i przypisano do ${selectedCount} kurs(ów).`,
    );
  };

  const overriddenCount = useMemo(() => trips.filter((t) => t.overridden).length, [trips]);

  if (role !== "planner") {
    return (
      <div className="p-3">
        <EmptyState
          title="Tylko dla planisty"
          hint="Moduł poprawy tras jest dostępny w roli Planista."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-3">
      <div>
        <p className="text-lg2 font-bold">Poprawa trasy linii</p>
        <p className="text-mini text-slate-400">
          Wybierz kursy, wskaż nowy wariant trasy i zatwierdź — mapa od razu pokaże prawidłową
          trasę.
        </p>
      </div>

      <label className="flex flex-col gap-1">
        <FieldLabel>Linia</FieldLabel>
        <select
          value={line}
          onChange={(e) => setLine(e.target.value)}
          aria-label="Linia do poprawy"
          className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
        >
          <option value="">— wybierz linię —</option>
          {lines.map((l) => (
            <option key={l.line} value={l.line}>
              {l.line} ({l.trips} kursów · {l.variants} wariantów)
            </option>
          ))}
        </select>
      </label>

      {line && (
        <>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <FieldLabel>Kursy ({trips.length})</FieldLabel>
              <span className="flex gap-1">
                <Button
                  variant="secondary"
                  onClick={() => setSelected(new Set(trips.map((t) => t.tripId)))}
                >
                  Wszystkie
                </Button>
                <Button variant="secondary" onClick={() => setSelected(new Set())}>
                  Odznacz
                </Button>
              </span>
            </div>
            <div className="flex max-h-[34vh] flex-col gap-1 overflow-y-auto rounded-[8px] border border-white/10 bg-white/5 p-1">
              {trips.length === 0 && (
                <p className="p-2 text-mini text-slate-400">Brak kursów tej linii w tym dniu.</p>
              )}
              {trips.map((t) => (
                <label
                  key={t.tripId}
                  className="flex cursor-pointer items-center gap-2 rounded-[6px] px-1.5 py-1 hover:bg-white/5"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(t.tripId)}
                    onChange={() => toggle(t.tripId)}
                    aria-label={`Kurs ${t.clock} ${t.headsign}`}
                  />
                  <span className="w-11 shrink-0 text-mini font-bold">{t.clock}</span>
                  <span className="min-w-0 flex-1 truncate text-mini text-slate-300">
                    {t.headsign || "(bez kierunku)"}
                  </span>
                  {t.overridden && <Pill className="text-2xs">poprawiony</Pill>}
                </label>
              ))}
            </div>
            {overriddenCount > 0 && (
              <p className="text-2xs text-slate-500">
                {overriddenCount} kurs(ów) ma już nadpisaną trasę.
              </p>
            )}
          </div>

          <label className="flex flex-col gap-1">
            <FieldLabel>Nowa trasa (wariant)</FieldLabel>
            <select
              value={targetIdx}
              onChange={(e) => setTargetIdx(e.target.value)}
              aria-label="Nowa trasa"
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
            >
              <option value="">— wybierz wariant —</option>
              {variants.map((v, i) => (
                <option key={v.shapeId} value={String(i)}>
                  {i + 1}. {v.headsign || "bez kierunku"} ({v.trips} kursów)
                  {v.shapeId.startsWith("edit:") ? " · edytowany" : ""}
                </option>
              ))}
            </select>
          </label>

          {edit ? (
            <div
              className="flex flex-col gap-2 rounded-[8px] border border-emerald-500/40 bg-emerald-500/10 p-2"
              data-testid="line-fix-editor"
            >
              <p className="text-2xs text-emerald-200" data-testid="line-fix-edit-hint">
                Tryb edycji — <span data-testid="editor-points-count">{edit.path.length}</span> pkt.
                Zapis tworzy przebieg edit:… dla {selectedCount} kurs(ów).
              </p>

              <ShapeEditorToolbar editor={editor} />

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  disabled={!selectedCount}
                  onClick={saveEdit}
                  data-testid="line-fix-save-edit"
                >
                  Zapisz edycję ({selectedCount})
                </Button>
                <Button variant="secondary" onClick={editor.cancel}>
                  Anuluj
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={!targetVariant}
                onClick={() => {
                  if (!targetVariant) return;
                  onPreviewShape(
                    targetVariant.coords,
                    `Podgląd: Linia ${line} → wariant ${variants.indexOf(targetVariant) + 1}`,
                  );
                }}
              >
                Podgląd na mapie
              </Button>
              <Button
                variant="primary"
                disabled={!selectedCount || !targetVariant}
                onClick={apply}
                data-testid="line-fix-accept"
              >
                Akceptuj ({selectedCount})
              </Button>
              <Button variant="secondary" disabled={!selectedCount} onClick={restore}>
                Przywróć oryginał
              </Button>
              <Button
                variant="highlight"
                disabled={!targetVariant}
                onClick={startEdit}
                data-testid="line-fix-edit"
              >
                Edytuj przebieg
              </Button>
            </div>
          )}

          {msg && (
            <p className="text-mini text-emerald-300" data-testid="line-fix-msg">
              {msg}
            </p>
          )}
        </>
      )}
    </div>
  );
}
