/**
 * Regresja React #185: selektory Zustanda muszą zwracać stabilną migawkę.
 *
 * Tim z telefonu (2026-12-01T19:02:55Z) przyniósł „Maximum update depth
 * exceeded” z pętlą **bez efektu** — działo się to w trakcie renderu.
 * Przyczyna: `useRoleFlags()` zwracał `{ role, isPlanner, … }` tworzone
 * wewnątrz selektora. Zustand 5 przekazuje wynik do `useSyncExternalStore`,
 * który porównuje migawki **referencją** — nowy obiekt przy każdym renderze
 * to render → nowa migawka → render… aż React przerwie (#185). Na buildzie
 * produkcyjnym nie ma ostrzeżenia „getSnapshot should be cached”, więc
 * jedynym objawem jest sam #185.
 *
 * Test odtwarza prawdziwy scenariusz w jsdom (bez przeglądarki) i pilnuje
 * dwóch rzeczy:
 *
 * 1. `useRoleFlags()` renderuje komponent **raz** — ani razu więcej.
 * 2. Każdy publiczny hook store'ów zwraca prymityw i nie tworzy nowego
 *    obiektu w selektorze (strażnik na przyszłe hooki „grupujące”).
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

// ── Środowisko DOM (React wymaga document/Node przy renderze) ────────────
const dom = new JSDOM("<!doctype html><html><body><div id=root></div></body></html>", {
  url: "https://drytcha.github.io/Mapa2/",
});
const globals = globalThis as unknown as Record<string, unknown>;
globals.window = dom.window;
globals.document = dom.window.document;
globals.HTMLElement = dom.window.HTMLElement;
globals.Node = dom.window.Node;
globals.Event = dom.window.Event;
globals.localStorage = dom.window.localStorage;
globals.sessionStorage = dom.window.sessionStorage;
Object.defineProperty(globalThis, "navigator", {
  value: dom.window.navigator,
  configurable: true,
});
globals.IS_REACT_ACT_ENVIRONMENT = true;

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useRoleFlags, useIsPlanner, useRole } =
  await import("../src/lib/stores/rolePreferences.ts");

// `createRoot().render()` poza `act()` jest w porządku dla tego testu: nie
// klikamy i nie czekamy na efekty, tylko sprawdzamy, ile razy React wszedł
// w render. Ostrzeżenia Reacta o `act()` są tu szumem — zbieramy je, żeby
// wyłapać TYLKO ostrzeżenie o niestabilnej migawce.
const withConsole = async <T>(run: () => Promise<T>): Promise<[T, string[]]> => {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => lines.push(args.map(String).join(" "));
  try {
    return [await run(), lines];
  } finally {
    console.error = original;
  }
};

// ── 1. Prawdziwy render: selektor nie może tworzyć nowej migawki ─────────
{
  let renders = 0;
  function Probe() {
    renders += 1;
    const { role, isPlanner } = useRoleFlags();
    return createElement("p", null, `${role}:${isPlanner}`);
  }

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const [, errors] = await withConsole(async () => {
    root.render(createElement(Probe));
    await new Promise((resolve) => setTimeout(resolve, 150));
    root.unmount();
  });

  assert.equal(
    renders,
    1,
    `komponent z useRoleFlags() renderuje się raz, nie w pętli (było ${renders})`,
  );
  assert.ok(
    !errors.some((line) => line.includes("getSnapshot should be cached")),
    "brak ostrzeżenia o niestabilnej migawce",
  );
  assert.ok(
    !errors.some((line) => line.includes("Maximum update depth exceeded")),
    "brak React #185",
  );
}

// ── 2. Hooki zwracają prymitywy, nie świeże obiekty ──────────────────────
{
  // Wartości zwracane przez selektory porównujemy referencją: prymityw jest
  // zawsze „tą samą” wartością, obiekt nigdy.
  const samples = [
    ["useRole()", () => useRole()],
    ["useIsPlanner()", () => useIsPlanner()],
  ] as const;
  for (const [name, read] of samples) {
    let renders = 0;
    function Probe() {
      renders += 1;
      useRoleFlags(); // hook grupujący nie może psuć reszty
      read();
      return null;
    }
    const container = dom.window.document.createElement("div");
    dom.window.document.body.append(container);
    const root = createRoot(container);
    await withConsole(async () => {
      root.render(createElement(Probe));
      await new Promise((resolve) => setTimeout(resolve, 80));
      root.unmount();
    });
    assert.equal(renders, 1, `${name} nie powoduje pętli renderów`);
  }
}

// ── 3. Strażnik na źródło: żaden selektor nie zwraca literału ────────────
{
  const source = await readFile(
    new URL("../src/lib/stores/rolePreferences.ts", import.meta.url),
    "utf8",
  );
  // Selektory z literałem obiektu/tablicy to dokładnie ten błąd, który
  // wywrócił produkcję. `useRoleFlags` może składać obiekt, ale WYŁĄCZNIE
  // z hooków zwracających prymitywy — nie z selektora.
  const selectors = [...source.matchAll(/useRolePreferences\(\((\w+)\) =>/g)];
  assert.ok(selectors.length > 0, "store ma selektory do sprawdzenia");
  assert.doesNotMatch(
    source,
    /useRolePreferences\(\(\w+\) =>\s*\(\{/,
    "żaden selektor nie tworzy obiektu (nowa migawka = #185)",
  );
  assert.doesNotMatch(
    source,
    /useRolePreferences\(\(\w+\) =>\s*\[/,
    "żaden selektor nie tworzy tablicy (nowa migawka = #185)",
  );
  assert.match(
    source,
    /export const useIsPlanner[\s\S]{0,120}state\.role === "planner"/,
    "uprawnienia liczymy w selektorze jako boolean, nie w obiekcie",
  );
}

console.log("OK: selektory store'ów stabilne — useRoleFlags renderuje raz, brak React #185");
