/**
 * Rozmiar tekstu „A−” / „A+” (czytelność dla osób starszych).
 *
 * Mechanizm jest rozrzucony na cztery miejsca i każdy może zepsuć się „po
 * cichu”, bez żadnego błędu w konsoli:
 *
 * 1. CSS — mnożniki `--text-scale` per stopień na `<html>`,
 * 2. `src/lib/textScale.ts` — kolejność stopni, kroki, zapis,
 * 3. `themeBoot.ts` — atrybut przed pierwszym renderem (bez mignięcia),
 * 4. store + sidebar — przyciski faktycznie zmieniają stopień i go zapisują.
 *
 * Jeśli któreś dwie listy stopni się rozjadą (np. ktoś doda stopień w CSS, a
 * nie w TS), przycisk „A+” wyłączy się zawcześnie albo atrybut nie trafi w
 * regułę i tekst nie urośnie. Dlatego test porównuje listy **między plikami**,
 * a nie tylko sprawdza każdy z osobna.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ── Minimalny localStorage + <html>, zanim zaimportujemy moduły ────────────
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

/** Tak mało `<html>`, ile używa `applyTextScaleToDocument` / `toggleTheme`. */
const htmlStub = {
  dataset: {} as Record<string, string>,
  classList: { toggle: () => {} },
  style: {} as Record<string, string>,
};
Object.defineProperty(globalThis, "document", {
  value: { documentElement: htmlStub },
  configurable: true,
});

const textScale = await import("../src/lib/textScale.ts");
const {
  TEXT_SCALE_LEVELS,
  TEXT_SCALE_LABELS,
  TEXT_SCALE_STORAGE_KEY,
  DEFAULT_TEXT_SCALE,
  isTextScaleLevel,
  stepTextScale,
  canStepTextScale,
  loadTextScale,
} = textScale;
const css = await read("src/app/globals.css");
const boot = await read("src/app/themeBoot.ts");

// ── 1. Kolejność stopni i etykiety ─────────────────────────────────────────
assert.deepEqual(
  [...TEXT_SCALE_LEVELS],
  ["compact", "default", "large", "xlarge", "xxlarge"],
  "pięć stopni od najmniejszego do największego",
);
assert.equal(TEXT_SCALE_STORAGE_KEY, "mapplaner.textScale", "klucz w localStorage");
assert.equal(DEFAULT_TEXT_SCALE, "default", "domyślny stopień to „Standardowy”");
// Domyślny stopień ma być „pomiędzy”: da się z niego i zejść, i wejść wyżej.
assert.ok(canStepTextScale(DEFAULT_TEXT_SCALE, 1), "z domyślnego można powiększyć");
assert.ok(canStepTextScale(DEFAULT_TEXT_SCALE, -1), "z domyślnego można zmniejszyć");
for (const level of TEXT_SCALE_LEVELS) {
  assert.ok(
    (TEXT_SCALE_LABELS[level] ?? "").trim().length > 0,
    `stopień ${level} ma polską nazwę dla UI`,
  );
}

// ── 2. Kroki: clamp na końcach, ruch o jeden ───────────────────────────────
assert.equal(stepTextScale("default", 1), "large", "„A+” idzie o jeden stopień w górę");
assert.equal(stepTextScale("default", -1), "compact", "„A−” idzie o jeden stopień w dół");
assert.equal(stepTextScale("xxlarge", 1), "xxlarge", "„A+” na maksimum nic nie zmienia");
assert.equal(stepTextScale("compact", -1), "compact", "„A−” na minimum nic nie zmienia");
assert.equal(canStepTextScale("xxlarge", 1), false, "na maksimum „A+” jest wyłączony");
assert.equal(canStepTextScale("compact", -1), false, "na minimum „A−” jest wyłączony");
assert.equal(canStepTextScale("large", 1), true, "w środku zakresu „A+” działa");

// ── 3. Odczyt: śmieci w localStorage → stopień domyślny ────────────────────
storage.removeItem(TEXT_SCALE_STORAGE_KEY);
assert.equal(loadTextScale(), "default", "brak zapisu → stopień domyślny");
storage.setItem(TEXT_SCALE_STORAGE_KEY, "ogromny");
assert.equal(loadTextScale(), "default", "nieznana wartość → stopień domyślny");
storage.setItem(TEXT_SCALE_STORAGE_KEY, "xlarge");
assert.equal(loadTextScale(), "xlarge", "znany stopień jest odczytywany");
assert.equal(isTextScaleLevel("large"), true);
assert.equal(isTextScaleLevel(null), false);
assert.equal(isTextScaleLevel("__proto__"), false);

// ── 4. CSS: mnożniki per stopień, rosnące, zgodne z listą w TS ─────────────
{
  assert.match(css, /:root\s*\{[^}]*--text-scale:\s*1\s*;/, "baza: --text-scale = 1 na :root");
  const rules = [
    ...css.matchAll(/:root\[data-text-scale="([a-z]+)"\]\s*\{[^}]*--text-scale:\s*([\d.]+)\s*;/g),
  ].map((match) => ({ id: match[1], factor: Number(match[2]) }));

  // „default” korzysta z bazy (= 1), więc nie musi mieć własnej reguły.
  const ids = rules.map((rule) => rule.id);
  for (const level of TEXT_SCALE_LEVELS) {
    if (level === DEFAULT_TEXT_SCALE) continue;
    assert.ok(ids.includes(level), `CSS ma mnożnik dla stopnia „${level}”`);
  }
  assert.deepEqual(
    ids.filter((id) => !(TEXT_SCALE_LEVELS as readonly string[]).includes(id)),
    [],
    "CSS nie definiuje stopni, których nie zna TS (inaczej atrybut nie ma skąd przyjść)",
  );

  // Wszystkie mnożniki (wraz z bazą 1 dla „default”) rosną razem z kolejnością.
  const factorOf = (level: string) =>
    level === DEFAULT_TEXT_SCALE ? 1 : (rules.find((rule) => rule.id === level)?.factor ?? NaN);
  const factors = TEXT_SCALE_LEVELS.map(factorOf);
  assert.ok(
    factors.every((factor, index) => index === 0 || factor > factors[index - 1]),
    `mnożniki rosną razem ze stopniami: ${factors.join(" < ")}`,
  );
  assert.ok(factors[0] < 1 && factors.at(-1)! >= 1.4, "zakres obejmuje i mniejszy, i duży tekst");

  // Skala `@theme` i etykiety mapy mnożą bazę przez zmienną (test-type-scale
  // pilnuje samych stopni; tutaj wystarczy brak gołych `px` w font-size).
  const bare = [...css.matchAll(/font-size:\s+(\d+(?:\.\d+)?px)\s*;/g)].map((m) => m[1]);
  assert.deepEqual(bare, [], `goły font-size nie rośnie po „A+”: ${bare.join(", ")}`);
  assert.match(css, /\.leaflet-container\s*\{[^}]*font-size:\s*calc\(/, "Leaflet też skaluje");
  assert.match(css, /\.live-bus\s*\{[^}]*font-size:\s*calc\(/, "pigułka autobusu też skaluje");
}

// ── 5. themeBoot: ten sam klucz, ta sama lista, przed pierwszym renderem ────
{
  assert.match(boot, /"mapplaner\.textScale"/, "themeBoot czyta ten sam klucz co store");
  assert.match(
    boot,
    /document\.documentElement\.dataset\.textScale\s*=/,
    "themeBoot ustawia data-text-scale na <html>",
  );
  // Skrypt jest ładowany jako klasyczny <script> (patrz themeBootPlugin), więc
  // nie może mieć importów — inaczej przeglądarka go w ogóle nie wykona.
  assert.doesNotMatch(boot, /^\s*import\s/m, "themeBoot nie może importować modułów");
  const listMatch = boot.match(/TEXT_SCALE_LEVELS\s*=\s*\[([^\]]*)\]/);
  assert.ok(listMatch, "themeBoot ma własną listę stopni");
  const bootLevels = [...listMatch![1].matchAll(/"([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(
    bootLevels,
    [...TEXT_SCALE_LEVELS],
    "themeBoot ma dokładnie tę samą listę stopni, w tej samej kolejności co store",
  );
  assert.match(boot, /:\s*"default"/, "themeBoot wraca do stopnia domyślnego");
}

// ── 5b. themeBoot naprawdę ustawia atrybut przy starcie ───────────────────
// Moduł wykonuje się przy imporcie (tak jak w <head>), więc jeden import =
// jedno uruchomienie. Zapis „large” musi przełożyć się na atrybut bez Reacta.
{
  storage.setItem(TEXT_SCALE_STORAGE_KEY, "large");
  await import("../src/app/themeBoot.ts");
  assert.equal(htmlStub.dataset.textScale, "large", "themeBoot ustawia data-text-scale ze storage");
}

// ── 6. Store: krok zapisuje wybór i ustawia atrybut na <html> ──────────────
{
  const { useRolePreferences, rolePreferenceActions } =
    await import("../src/lib/stores/rolePreferences.ts");
  storage.setItem(TEXT_SCALE_STORAGE_KEY, "default");
  useRolePreferences.setState({ textScale: "default" });

  rolePreferenceActions.stepTextScale(1);
  assert.equal(useRolePreferences.getState().textScale, "large", "„A+” zmienia stan");
  assert.equal(storage.getItem(TEXT_SCALE_STORAGE_KEY), "large", "wybór zapisany od razu");
  assert.equal(htmlStub.dataset.textScale, "large", "data-text-scale ustawiony bez przeładowania");

  rolePreferenceActions.stepTextScale(-1);
  rolePreferenceActions.stepTextScale(-1);
  assert.equal(useRolePreferences.getState().textScale, "compact", "dwa „A−” = compact");
  rolePreferenceActions.stepTextScale(-1);
  assert.equal(
    useRolePreferences.getState().textScale,
    "compact",
    "stopień nie schodzi poniżej minimum",
  );

  storage.removeItem(TEXT_SCALE_STORAGE_KEY);
  useRolePreferences.setState({ textScale: "xxlarge" });
  rolePreferenceActions.stepTextScale(1);
  assert.equal(
    storage.getItem(TEXT_SCALE_STORAGE_KEY),
    null,
    "krok w miejsce nie zapisuje (idempotentnie, jak setRole)",
  );

  rolePreferenceActions.setTextScale("xlarge");
  assert.equal(storage.getItem(TEXT_SCALE_STORAGE_KEY), "xlarge", "setTextScale zapisuje");
  assert.equal(htmlStub.dataset.textScale, "xlarge", "setTextScale ustawia atrybut");
}

// ── 7. UI: rozmiar tekstu i motyw są w jednym panelu Ustawienia ────────────
{
  const sidebar = await read("src/components/MapInfoSidebar.tsx");
  assert.match(
    sidebar,
    /<TextSizeControl textScale=\{textScale\} onStep=\{onStepTextScale\} \/>/,
    "panel Ustawienia zawiera pełną kontrolę rozmiaru tekstu",
  );
  assert.match(sidebar, /data-testid="theme-control"/, "panel zawiera wybór motywu");
  assert.match(sidebar, /aria-label="Motyw wyglądu"/, "motyw ma dostępny opis grupy");
  assert.doesNotMatch(sidebar, /testId="rail-text-size-/, "bez przycisków rozmiaru na szynie");
  assert.doesNotMatch(
    sidebar,
    /testId="sidebar-text-size-/,
    "bez przycisków rozmiaru w dolnym pasku",
  );
  assert.doesNotMatch(sidebar, /testId="rail-theme"/, "bez przycisku motywu na szynie");

  const controls = await read("src/components/TextSizeControls.tsx");
  assert.match(controls, /Powiększ rozmiar tekstu/, "„A+” ma polski aria-label");
  assert.match(controls, /Zmniejsz rozmiar tekstu/, "„A−” ma polski aria-label");
  assert.match(controls, /disabled=\{disabled\}/, "przycisk kroku przekazuje disabled");
  assert.match(controls, /aria-live="polite"/, "zmiana stopnia jest ogłaszana czytnikowi ekranu");

  const app = await read("src/components/MapPlanerApp.tsx");
  assert.match(app, /textScale=\{textScale\}/, "MapPlanerApp przekazuje stopień do sidebara");
  assert.match(app, /onStepTextScale=\{stepTextScale\}/, "MapPlanerApp przekazuje akcję kroku");
  assert.match(
    app,
    /applyTextScaleToDocument\(textScale\)[\s\S]{0,200}writeStorageText\(TEXT_SCALE_STORAGE_KEY, textScale\)/,
    "efekt synchronizuje atrybut i zapis (zmiana z innej karty)",
  );
}

// ── 8. Render: przyciski wyłączają się na końcach zakresu, nazwa stopnia ──
// SSR (`renderToStaticMarkup`) — ten sam sposób, co `test-user-view`. Bez
// `<html>` w Node: moduły UI sprawdzają `typeof document`, więc chowamy stub.
// Plik jest `.ts` (wzorzec `scripts/test-*.ts`), więc bez JSX — `createElement`.
{
  Object.defineProperty(globalThis, "document", { value: undefined, configurable: true });
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: MapInfoSidebar } = await import("../src/components/MapInfoSidebar.tsx");
  const { DEFAULT_VISIBILITY } = await import("../src/lib/visibility.ts");
  const noop = () => {};
  const base = {
    open: true,
    onClose: noop,
    theme: "light" as const,
    onToggleTheme: noop,
    role: "traveler" as const,
    isPlanner: false,
    mapStopCount: 0,
    busLoading: false,
    onRefreshBusStops: noop,
    visibility: DEFAULT_VISIBILITY,
    onVisibilityChange: noop,
    signalCount: 0,
    turnaroundCount: 0,
    locationStatus: "idle" as const,
    userLocation: null,
    followingUser: false,
    onLocate: noop,
    onRetryLocation: noop,
  };
  const render = (props: Record<string, unknown>) =>
    renderToStaticMarkup(
      React.createElement(MapInfoSidebar, { ...base, ...props }) as React.ReactElement,
    );
  /** Otwierający tag przycisku o danym `data-testid` (SSR: `disabled` → `disabled=""`). */
  const buttonTag = (html: string, testId: string) => {
    const match = html.match(new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`));
    assert.ok(match, `przycisk ${testId} jest renderowany`);
    return match![0];
  };
  const isDisabled = (tag: string) => /\sdisabled=""/.test(tag);

  const settingsMax = render({
    showRail: true,
    view: "settings",
    textScale: "xxlarge",
    onStepTextScale: noop,
  });
  assert.ok(
    isDisabled(buttonTag(settingsMax, "text-size-up")),
    "na „Największy” A+ jest wyłączony",
  );
  assert.ok(!isDisabled(buttonTag(settingsMax, "text-size-down")), "na „Największy” A− działa");
  assert.match(
    buttonTag(settingsMax, "text-size-up"),
    // Widoczny glif („A+”) musi być częścią nazwy dostępnej — WCAG 2.5.3,
    // inaczej sterowanie głosem „A plus” nie trafi w przycisk.
    /aria-label="Powiększ rozmiar tekstu, A\+ \(teraz: Największy\)"/,
    "etykieta nazywa bieżący stopień",
  );
  const mobileMax = render({
    showRail: false,
    view: "settings",
    textScale: "xxlarge",
    onStepTextScale: noop,
  });
  assert.ok(isDisabled(buttonTag(mobileMax, "text-size-up")));
  assert.ok(!isDisabled(buttonTag(mobileMax, "text-size-down")));

  const mobileMin = render({
    showRail: false,
    view: "settings",
    textScale: "compact",
    onStepTextScale: noop,
  });
  assert.ok(
    isDisabled(buttonTag(mobileMin, "text-size-down")),
    "telefon, „Mniejszy”: A− wyłączony",
  );
  assert.ok(!isDisabled(buttonTag(mobileMin, "text-size-up")), "telefon: A+ działa");
  assert.doesNotMatch(mobileMin, /rail-text-size/, "bez szyny nie ma przycisków szyny");

  const settingsLight = render({ showRail: true, view: "settings", theme: "light" });
  assert.match(buttonTag(settingsLight, "theme-light"), /aria-pressed="true"/);
  assert.match(buttonTag(settingsLight, "theme-dark"), /aria-pressed="false"/);
  const settingsDark = render({ showRail: true, view: "settings", theme: "dark" });
  assert.match(buttonTag(settingsDark, "theme-light"), /aria-pressed="false"/);
  assert.match(buttonTag(settingsDark, "theme-dark"), /aria-pressed="true"/);

  const plain = render({ showRail: true });
  assert.doesNotMatch(
    plain,
    /text-size-control|rail-text-size|sidebar-text-size|theme-control/,
    "bez widoku Ustawień i akcji nie ma zdublowanych przycisków",
  );
}

console.log("OK: rozmiar tekstu — 5 stopni, clamp, zapis, themeBoot i przyciski A−/A+");
