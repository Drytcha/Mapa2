/**
 * Sterowanie mapą (zoom, dopasowanie, styl kafelków, „gdzie jestem”).
 *
 * Wydzielone z `MapOverlays`, bo to jedyny fragment, który musi być dostępny
 * **od pierwszej klatki**: wisi na mapie zawsze, także zanim użytkownik
 * cokolwiek kliknie. Karty i panele (`LiveBusCard`, `BusStopCard`,
 * `NavigationHud`…) poszły do `MapOverlaysLazy` i pobierają się dopiero, gdy
 * naprawdę się pojawią.
 */
import { useEffect, useRef, useState } from "react";
import {
  Layers,
  Loader2,
  LocateFixed,
  LocateOff,
  Maximize2,
  Minus,
  Moon,
  Plus,
  Satellite,
  Sun,
} from "lucide-react";
import type { MapStyle } from "@/lib/types";
import { cn } from "@/utils/cn";
import { MAP_HUD_SURFACE, MAP_POPOVER_SURFACE } from "@/config/ui";

const MAP_CONTROL_STYLES: Array<{
  id: MapStyle;
  label: string;
  hint: string;
  icon: typeof Sun;
  swatch: string;
}> = [
  {
    id: "osm",
    label: "OpenStreetMap",
    hint: "Standardowe kolory mapy",
    icon: Sun,
    swatch: "#e4ebd6",
  },
  {
    id: "training",
    label: "Mapa szkoleniowa",
    hint: "Stonowane tło pod przebiegiem trasy",
    icon: Sun,
    swatch: "#dedede",
  },
  {
    id: "light",
    label: "Mapa jasna",
    hint: "Czytelne ulice, chodniki i przystanki",
    icon: Sun,
    swatch: "linear-gradient(135deg, #f6f1e2 0%, #e6ecd9 55%, #cfe0e6 100%)",
  },
  {
    id: "dark",
    label: "Mapa ciemna",
    hint: "Stonowany podkład nocny",
    icon: Moon,
    swatch: "linear-gradient(135deg, #0b1612 0%, #152b22 60%, #1f3c30 100%)",
  },
  {
    id: "satellite",
    label: "Satelita",
    hint: "Zdjęcia lotnicze Esri World Imagery",
    icon: Satellite,
    swatch: "linear-gradient(135deg, #1b3a2b 0%, #3a5a40 50%, #6c7a52 100%)",
  },
];

export function MapControls({
  onZoomIn,
  onZoomOut,
  onFit,
  onLocate,
  locateState,
  showFit = false,
  mapStyle = "light",
  onMapStyle,
}: {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  /** Wycentruj mapę na lokalizacji GPS użytkownika. */
  onLocate: () => void;
  locateState: "idle" | "requesting" | "active" | "following" | "denied";
  /** Przycisk dopasowania pokazujemy tylko, gdy na mapie jest aktywna trasa / kurs. */
  showFit?: boolean;
  /** Aktualny podkład mapy i zmiana stylu (jasna / ciemna / satelita). */
  mapStyle?: MapStyle;
  onMapStyle?: (style: MapStyle) => void;
}) {
  const [styleOpen, setStyleOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const toolButton =
    "grid h-8 w-8 shrink-0 place-items-center rounded-[10px] text-ink-soft transition-colors hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40";

  useEffect(() => {
    if (!styleOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setStyleOpen(false);
      }
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setStyleOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      window.removeEventListener("keydown", closeEscape);
    };
  }, [styleOpen]);

  return (
    <div ref={rootRef} className="pointer-events-none relative flex select-none flex-col items-end">
      <div
        data-testid="map-controls-bar"
        className={cn(MAP_HUD_SURFACE, "flex flex-col gap-0.5 p-1")}
      >
        <button
          type="button"
          onClick={onLocate}
          title={
            locateState === "denied"
              ? "Lokalizacja zablokowana — kliknij, aby spróbować ponownie"
              : "Wycentruj na mojej lokalizacji"
          }
          aria-label="Wycentruj na mojej lokalizacji"
          aria-pressed={locateState === "following"}
          data-testid="center-on-me"
          className={cn(
            toolButton,
            "relative",
            locateState === "following" &&
              "bg-brand text-on-brand hover:bg-brand hover:text-on-brand",
            locateState === "denied" && "text-warning hover:bg-warning-soft hover:text-warning",
          )}
        >
          {locateState === "denied" ? (
            <LocateOff className="h-4 w-4" strokeWidth={2} />
          ) : locateState === "requesting" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <LocateFixed className="h-4 w-4" strokeWidth={2} />
          )}
        </button>

        <button
          type="button"
          data-testid="map-style-toggle"
          onClick={() => setStyleOpen((current) => !current)}
          title="Styl mapy"
          aria-label="Styl mapy"
          aria-expanded={styleOpen}
          className={cn(toolButton, styleOpen && "bg-brand-soft text-brand-ink")}
        >
          <Layers className="h-4 w-4" strokeWidth={2} />
        </button>

        <span className="mx-2 my-0.5 h-px bg-line/50" />
        <button
          type="button"
          onClick={onZoomIn}
          title="Przybliż"
          aria-label="Przybliż mapę"
          className={toolButton}
        >
          <Plus className="h-4 w-4" strokeWidth={2} />
        </button>
        <button
          type="button"
          onClick={onZoomOut}
          title="Oddal"
          aria-label="Oddal mapę"
          className={toolButton}
        >
          <Minus className="h-4 w-4" strokeWidth={2} />
        </button>
        {showFit && (
          <>
            <span className="mx-2 my-0.5 h-px bg-line/50" />
            <button
              type="button"
              onClick={onFit}
              title="Dopasuj trasę do widoku"
              aria-label="Dopasuj trasę do widoku"
              className={toolButton}
            >
              <Maximize2 className="h-4 w-4" strokeWidth={2} />
            </button>
          </>
        )}
      </div>

      {styleOpen && (
        <div
          role="dialog"
          aria-label="Styl mapy"
          data-testid="map-style-popover"
          className={cn(
            MAP_POPOVER_SURFACE,
            "pointer-events-auto absolute right-11 top-0 z-20 max-h-[65dvh] overflow-y-auto w-[202px] p-1.5",
          )}
        >
          <div className="px-2.5 py-1 text-2sm font-bold text-mute">Styl mapy</div>
          {MAP_CONTROL_STYLES.map((style) => {
            const Icon = style.icon;
            const active = mapStyle === style.id;
            return (
              <button
                key={style.id}
                type="button"
                aria-label={style.label}
                aria-pressed={active}
                onClick={() => {
                  onMapStyle?.(style.id);
                  setStyleOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors",
                  active ? "bg-brand-soft" : "hover:bg-soft/80",
                )}
              >
                <span
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-line/60"
                  style={{ background: style.swatch }}
                >
                  <Icon
                    className={cn(
                      "h-3.5 w-3.5",
                      style.id === "dark" || style.id === "satellite" ? "text-white" : "text-ink",
                    )}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-bold text-ink">{style.label}</span>
                  <span className="block truncate text-2sm text-mute">{style.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
