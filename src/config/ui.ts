/**
 * Jedna skala warstw (z-index) i jeden zestaw powłok paneli dla całego UI.
 *
 * Wcześniej każdy panel nad mapą miał własną, ręcznie wpisaną liczbę
 * (560, 620, 640, 650, 660, 700, 710, 800, 900, 1150, 1200, 3000, 4000).
 * Dwie liczby potrafiły się zrównać, a wtedy o kolejności decydowała kolejność
 * w DOM — stąd na telefonie szuflada planera i karta autobusu nachodziły na
 * siebie, a panel boczny zasłaniał dolne akcje planera.
 *
 * Teraz kolejność rośnie w jednej, jawnej osi:
 *   karta na mapie → dolna karta telefonu → szuflada planera → panel boczny →
 *   pasek ikon → zaznaczanie na mapie → postęp → HUD diagnostyczny →
 *   menu kontekstowe → okno modalne → powiadomienie.
 *
 * Wartości są celowo rozstrzelone o co najmniej 10, żeby drobne poprawki
 * (np. „ten dymek jednak wyżej”) nie wymagały przestawiania sąsiadów.
 */
export const LAYERS = {
  /** Warstwa z HUD-em mapy (pasek szybki, flota, banery) — wewnątrz mapy. */
  mapHud: 500,
  /** Pływający panel nad mapą (podgląd kursu). */
  mapPanel: 560,
  /** Zakładka przy krawędzi mapy (serce ulubionych). */
  mapEdgeTab: 600,
  /** Dolna karta na telefonie (<sm) — np. karta autobusu GPS. */
  mobileCard: 620,
  /** Dolna szuflada planera na telefonie. */
  mobileSheet: 640,
  /** Panel boczny mapy. */
  sidebar: 650,
  /** Stały pasek ikon przy lewej krawędzi (md+). */
  sidebarRail: 660,
  /** Prostokąt zaznaczania punktów trasy w edytorze. */
  mapSelection: 700,
  /** Pasek „Zaznaczono N pkt” nad mapą. */
  mapSelectionBar: 710,
  /** Cienki pasek postępu przeliczania trasy. */
  mapProgress: 800,
  /** Diagnostyka FPS (?perf=1) — nad panelami, pod menu i oknami. */
  developerHud: 900,
  /** Menu kontekstowe punktu na mapie. */
  contextMenu: 1150,
  /** Okna modalne i szuflady pełnoekranowe. */
  modal: 3000,
  /** Powiadomienia (toast) — zawsze na wierzchu. */
  toast: 4000,
} as const;

export type LayerName = keyof typeof LAYERS;

/** Styl dla `style={...}`: jedno źródło prawdy zamiast klas `z-[...]` w JSX. */
export function layerStyle(name: LayerName): { zIndex: number } {
  return { zIndex: LAYERS[name] };
}

/**
 * Wspólna powłoka pływających paneli nad mapą: ten sam promień, obramowanie,
 * tło i cień. Panele różnią się treścią, ale nie powinny różnić się „skórką”.
 */
export const MAP_PANEL_SURFACE =
  "pointer-events-auto select-none overflow-hidden rounded-[14px] border border-line/80 bg-surface/96 shadow-[0_16px_44px_rgba(13,42,28,0.19)] dark:bg-surface/93";

/** Wspólny nagłówek panelu: przygaszone tło, cienka linia, równy padding. */
export const MAP_PANEL_HEADER =
  "flex shrink-0 items-center gap-2 border-b border-line/60 bg-raised/70 px-2.5 py-2";

/** Pasek narzędzi mapy (GPS, przybliżenie, styl): jedna ramka i jeden cień. */
export const MAP_HUD_SURFACE =
  "pointer-events-auto rounded-2xl border border-line/60 bg-surface shadow-[0_4px_20px_rgba(15,23,42,0.10)]";

/** Wspólna powłoka dymków i popoverów nad mapą (mniejszy cień, większy promień). */
export const MAP_POPOVER_SURFACE =
  "rounded-2xl border border-line/60 bg-surface shadow-[0_14px_38px_rgba(15,23,42,0.20)]";

/** Dolna krawędź telefonu: panele nie wchodzą pod pasek gestów / „home”. */
export const SAFE_AREA_BOTTOM = "pb-[env(safe-area-inset-bottom)]";

/**
 * Dolne karty telefonu mają ten sam promień i ten sam cień unoszący się nad
 * mapą — niezależnie od tego, czy to karta autobusu, czy szuflada planera.
 */
export const MOBILE_SHEET_SURFACE =
  "rounded-t-[20px] border-t border-line bg-canvas shadow-[0_-18px_60px_rgba(0,0,0,0.24)]";

/**
 * Kluczowe uporządkowanie kolejności — używane też w testach regresyjnych.
 * Panele, które mogą być widoczne jednocześnie, muszą mieć różne warstwy.
 */
export const LAYER_ORDER: LayerName[] = [
  "mapHud",
  "mapPanel",
  "mapEdgeTab",
  "mobileCard",
  "mobileSheet",
  "sidebar",
  "sidebarRail",
  "mapSelection",
  "mapSelectionBar",
  "mapProgress",
  "developerHud",
  "contextMenu",
  "modal",
  "toast",
];
