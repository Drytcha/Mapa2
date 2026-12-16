import type { ReactNode } from "react";
import { LogOut, UserRound, X } from "lucide-react";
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
  { view: "lineFix", label: "Poprawa trasy", icon: "🛠️" },
  { view: "newRoutes", label: "Nowe trasy", icon: "🧭" },
  { view: "kursowki", label: "Kursówki", icon: "📋" },
  { view: "feedHistory", label: "Historia rozkładu", icon: "🗂️" },
  { view: "analytics", label: "Analityka", icon: "📊" },
  { view: "history", label: "Historia", icon: "🕘" },
  { view: "favorites", label: "Ulubione", icon: "⭐" },
  { view: "settings", label: "Ustawienia", icon: "⚙️" },
];

export function MapInfoSidebar({
  children,
  onNavigate,
  isStaff = false,
  staffLabel = "Planista",
  onOpenStaffLogin,
  onLogout,
}: {
  children: ReactNode;
  onNavigate: (v: SidebarView) => void;
  /** Zalogowany służbowo (Planista / Dyspozytor) — jak w starej wersji (2f961fc). */
  isStaff?: boolean;
  staffLabel?: string;
  onOpenStaffLogin?: () => void;
  onLogout?: () => void;
}) {
  const open = useSidebarNavigation((s) => s.open && s.view !== "home");
  const view = useSidebarNavigation((s) => s.view);
  const setOpen = useSidebarNavigation((s) => s.setOpen);
  const role = useRolePreferences((s) => s.role);
  // Pokazujemy tylko widoki dostępne dla roli — nieużywalne guziki ukrywamy.
  const railItems = RAIL.filter((item) => canAccessView(item.view, role));

  return (
    <>
      <nav
        aria-label="Pasek nawigacji"
        className="fixed left-0 top-0 bottom-0 z-[660] flex w-11 flex-col items-center gap-0.5 border-r border-white/10 bg-[#0b1220]/95 py-1.5 backdrop-blur"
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
              "flex h-8 w-8 items-center justify-center rounded-[8px] text-sm hover:bg-white/10",
              item.view === "settings" && "mt-auto shrink-0",
              view === item.view && open && "bg-emerald-600/30",
            )}
          >
            {item.icon}
          </button>
        ))}
        {!isStaff && onOpenStaffLogin && (
          <button
            type="button"
            aria-label="Zaloguj"
            title="Logowanie służbowe (Planista / Dyspozytor)"
            data-testid="rail-staff-login"
            onClick={onOpenStaffLogin}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] text-sm hover:bg-white/10"
          >
            <UserRound size={21} />
          </button>
        )}
        {isStaff && onLogout && (
          <button
            type="button"
            aria-label={`${staffLabel} · Wyloguj`}
            title={`${staffLabel} · Wyloguj`}
            data-testid="role-logout-button"
            onClick={onLogout}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] text-slate-300 hover:bg-white/10"
          >
            <LogOut size={15} />
          </button>
        )}
      </nav>
      {/* Panel zawsze zamontowany (tylko ukryty) — stany paneli (np. jazda
          po kursie, otwarte rozwinięcia) przeżywają zwinięcie, a mapa po
          stronie użytkownika nie jest resetowana. */}
      <aside
        aria-label="Panel boczny"
        aria-hidden={!open}
        className={cn(
          "fixed top-0 bottom-0 left-11 z-[650] w-[min(380px,calc(100vw-2.75rem))] overflow-y-auto border-r border-white/10 bg-[#0b1220]/95 backdrop-blur",
          !open && "hidden",
        )}
        style={{ zIndex: LAYERS.sidebar }}
      >
        <button
          type="button"
          aria-label="Zamknij panel"
          onClick={() => setOpen(false)}
          className="ml-auto flex h-10 w-10 items-center justify-center rounded-lg hover:bg-white/10"
        >
          <X size={19} />
        </button>
        {children}
      </aside>
    </>
  );
}
