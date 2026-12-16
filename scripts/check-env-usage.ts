/**
 * Strażnik konfiguracji: kod przeglądarki nie może czytać `process.env`.
 *
 * Vite nie definiuje `process` w bundlu, więc `process.env.NEXT_PUBLIC_*`
 * zamieniało się na puste obiekty i wszystkie ustawienia po cichu wpadały
 * w fallbacki (m.in. `STATIC_PAGES` było zawsze `false`). Ten skrypt blokuje
 * powrót tego wzorca — dozwolone jest wyłącznie `src/config/env.ts`, które
 * jawnie tłumaczy `import.meta.env` (i w Node sięga do `process.env`).
 *
 * Uruchomienie: `npm run check:env`.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const SRC = path.resolve(import.meta.dirname, "../src");
const ALLOWED_PROCESS_ENV = new Set(["src/config/env.ts"]);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const offenders: string[] = [];

for (const file of walk(SRC)) {
  const relative = path.relative(path.resolve(SRC, ".."), file).replaceAll("\\", "/");
  if (ALLOWED_PROCESS_ENV.has(relative)) continue;
  const source = readFileSync(file, "utf8");
  source.split("\n").forEach((line, index) => {
    // Komentarze i nazwy zmiennych typu `processed` nie są odczytem środowiska.
    if (!/\bprocess\.env\b/.test(line)) return;
    if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;
    offenders.push(`${relative}:${index + 1}: ${line.trim()}`);
  });
}

assert.deepEqual(
  offenders,
  [],
  `Kod przeglądarki nie może czytać process.env — użyj src/config/env.ts:\n${offenders.join("\n")}`,
);

// Build statyczny musi domyślnie działać bez serwera: `/api/...` nie istnieje.
const envSource = readFileSync(path.join(SRC, "config/env.ts"), "utf8");
assert.match(envSource, /import\.meta\.env/, "config/env.ts czyta import.meta.env");
assert.match(
  envSource,
  /export const STATIC_PAGES/,
  "STATIC_PAGES jest jawnym, typowanym eksportem",
);

// Vite podmienia statycznie TYLKO dosłowne `import.meta.env`. Alias
// (`const meta = import.meta; meta.env`) albo rzutowanie przed `.env`
// (`(import.meta as X).env`) zostaje w bundlu, a przeglądarka nie definiuje
// `import.meta.env` — wtedy KAŻDY `VITE_*` po cichu znika i aplikacja na
// GitHub Pages woła nieistniejące `/api/...`. To już się zdarzyło raz.
// Sprawdzamy sam kod (bez komentarzy — ten sam filtr co wyżej dla process.env),
// bo przykład złego wzorca w komentarzu nie jest błędem.
const envCode = envSource
  .split("\n")
  .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
  .join("\n");
assert.match(
  envCode,
  /=\s*import\.meta\.env\b/,
  "config/env.ts czyta `import.meta.env` dosłownie — inaczej Vite go nie podmieni w buildzie",
);
assert.doesNotMatch(
  envCode,
  /import\.meta\s+as\b/,
  "rzutowanie `import.meta` rozbija statyczne podmienianie `import.meta.env` przez Vite",
);
assert.doesNotMatch(
  envCode,
  /=\s*import\.meta\s*[;,)]/,
  "alias `import.meta` bez `.env` rozbija statyczne podmienianie przez Vite",
);

console.log("check-env: brak process.env w src (poza src/config/env.ts)");
