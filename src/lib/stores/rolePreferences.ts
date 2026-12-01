/**
 * Preferencje użytkownika **per rola**: rola, motyw, styl mapy i widoczność warstw.
 *
 * Po co osobny store, skoro te wartości były już w `MapPlanerApp`:
 *
 * - `MapPlanerApp.tsx` ma ~3,4 k linii i 70 × `useState`. Każdy setter
 *   przerenderowuje cały komponent, więc zmiana motywu albo zwykłe
 *   przełączenie widoku w panelu bocznym przerysowuje mapę, panele i wszystkie
 *   listy. Zustand subskrybuje **po selektorze**, więc konsument płaci tylko za
 *   pola, których naprawdę używa.
 * - Te cztery rzeczy mają tę samą naturę: to preferencje zapisywane lokalnie
 *   (localStorage), niezależne od danych GTFS i stanu trasy. Trzymanie ich
 *   w jednym miejscu daje jedną ścieżkę zapisu zamiast czterech `useEffect`
 *   rozrzuconych po pliku.
 *
 * Świadomie **nie** przenosimy tutaj stanu trasy, kursówek ani GTFS: są dużo
 * bardziej sprzężone z efektami mapy i przenoszenie ich hurtem bez testów
 * wizualnych to proszenie się o regresje.
 *
 * Klucze w localStorage zostają bez zmian (`mapplaner.role`,
 * `mapplaner.theme`, `mapplaner.theme` dla stylu mapy) — istniejące instalacje
 * nic nie tracą. Motyw jest dodatkowo czytany przez `themeBoot.ts` przed
 * pierwszym renderem, więc store musi używać **tego samego** klucza.
 */
import { create } from "zustand";
import { readStorageText, writeStorageText } from "@/lib/core/time";
import {
  loadVisibility,
  saveVisibility,
  type VisibilitySettings,
  type VisibilityToggleKey,
} from "@/lib/visibility";
import type { AppRole, MapStyle, ThemeMode } from "@/lib/types";

export const ROLE_STORAGE_KEY = "mapplaner.role";
export const THEME_STORAGE_KEY = "mapplaner.theme";
/** Styl mapy historycznie dzielił klucz z motywem — zostaje dla zgodności. */
export const MAP_STYLE_STORAGE_KEY = THEME_STORAGE_KEY;

export function loadRole(): AppRole {
  const stored = readStorageText(ROLE_STORAGE_KEY);
  if (stored === "planner") return "planner";
  if (stored === "dispatcher") return "dispatcher";
  return "traveler";
}

export function loadTheme(): ThemeMode {
  return readStorageText(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
}

/** Czy rola ma dostęp do narzędzi służbowych (planista albo dyspozytor). */
export const isStaffRole = (role: AppRole): boolean => role === "planner" || role === "dispatcher";

interface RolePreferencesState {
  role: AppRole;
  theme: ThemeMode;
  mapStyle: MapStyle;
  visibility: VisibilitySettings;
  /** Zmiana roli — zapisuje wybór, żeby przetrwał odświeżenie. */
  setRole: (role: AppRole) => void;
  /** Przełączenie jasny/ciemny; `satellite` zostaje bez zmian (nie ma wariantu). */
  toggleTheme: () => void;
  setMapStyle: (style: MapStyle) => void;
  updateVisibility: (patch: Partial<VisibilitySettings>) => void;
  toggleVisibility: (key: VisibilityToggleKey) => void;
}

const initialTheme = loadTheme();

export const useRolePreferences = create<RolePreferencesState>()((set, get) => ({
  role: loadRole(),
  theme: initialTheme,
  // Styl mapy startuje z motywu: ciemny motyw = ciemna mapa.
  mapStyle: initialTheme === "dark" ? "dark" : "light",
  visibility: loadVisibility(),

  setRole: (role) => {
    if (get().role === role) return;
    writeStorageText(ROLE_STORAGE_KEY, role);
    set({ role });
  },

  toggleTheme: () => {
    const next: ThemeMode = get().theme === "light" ? "dark" : "light";
    writeStorageText(THEME_STORAGE_KEY, next);
    // Motyw ustawia też `themeBoot.ts` przy starcie; tutaj utrwalamy wybór
    // i klasę na <html>, żeby przełączenie działało bez przeładowania.
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", next === "dark");
      document.documentElement.style.colorScheme = next;
    }
    set((state) => ({
      theme: next,
      // Satelita nie ma wariantu jasny/ciemny — nie nadpisujemy wyboru użytkownika.
      mapStyle: state.mapStyle === "satellite" ? "satellite" : next,
    }));
  },

  setMapStyle: (mapStyle) => set({ mapStyle }),

  updateVisibility: (patch) =>
    set((state) => {
      const visibility = { ...state.visibility, ...patch };
      saveVisibility(visibility);
      return { visibility };
    }),

  toggleVisibility: (key) =>
    set((state) => {
      const visibility = { ...state.visibility, [key]: !state.visibility[key] };
      saveVisibility(visibility);
      return { visibility };
    }),
}));

/**
 * Akcje store jako stałe referencje (patrz komentarz przy `sidebarActions`).
 *
 * Komplet akcji (w tym `toggleTheme`) jest tu, żeby komponent nie musiał
 * subskrybować funkcji przez selektor: `toggleTheme` czyta motyw ze stanu,
 * więc jako selektor zmieniałby tożsamość przy każdym przełączeniu.
 */
const actions = useRolePreferences.getState();
export const rolePreferenceActions = {
  setRole: actions.setRole,
  setMapStyle: actions.setMapStyle,
  toggleTheme: actions.toggleTheme,
  updateVisibility: actions.updateVisibility,
  toggleVisibility: actions.toggleVisibility,
};

/**
 * Selektor pochodny: rola i uprawnienia w jednym odczycie.
 *
 * Dzięki temu komponent, który potrzebuje tylko `isPlanner`, nie
 * przerenderowuje się przy zmianie motywu czy widoczności warstw.
 */
export function useRoleFlags(): {
  role: AppRole;
  isPlanner: boolean;
  isDispatcher: boolean;
  isStaff: boolean;
} {
  return useRolePreferences((state) => {
    const role = state.role;
    return {
      role,
      isPlanner: role === "planner",
      isDispatcher: role === "dispatcher",
      isStaff: isStaffRole(role),
    };
  });
}
