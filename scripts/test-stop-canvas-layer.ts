import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MIN_STOP_ZOOM, stopsVisibleAtZoom } from "../src/lib/stopVisibilityZoom";
assert.equal(MIN_STOP_ZOOM, 14.5);
assert.equal(stopsVisibleAtZoom(14.49), false);
assert.equal(stopsVisibleAtZoom(14.5), true);
assert.equal(stopsVisibleAtZoom(16), true);
assert.equal(stopsVisibleAtZoom(NaN), false);
const map = readFileSync("src/components/MapView.tsx", "utf8");
const css = readFileSync("src/app/globals.css", "utf8");
assert.doesNotMatch(map, /stopCanvasRenderer|stopCanvasDots/);
assert.match(map, /if \(!stopsVisibleAtZoom\(map.getZoom\(\)\)\)/);
assert.match(map, /cancelAnimationFrame\(addFrame\)/);
assert.match(map, /group\.clearLayers\(\);\s*stopMarkersRef\.current\.clear\(\)/);
assert.match(map, /map\.on\("moveend zoomend", scheduleSync\)/);
assert.match(css, /\[data-zoom-tier="city"\] \.leaflet-stops-pane,[\s\S]*?visibility: hidden/);
assert.match(css, /input\[data-search-field\]/);
const markerCss = css.slice(css.indexOf(".live-bus-wrap {"), css.indexOf("/* Numer przystanku"));
assert.doesNotMatch(markerCss, /box-shadow|drop-shadow/);
// Jedyna dopuszczalna animacja markera autobusu to przewijanie bardzo
// długiego kierunku (marquee, tylko gdy kierunek jest włączony i znany)
// oraz jej wyłączenie przy prefers-reduced-motion. Inne animacje rysowałyby
// się na każdym markerze floty i zjadały wydajność mapy.
const markerAnimations = markerCss.match(/animation:\s*[^;]+;/g) ?? [];
assert.ok(
  markerAnimations.every(
    (declaration) =>
      declaration.includes("live-bus-marquee") || /animation:\s*none/.test(declaration),
  ),
  `nieoczekiwane animacje markera autobusu: ${markerAnimations.join(" ")}`,
);
console.log("OK: przystanki znikają przy oddaleniu i wracają od zoom 14.5, bez kropek canvasu");
