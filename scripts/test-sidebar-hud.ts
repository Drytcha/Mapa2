import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync("src/components/MapPlanerApp.tsx", "utf8");
const sidebar = readFileSync("src/components/MapInfoSidebar.tsx", "utf8");
assert.match(sidebar, /id="map-info-sidebar"/);
assert.match(app, /querySelector<HTMLElement>\("#map-info-sidebar"\)/);
assert.match(
  app,
  /setProperty\(\s*"--map-sidebar-width",\s*`\$\{sidebar\.getBoundingClientRect\(\)\.width\}px`/,
);
assert.match(app, /new ResizeObserver\(updateWidth\)/);
assert.match(app, /observer\.observe\(sidebar\)/);
assert.match(app, /observer\.disconnect\(\)/);
assert.match(app, /left-\[calc\(var\(--map-sidebar-width,360px\)\+60px\)\]/);
assert.match(app, /data-testid="map-controls-hud"[\s\S]*?right-2\.5[\s\S]*?left-\[60px\]/);
console.log("OK: HUD uwzględnia zmienną szerokość panelu");
