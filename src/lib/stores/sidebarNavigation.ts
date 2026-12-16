import { create } from "zustand";
import type { AppRole } from "../types";

export type SidebarView =
  | "home"
  | "planner"
  | "mileage"
  | "favorites"
  | "trip"
  | "lines"
  | "lineFix"
  | "kursowki"
  | "feedHistory"
  | "analytics"
  | "history"
  | "newRoutes"
  | "stop"
  | "bus"
  | "course"
  | "settings"
  | "visibility"
  | "location";

export const ADDRESSABLE_VIEWS: Record<string, SidebarView> = {
  planista: "planner",
  kilometry: "mileage",
  ulubione: "favorites",
  dojazd: "trip",
  linie: "lines",
  kursowki: "kursowki",
  "historia-rozkladu": "feedHistory",
  analitycs: "analytics", // uwaga: pisownia z istniejących linków
  historia: "history",
  "nowe-trasy": "newRoutes",
  ustawienia: "settings",
  widocznosc: "visibility",
  lokalizacja: "location",
};
export const VIEW_TO_PATH: Partial<Record<SidebarView, string>> = {
  planner: "planista",
  mileage: "kilometry",
  favorites: "ulubione",
  trip: "dojazd",
  lines: "linie",
  kursowki: "kursowki",
  feedHistory: "historia-rozkladu",
  analytics: "analitycs",
  history: "historia",
  newRoutes: "nowe-trasy",
  settings: "ustawienia",
  visibility: "widocznosc",
  location: "lokalizacja",
};

export function canAccessView(view: SidebarView, role: AppRole): boolean {
  // Widoki wyłącznie planisty: planer, analityka, historia rozkładu,
  // poprawa tras (nadpisania shape'ów kursów), zamknięta baza nowych tras.
  if (
    view === "planner" ||
    view === "analytics" ||
    view === "feedHistory" ||
    view === "lineFix" ||
    view === "newRoutes"
  )
    return role === "planner";
  if (view === "mileage") return role === "planner" || role === "dispatcher";
  return true;
}

export function startViewForRole(role: AppRole): SidebarView {
  if (role === "planner") return "planner";
  if (role === "dispatcher") return "mileage";
  return "home";
}

interface SidebarState {
  open: boolean;
  view: SidebarView;
  setOpen: (open: boolean) => void;
  setView: (view: SidebarView) => void;
  openView: (view: SidebarView) => void;
  toggleOpen: () => void;
}

export const useSidebarNavigation = create<SidebarState>((set, get) => ({
  open: typeof window !== "undefined" ? window.innerWidth >= 1024 : false,
  view: "home",
  setOpen: (open) => set({ open }),
  setView: (view) => set({ view }),
  openView: (view) => set({ open: true, view }),
  toggleOpen: () => set({ open: !get().open }),
}));

export const sidebarActions = {
  setOpen: useSidebarNavigation.getState().setOpen,
  setView: useSidebarNavigation.getState().setView,
  openView: useSidebarNavigation.getState().openView,
  toggleOpen: useSidebarNavigation.getState().toggleOpen,
};

export function viewFromPath(pathname: string): SidebarView | null {
  const parts = pathname.split("/").filter(Boolean);
  // /<base>/<view> — base może być "Mapa2"
  const candidate = parts[parts.length - 1];
  if (parts.length >= 2 && parts[parts.length - 2] === "nowe-trasy") return "newRoutes";
  return ADDRESSABLE_VIEWS[candidate] ?? null;
}

export function navigateToView(view: SidebarView | null): void {
  // BASE_URL = wartość `base` z vite.config ("/" lokalnie, "/Mapa2/" na Pages).
  const base = import.meta.env.BASE_URL;
  const cleanBase = base === "/" ? "" : base.replace(/\/$/, "");
  if (!view || view === "home" || view === "stop" || view === "bus" || view === "course") {
    window.history.replaceState(null, "", `${cleanBase}/`);
    return;
  }
  const path = VIEW_TO_PATH[view];
  if (path) window.history.pushState(null, "", `${cleanBase}/${path}`);
}
