import { useEffect, useRef, useState } from "react";
import { Layers, Moon, Satellite, Sun } from "lucide-react";
import type { MapStyle } from "../lib/types";
import { useRolePreferences } from "../lib/stores/rolePreferences";
import { cn } from "../config/classMerge";

/** Trzy podkłady jak w starej wersji aplikacji: jasna / ciemna / satelita. */
const STYLES: Array<{ id: MapStyle; label: string; icon: typeof Sun }> = [
  { id: "light", label: "Mapa jasna", icon: Sun },
  { id: "dark", label: "Mapa ciemna", icon: Moon },
  { id: "satellite", label: "Satelita", icon: Satellite },
];

/**
 * Pływający przełącznik warstw mapy (przycisk „Layers” nad kontrolą zoomu).
 * Opcja zapisywana w preferencjach roli — przełączona zostaje też w Ustawieniach.
 */
export function MapStyleSwitcher() {
  const mapStyle = useRolePreferences((s) => s.mapStyle);
  const setMapStyle = useRolePreferences((s) => s.setMapStyle);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("keydown", closeEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      window.removeEventListener("keydown", closeEscape);
    };
  }, [open]);

  const isActive = (id: MapStyle) => id === mapStyle || (id === "light" && mapStyle === "osm");

  return (
    <div
      ref={rootRef}
      className="absolute bottom-[96px] right-3 z-[560] flex select-none flex-col items-end gap-1"
    >
      {open && (
        <div
          role="menu"
          aria-label="Podkład mapy"
          className="rounded-[10px] border border-white/10 bg-[#0b1220]/95 p-1 shadow-card backdrop-blur"
        >
          {STYLES.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="menuitemradio"
              aria-checked={isActive(id)}
              onClick={() => {
                setMapStyle(id);
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-mini transition-colors",
                isActive(id)
                  ? "bg-emerald-600/25 text-emerald-200"
                  : "text-slate-300 hover:bg-white/10",
              )}
            >
              <Icon size={14} aria-hidden />
              <span className="flex-1 text-left">{label}</span>
              {isActive(id) && <span aria-hidden>✓</span>}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        aria-label="Warstwy mapy"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="grid h-9 w-9 place-items-center rounded-[10px] border border-white/10 bg-[#0b1220]/95 text-slate-200 shadow-card backdrop-blur transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
      >
        <Layers size={16} aria-hidden />
      </button>
    </div>
  );
}
