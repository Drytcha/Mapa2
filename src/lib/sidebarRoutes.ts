import type { SidebarView } from "@/components/MapInfoSidebar";

/** Stable URLs for panels that can be opened without an in-memory selection. */
export const SIDEBAR_PATHS = {
  planner: "planista",
  mileage: "kilometry",
  favorites: "ulubione",
  trip: "dojazd",
  lines: "linie",
  kursowki: "kursowki",
  analytics: "analitycs", // Preserve existing links.
  history: "historia",
  settings: "ustawienia",
  visibility: "widocznosc",
  location: "lokalizacja",
} as const satisfies Partial<Record<SidebarView, string>>;

export type RoutableView = keyof typeof SIDEBAR_PATHS;

export function sidebarViewFromPath(pathname: string, base: string): RoutableView | null {
  const prefix = base.replace(/\/+$/, "");
  const path = pathname.replace(/\/+$/, "");
  for (const [view, slug] of Object.entries(SIDEBAR_PATHS)) {
    if (path === `${prefix}/${slug}`) return view as RoutableView;
  }
  return null;
}

export function sidebarPath(base: string, view: RoutableView | "home"): string {
  return view === "home" ? base : `${base.replace(/\/+$/, "")}/${SIDEBAR_PATHS[view]}`;
}

export function sidebarUrl(current: string, base: string, view: RoutableView | "home"): string {
  const url = new URL(current);
  url.pathname = sidebarPath(base, view);
  return url.pathname + url.search + url.hash;
}

export function isRoutableView(view: SidebarView): view is RoutableView {
  return Object.prototype.hasOwnProperty.call(SIDEBAR_PATHS, view);
}

export function canOpenSidebarView(
  view: RoutableView,
  isPlanner: boolean,
  isStaff: boolean,
): boolean {
  if (view === "planner" || view === "analytics") return isPlanner;
  if (view === "mileage") return isStaff;
  return true;
}
