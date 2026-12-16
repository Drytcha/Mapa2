/**
 * „Nowe trasy" (5.11) — zamknięta baza tras tworzonych od zera, odrębna
 * od GTFS i od nadpisań przebiegów (5.9/5.10). Planista: nazywa trasę,
 * zaznacza przystanki z bazy GTFS (kolejność z listy), buduje przebieg
 * (rysunek na mapie albo poprowadzenie po przystankach — obie metody
 * przez wspólną sesję edytora z App) i drukuje linię (PDF: nazwa +
 * przystanki + mapa trasy).
 */
import { useEffect, useMemo, useState } from "react";
import { APP_NAME } from "../../config/branding";
import { pathLengthM } from "../../lib/core/geo";
import { ensureGtfsSeeded, getGtfsStore } from "../../lib/engine/gtfsStore";
import {
  deleteNewRoute,
  loadNewRoutes,
  newRouteId,
  upsertNewRoute,
  validateNewRoute,
} from "../../lib/engine/newRoutesStore";
import type { ShapeEditorApi } from "../../lib/hooks/useShapeEditSession";
import { useRolePreferences } from "../../lib/stores/rolePreferences";
import type { NewRoute, NewRouteStop } from "../../lib/types";
import { Button, EmptyState, FieldLabel } from "../UI";
import { ShapeEditorToolbar } from "../ShapeEditorToolbar";

interface CatalogStop {
  stopId: string;
  name: string;
  lat: number;
  lon: number;
}

export function NewRoutesPanel({
  editor,
  onPreviewShape,
}: {
  /** Sesja edycji przebiegu (ta sama co LineFixPanel — jedna na App). */
  editor: ShapeEditorApi;
  /** Podgląd przebiegu na mapie (overlay pomarańczowy). */
  onPreviewShape: (coords: Array<[number, number]>, title: string) => void;
}) {
  const role = useRolePreferences((s) => s.role);
  const [routes, setRoutes] = useState<NewRoute[]>([]);
  const [screen, setScreen] = useState<"list" | "edit">("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [stops, setStops] = useState<NewRouteStop[]>([]);
  const [search, setSearch] = useState("");
  const [catalog, setCatalog] = useState<CatalogStop[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [printId, setPrintId] = useState<string | null>(null);
  const [printProgress, setPrintProgress] = useState("");

  const edit = editor.session;

  // Lista tras + katalog przystanków GTFS (dedupe po nazwie/współrzędnych).
  useEffect(() => {
    if (role !== "planner") return;
    setRoutes(loadNewRoutes());
    let alive = true;
    void (async () => {
      const store = (await ensureGtfsSeeded()) ?? getGtfsStore();
      if (!store || !alive) return;
      const seen = new Set<string>();
      const out: CatalogStop[] = [];
      for (const s of store.stops.values()) {
        const key = `${s.stopName}|${s.stopLat.toFixed(5)}|${s.stopLon.toFixed(5)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ stopId: s.stopId, name: s.stopName, lat: s.stopLat, lon: s.stopLon });
      }
      out.sort((a, b) => a.name.localeCompare(b.name, "pl"));
      setCatalog(out);
    })();
    return () => {
      alive = false;
    };
  }, [role]);

  // Sesja zniknęła (Esc / zapis / zmiana widoku) → wróć do listy.
  useEffect(() => {
    if (screen === "edit" && !editor.session) setScreen("list");
  }, [screen, editor.session]);

  const toShapeStops = (list: NewRouteStop[]) =>
    list.map((s) => ({ lat: s.lat, lon: s.lon, name: s.name }));

  const startEdit = (route: NewRoute | null) => {
    setEditingId(route?.id ?? null);
    setName(route?.name ?? "");
    setStops(route?.stops ?? []);
    setSearch("");
    setMsg(null);
    setScreen("edit");
    editor.begin({
      path: route?.path ?? [],
      original: route?.path ?? [],
      stops: toShapeStops(route?.stops ?? []),
      mode: route ? "vertices" : "draw",
    });
  };

  const backToList = () => {
    editor.cancel();
    setScreen("list");
  };

  // ── Przystanki (kolejność z listy) ────────────────────────────────────────
  const syncStops = (next: NewRouteStop[]) => {
    setStops(next);
    editor.updateStops(toShapeStops(next));
  };

  const addStop = (s: CatalogStop) => {
    if (stops.some((x) => x.stopId === s.stopId)) return;
    syncStops([...stops, { stopId: s.stopId, name: s.name, lat: s.lat, lon: s.lon }]);
  };

  const removeStop = (index: number) => syncStops(stops.filter((_, i) => i !== index));

  const moveStop = (index: number, dir: -1 | 1) => {
    const j = index + dir;
    if (j < 0 || j >= stops.length) return;
    const next = [...stops];
    [next[index], next[j]] = [next[j], next[index]];
    syncStops(next);
  };

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return catalog.filter((s) => s.name.toLowerCase().includes(q)).slice(0, 40);
  }, [search, catalog]);

  // ── Zapis / podgląd / usunięcie ───────────────────────────────────────────
  const save = () => {
    const path = editor.session?.path ?? [];
    const err = validateNewRoute({ name, stops, path });
    if (err) {
      setMsg(err);
      return;
    }
    const now = new Date().toISOString();
    const existing = editingId ? routes.find((r) => r.id === editingId) : undefined;
    const route: NewRoute = {
      id: editingId ?? newRouteId(),
      name: name.trim(),
      stops,
      path,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    upsertNewRoute(route);
    setRoutes(loadNewRoutes());
    editor.cancel();
    setScreen("list");
    setMsg(`Zapisano trasę „${route.name}” (${stops.length} przystanków, ${path.length} pkt).`);
  };

  const previewRoute = (r: NewRoute) => {
    if (r.path.length >= 2) onPreviewShape(r.path, `Podgląd: ${r.name}`);
  };

  const previewDraft = () => {
    const p = editor.session?.path;
    if (p && p.length >= 2) onPreviewShape(p, `Podgląd: ${name.trim() || "nowa trasa"}`);
  };

  const removeRoute = (r: NewRoute) => {
    if (!window.confirm(`Usunąć trasę „${r.name}”? Tej operacji nie można cofnąć.`)) return;
    deleteNewRoute(r.id);
    setRoutes(loadNewRoutes());
    setMsg(`Usunięto trasę „${r.name}”.`);
  };

  // ── Wydruk linii: nazwa + przystanki + mapa trasy (PDF) ───────────────────
  const printRoute = async (r: NewRoute) => {
    if (printId) return;
    setPrintId(r.id);
    setPrintProgress("Przygotowuję mapę…");
    setMsg(null);
    try {
      const { renderBrigadeMapCanvas } = await import("../../lib/pdfMap");
      const canvas = await renderBrigadeMapCanvas({
        variants: [{ path: r.path, count: 1 }],
        stops: r.stops.map((s) => ({ name: s.name, lat: s.lat, lon: s.lon })),
        color: "#0d4f3b",
        legend: null,
        onProgress: setPrintProgress,
      });
      const { exportPdf } = await import("../../lib/pdfExport");
      const km = (pathLengthM(r.path) / 1000).toLocaleString("pl-PL", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });
      const slug =
        r.name
          .trim()
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, "-")
          .replace(/^-+|-+$/g, "") || "trasa";
      await exportPdf({
        filename: `trasa-${slug}.pdf`,
        heading: r.name,
        meta: [
          `Wydruk: ${new Intl.DateTimeFormat("pl-PL", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "Europe/Warsaw",
          }).format(Date.now())}`,
          `${r.stops.length} przystanków · ${km} km`,
        ],
        sections: [
          {
            title: "Przystanki (kolejność przejazdu)",
            rows: r.stops.map((s, i) => `${i + 1}. ${s.name}`),
          },
        ],
        coverImage: canvas,
        coverCaption: "Przebieg trasy — przystanki zaznaczone kropkami.",
        note: `Wygenerowano w ${APP_NAME} — zamknięta baza nowych tras.`,
      });
      setMsg(`Wygenerowano PDF dla „${r.name}”.`);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setMsg(e instanceof Error ? e.message : "Nie udało się utworzyć PDF.");
      }
    } finally {
      setPrintId(null);
      setPrintProgress("");
    }
  };

  if (role !== "planner") {
    return (
      <div className="p-3">
        <EmptyState
          title="Tylko dla planisty"
          hint="Baza nowych tras jest dostępna w roli Planista."
        />
      </div>
    );
  }

  // ── Ekran listy ───────────────────────────────────────────────────────────
  if (screen === "list") {
    return (
      <div className="flex flex-col gap-3 p-3">
        <div>
          <p className="text-lg2 font-bold">Nowe trasy</p>
          <p className="text-mini text-slate-400">
            Zamknięta baza tras tworzonych od zera: nazwa, przystanki z bazy GTFS, przebieg i wydruk
            linii (PDF).
          </p>
        </div>

        <Button
          variant="primary"
          onClick={() => startEdit(null)}
          data-testid="nr-new"
          className="justify-center"
        >
          ＋ Nowa trasa
        </Button>

        {msg && (
          <p className="text-mini text-emerald-300" data-testid="nr-msg">
            {msg}
          </p>
        )}
        {printProgress && (
          <p className="text-2xs text-slate-400" data-testid="nr-print-progress">
            {printProgress}
          </p>
        )}

        <div className="flex flex-col gap-2" data-testid="nr-list">
          {routes.length === 0 && (
            <p className="text-mini text-slate-500">Brak tras — utwórz pierwszą.</p>
          )}
          {routes.map((r) => (
            <div
              key={r.id}
              className="rounded-[8px] border border-white/10 bg-white/5 p-2"
              data-testid="nr-row"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-mini font-bold">{r.name}</span>
                <span className="shrink-0 text-2xs text-slate-400">
                  {r.stops.length} prz. · {r.path.length} pkt
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                <Button
                  variant="secondary"
                  onClick={() => startEdit(r)}
                  data-testid="nr-open"
                  className="h-8 px-2 text-2xs"
                >
                  Otwórz
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => previewRoute(r)}
                  data-testid="nr-preview"
                  className="h-8 px-2 text-2xs"
                >
                  Podgląd
                </Button>
                <Button
                  variant="highlight"
                  onClick={() => void printRoute(r)}
                  disabled={printId !== null}
                  data-testid="nr-print"
                  className="h-8 px-2 text-2xs"
                >
                  Drukuj PDF
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => removeRoute(r)}
                  data-testid="nr-delete"
                  className="h-8 px-2 text-2xs text-red-300"
                >
                  Usuń
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ── Ekran edycji ──────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-lg2 font-bold">{editingId ? "Edycja trasy" : "Nowa trasa"}</p>
        <Button variant="ghost" onClick={backToList} data-testid="nr-back" className="px-2">
          ← Lista
        </Button>
      </div>

      <label className="flex flex-col gap-1">
        <FieldLabel>Nazwa trasy</FieldLabel>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder="np. Linia 901 — centrum"
          data-testid="nr-name"
          className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
        />
      </label>

      {/* Przystanki: wybór z bazy GTFS, kolejność ręczna */}
      <section className="flex flex-col gap-1.5 rounded-[8px] border border-white/10 bg-white/5 p-2">
        <FieldLabel>Przystanki ({stops.length}) — z bazy GTFS, w kolejności przejazdu</FieldLabel>
        <div className="flex flex-col gap-1" data-testid="nr-picked">
          {stops.length === 0 && (
            <p className="text-2xs text-slate-500">
              Dodaj co najmniej 2 przystanki z listy poniżej.
            </p>
          )}
          {stops.map((s, i) => (
            <div
              key={`${s.stopId}-${i}`}
              className="flex items-center gap-1.5 rounded-[6px] bg-black/20 px-1.5 py-1"
              data-testid="nr-picked-row"
            >
              <span className="w-5 shrink-0 text-center text-2xs font-extrabold text-emerald-300">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 truncate text-2xs text-slate-200">{s.name}</span>
              <button
                type="button"
                data-testid="nr-move-up"
                disabled={i === 0}
                onClick={() => moveStop(i, -1)}
                title="W górę"
                className="h-6 w-6 rounded border border-white/15 text-2xs text-slate-300 hover:bg-white/10 disabled:opacity-30"
              >
                ↑
              </button>
              <button
                type="button"
                data-testid="nr-move-down"
                disabled={i === stops.length - 1}
                onClick={() => moveStop(i, 1)}
                title="W dół"
                className="h-6 w-6 rounded border border-white/15 text-2xs text-slate-300 hover:bg-white/10 disabled:opacity-30"
              >
                ↓
              </button>
              <button
                type="button"
                data-testid="nr-remove-stop"
                onClick={() => removeStop(i)}
                title="Usuń"
                className="h-6 w-6 rounded border border-white/15 text-2xs text-slate-300 hover:bg-white/10"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Szukaj przystanku…"
          data-testid="nr-stop-search"
          className="ctl-h-8 rounded-[6px] border border-white/15 bg-white/5 px-2 text-2xs"
        />
        <div
          className="flex max-h-[24vh] flex-col gap-0.5 overflow-y-auto"
          data-testid="nr-stop-results"
        >
          {results.map((s) => {
            const already = stops.some((x) => x.stopId === s.stopId);
            return (
              <button
                key={s.stopId}
                type="button"
                data-testid="nr-add"
                disabled={already}
                onClick={() => addStop(s)}
                className="flex items-center justify-between gap-2 rounded-[6px] px-1.5 py-1 text-left text-2xs text-slate-200 hover:bg-white/10 disabled:opacity-40"
              >
                <span className="min-w-0 truncate">{s.name}</span>
                <span className="shrink-0 text-emerald-300">{already ? "✓" : "＋ dodaj"}</span>
              </button>
            );
          })}
          {search.trim() && results.length === 0 && (
            <p className="text-2xs text-slate-500">Brak przystanków.</p>
          )}
        </div>
      </section>

      {/* Przebieg: obie metody (rysunek na mapie + kolejność z listy) */}
      <section className="flex flex-col gap-1.5 rounded-[8px] border border-white/10 bg-white/5 p-2">
        <FieldLabel>Przebieg ({edit ? edit.path.length : 0} pkt)</FieldLabel>
        <div className="flex flex-wrap gap-1">
          <Button
            variant="secondary"
            onClick={() => editor.setMode("draw")}
            disabled={!edit}
            data-testid="nr-draw-mode"
            className="h-8 px-2 text-2xs"
          >
            Rysuj na mapie
          </Button>
          <Button
            variant="secondary"
            onClick={() => void editor.routeThroughStops()}
            disabled={!edit || Boolean(edit.busy) || stops.length < 2}
            data-testid="nr-route-stops"
            className="h-8 px-2 text-2xs"
          >
            Z listy przystanków (OSRM)
          </Button>
          <Button
            variant="secondary"
            onClick={previewDraft}
            disabled={!edit || edit.path.length < 2}
            data-testid="nr-preview-draft"
            className="h-8 px-2 text-2xs"
          >
            Podgląd
          </Button>
        </div>
        <p className="text-2xs text-slate-500">
          Klikaj na mapie w trybie „Rysuj / dopisz” albo poprowadź trasę po dodanych przystankach.
          Kolejność przystanków zmienisz przyciskami ↑↓ powyżej.
        </p>
      </section>

      {/* Sesja edytora (wspólna z App) — pełny pasek narzędzi (5.9) */}
      {edit && (
        <div
          className="flex flex-col gap-2 rounded-[8px] border border-emerald-500/40 bg-emerald-500/10 p-2"
          data-testid="nr-editor"
        >
          <p className="text-2xs text-emerald-200" data-testid="nr-edit-hint">
            Sesja aktywna — <span data-testid="editor-points-count">{edit.path.length}</span> pkt.
            Zapis trafia do bazy nowych tras (nie do nadpisań GTFS).
          </p>
          <ShapeEditorToolbar editor={editor} />
        </div>
      )}

      {msg && (
        <p className="text-mini text-emerald-300" data-testid="nr-msg">
          {msg}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          onClick={save}
          disabled={!edit || !name.trim() || stops.length < 2 || edit.path.length < 2}
          data-testid="nr-save"
        >
          Zapisz trasę
        </Button>
        <Button variant="secondary" onClick={backToList}>
          Anuluj
        </Button>
      </div>
      {edit && (!name.trim() || stops.length < 2 || edit.path.length < 2) && (
        <p className="text-2xs text-slate-500">
          Do zapisu potrzebne: nazwa, ≥2 przystanki i przebieg (≥2 pkt).
        </p>
      )}
    </div>
  );
}
