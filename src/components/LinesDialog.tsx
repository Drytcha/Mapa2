import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  Heart,
  Loader2,
  MapPinned,
  Navigation,
  Pencil,
  Search,
  Waypoints,
  X,
} from "lucide-react";
import { DateTime } from "luxon";
import { onRuntimeEvent } from "@/lib/core/runtimeHub";
import { foldPolish, isPlannerOnlyLine } from "@/lib/core/text";
import { WARSAW_ZONE } from "@/lib/core/time";
import { getBrigadeShapeOverlay } from "@/lib/engine/gtfsStore";
import { getLineCatalogue, type LineEntry, type LineVariant } from "@/lib/engine/lineRoutes";
import { lineLegend } from "@/lib/lineLegend";
import type { FavoriteLineItem } from "@/lib/favorites";
import { cn } from "@/utils/cn";
import type { KursowkaShapeOverlay } from "./MapView";
import { Dialog } from "./Modals";

interface Props {
  open: boolean;
  /** Widok osadzony w lewym sidebarze zamiast pełnoekranowego modala. */
  embedded?: boolean;
  /** Linie planistyczne (S1–S4) widzi tylko planista. */
  isPlanner?: boolean;
  onClose: () => void;
  onShowShapeOverlay: (overlay: KursowkaShapeOverlay) => void;
  /** Uruchamia nawigację po pełnym przebiegu wybranego wariantu linii. */
  onStartLineNavigation?: (overlay: KursowkaShapeOverlay) => void;
  /** Tylko dla Planisty: otwiera interaktywny edytor przebiegu trasy wybranego wariantu. */
  onEditLineRoute?: (lineShort: string, variantKey?: string | null) => void;
  favoriteLines?: FavoriteLineItem[];
  onToggleFavoriteLine?: (line: FavoriteLineItem) => void;
  onActiveFavoriteLineChange?: (line: FavoriteLineItem | null) => void;
  focusLineShortName?: string | null;
  onFavoriteLineFocusHandled?: () => void;
}

const VARIANTS_COLLAPSED = 6;

function dateLabel(dateId: number): string {
  const text = String(dateId);
  return text.length === 8 ? `${text.slice(6, 8)}.${text.slice(4, 6)}.${text.slice(0, 4)}` : "—";
}

function tripsNoun(count: number): string {
  if (count === 1) return "kurs";
  const last = count % 10;
  const lastTwo = count % 100;
  return last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? "kursy" : "kursów";
}

function kilometres(meters: number): string {
  return `${(meters / 1000).toLocaleString("pl-PL", { maximumFractionDigits: 1 })} km`;
}

/** Szkic trasy (SVG) — wszystkie warianty linii, wybrany wyróżniony. */
function RoutePreview({
  variants,
  activeKey,
  color,
}: {
  variants: LineVariant[];
  activeKey: string | null;
  color: string;
}) {
  const W = 440;
  const H = 280;
  const PAD = 16;

  const shapes = useMemo(() => {
    let latMin = Infinity;
    let latMax = -Infinity;
    let lonMin = Infinity;
    let lonMax = -Infinity;
    for (const variant of variants) {
      for (const [lat, lon] of variant.path) {
        if (lat < latMin) latMin = lat;
        if (lat > latMax) latMax = lat;
        if (lon < lonMin) lonMin = lon;
        if (lon > lonMax) lonMax = lon;
      }
    }
    const kx = Math.cos((((latMin + latMax) / 2) * Math.PI) / 180);
    const spanX = Math.max((lonMax - lonMin) * kx, 1e-6);
    const spanY = Math.max(latMax - latMin, 1e-6);
    const scale = Math.min((W - 2 * PAD) / spanX, (H - 2 * PAD) / spanY);
    const offX = (W - 2 * PAD - spanX * scale) / 2;
    const offY = (H - 2 * PAD - spanY * scale) / 2;
    const project = ([lat, lon]: [number, number]): [number, number] => [
      PAD + offX + (lon - lonMin) * kx * scale,
      H - (PAD + offY + (lat - latMin) * scale),
    ];
    return variants.map((variant) => {
      const step = Math.max(1, Math.ceil(variant.path.length / 600));
      const points: [number, number][] = [];
      for (let i = 0; i < variant.path.length; i += step) points.push(project(variant.path[i]));
      points.push(project(variant.path[variant.path.length - 1]));
      return {
        key: variant.key,
        points: points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "),
        start: points[0],
        end: points[points.length - 1],
      };
    });
  }, [variants]);

  const active = shapes.find((shape) => shape.key === activeKey);
  const ordered = [...shapes].sort(
    (a, b) => Number(a.key === activeKey) - Number(b.key === activeKey),
  );

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="Szkic przebiegu trasy"
      className="h-auto w-full rounded-xl border border-line bg-raised"
    >
      {ordered.map((shape) => {
        const dim = activeKey !== null && shape.key !== activeKey;
        return (
          <g key={shape.key}>
            <polyline
              points={shape.points}
              fill="none"
              stroke="#ffffff"
              strokeWidth={dim ? 4 : 7}
              strokeOpacity={dim ? 0.25 : 0.9}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points={shape.points}
              fill="none"
              stroke={color}
              strokeWidth={dim ? 2 : 4}
              strokeOpacity={dim ? 0.3 : 1}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        );
      })}
      {(active ? [active] : shapes.length === 1 ? shapes : []).map((shape) => (
        <g key={`ends-${shape.key}`}>
          <circle
            cx={shape.start[0]}
            cy={shape.start[1]}
            r={6}
            fill="#0891b2"
            stroke="#fff"
            strokeWidth={2.5}
          />
          <circle
            cx={shape.end[0]}
            cy={shape.end[1]}
            r={6}
            fill="#e11d48"
            stroke="#fff"
            strokeWidth={2.5}
          />
        </g>
      ))}
    </svg>
  );
}

export default function LinesDialog({
  open,
  embedded = false,
  isPlanner = false,
  onClose,
  onShowShapeOverlay,
  onStartLineNavigation,
  onEditLineRoute,
  favoriteLines = [],
  onToggleFavoriteLine,
  onActiveFavoriteLineChange,
  focusLineShortName = null,
  onFavoriteLineFocusHandled,
}: Props) {
  const [entries, setEntries] = useState<LineEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedLine, setSelectedLine] = useState<string | null>(null);
  const [direction, setDirection] = useState<number | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [embeddedDetailOpen, setEmbeddedDetailOpen] = useState(false);

  const today = useMemo(() => Number(DateTime.now().setZone(WARSAW_ZONE).toFormat("yyyyLLdd")), []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setEntries(await getLineCatalogue());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Nie udało się wczytać linii.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void load();
    const unsubGtfs = onRuntimeEvent("gtfs:updated", () => {
      void load();
    });
    const unsubOverrides = onRuntimeEvent("routes:overrides-updated", () => {
      void load();
    });
    return () => {
      unsubGtfs();
      unsubOverrides();
    };
  }, [open, load]);

  const visible = useMemo(
    () => (isPlanner ? entries : entries.filter((entry) => !isPlannerOnlyLine(entry.shortName))),
    [entries, isPlanner],
  );
  const filtered = useMemo(() => {
    const needle = foldPolish(query.trim());
    if (!needle) return visible;
    return visible.filter((entry) =>
      foldPolish(`${entry.shortName} ${entry.longName}`).includes(needle),
    );
  }, [visible, query]);

  const selected =
    visible.find((entry) => entry.shortName === selectedLine) ?? filtered[0] ?? visible[0] ?? null;

  useEffect(() => {
    if (!open || !selected) return;
    onActiveFavoriteLineChange?.({
      shortName: selected.shortName,
      longName: selected.longName,
      color: selected.color,
      textColor: selected.textColor,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- celowe depy na polach `selected`: nowy obiekt linii przy każdym renderze nie może odświeżać efektu, liczą się wartości
  }, [
    open,
    selected?.shortName,
    selected?.longName,
    selected?.color,
    selected?.textColor,
    onActiveFavoriteLineChange,
  ]);

  useEffect(() => {
    if (!open || !focusLineShortName) return;
    const target = visible.find((entry) => entry.shortName === focusLineShortName);
    if (!target) {
      if (visible.length) onFavoriteLineFocusHandled?.();
      return;
    }
    setDirection(null);
    setSelectedLine(target.shortName);
    setSelectedKey(null);
    setExpanded(false);
    setEmbeddedDetailOpen(true);
    onActiveFavoriteLineChange?.({
      shortName: target.shortName,
      longName: target.longName,
      color: target.color,
      textColor: target.textColor,
    });
    onFavoriteLineFocusHandled?.();
  }, [open, focusLineShortName, visible, onFavoriteLineFocusHandled, onActiveFavoriteLineChange]);

  const activeKey =
    selected && selected.variants.some((variant) => variant.key === selectedKey)
      ? selectedKey
      : null;
  const directions = Array.from(new Set(selected?.variants.map((v) => v.directionId)));
  const activeDirection = directions.length === 1 ? directions[0] : direction;
  const directional = selected?.variants.filter((v) => v.directionId === activeDirection) ?? [];
  const shownVariants = expanded ? directional : directional.slice(0, VARIANTS_COLLAPSED);
  const colorFor = (id: number) => (id === 0 ? "#0284c7" : "#dc476e");

  const showOnMap = async (
    entry: LineEntry,
    variants: LineVariant[],
    title: string,
    busy: string,
    startNavigation = false,
  ) => {
    if (busyKey) return;
    setBusyKey(busy);
    setError("");
    try {
      const overlay = await getBrigadeShapeOverlay(
        title,
        entry.color,
        variants.map((variant) => variant.representativeTripId),
      );
      if (!overlay) {
        setError("Brak geometrii trasy dla tej linii w rozkładzie.");
        return;
      }
      const styled: KursowkaShapeOverlay = { ...overlay, lineShort: entry.shortName };
      const byTrip = new Map(variants.map((v) => [v.representativeTripId, v]));
      const parts = overlay.polylines
        .map((path, index) => ({
          path,
          variant: byTrip.get(overlay.sourceTripIds[index]) ?? variants[0],
        }))
        .sort((a, b) => Number(a.variant.main) - Number(b.variant.main));
      styled.polylines = parts.map((p) => p.path);
      styled.strokeStyles = parts.map(({ variant }) => ({
        color: colorFor(variant.directionId),
        main: variant.main,
      }));
      if (variants.length === 1) styled.color = colorFor(variants[0].directionId);
      onShowShapeOverlay(styled);
      if (startNavigation && onStartLineNavigation) {
        onStartLineNavigation(styled);
      } else if (!embedded) {
        onClose();
      }
    } catch {
      setError("Nie udało się narysować trasy. Spróbuj ponownie.");
    } finally {
      setBusyKey(null);
    }
  };

  if (embedded && !open) return null;

  const content = (
    <>
      {!embedded && (
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-1.5">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-brand-soft text-brand-ink">
            <Waypoints className="h-3.5 w-3.5" />
          </span>
          <h2 className="text-md font-extrabold tracking-[-0.02em] text-ink">Linie Wałbrzych</h2>
          <span className="hidden min-w-0 truncate text-mini text-mute md:inline">
            Wszystkie linie i przebieg ich tras według aktualnego rozkładu
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij"
            className="ml-auto grid h-6 w-6 shrink-0 place-items-center rounded-md text-mute transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </header>
      )}

      {loading && !entries.length ? (
        <div role="status" className="flex items-center gap-2 p-6 text-body text-mute">
          <Loader2 className="h-4 w-4 animate-spin" />
          Wczytywanie linii i tras…
        </div>
      ) : error && !entries.length ? (
        <div role="alert" className="m-3 rounded-xl bg-warning-soft p-4 text-body text-warning">
          {error}
        </div>
      ) : (
        <div className={cn("flex min-h-0 flex-1", embedded ? "flex-col" : "flex-col md:flex-row")}>
          {/* ── Lista linii ───────────────────────────────────────────── */}
          <aside
            className={cn(
              "flex flex-col",
              embedded
                ? embeddedDetailOpen
                  ? "hidden"
                  : "min-h-0 flex-1"
                : "max-h-[38dvh] shrink-0 border-b border-line md:max-h-none md:w-[310px] md:border-b-0 md:border-r",
            )}
          >
            <div className="shrink-0 px-3 pb-2 pt-2.5">
              <div className="flex ctl-h-9 items-center gap-2 rounded-xl bg-soft/80 px-3 transition-colors focus-within:bg-soft focus-within:ring-2 focus-within:ring-brand/30">
                <Search className="h-3.5 w-3.5 shrink-0 text-mute" />
                <input
                  data-search-field
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Szukaj linii lub kierunku…"
                  aria-label="Szukaj linii"
                  autoComplete="off"
                  className="min-w-0 flex-1 bg-transparent text-body font-semibold text-ink outline-none placeholder:font-medium placeholder:text-mute"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Wyczyść wyszukiwanie"
                    className="grid h-5 w-5 place-items-center rounded text-mute hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-2 px-1 text-sm2 font-semibold text-mute">
                {filtered.length} {filtered.length === 1 ? "linia" : "linii"}
              </p>
            </div>
            <ul
              aria-label="Lista linii"
              className="scroll-area min-h-0 flex-1 space-y-1 overflow-y-auto px-2.5 pb-3"
            >
              {filtered.map((entry) => {
                const isActive = selected?.shortName === entry.shortName;
                return (
                  <li key={entry.shortName}>
                    <div className="flex items-stretch gap-1">
                      <button
                        type="button"
                        data-testid="line-card"
                        aria-pressed={isActive}
                        onClick={() => {
                          setDirection(null);
                          setSelectedLine(entry.shortName);
                          setSelectedKey(null);
                          setExpanded(false);
                          if (embedded) {
                            setEmbeddedDetailOpen(true);
                          }
                        }}
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors",
                          !embedded && isActive ? "bg-brand-soft" : "hover:bg-soft/75",
                        )}
                      >
                        <span
                          className="metric grid ctl-h-9 min-w-[42px] shrink-0 place-items-center rounded-lg px-2 text-lg2 font-extrabold shadow-xs"
                          style={{ backgroundColor: entry.color, color: entry.textColor }}
                        >
                          {entry.shortName}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-body font-bold leading-snug text-ink">
                            {entry.longName}
                          </span>
                          <span className="mt-0.5 block text-sm2 leading-snug text-mute">
                            {entry.variants.length}{" "}
                            {entry.variants.length === 1 ? "wariant trasy" : "warianty/ów trasy"}
                            {entry.from > today && (
                              <span className="ml-1 font-bold text-warning">
                                · od {dateLabel(entry.from)}
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={
                          favoriteLines.some((line) => line.shortName === entry.shortName)
                            ? `Usuń linię ${entry.shortName} z ulubionych`
                            : `Dodaj linię ${entry.shortName} do ulubionych`
                        }
                        aria-pressed={favoriteLines.some(
                          (line) => line.shortName === entry.shortName,
                        )}
                        data-testid="favorite-line-toggle"
                        onClick={() =>
                          onToggleFavoriteLine?.({
                            shortName: entry.shortName,
                            longName: entry.longName,
                            color: entry.color,
                            textColor: entry.textColor,
                          })
                        }
                        className={cn(
                          "grid w-9 shrink-0 place-items-center rounded-xl transition-colors",
                          favoriteLines.some((line) => line.shortName === entry.shortName)
                            ? "bg-rose-500/10 text-rose-600"
                            : "text-mute hover:bg-soft hover:text-rose-600",
                        )}
                      >
                        <Heart
                          className="h-4 w-4"
                          fill={
                            favoriteLines.some((line) => line.shortName === entry.shortName)
                              ? "currentColor"
                              : "none"
                          }
                        />
                      </button>
                    </div>
                  </li>
                );
              })}
              {!filtered.length && (
                <li className="px-3 py-8 text-center text-body text-mute">
                  Brak linii pasujących do wyszukiwania.
                </li>
              )}
            </ul>
          </aside>

          {/* ── Szczegóły wybranej linii ─────────────────────────────── */}
          <section
            className={cn(
              "scroll-area min-h-0 flex-1 overflow-y-auto p-3.5",
              embedded && !embeddedDetailOpen && "hidden",
            )}
            aria-label="Trasa wybranej linii"
          >
            {embedded && (
              <button
                type="button"
                data-testid="lines-back-to-list"
                onClick={() => setEmbeddedDetailOpen(false)}
                className="mb-3 flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-body font-bold text-brand-ink transition-colors hover:bg-soft/80"
              >
                <ArrowLeft className="h-4 w-4" strokeWidth={2.2} />
                Wszystkie linie
              </button>
            )}
            {selected ? (
              <div className="mx-auto max-w-[760px] space-y-3">
                <div className="flex items-start gap-3">
                  <span
                    className="metric grid ctl-h-11 min-w-[52px] shrink-0 place-items-center rounded-lg px-2 text-2xl2 font-extrabold"
                    style={{ backgroundColor: selected.color, color: selected.textColor }}
                  >
                    {selected.shortName}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-lg2 font-extrabold leading-tight text-ink">
                      {selected.longName}
                    </h3>
                    <p className="mt-0.5 text-mini font-semibold text-mute">
                      Rozkład: {dateLabel(selected.from)} – {dateLabel(selected.to)} · w dzień
                      roboczy {dateLabel(selected.refDate)}: {selected.refTrips}{" "}
                      {tripsNoun(selected.refTrips)}
                    </p>
                    {selected.from > today && (
                      <p className="mt-1 inline-block rounded bg-warning-soft px-1.5 py-0.5 text-mini font-bold text-warning">
                        Linia kursuje od {dateLabel(selected.from)}.
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5" aria-label="Kierunek linii">
                  <h4 className="text-tiny font-extrabold uppercase tracking-wider text-mute">
                    Wybierz kierunek
                  </h4>
                  {directions.map((id) => {
                    const list = selected.variants.filter((v) => v.directionId === id);
                    const main = list.find((v) => v.main) ?? list[0];
                    return (
                      <button
                        type="button"
                        key={id}
                        aria-pressed={activeDirection === id}
                        onClick={() => {
                          setDirection(id);
                          setSelectedKey(null);
                          setExpanded(false);
                        }}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm2 font-bold",
                          activeDirection === id
                            ? "border-brand bg-brand-soft"
                            : "border-line bg-raised",
                        )}
                      >
                        <ArrowRight className="h-5 w-5 shrink-0" style={{ color: colorFor(id) }} />
                        <span className="flex-1">
                          {main.firstStop} → {main.lastStop}
                        </span>
                        <span className="text-mini text-mute">{list.length}</span>
                      </button>
                    );
                  })}
                </div>
                <RoutePreview
                  variants={directional.length ? directional : selected.variants}
                  activeKey={activeKey}
                  color={activeDirection == null ? selected.color : colorFor(activeDirection)}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="line-show-all"
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      void showOnMap(
                        selected,
                        selected.variants,
                        `Linia ${selected.shortName} · wszystkie warianty`,
                        "all",
                      )
                    }
                    className="flex ctl-h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-2sm font-extrabold text-on-brand transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    {busyKey === "all" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <MapPinned className="h-3.5 w-3.5" />
                    )}
                    Pokaż całą linię na mapie
                  </button>
                  {isPlanner && onEditLineRoute && (
                    <button
                      type="button"
                      data-testid="line-edit-route"
                      onClick={() => {
                        onEditLineRoute(
                          selected.shortName,
                          activeKey ?? selected.variants[0]?.key ?? null,
                        );
                        onClose();
                      }}
                      className="flex ctl-h-8 items-center gap-1.5 rounded-lg border border-brand/40 bg-brand-soft px-3 text-2sm font-extrabold text-brand-ink transition-colors hover:border-brand"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edytuj przebieg linii
                    </button>
                  )}
                  {activeKey && (
                    <button
                      type="button"
                      onClick={() => setSelectedKey(null)}
                      className="ctl-h-8 items-center rounded-lg border border-line bg-surface px-2.5 text-2sm font-bold text-ink-soft hover:bg-soft hover:text-ink"
                    >
                      Pokaż wszystkie warianty na szkicu
                    </button>
                  )}
                </div>

                {error && (
                  <p
                    role="alert"
                    className="rounded-md border border-warning/30 bg-warning-soft px-2 py-1.5 text-2sm font-bold text-warning"
                  >
                    {error}
                  </p>
                )}

                <div>
                  <h4 className="mb-1.5 text-tiny font-extrabold uppercase tracking-[0.12em] text-mute">
                    {directional.length
                      ? `Warianty tras (${directional.length})`
                      : "Wybierz kierunek, aby zobaczyć warianty"}
                  </h4>
                  <ul className="space-y-1.5">
                    {shownVariants.map((variant) => {
                      const isActive = activeKey === variant.key;
                      return (
                        <li
                          key={variant.key}
                          data-testid="line-variant"
                          className={cn(
                            "rounded-lg border p-1.5",
                            embedded ? "flex flex-col gap-1.5" : "flex items-stretch gap-1.5",
                            isActive ? "border-brand bg-brand-soft" : "border-line bg-raised/60",
                          )}
                        >
                          <button
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => setSelectedKey(isActive ? null : variant.key)}
                            title="Wyróżnij ten wariant na szkicu"
                            className="flex min-w-0 flex-1 items-start gap-2 rounded-md px-1.5 py-1 text-left hover:bg-surface/60"
                          >
                            <span
                              className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-white"
                              style={{ backgroundColor: selected.color }}
                              aria-hidden="true"
                            >
                              <ArrowRight className="h-3 w-3" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span className="break-words text-sm2 font-extrabold leading-snug text-ink">
                                  {variant.headsign}
                                </span>
                                {variant.main && (
                                  <span className="shrink-0 rounded bg-brand px-1 py-px text-tiny font-extrabold uppercase text-on-brand">
                                    Główny
                                  </span>
                                )}
                                {variant.customized && (
                                  <span
                                    className="shrink-0 rounded border border-emerald-500/40 bg-emerald-500/12 px-1 py-px text-tiny font-extrabold uppercase text-emerald-700 dark:text-emerald-300"
                                    title={
                                      variant.customNote ||
                                      (variant.customScope === "direction"
                                        ? "Wspólna trasa kierunku skorygowana przez Planistę"
                                        : "Trasa wariantu skorygowana przez Planistę")
                                    }
                                  >
                                    {variant.customStatus === "local-modified"
                                      ? "Lokalnie"
                                      : "Poprawiona"}
                                  </span>
                                )}
                              </span>
                              <span className="mt-0.5 block break-words text-2sm font-semibold leading-snug text-ink-soft">
                                {variant.firstStop} → {variant.lastStop}
                              </span>
                              <span className="mt-0.5 block text-tiny font-semibold leading-snug text-mute">
                                {variant.stopCount} przystanków ·{" "}
                                {isPlanner && `${kilometres(variant.lengthMeters)} · `}
                                {variant.refCount > 0
                                  ? `${variant.refCount} ${tripsNoun(variant.refCount)} w dzień roboczy`
                                  : `${variant.tripCount} ${tripsNoun(variant.tripCount)} (poza dniami roboczymi)`}
                                {variant.approximate && " · trasa orientacyjna"}
                              </span>
                            </span>
                          </button>
                          <div
                            className={cn(
                              "flex shrink-0 items-center gap-1.5",
                              embedded && "border-t border-line/50 pt-1.5 pl-1",
                            )}
                          >
                            {isPlanner && onEditLineRoute && (
                              <button
                                type="button"
                                data-testid="line-variant-edit"
                                onClick={() => {
                                  onEditLineRoute(selected.shortName, variant.key);
                                  if (!embedded) onClose();
                                }}
                                title="Edytuj przebieg tego wariantu na mapie"
                                className="flex ctl-h-7 shrink-0 items-center gap-1 rounded-md border border-brand/35 bg-brand-soft px-2.5 text-2sm font-extrabold text-brand-ink transition-colors hover:border-brand"
                              >
                                <Pencil className="h-3 w-3" />
                                <span className={cn(!embedded && "hidden sm:inline")}>Edytuj</span>
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid="line-variant-map"
                              disabled={Boolean(busyKey)}
                              onClick={() =>
                                void showOnMap(
                                  selected,
                                  [variant],
                                  `Linia ${selected.shortName} · ${variant.headsign}`,
                                  variant.key,
                                )
                              }
                              title="Pokaż przebieg tego wariantu i numery przystanków na mapie"
                              className="flex ctl-h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2.5 text-2sm font-extrabold text-brand-ink transition-colors hover:border-brand/50 disabled:opacity-60"
                            >
                              {busyKey === variant.key ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Eye className="h-3 w-3" />
                              )}
                              <span className={cn(!embedded && "hidden sm:inline")}>Mapa</span>
                            </button>
                            {onStartLineNavigation && (
                              <button
                                type="button"
                                data-testid="line-variant-navigate"
                                disabled={Boolean(busyKey)}
                                onClick={() =>
                                  void showOnMap(
                                    selected,
                                    [variant],
                                    `Linia ${selected.shortName} · ${variant.headsign}`,
                                    `nav:${variant.key}`,
                                    true,
                                  )
                                }
                                title="Włącz nawigację GPS po całym przebiegu tego wariantu linii"
                                className="flex ctl-h-7 shrink-0 items-center gap-1 rounded-md bg-brand px-2.5 text-2sm font-extrabold text-on-brand transition-opacity hover:opacity-90 disabled:opacity-60"
                              >
                                {busyKey === `nav:${variant.key}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Navigation className="h-3 w-3" />
                                )}
                                <span>Nawiguj</span>
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {lineLegend(selected.shortName) && (
                    <div
                      data-testid="line-legend"
                      className="mt-2 rounded-lg border border-line bg-raised/60 px-2 py-1.5"
                    >
                      <h4 className="mb-1 text-tiny font-extrabold uppercase tracking-[0.12em] text-mute">
                        Oficjalna legenda wariantów
                      </h4>
                      <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-mini leading-snug text-ink-soft">
                        {lineLegend(selected.shortName)!.map((entry) => (
                          <li key={entry.code} className="flex min-w-0 items-baseline gap-1">
                            <b className="font-mono font-extrabold text-brand-ink">{entry.code}</b>
                            <span aria-hidden="true" className="text-mute">
                              –
                            </span>
                            <span>{entry.text}</span>
                          </li>
                        ))}
                        <li className="text-mute">kurs bez litery – kurs podstawowy</li>
                      </ul>
                    </div>
                  )}
                  {directional.length > VARIANTS_COLLAPSED && (
                    <button
                      type="button"
                      onClick={() => setExpanded((value) => !value)}
                      className="mt-1.5 text-2sm font-bold text-brand-ink hover:underline"
                    >
                      {expanded
                        ? "Pokaż mniej wariantów"
                        : `Pokaż pozostałe warianty (${directional.length - VARIANTS_COLLAPSED})`}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="py-10 text-center text-body text-mute">
                Brak linii w aktualnym rozkładzie.
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );

  if (embedded) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-surface">
        {content}
      </div>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      label="Linie Wałbrzych"
      className="duty-dialog-shell h-[94dvh] max-w-[1240px]"
    >
      {content}
    </Dialog>
  );
}
