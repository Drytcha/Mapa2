import { create } from "zustand";
import type { AppRole, MapStyle, ThemeMode } from "../types";

export type TextScale = "compact" | "default" | "large" | "xlarge" | "xxlarge";
export const TEXT_SCALES: Array<{ id: TextScale; label: string; value: number }> = [
  { id: "compact", label: "Mniejszy", value: 0.9 },
  { id: "default", label: "Standardowy", value: 1 },
  { id: "large", label: "Duży", value: 1.15 },
  { id: "xlarge", label: "Bardzo duży", value: 1.3 },
  { id: "xxlarge", label: "Największy", value: 1.5 },
];

interface RoleState {
  role: AppRole;
  theme: ThemeMode;
  mapStyle: MapStyle;
  textScale: TextScale;
  /** Wybrany filtr firmy w kursówkach ("" = wszystkie) — zapamiętywany. */
  kursowkiOperator: string;
  visibility: {
    stops: boolean;
    buses: boolean;
    signals: boolean;
    turnarounds: boolean;
    showDuty: boolean;
    showVehicleNo: boolean;
    showSpeed: boolean;
  };
  setRole: (r: AppRole) => void;
  setTheme: (t: ThemeMode) => void;
  setMapStyle: (s: MapStyle) => void;
  setTextScale: (s: TextScale) => void;
  setKursowkiOperator: (v: string) => void;
  setVisibility: (patch: Partial<RoleState["visibility"]>) => void;
}

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

export const useRolePreferences = create<RoleState>((set) => ({
  role: load<AppRole>("mapplaner.role", "traveler"),
  theme: load<ThemeMode>("mapplaner.theme", "dark"),
  mapStyle: load<MapStyle>("mapplaner.mapStyle", "dark"),
  textScale: load<TextScale>("mapplaner.textScale", "default"),
  kursowkiOperator: load<string>("mapplaner.kursowkiOperator", ""),
  visibility: load("mapplaner.visibility.v3", {
    stops: true,
    buses: true,
    signals: false,
    turnarounds: false,
    showDuty: true,
    showVehicleNo: true,
    showSpeed: false,
  }),
  setRole: (role) => {
    save("mapplaner.role", role);
    set({ role });
  },
  setTheme: (theme) => {
    save("mapplaner.theme", theme);
    document.documentElement.classList.toggle("dark", theme !== "light");
    set({ theme });
  },
  setMapStyle: (mapStyle) => {
    save("mapplaner.mapStyle", mapStyle);
    set({ mapStyle });
  },
  setKursowkiOperator: (kursowkiOperator) => {
    save("mapplaner.kursowkiOperator", kursowkiOperator);
    set({ kursowkiOperator });
  },
  setTextScale: (textScale) => {
    save("mapplaner.textScale", textScale);
    document.documentElement.setAttribute("data-text-scale", textScale);
    set({ textScale });
  },
  setVisibility: (patch) =>
    set((s) => {
      const next = { ...s.visibility, ...patch };
      save("mapplaner.visibility.v3", next);
      return { visibility: next };
    }),
}));

export const rolePreferenceActions = {
  setRole: useRolePreferences.getState().setRole,
  setTheme: useRolePreferences.getState().setTheme,
  setMapStyle: useRolePreferences.getState().setMapStyle,
  setTextScale: useRolePreferences.getState().setTextScale,
  setVisibility: useRolePreferences.getState().setVisibility,
};

export function useRole(): AppRole {
  return useRolePreferences((s) => s.role);
}
export function useIsPlanner(): boolean {
  return useRolePreferences((s) => s.role === "planner");
}
export function useIsDispatcher(): boolean {
  return useRolePreferences((s) => s.role === "dispatcher");
}
export function useIsStaff(): boolean {
  return useRolePreferences((s) => s.role === "planner" || s.role === "dispatcher");
}
export function useTheme(): ThemeMode {
  return useRolePreferences((s) => s.theme);
}
export function useMapStyle(): MapStyle {
  return useRolePreferences((s) => s.mapStyle);
}
export function useTextScale(): TextScale {
  return useRolePreferences((s) => s.textScale);
}
