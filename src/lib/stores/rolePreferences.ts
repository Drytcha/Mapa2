/**
 * Preferencje użytkownika **per rola**: rola, motyw, styl mapy, widoczność
 * warstw i rozmiar tekstu.
 *
 * Po co osobny store, skoro te wartości były już w `MapPlanerApp`:
 *
 * - `MapPlanerApp.tsx` ma ~3,4 k linii i 70 × `useState`. Każdy setter
 *   przerenderowuje cały komponent, więc zmiana motywu albo zwykłe
 *   przełączenie widoku w panelu bocznym przerysowuje mapę, panele i wszystkie
 *   listy. Zustand subskrybuje **po selektorze**, więc konsument płaci tylko za
 *   pola, których naprawdę używa.
 * - Te rzeczy mają tę samą naturę: to preferencje zapisywane lokalnie
 *   (localStorage), niezależne od danych GTFS i stanu trasy. Trzymanie ich
 *   w jednym miejscu daje jedną ścieżkę zapisu zamiast kilku `useEffect`
 *   rozrzuconych po pliku.
 *
 * Świadomie **nie** przenosimy tutaj stanu trasy, kursówek ani GTFS: są dużo
 * bardziej sprzężone z efektami mapy i przenoszenie ich hurtem bez testów
 * wizualnych to proszenie się o regresje.
 *
 * Motyw i rozmiar tekstu pozostają w localStorage (`mapplaner.theme`,
 * `mapplaner.textScale`), bo `themeBoot.ts` czyta je przed pierwszym renderem.
 * Rola nie jest preferencją: stary klucz `mapplaner.role` jest usuwany, a rola
 * w pamięci jest nadawana dopiero po zalogowaniu lub weryfikacji sesji D1.
 */
import { create } from "zustand";
import { readStorageText, writeStorageText } from "@/lib/core/time";
import {
  applyTextScaleToDocument,
  loadTextScale,
  saveTextScale,
  stepTextScale as stepTextScaleLevel,
  type TextScaleLevel,
} from "@/lib/textScale";
import {
  loadVisibility,
  saveVisibility,
  type VisibilitySettings,
  type VisibilityToggleKey,
} from "@/lib/visibility";
import type { AppRole, MapStyle, ThemeMode } from "@/lib/types";

/** Stary klucz zostaje tylko do usunięcia lokalnych, niezweryfikowanych ról. */
export const ROLE_STORAGE_KEY = "mapplaner.role";
export const THEME_STORAGE_KEY = "mapplaner.theme";

/** Rola w pamięci nie jest źródłem uprawnień po odświeżeniu strony. */
let currentRole: AppRole = "uzytkownik";

function removeLegacyRoleStorage(): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(ROLE_STORAGE_KEY);
  } catch {
    // localStorage może być zablokowany przez przeglądarkę.
  }
}

// Migracja starych instalacji: sama wartość `mapplaner.role` nie może już
// przywracać Planisty, Dyspozytora ani innego profilu służbowego.
removeLegacyRoleStorage();
/** Styl mapy historycznie dzielił klucz z motywem — zostaje dla zgodności. */
export const MAP_STYLE_STORAGE_KEY = THEME_STORAGE_KEY;

export function normalizeAppRole(role: string): AppRole {
  const r = role.toLowerCase().trim();
  if (r === "administrator" || r === "admin") return "administrator";
  if (r === "planista" || r === "planner") return "planista";
  if (r === "dyspozytor" || r === "dispatcher") return "dyspozytor";
  if (r === "kierowca" || r === "driver") return "kierowca";
  return "uzytkownik";
}

export function loadRole(): AppRole {
  // Nie czytamy już `mapplaner.role`. Rola jest przywracana wyłącznie przez
  // `verifyStaffSession()` po potwierdzeniu tokenu przez D1.
  return currentRole;
}

export function getRoleDisplayName(role: AppRole): string {
  switch (role) {
    case "administrator":
      return "Administrator";
    case "planista":
    case "planner":
      return "Planista";
    case "dyspozytor":
    case "dispatcher":
      return "Dyspozytor";
    case "kierowca":
      return "Kierowca";
    case "uzytkownik":
    case "traveler":
    default:
      return "Użytkownik";
  }
}

export function loadTheme(): ThemeMode {
  const saved = readStorageText(THEME_STORAGE_KEY);
  if (saved === "light" || saved === "dark") return saved;
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

/** Czy rola ma dostęp do narzędzi służbowych (administrator, planista, dyspozytor, kierowca). */
export const isStaffRole = (role: AppRole): boolean =>
  role === "administrator" ||
  role === "planista" ||
  role === "dyspozytor" ||
  role === "kierowca" ||
  role === "planner" ||
  role === "dispatcher";

export const isAdministratorRole = (role: AppRole): boolean => role === "administrator";

export const isPlannerRole = (role: AppRole): boolean =>
  role === "administrator" || role === "planista" || role === "planner";

export const isDispatcherRole = (role: AppRole): boolean =>
  role === "administrator" ||
  role === "planista" ||
  role === "dyspozytor" ||
  role === "planner" ||
  role === "dispatcher";

export const isDriverRole = (role: AppRole): boolean =>
  role === "administrator" || role === "kierowca";

interface RolePreferencesState {
  role: AppRole;
  theme: ThemeMode;
  mapStyle: MapStyle;
  visibility: VisibilitySettings;
  /** Rozmiar tekstu („A−” / „A+”) — wspólny dla wszystkich ról. */
  textScale: TextScaleLevel;
  /** Zmiana roli po uwierzytelnieniu; nie zapisuje uprawnień w localStorage. */
  setRole: (role: AppRole) => void;
  /** Przełączenie jasny/ciemny; `satellite` zostaje bez zmian (nie ma wariantu). */
  toggleTheme: () => void;
  setMapStyle: (style: MapStyle) => void;
  updateVisibility: (patch: Partial<VisibilitySettings>) => void;
  toggleVisibility: (key: VisibilityToggleKey) => void;
  /** Ustawia konkretny stopień rozmiaru tekstu (zapis + atrybut na `<html>`). */
  setTextScale: (level: TextScaleLevel) => void;
  /** Krok o jeden stopień: `1` = „A+”, `-1` = „A−”. Na końcu zakresu bez zmian. */
  stepTextScale: (delta: 1 | -1) => void;
}

const initialTheme = loadTheme();

export const useRolePreferences = create<RolePreferencesState>()((set, get) => ({
  role: "uzytkownik",
  theme: initialTheme,
  // Styl mapy startuje z motywu: ciemny motyw = ciemna mapa.
  mapStyle: initialTheme === "dark" ? "dark" : "light",
  visibility: loadVisibility(),
  textScale: loadTextScale(),

  setRole: (role) => {
    currentRole = role;
    removeLegacyRoleStorage();
    if (get().role === role) return;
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
      mapStyle: state.mapStyle === "dark" || state.mapStyle === "light" ? next : state.mapStyle,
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

  setTextScale: (level) => {
    if (get().textScale === level) return;
    saveTextScale(level);
    // Podobnie jak motyw: `themeBoot.ts` ustawia atrybut przed pierwszym
    // renderem, tutaj robimy to przy zmianie, żeby nie przeładowywać strony.
    applyTextScaleToDocument(level);
    set({ textScale: level });
  },

  stepTextScale: (delta) => {
    const next = stepTextScaleLevel(get().textScale, delta);
    if (next === get().textScale) return;
    get().setTextScale(next);
  },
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
  setTextScale: actions.setTextScale,
  stepTextScale: actions.stepTextScale,
};

/**
 * Selektor pochodny: rola i uprawnienia w jednym odczycie.
 *
 * Dzięki temu komponent, który potrzebuje tylko `isPlanner`, nie
 * przerenderowuje się przy zmianie motywu czy widoczności warstw.
 *
 * UWAGA (#185): każdy z tych hooków musi zwracać **prymityw**. Selektor
 * building `{ role, isPlanner, … }` tworzył nowy obiekt przy każdym wywołaniu,
 * a Zustand 5 podaje go do `useSyncExternalStore`, który porównuje migawki
 * referencją. Nowa referencja przy każdym renderze = render → nowa migawka →
 * `Maximum update depth exceeded` (React #185), plus ostrzeżenie
 * „The result of getSnapshot should be cached”. Dlatego jedno `useRoleFlags()`
 * zastępują cztery niezależne subskrypcje pól — każda zwraca wartość, która
 * zmienia tożsamość tylko wtedy, gdy naprawdę zmienia się rola.
 */
export const useRole = (): AppRole => useRolePreferences((state) => state.role);
export const useIsAdministrator = (): boolean =>
  useRolePreferences((state) => isAdministratorRole(state.role));
export const useIsPlanner = (): boolean =>
  useRolePreferences(
    (state) =>
      state.role === "planner" || state.role === "planista" || state.role === "administrator",
  );
export const useIsDispatcher = (): boolean =>
  useRolePreferences(
    (state) =>
      state.role === "dispatcher" ||
      state.role === "dyspozytor" ||
      state.role === "planner" ||
      state.role === "planista" ||
      state.role === "administrator",
  );
export const useIsDriver = (): boolean =>
  useRolePreferences((state) => state.role === "kierowca" || state.role === "administrator");
export const useIsStaff = (): boolean => useRolePreferences((state) => isStaffRole(state.role));

export function useRoleFlags(): {
  role: AppRole;
  isAdministrator: boolean;
  isPlanner: boolean;
  isDispatcher: boolean;
  isDriver: boolean;
  isStaff: boolean;
} {
  const role = useRole();
  const isAdministrator = useIsAdministrator();
  const isPlanner = useIsPlanner();
  const isDispatcher = useIsDispatcher();
  const isDriver = useIsDriver();
  const isStaff = useIsStaff();
  return { role, isAdministrator, isPlanner, isDispatcher, isDriver, isStaff };
}
