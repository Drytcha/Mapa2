import type { ReactNode } from "react";
import { LAYERS } from "../config/ui";
import {
  canAccessView,
  useSidebarNavigation,
  type SidebarView,
} from "../lib/stores/sidebarNavigation";
import { useRolePreferences } from "../lib/stores/rolePreferences";
import { cn } from "../config/classMerge";

const RAIL: Array<{ view: SidebarView; label: string; icon: string }> = [
  { view: "planner", label: "Planer tras", icon: "🗺️" },
  { view: "trip", label: "Wyznacz dojazd", icon: "🚏" },
  { view: "mileage", label: "Kalkulator km", icon: "📏" },
  { view: "lines", label: "Linie", icon: "🚌" },
  { view: "kursowki", label: "Kursówki", icon: "📋" },
  { view: "analytics", label: "Analityka", icon: "📊" },
  { view: "history", label: "Historia", icon: "🕘" },
  { view: "newRoutes", label: "Nowe trasy", icon: "➕" },
  { view: "favorites", label: "Ulubione", icon: "⭐" },
  { view: "visibility", label: "Widoczność", icon: "👁️" },
  { view: "settings", label: "Ustawienia", icon: "⚙️" },
];

export function MapInfoSidebar({
  children,
  onNavigate,
}: {
  children: ReactNode;
  onNavigate: (v: SidebarView) => void;
}) {
  const open = useSidebarNavigation((s) => s.open);
  const view = useSidebarNavigation((s) => s.view);
  const setOpen = useSidebarNavigation((s) => s.setOpen);
  const role = useRolePreferences((s) => s.role);
  // Pokazujemy tylko widoki dostępne dla roli — nieużywalne guziki ukrywamy.
  const railItems = RAIL.filter((item) => canAccessView(item.view, role));

  return (
    <>
      <nav
        aria-label="Pasek nawigacji"
        className="fixed left-0 top-0 bottom-0 z-[660] flex w-14 flex-col items-center gap-1 border-r border-white/10 bg-[#0b1220]/95 py-2 backdrop-blur"
        style={{ zIndex: LAYERS.sidebarRail }}
      >
        {railItems.map((item) => (
          <button
            key={item.view}
            type="button"
            aria-label={item.label}
            title={item.label}
            aria-pressed={view === item.view && open}
            onClick={() => onNavigate(item.view)}
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded-[10px] text-lg hover:bg-white/10",
              view === item.view && open && "bg-emerald-600/30",
            )}
          >
            {item.icon}
          </button>
        ))}
        <button
          type="button"
          aria-label={open ? "Zamknij panel" : "Otwórz panel"}
          data-testid="map-sidebar-toggle"
          onClick={() => setOpen(!open)}
          className="mt-auto flex h-10 w-10 items-center justify-center rounded-[10px] hover:bg-white/10"
        >
          {open ? "‹" : "›"}
        </button>
      </nav>
      {open && (
        <aside
          aria-label="Panel boczny"
          className="fixed top-0 bottom-0 left-14 z-[650] w-[min(380px,calc(100vw-3.5rem))] overflow-y-auto border-r border-white/10 bg-[#0b1220]/95 backdrop-blur"
          style={{ zIndex: LAYERS.sidebar }}
        >
          {children}
        </aside>
      )}
    </>
  );
}
