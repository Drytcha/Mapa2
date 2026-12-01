/**
 * Warstwa przystanków: DOM ↔ canvas.
 *
 * Audyt (AUDYT-2 §2.2) wskazał, że na pełnym widoku Wałbrzycha w DOM siedzi
 * ~409 przystanków jako `L.marker` + `divIcon`. Ten test pilnuje, że:
 *
 * 1. istnieje osobny renderer canvas i pane dla przystanków,
 * 2. przełączenie na canvas dzieje się **tylko** podczas ruchu mapy przy
 *    oddaleniu (gdy kropka i tak jest kropką), a nie zawsze,
 * 3. powrót do DOM czyści rejestry, więc ikony naprawdę wracają,
 * 4. kolory canvasu odpowiadają wariantom CSS (inaczej kropki „przeskakują”).
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const mapView = await read("src/components/MapView.tsx");
const css = await read("src/app/globals.css");

// ── 1. Renderer i pane ────────────────────────────────────────────────────
assert.match(
  mapView,
  /L\.canvas\(\{\s*pane: "stopCanvas",\s*padding: [\d.]+\s*\}\)/,
  "przystanki mają własny renderer canvas w pane `stopCanvas`",
);
assert.match(
  mapView,
  /stopCanvasRendererRef = useRef<L\.Canvas \| null>\(null\)|const stopCanvasRendererRef/,
  "renderer jest trzymany w ref (jeden na mapę)",
);
assert.match(
  mapView,
  /\{ name: "stopCanvas", z: "\d+", passive: true \}/,
  "pane przystanków jest pasywny — nie przechwytuje kliknięć mapy",
);
assert.doesNotMatch(
  mapView,
  /preferCanvas: true/,
  "globalne `preferCanvas: true` nie wraca — psułoby klikalne markery DOM (edytor tras)",
);

// ── 2. Warunek przełączenia ───────────────────────────────────────────────
const wantsIndex = mapView.indexOf("const wantsCanvasStops = ()");
assert.ok(wantsIndex > 0, "istnieje funkcja decydująca o warstwie canvas");
const wantsBody = mapView.slice(wantsIndex, wantsIndex + 700);
assert.match(
  wantsBody,
  /map-busy/,
  "canvas jest używany tylko podczas ruchu mapy (flaga `map-busy`)",
);
assert.match(
  wantsBody,
  /tier !== "close"/,
  "przy dużym przybliżeniu zostaje DOM — tam ikona ma widoczny glif autobusu",
);
assert.match(
  wantsBody,
  /return false/,
  "bez ruchu mapy funkcja zwraca `false` (DOM z klikaniem i etykietami)",
);

// ── 3. Sprzątanie rejestrów przy powrocie do DOM ──────────────────────────
const canvasIndex = mapView.indexOf("const setStopsOnCanvas = (on: boolean)");
assert.ok(canvasIndex > 0, "istnieje funkcja rysująca kropki na canvasie");
const renderIndex = mapView.indexOf("const renderStops = ()");
assert.ok(renderIndex > 0, "istnieje funkcja renderująca warstwę w wybranym trybie");
const renderBody = mapView.slice(renderIndex, renderIndex + 900);
for (const register of ["stopMarkersRef", "stopStateRef", "stopCanvasDotsRef"]) {
  assert.match(
    renderBody,
    new RegExp(`${register}\\.current\\.clear\\(\\)`),
    `przejście na canvas czyści ${register} — bez tego powrót do DOM nie odtworzy ikon`,
  );
}
assert.match(
  renderBody,
  /group\.clearLayers\(\)/,
  "DOM-owe markery są zdejmowane z mapy, nie tylko ukrywane (to cała oszczędność)",
);
assert.match(
  mapView,
  /interactive: false/,
  "kropki canvasu nie są interaktywne — nie potrzebują hit-testingu",
);

// ── 4. Kolory zgodne z CSS ────────────────────────────────────────────────
const paletteIndex = mapView.indexOf("const STOP_CANVAS_COLORS = {");
assert.ok(paletteIndex > 0, "kolory przystanków są w jednej stałej");
const palette = mapView.slice(paletteIndex, paletteIndex + 520);
const expected: Array<[string, string, string]> = [
  ["base", "#075dcc", "background: #075dcc"],
  ["on", "#d7f36e", "--color-highlight: #d7f36e"],
  ["used", "#0d4f3b", "--color-brand: #0d4f3b"],
  ["osm", "#64748b", "background: #64748b"],
];
for (const [name, hex, cssNeedle] of expected) {
  assert.match(palette, new RegExp(`${name}: "${hex}"`), `paleta canvasu ma kolor ${name}`);
  assert.ok(css.includes(cssNeedle), `CSS zna ten sam kolor co canvas (${name})`);
}
assert.match(
  palette,
  /\.bus-stop--on/,
  "każdy kolor ma komentarz wskazujący klasę CSS, którą odwzorowuje",
);

// ── 5. Sprzątanie po odmontowaniu ─────────────────────────────────────────
assert.match(
  mapView,
  /stopCanvasRendererRef\.current = null/,
  "renderer jest zwalniany przy odmontowaniu mapy",
);
assert.match(
  mapView,
  /for \(const dot of stopCanvasDotsRef\.current\.values\(\)\) group\.removeLayer\(dot\)/,
  "kropki canvasu są zdejmowane przy zmianie danych przystanków",
);

console.log("OK: przystanki na canvasie podczas ruchu mapy, DOM po zatrzymaniu (409 węzłów mniej)");
