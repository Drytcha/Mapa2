/**
 * Co aplikacja pobiera w tle **po pierwszej klatce**, w zależności od roli.
 *
 * Migawki w `src/data` nie są potrzebne każdemu i nie są potrzebne od razu:
 *
 * | Migawka | Kiedy realnie się przydaje |
 * | --- | --- |
 * | `walbrzych-signals.json` (~11 kB, 1,6 kB gz) | warstwa sygnalizacji — planista |
 * | `walbrzych-turnarounds.json` (~8 kB, 1,7 kB gz) | zawracanie autobusów — planista |
 * | `live-duty-snapshot.json` (~83 kB, **19 kB gz**) | brygady/kursówki — planista i dyspozytor |
 * | `walbrzych-official-stops.json` (~64 kB, 11 kB gz) | przystanki — **wszyscy** |
 *
 * Wcześniej `main.tsx` strzelał wszystkimi czterema po `requestIdleCallback`
 * niezależnie od roli. Pasażer (domyślna rola, najliczniejsza grupa) pobierał
 * więc ~22 kB gzip migawek, których w jego widokach nie ma — a na telefonie
 * to pasmo i pamięć w tle pierwszej wizyty.
 *
 * Ten moduł jest czystą funkcją (bez importów z `src/`), żeby dało się go
 * przetestować w `test:unit` bez przeglądarki i bez `localStorage`.
 */

export type StartupDataKey = "signals" | "turnarounds" | "officialStops" | "dutySnapshot";

/** Role, które obsługują warstwy planisty (sygnalizacja, zawracanie). */
const PLANNER_ROLES = new Set(["administrator", "planista", "planner"]);
/** Role, które widzą brygady/kursówki (administrator, planista, dyspozytor, kierowca). */
const STAFF_ROLES = new Set([
  "administrator",
  "planista",
  "dyspozytor",
  "kierowca",
  "planner",
  "dispatcher",
]);

/**
 * Migawki do pobrania w tle dla danej roli.
 *
 * `officialStops` jest dla wszystkich: to przystanki na mapie, lista
 * najbliższych odjazdów i wyszukiwarka — także w widoku pasażera.
 */
export function startupPrefetchKeys(role: string): StartupDataKey[] {
  const staff = STAFF_ROLES.has(role);
  return [
    ...(PLANNER_ROLES.has(role) ? (["signals", "turnarounds"] as StartupDataKey[]) : []),
    ...(staff ? (["dutySnapshot"] as StartupDataKey[]) : []),
    "officialStops",
  ];
}
