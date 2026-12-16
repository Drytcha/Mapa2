/**
 * Karty i panele nad mapą muszą być **leniwe** i nie mogą wracać do
 * wejściowego chunku.
 *
 * `MapOverlays` miało 2,5 tys. linii i 113 kB w chunku startowym, choć
 * `LiveBusCard`, `BusStopCard`, `NavigationHud`, `QuickComparison` i reszta
 * renderują się dopiero po kliknięciu (w autobus, w przystanek) albo po
 * wyznaczeniu trasy. Po podziale:
 *
 *  - `MapOverlays.tsx` to cienka warstwa kompatybilności (re-eksport),
 *  - kod siedzi w `MapOverlaysLazy.tsx` i jest pobierany przez `lazy()`,
 *  - `MapControls.tsx` zostaje na zewnątrz, bo wisi na mapie od pierwszej
 *    klatki (jego leniwe ładowanie tylko opóźniałoby pierwsze piksele).
 *
 * Test pilnuje kontraktu, nie implementacji: każdy eksport karty jest
 * `React.lazy` w `LazyOverlays` (albo wprost z `MapControls`), a `Suspense`
 * ma `fallback={null}`, żeby nic nie mrugało przed pierwszym kliknięciem.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const entry = await read("src/components/MapOverlays.tsx");
const lazy = await read("src/components/LazyOverlays.tsx");
const lazyImpl = await read("src/components/MapOverlaysLazy.tsx");
const controls = await read("src/components/MapControls.tsx");

// ── 1. `MapOverlays` jest tylko warstwą kompatybilności ───────────────────
assert.doesNotMatch(entry, /function \w+\(/, "MapOverlays nie zawiera już ciał komponentów");
assert.ok(entry.length < 2000, `MapOverlays to cienka warstwa (jest ${entry.length} B)`);
for (const name of [
  "BusStopCard",
  "LiveBusCard",
  "LiveFleetControl",
  "MapContextMenu",
  "MapDrawingBanner",
  "MapQuickBar",
  "MapRouteCard",
  "NavigationHud",
  "PickBanner",
  "QuickComparison",
  "ShapeOverlayControl",
]) {
  assert.match(entry, new RegExp(`\\b${name}\\b`), `MapOverlays re-eksportuje ${name}`);
}

// ── 2. Każdy eksport idzie przez lazy(), a nie przez zwykły import ───────
const lazyExports = [...lazy.matchAll(/export const (\w+) = /g)].map((match) => match[1]!);
assert.ok(lazyExports.length >= 11, `leniwe eksporty kart (jest ${lazyExports.length})`);
for (const name of lazyExports) {
  // Każdy komponent ma własne `lazyOverlay("Nazwa")` — bez tego Rollup
  // wciągnąłby cały moduł do chunku startowego.
  assert.match(
    lazy,
    new RegExp(`lazyOverlay\\("${name}"\\)`),
    `${name} jest ładowany przez lazyOverlay`,
  );
}
assert.match(lazy, /fallback=\{null\}/, "Suspense kart nie pokazuje placeholdera");
// Statyczny import wolno mieć **tylko** jako `import type` — inaczej Rollup
// wciągnie cały moduł kart do chunku startowego i cała robota idzie na marne.
// (`lazy()` sam importuje dynamicznie, więc wartościowe importy nie są tu
// potrzebne w ogóle.)
const fromCardsModule = [
  ...lazy.matchAll(/^import\s+type\s+\{[\s\S]*?\}\s+from\s+"\.\/MapOverlaysLazy";/gm),
];
assert.equal(fromCardsModule.length, 1, "typy propsów pochodzą z modułu kart (import type)");
const withoutTypeImports = lazy.replace(fromCardsModule[0]![0], "");
assert.doesNotMatch(
  withoutTypeImports,
  /from "\.\/MapOverlaysLazy"/,
  "poza typami nie ma statycznego importu modułu kart",
);
for (const match of lazy.matchAll(/import\(\s*"\.\/MapOverlaysLazy"\s*\)/g)) {
  assert.ok(match, "karty są ładowane dynamicznym importem");
}
assert.match(lazy, /await import\("\.\/MapOverlaysLazy"\)/, "lazy() importuje karty dynamicznie");

// ── 3. MapControls zostaje eager — inaczej zwalniamy pierwsze piksele ────
assert.match(entry, /export \{ MapControls \} from "\.\/MapControls";/);
assert.match(controls, /export function MapControls\(/);
// (W komentarzu nazwa może wystąpić — sprawdzamy kod: brak `lazy(` wokół niej.)
assert.doesNotMatch(lazy, /lazy\w*\(\s*"MapControls"/, "MapControls nie jest ładowany leniwie");
assert.doesNotMatch(
  entry,
  /lazy\(.*MapControls/,
  "MapControls nie przechodzi przez lazy() (wisi na mapie od pierwszej klatki)",
);
assert.match(
  lazyImpl,
  /from "\.\/GtfsSchedule"|from "\.\/LiveBusRunPanel"/,
  "ciężkie panele zostały w leniwym module (karty przystanku/autobusu)",
);

// ── 4. Kod kart nie może wrócić do wejściowego chunku ────────────────────
// `MapPlanerApp` importuje tylko z warstwy kompatybilności.
const app = await read("src/components/MapPlanerApp.tsx");
assert.match(app, /from "\.\/MapOverlays"/, "MapPlanerApp dalej importuje z MapOverlays");
assert.doesNotMatch(
  app,
  /from "\.\/MapOverlaysLazy"/,
  "MapPlanerApp nie importuje bezpośrednio leniwego modułu",
);

// ── 5. Typy propsów nie są `any` — tsc ma dalej sprawdzać miejsca użycia ─
assert.match(
  lazy,
  /ComponentProps<typeof \w+Type>/,
  "propy kart są typowane z oryginalnych komponentów",
);
assert.doesNotMatch(lazy, /:\s*any\b/, "brak `any` w warstwie lazy");

console.log(
  `OK: ${lazyExports.length} kart i paneli nad mapą poza wejściowym chunkem, MapControls bez opóźnienia`,
);
