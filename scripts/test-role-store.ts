/**
 * Store per rola (`useRolePreferences`, `useSidebarNavigation`).
 *
 * Migracja stanu z 70 × `useState` w `MapPlanerApp` na Zustand jest ryzykowna
 * z jednego powodu: **persystencji**. Wcześniej `role` i `theme` zapisywały się
 * w `useEffect`, teraz zapisuje je akcja store. Jeśli klucz albo reguła
 * odczytu się zmieni, użytkownik po odświeżeniu dostanie inny motyw lub straci
 * uprawnienia — i nikt tego nie zauważy w testach UI.
 *
 * Test sprawdza więc kontrakt, nie implementację:
 *
 * 1. Klucze localStorage są te same co wcześniej (migracja bez utraty danych).
 * 2. `themeBoot.ts` i store czytają **ten sam** klucz motywu — inaczej
 *    pierwszy render ma inny motyw niż stan aplikacji (mignięcie).
 * 3. Zmiana motywu zapisuje wybór i nie nadpisuje satelity.
 * 4. Zmiana roli zapisuje się i jest idempotentna (brak zbędnych zapisów).
 * 5. Widoczność warstw zapisuje się natychmiast, bez `useEffect`.
 * 6. `MapPlanerApp` faktycznie używa store'ów, a nie własnego `useState`
 *    dla tych czterech rzeczy (żeby migracja nie została „cofnięta”).
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ── Minimalny localStorage, zanim zaimportujemy store ────────────────────
class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

const storage = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
storage.setItem("mapplaner.role", "planner");

// `document` nie istnieje w Node — store sprawdza to przed użyciem.
const { useRolePreferences, rolePreferenceActions, loadRole, THEME_STORAGE_KEY, ROLE_STORAGE_KEY } =
  await import("../src/lib/stores/rolePreferences.ts");
const { useSidebarNavigation, sidebarActions } =
  await import("../src/lib/stores/sidebarNavigation.ts");

// ── 1. Motyw zostaje, a stary klucz roli jest usuwany ─────────────────────
assert.equal(THEME_STORAGE_KEY, "mapplaner.theme", "klucz motywu bez zmian");
assert.equal(ROLE_STORAGE_KEY, "mapplaner.role", "stary klucz roli do migracji");
assert.equal(storage.getItem(ROLE_STORAGE_KEY), null, "stara rola nie jest przywracana");

// ── 2. themeBoot i store czytają ten sam klucz ───────────────────────────
const themeBoot = await read("src/app/themeBoot.ts");
assert.match(
  themeBoot,
  /"mapplaner\.theme"/,
  "themeBoot.ts używa tego samego klucza motywu co store",
);
assert.match(
  themeBoot,
  /classList\.toggle\("dark"/,
  "themeBoot.ts ustawia ciemny motyw przed pierwszym renderem",
);

// ── 3. Stara lokalna rola nie daje uprawnień ─────────────────────────────
storage.setItem("mapplaner.role", "planner");
assert.equal(loadRole(), "uzytkownik", "loadRole nie czyta zapisanej roli");
assert.equal(useRolePreferences.getState().role, "uzytkownik");
storage.removeItem("mapplaner.role");

// ── 4. Motyw: zapis + brak nadpisania satelity ───────────────────────────
const before = useRolePreferences.getState();
assert.ok(["light", "dark"].includes(before.theme), "motyw startowy to light albo dark");

useRolePreferences.setState({ theme: "dark", mapStyle: "dark" });
rolePreferenceActions.toggleTheme();
assert.equal(useRolePreferences.getState().theme, "light", "toggleTheme zmienia na jaśniejszy");
assert.equal(storage.getItem("mapplaner.theme"), "light", "wybór motywu zapisany od razu");
assert.equal(useRolePreferences.getState().mapStyle, "light", "styl mapy idzie za motywem");

useRolePreferences.setState({ theme: "dark", mapStyle: "satellite" });
rolePreferenceActions.toggleTheme();
assert.equal(
  useRolePreferences.getState().mapStyle,
  "satellite",
  "satelita nie jest nadpisywany przez zmianę motywu",
);

// ── 5. Rola po weryfikacji jest w pamięci, nie w localStorage ─────────────
useRolePreferences.setState({ role: "traveler" });
rolePreferenceActions.setRole("planner");
assert.equal(useRolePreferences.getState().role, "planner", "setRole ustawia zweryfikowaną rolę");
assert.equal(loadRole(), "planner");
assert.equal(storage.getItem("mapplaner.role"), null, "rola nie jest zapisywana lokalnie");

rolePreferenceActions.setRole("planner");
assert.equal(
  storage.getItem("mapplaner.role"),
  null,
  "idempotentna zmiana roli nie tworzy lokalnego klucza",
);

// ── 6. Widoczność warstw: zapis natychmiastowy ──────────────────────────
const initialVisibility = JSON.stringify(useRolePreferences.getState().visibility);
rolePreferenceActions.updateVisibility({ trafficSignals: false });
assert.equal(
  useRolePreferences.getState().visibility.trafficSignals,
  false,
  "updateVisibility zmienia stan",
);
const saved = JSON.parse(storage.getItem("mapplaner.visibility.v3") ?? "null");
assert.ok(saved, "widoczność zapisana od razu (bez useEffect)");
assert.equal(saved.trafficSignals, false, "zapisana wartość to nowa wartość");

rolePreferenceActions.toggleVisibility("trafficSignals");
assert.equal(
  useRolePreferences.getState().visibility.trafficSignals,
  true,
  "toggleVisibility przełącza z powrotem",
);
const restored = JSON.parse(initialVisibility);
assert.equal(
  restored.trafficSignals,
  useRolePreferences.getState().visibility.trafficSignals,
  "stan wrócił do wartości początkowej",
);

// ── 7. Sidebar: widok i otwarcie w jednej akcji ─────────────────────────
// Start: każda rola zaczyna na mapie — panel zamknięty, widok „home”.
assert.equal(useSidebarNavigation.getState().open, false, "panel startuje zamknięty");
assert.equal(useSidebarNavigation.getState().view, "home", "widok startowy to home (mapa)");
useSidebarNavigation.setState({ open: false, view: "home" });
sidebarActions.setView("planner");
assert.equal(useSidebarNavigation.getState().view, "planner", "setView zmienia widok");
assert.equal(useSidebarNavigation.getState().open, false, "setView nie otwiera panelu");

sidebarActions.openView("stop");
assert.equal(useSidebarNavigation.getState().view, "stop", "openView ustawia widok");
assert.equal(useSidebarNavigation.getState().open, true, "openView otwiera panel");

sidebarActions.toggleOpen();
assert.equal(useSidebarNavigation.getState().open, false, "toggleOpen zamyka panel");

// ── 8. MapPlanerApp używa store, nie własnego useState ──────────────────
const app = await read("src/components/MapPlanerApp.tsx");
const roleFlagsDeclaration = app.match(/const\s*\{([^}]+)\}\s*=\s*useRoleFlags\(\)/);
assert.ok(roleFlagsDeclaration, "MapPlanerApp czyta flagi roli przez useRoleFlags");
const roleFlags = roleFlagsDeclaration[1].split(",").map((flag) => flag.trim());
for (const flag of ["role", "isPlanner", "isDispatcher", "isStaff"]) {
  assert.ok(roleFlags.includes(flag), `MapPlanerApp czyta ${flag} przez useRoleFlags`);
}
for (const [name, pattern] of [
  ["motyw", /useRolePreferences\(\(state\) => state\.theme\)/],
  ["styl mapy", /useRolePreferences\(\(state\) => state\.mapStyle\)/],
  ["widoczność", /useRolePreferences\(\(state\) => state\.visibility\)/],
  ["panel boczny", /useSidebarNavigation\(\(state\) => state\.open\)/],
  ["widok panelu", /useSidebarNavigation\(\(state\) => state\.view\)/],
]) {
  assert.match(app, pattern, `MapPlanerApp czyta ${name} ze store`);
}

// Stare deklaracje nie mogą wrócić.
assert.doesNotMatch(app, /const \[role, setRole\] = useState/, "brak lokalnego useState dla roli");
assert.doesNotMatch(app, /const \[theme, setTheme\] = useState/, "brak lokalnego useState motywu");
assert.doesNotMatch(
  app,
  /const \[mapSidebarOpen, setMapSidebarOpen\] = useState/,
  "brak lokalnego useState panelu",
);
assert.doesNotMatch(
  app,
  /saveVisibility\(/,
  "brak ręcznego saveVisibility w komponencie (robi to store)",
);

// ── 9. Settery nie są przez pomyłkę w tablicach zależności ─────────────
// Aliasy lokalne wracałyby do tablic zależności i tworzyły ostrzeżenia.
assert.doesNotMatch(
  app,
  /useSidebarNavigation\(\(state\) => state\.(setOpen|setView|toggleOpen)\)/,
  "akcje panelu są stałymi referencjami (`sidebarActions`), nie selektorami",
);

// ── 10. Logowanie/przywrócenie sesji nie otwiera widoku służbowego ─────────
// Każda rola (też administrator) ma po zalogowaniu zostać na mapie:
// handleRoleChange ustawia wyłącznie „home” przy zamkniętym panelu.
const roleChangeStart = app.indexOf("const handleRoleChange");
const roleChangeEnd = app.indexOf("const handleRoleChangeRef");
assert.ok(roleChangeStart >= 0 && roleChangeEnd > roleChangeStart, "znaleziono handleRoleChange");
const roleChangeBlock = app.slice(roleChangeStart, roleChangeEnd);
assert.match(roleChangeBlock, /sidebarActions\.setView\("home"\);/, "rola startuje na home");
assert.match(
  roleChangeBlock,
  /sidebarActions\.setOpen\(false\);/,
  "rola startuje z zamkniętym panelem",
);
assert.doesNotMatch(
  roleChangeBlock,
  /sidebarActions\.setView\("(planner|kursowki|mileage)"\)/,
  "logowanie nie otwiera planera/kursówek",
);
assert.doesNotMatch(
  roleChangeBlock,
  /sidebarActions\.setOpen\(true\)/,
  "logowanie nie otwiera panelu",
);

console.log("OK: store per rola — klucze zgodne, zapis natychmiastowy, sidebar w jednej akcji");
