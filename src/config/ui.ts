// Jedyna konfiguracja z-index w aplikacji (zakaz z-[950] itp.).
export const LAYERS = {
  mapHud: 500,
  mapPanel: 560,
  mapEdgeTab: 600,
  mobileCard: 620,
  sidebar: 650,
  sidebarRail: 660,
  mapSelection: 700,
  mapSelectionBar: 710,
  mapProgress: 800,
  developerHud: 900,
  contextMenu: 1150,
  modal: 3000,
  toast: 4000,
} as const;

export const MAP_PANEL_SURFACE =
  "rounded-[10px] border border-white/10 bg-[#0b1220]/95 text-slate-100 shadow-xl backdrop-blur";
export const MAP_PANEL_HEADER = "flex items-center justify-between gap-2 px-3 py-2";
export const MAP_HUD_SURFACE =
  "rounded-[10px] border border-white/10 bg-[#0b1220]/90 text-slate-100 shadow-lg backdrop-blur";
export const MAP_POPOVER_SURFACE =
  "rounded-[10px] border border-white/10 bg-[#0b1220]/95 text-slate-100 shadow-xl backdrop-blur";
export const CONTROL_RADIUS = "rounded-[10px]";
export const CONTROL_FOCUS =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b1220]";
export const PANEL_ICON_BUTTON =
  "inline-flex items-center justify-center rounded-[10px] border border-white/10 bg-white/5 p-2 text-slate-200 hover:bg-white/10";
export const PANEL_TITLE = "text-body font-semibold";
export const PANEL_EYEBROW = "text-tiny uppercase tracking-wider text-slate-400";
