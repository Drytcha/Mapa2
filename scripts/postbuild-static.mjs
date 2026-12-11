#!/usr/bin/env node
// Po build (tryb statyczny, VITE_STATIC_PAGES=1): kopie index.html do ścieżek routingu
// (GitHub Pages nie zna pushState) + 404.html jako fallback SPA.
// Ścieżki muszą zgadzać się z VIEW_TO_PATH w src/lib/stores/sidebarNavigation.ts.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.VITE_STATIC_PAGES !== "1") {
  console.log("postbuild: pominięto (VITE_STATIC_PAGES!=1)");
  process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const indexFile = join(dist, "index.html");
if (!existsSync(indexFile)) {
  console.error("postbuild: brak dist/index.html");
  process.exit(1);
}

// Zgodne z VIEW_TO_PATH (src/lib/stores/sidebarNavigation.ts).
const ROUTES = [
  "planista",
  "kilometry",
  "ulubione",
  "dojazd",
  "linie",
  "kursowki",
  "analitycs",
  "historia",
  "nowe-trasy",
  "ustawienia",
  "widocznosc",
  "lokalizacja",
];

const html = readFileSync(indexFile);
for (const route of ROUTES) {
  const dir = join(dist, route);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), html);
}
writeFileSync(join(dist, "404.html"), html);
console.log(`postbuild: index.html skopiowany do ${ROUTES.length} ścieżek + 404.html`);
