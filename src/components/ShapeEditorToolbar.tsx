/**
 * Wspólny pasek narzędzi edycji przebiegu (5.9/5.11) — tryby, instrukcje,
 * status OSRM, historia Ctrl+Z/Y, narzędzia geometrii i przełączniki.
 * Wykorzystywany przez LineFixPanel (poprawa tras) i NewRoutesPanel
 * (zamknięta baza nowych tras) — oba panele dzielą jedną sesję z App.
 */
import {
  ArrowLeftRight,
  Check,
  Loader2,
  MapPin,
  MousePointerClick,
  Pencil,
  Redo2,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
} from "lucide-react";
import type { EditorMode } from "../lib/engine/routeEditorCore";
import type { ShapeEditorApi } from "../lib/hooks/useShapeEditSession";
import { Button } from "./UI";

/** Narzędzia trybu edycji (jak stary panel — grid 2×2). */
const MODE_TOOLS: ReadonlyArray<{
  id: EditorMode;
  label: string;
  Icon: typeof MousePointerClick;
}> = [
  { id: "vertices", label: "Wierzchołki", Icon: MousePointerClick },
  { id: "segment", label: "Fragment A→B", Icon: Scissors },
  { id: "draw", label: "Rysuj / dopisz", Icon: Pencil },
  { id: "delete", label: "Usuń punkty", Icon: Trash2 },
];

export function ShapeEditorToolbar({ editor }: { editor: ShapeEditorApi }) {
  const edit = editor.session;
  if (!edit) return null;

  return (
    <>
      {/* Tryby edycji (grid 2×2 jak stary panel) */}
      <div className="grid grid-cols-2 gap-1">
        {MODE_TOOLS.map((tool) => {
          const Icon = tool.Icon;
          const active = edit.mode === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              data-testid={`editor-mode-${tool.id}`}
              onClick={() => editor.setMode(tool.id)}
              className={`flex h-8 items-center justify-center gap-1.5 rounded-[6px] border px-2 text-2xs font-bold transition-colors ${
                active
                  ? "border-emerald-400 bg-emerald-500/30 text-emerald-50"
                  : "border-white/15 bg-white/5 text-slate-300 hover:border-white/30 hover:text-slate-100"
              }`}
            >
              <Icon className="h-3 w-3 shrink-0" />
              {tool.label}
            </button>
          );
        })}
      </div>

      {/* Kontekstowa instrukcja wybranego trybu */}
      <div className="rounded-[6px] border border-white/10 bg-black/20 px-2 py-1.5 text-2xs leading-snug text-slate-300">
        {edit.mode === "vertices" && (
          <>
            <b>Przeciągnij</b> punkt, aby przesunąć trasę · <b>Kliknij linię</b>, aby dodać nowy
            punkt · <b>PPM / Shift+klik</b> na punkcie usuwa go.
            {edit.path.length > 140 && (
              <span className="mt-1 block text-emerald-300">
                Wskazówka: trasa ma {edit.path.length} punktów — przybliż mapę (zoom ≥ 15) lub
                kliknij „Uprość punkty”.
              </span>
            )}
          </>
        )}
        {edit.mode === "draw" && (
          <>
            <b>Klikaj kolejne punkty na mapie</b>, aby przedłużyć trasę (albo użyj „Rysuj od zera”).
            Przy włączonym OSRM trasa prowadzi po drogach; przy wyłączonym — dokładnie po
            kliknięciach (pętle, buspasy).
          </>
        )}
        {edit.mode === "delete" && (
          <>
            <b>Kliknij dowolny czerwony punkt</b> na trasie, aby go natychmiast usunąć.
          </>
        )}
        {edit.mode === "segment" &&
          (edit.segmentStart === null ? (
            <span>
              <b>Krok 1/3:</b> Kliknij na trasie punkt <b>A</b> (początek błędnego odcinka).
            </span>
          ) : edit.segmentEnd === null ? (
            <span>
              <b>Krok 2/3:</b> Kliknij na trasie punkt <b>B</b> (koniec błędnego odcinka).
            </span>
          ) : (
            <div className="space-y-1.5">
              <span>
                <b>Krok 3/3:</b> Kliknij opcjonalne punkty pośrednie na właściwej ulicy (
                {edit.segmentDraft.length} dodanych) i zastosuj zielony podgląd.
              </span>
              <div className="flex flex-wrap gap-1 pt-0.5">
                <button
                  type="button"
                  data-testid="editor-apply-segment"
                  onClick={editor.applySegment}
                  disabled={edit.segmentPreview.length < 2}
                  className="flex h-7 items-center gap-1 rounded-[6px] bg-emerald-600 px-2.5 text-2xs font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Check className="h-3 w-3" /> Zastosuj fragment
                </button>
                <button
                  type="button"
                  data-testid="editor-undo-via"
                  onClick={editor.undoViaPoint}
                  disabled={edit.segmentDraft.length === 0}
                  className="h-7 rounded-[6px] border border-white/15 bg-white/5 px-2 text-2xs font-bold text-slate-300 hover:bg-white/10 disabled:opacity-40"
                >
                  Cofnij punkt
                </button>
                <button
                  type="button"
                  data-testid="editor-cancel-segment"
                  onClick={editor.cancelSegment}
                  className="h-7 rounded-[6px] border border-white/15 bg-white/5 px-2 text-2xs font-bold text-slate-300 hover:bg-white/10"
                >
                  Anuluj
                </button>
              </div>
            </div>
          ))}
      </div>

      {/* Status OSRM (w toku) */}
      {edit.busy && (
        <div
          role="status"
          data-testid="editor-busy"
          className="flex items-center gap-1.5 rounded-[6px] border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-2xs font-bold text-emerald-200"
        >
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
          {edit.busy}
        </div>
      )}

      {/* Historia + narzędzia geometrii */}
      <div className="grid grid-cols-2 gap-1">
        <Button
          variant="secondary"
          onClick={editor.undo}
          disabled={edit.history.length === 0}
          title="Cofnij (Ctrl+Z)"
          data-testid="editor-undo"
          className="h-8 justify-center gap-1 px-1 text-2xs"
        >
          <Undo2 className="h-3 w-3" /> Cofnij ({edit.history.length})
        </Button>
        <Button
          variant="secondary"
          onClick={editor.redo}
          disabled={edit.future.length === 0}
          title="Ponów (Ctrl+Y)"
          data-testid="editor-redo"
          className="h-8 justify-center gap-1 px-1 text-2xs"
        >
          <Redo2 className="h-3 w-3" /> Ponów ({edit.future.length})
        </Button>
        <Button
          variant="secondary"
          onClick={() => void editor.routeThroughStops()}
          disabled={Boolean(edit.busy) || edit.stops.length < 2}
          title="Poprowadź całą trasę po drogach przez przystanki rozkładowe"
          data-testid="editor-route-stops"
          className="col-span-2 h-8 justify-center gap-1 px-1 text-2xs font-extrabold text-emerald-200"
        >
          <Wand2 className="h-3 w-3" /> Poprowadź po przystankach (OSRM)
        </Button>
        <Button
          variant="secondary"
          onClick={editor.simplify}
          disabled={edit.path.length <= 4}
          title="Zredukuj gęste wierzchołki GTFS (tolerancja 8 m)"
          data-testid="editor-simplify"
          className="h-8 justify-center gap-1 px-1 text-2xs"
        >
          <Sparkles className="h-3 w-3" /> Uprość punkty
        </Button>
        <Button
          variant="secondary"
          onClick={editor.snapEnds}
          disabled={edit.path.length < 2 || edit.stops.length < 2}
          title="Dociągnij pierwszy i ostatni punkt do skrajnych przystanków"
          data-testid="editor-snap-ends"
          className="h-8 justify-center gap-1 px-1 text-2xs"
        >
          <MapPin className="h-3 w-3" /> Końce do przyst.
        </Button>
        <Button
          variant="secondary"
          onClick={editor.reverse}
          disabled={edit.path.length < 2}
          data-testid="editor-reverse"
          className="h-8 justify-center gap-1 px-1 text-2xs"
        >
          <ArrowLeftRight className="h-3 w-3" /> Odwróć
        </Button>
        <Button
          variant="secondary"
          onClick={editor.clearToDraw}
          data-testid="editor-clear-draw"
          className="h-8 justify-center gap-1 px-1 text-2xs text-amber-300"
        >
          <Trash2 className="h-3 w-3" /> Rysuj od zera
        </Button>
      </div>

      {/* Opcje widoku podglądu */}
      <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-white/10 pt-2 text-2xs font-semibold text-slate-400">
        <label className="flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            checked={edit.showOriginal}
            onChange={(e) => editor.toggleShowOriginal(e.target.checked)}
            data-testid="editor-show-original"
            className="h-3.5 w-3.5 accent-emerald-500"
          />
          Oryginał w tle
        </label>
        <label className="flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            checked={edit.snapToRoads}
            onChange={(e) => editor.toggleSnapToRoads(e.target.checked)}
            data-testid="editor-snap-osrm"
            className="h-3.5 w-3.5 accent-emerald-500"
          />
          Przyciągaj do dróg (OSRM)
        </label>
      </div>
    </>
  );
}
