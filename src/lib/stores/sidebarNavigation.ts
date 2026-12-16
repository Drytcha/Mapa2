/**
 * Nawigacja panelu bocznego: czy panel jest otwarty i który widok pokazuje.
 *
 * To drugi store wyciągnięty z `MapPlanerApp` i, podobnie jak
 * `rolePreferences`, dotyczy stanu interfejsu, a nie danych:
 * `setSidebarView` było wołane w 32 miejscach, a `setMapSidebarOpen` w 31 —
 * każda z tych zmian przerenderowywała całe drzewo mapy, kursówek i planera.
 *
 * Panel boczny jest **jeden** (decyzja `both_mobile`), więc „otwarcie widoku”
 * to zawsze ta sama para operacji. Trzymamy ją w jednej akcji (`openView`),
 * żeby nie dało się ustawić widoku przy zamkniętym panelu.
 */
import { create } from "zustand";
import type { SidebarView } from "@/components/MapInfoSidebar";
import { isStaffRole, loadRole } from "./rolePreferences";

/** Czy panel ma być otwarty na starcie: tylko służby, tylko na desktopie. */
function initialSidebarOpen(): boolean {
  if (typeof window === "undefined") return false;
  const role = loadRole();
  if (!isStaffRole(role)) return false;
  return window.matchMedia?.("(min-width: 1024px)").matches ?? false;
}

/** Widok startowy zależy od roli — pasażer zaczyna na „home”. */
function initialSidebarView(): SidebarView {
  const role = loadRole();
  if (role === "planner") return "planner";
  if (role === "dispatcher") return "mileage";
  return "home";
}

interface SidebarNavigationState {
  /** Desktop: panel wpięty na stałe obok mapy. */
  open: boolean;
  /** Telefon: panel jako szuflada nad mapą. */
  view: SidebarView;
  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  /**
   * Zmiana widoku w panelu. Nie otwiera panelu — o tym decyduje wołający,
   * bo klik w rail jest inny (panel już jest) niż deep link (trzeba otworzyć).
   */
  setView: (view: SidebarView) => void;
  /** Ustawia widok **i** otwiera panel — najczystsza droga dla akcji UI. */
  openView: (view: SidebarView) => void;
}

export const useSidebarNavigation = create<SidebarNavigationState>()((set) => ({
  open: initialSidebarOpen(),
  view: initialSidebarView(),
  setOpen: (open) => set({ open }),
  toggleOpen: () => set((state) => ({ open: !state.open })),
  setView: (view) => set({ view }),
  openView: (view) => set({ view, open: true }),
}));

/**
 * Akcje store jako **stałe referencje**.
 *
 * Zustand tworzy funkcje akcji raz, przy `create`, i nigdy ich nie podmienia —
 * `set()` zmienia tylko dane. Dzięki temu można je wyciągnąć poza komponent
 * i używać w `useCallback`/`useEffect` bez wpisywania do tablic zależności.
 *
 * Ma to znaczenie praktyczne: `eslint-plugin-react-hooks` nie wie, że
 * selektor `(state) => state.setView` zwraca funkcję stałą, więc bez tego
 * każde z ~30 miejsc wołających `setSidebarView` dostawałoby ostrzeżenie
 * o brakującej zależności (i realnie: re-subskrypcję bez potrzeby).
 */
const actions = useSidebarNavigation.getState();
export const sidebarActions = {
  setOpen: actions.setOpen,
  setView: actions.setView,
  openView: actions.openView,
  toggleOpen: actions.toggleOpen,
};
