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
  newRoutes: "nowe-trasy",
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

/**
 * Kod konkretnej trasy z adresu: `/nowe-trasy/<kod>` albo `/nowe-trasy/<kod>/`.
 *
 * Link jest jedyną rzeczą, którą dostaje osoba skanująca QR, więc musi działać
 * także z ukośnikiem na końcu i z parametrami zapytania (np. `?utm_source=qr`).
 */
export function newRouteSlugFromPath(pathname: string, base: string): string | null {
  const prefix = `${base.replace(/\/+$/, "")}/${SIDEBAR_PATHS.newRoutes}`;
  const path = pathname.replace(/\/+$/, "");
  if (!path.startsWith(`${prefix}/`)) return null;
  const slug = path.slice(prefix.length + 1);
  if (!slug || slug.includes("/")) return null;
  return slug;
}

/**
 * Odczytuje kod trasy z obu obsługiwanych adresów:
 * - starszego `/nowe-trasy/<kod>` (Worker / historyczne linki),
 * - `/nowe-trasy/?slug=<kod>` (działa jako statyczny plik na GitHub Pages).
 */
export function newRouteSlugFromUrl(pathname: string, search: string, base: string): string | null {
  const pathSlug = newRouteSlugFromPath(pathname, base);
  if (pathSlug) return pathSlug;

  const prefix = `${base.replace(/\/+$/, "")}/${SIDEBAR_PATHS.newRoutes}`;
  if (pathname.replace(/\/+$/, "") !== prefix) return null;
  const slug = new URLSearchParams(search).get("slug")?.trim() ?? "";
  return /^[2-9A-HJKMNP-Z]{6,24}$/.test(slug) ? slug : null;
}

export function sidebarPath(base: string, view: RoutableView | "home"): string {
  return view === "home" ? base : `${base.replace(/\/+$/, "")}/${SIDEBAR_PATHS[view]}`;
}

export function sidebarUrl(current: string, base: string, view: RoutableView | "home"): string {
  const url = new URL(current);
  url.pathname = sidebarPath(base, view);
  if (view === "home") {
    // Powrót do mapy nie może zostawiać kotwicy ani filtrów widoku podpanelu.
    url.hash = "";
  }
  return url.pathname + url.search + url.hash;
}

/**
 * Adres po zamknięciu panelu (krzyżykiem, Escape albo klikiem w ikonę na desce).
 *
 * Widok panelu jest częścią adresu, więc samo `open = false` go nie chowa: po
 * odświeżeniu `restore()` widzi `/historia` i otwiera historię ponownie. Przez
 * to użytkownik nie miał żadnego sposobu, żeby wrócić do czystej mapy — po
 * każdym F5 i w każdej nowej karcie lądował w historii.
 *
 * Zachowujemy parametry zapytania (np. `?planista=1`), a `hash` podaje wołający.
 */
export function mapPath(current: string, base: string, hash = ""): string {
  const url = new URL(current);
  url.pathname = base;
  url.hash = hash;
  return url.pathname + url.search + url.hash;
}

export type SidebarLocation = {
  /** Adres do wpisania w `history` (bez domeny) albo `null`, gdy nic nie zmieniamy. */
  path: string | null;
  /** `push` dodaje wpis (wejście w widok), `replace` podmienia (powrót do mapy). */
  mode: "push" | "replace";
};

/**
 * Co zrobić z adresem po zmianie stanu panelu.
 *
 * Widok panelu jest częścią adresu, więc samo `open = false` (krzyżyk, Escape,
 * ikona na desce) nie zdejmuje `/historia` z paska adresu — po odświeżeniu
 * `restore()` widzi ten widok i otwiera historię z powrotem. Dlatego każde
 * wyjście z widoku (albo przejście na widok, którego nie da się zapisać
 * w adresie: autobus, przystanek, kurs) musi przywrócić adres mapy.
 */
export function sidebarLocation(
  current: string,
  base: string,
  state: { open: boolean; view: SidebarView },
): SidebarLocation {
  const currentView = sidebarViewFromPath(new URL(current).pathname, base);
  const hash = new URL(current).hash;
  const backToMap: SidebarLocation = { path: mapPath(current, base, hash), mode: "replace" };
  if (!state.open) return currentView ? backToMap : { path: null, mode: "replace" };
  if (state.view === currentView) return { path: null, mode: "push" };
  if (state.view === "home" || !isRoutableView(state.view)) {
    // Widok domowy to czysta mapa, a bus/przystanek/kurs nie mają adresu.
    return currentView ? backToMap : { path: null, mode: "replace" };
  }
  return { path: sidebarUrl(current, base, state.view), mode: "push" };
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
  if (view === "mileage" || view === "history") return isStaff;
  return true;
}
