#!/usr/bin/env node
/**
 * Budżet bundla: twardy limit rozmiarów po `vite build` (gzip).
 *
 * Bez tego regresje typu „cały jsPDF/logika planera weszła do initiala” albo
 * „nowa zależność +200 kB” przechodziły niezauważone — testy jednostkowe nie
 * patrzą na `dist`, a `test:unit` celowo nie buduje produkcyjnie.
 *
 * Budżety = aktualny pomiar z zapasem ~10% (stan na usunięcie Luxona):
 * - graf wejścia (JS preloadowane z index.html + CSS): ~260 kB gzip → 285 kB
 * - wszystkie chunki JS razem: ~809 kB gzip → 900 kB
 * - pojedynczy chunk JS: maks. ~143 kB (index) → 165 kB
 *
 * Podnoszenie budżetu wymaga świadomej decyzji i wpisu w PR — nie „bo nie
 * przechodzi”. Rozmiary mierzymy gzipem (poziom 9), tak jak serwują je
 * hostingi; surowe bajty są dla oka, nie do bramki.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist");
const assetsDir = path.join(distDir, "assets");
const htmlPath = path.join(distDir, "index.html");

const ENTRY_GRAPH_GZIP_MAX = 285_000;
const TOTAL_JS_GZIP_MAX = 900_000;
const SINGLE_CHUNK_GZIP_MAX = 165_000;

if (!existsSync(htmlPath)) {
  console.error(`Brak ${htmlPath} — uruchom najpierw build produkcyjny (npm run build).`);
  process.exit(1);
}

const gz = (buf) => gzipSync(buf, { level: 9 }).length;
const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
const failures = [];

// Graf wejścia: pliki przywołane z index.html (modulepreload + style + ikony pomijamy).
const html = readFileSync(htmlPath, "utf8");
const entryRefs = new Set(
  [...html.matchAll(/assets\/([A-Za-z0-9_.-]+\.(?:js|css))/g)].map((m) => m[1]),
);
let entryGzip = 0;
for (const ref of entryRefs) {
  const file = path.join(assetsDir, ref);
  if (existsSync(file)) entryGzip += gz(readFileSync(file));
}
console.log(
  `graf wejścia (JS+CSS z index.html): ${kb(entryGzip)} (budżet ${kb(ENTRY_GRAPH_GZIP_MAX)})`,
);
if (entryGzip > ENTRY_GRAPH_GZIP_MAX) {
  failures.push(
    `graf wejścia ${kb(entryGzip)} przekracza budżet ${kb(ENTRY_GRAPH_GZIP_MAX)} — coś ciężkiego weszło do initiala`,
  );
}

// Wszystkie chunki JS + pojedynczy maksymalny chunk.
const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
let totalGzip = 0;
let largest = { name: "", size: 0 };
for (const file of jsFiles) {
  const size = gz(readFileSync(path.join(assetsDir, file)));
  totalGzip += size;
  if (size > largest.size) largest = { name: file, size };
  if (size > SINGLE_CHUNK_GZIP_MAX) {
    failures.push(
      `chunk ${file} ma ${kb(size)} gzip (budżet pojedynczego ${kb(SINGLE_CHUNK_GZIP_MAX)})`,
    );
  }
}
console.log(
  `wszystkie chunki JS (${jsFiles.length}): ${kb(totalGzip)} (budżet ${kb(TOTAL_JS_GZIP_MAX)})`,
);
console.log(`największy chunk: ${largest.name} ${kb(largest.size)}`);
if (totalGzip > TOTAL_JS_GZIP_MAX) {
  failures.push(`łączny JS ${kb(totalGzip)} przekracza budżet ${kb(TOTAL_JS_GZIP_MAX)}`);
}

if (failures.length) {
  console.error("\nBUDŻET BUNDLA PRZEKROCZONY:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log("OK: budżet bundla zachowany");
