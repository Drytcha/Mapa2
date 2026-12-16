/**
 * Konfiguracja Vitesta — pilnowanie, żeby nie rozjechała się z rzeczywistością.
 *
 * Vitest jest **drugim trybem** uruchamiania tych samych testów co `test:unit`.
 * Łatwo go zepsuć po cichu: wykluczyć za dużo (i stracić pokrycie), za mało
 * (i wysypać go przy braku sieci) albo ustawić próg, którego nikt nie
 * podniesie. Test sprawdza więc intencję konfiguracji, a nie jej treść:
 *
 * 1. Alias `@` wskazuje `src` — inaczej importy w testach nie działają.
 * 2. Wykluczenia dotyczą wyłącznie testów niemieszczących się w definicji
 *    „szybki, hermetyczny” (sieć, `dist/`, pliki z env).
 * 3. Setup rejestruje pusty test — bez tego skrypty dostałyby
 *    „No test suite found”.
 * 4. Progi pokrycia są niezerowe i mają sens.
 * 5. Skrypty w `package.json` istnieją i mają sensowne komendy.
 * 6. `test:unit` (bramka CI) nie zależy od Vitesta — CI działa bez niego.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const config = await read("vitest.config.ts");

// ── 1. Alias ─────────────────────────────────────────────────────────────
assert.match(config, /"@":\s*path\.resolve\(__dirname,\s*"src"\)/, "alias @ → src");

// ── 2. Zakres plików i wykluczenia ───────────────────────────────────────
assert.match(config, /include:\s*\["scripts\/test-\*\.ts"\]/, "Vitest widzi skrypty testowe");

// Każde wykluczenie musi mieć uzasadnienie w komentarzu obok.
const excluded = [...config.matchAll(/"(scripts\/[^"]+)",\s*(\/\/[^\n]*)?/g)]
  .filter((match) => match[0].includes("scripts/"))
  .map((match) => ({ file: match[1], comment: (match[2] ?? "").trim() }));
for (const { file, comment } of excluded) {
  // `scripts/**/*.e2e.mjs` ma powód w komentarzu bloku, nie w tej samej linii.
  if (file.includes("vitest/") || file.includes("*")) continue;
  assert.ok(comment.length > 0, `wykluczenie ${file} ma komentarz z powodem`);
}

// Testy wymagające sieci/plików zewnętrznych muszą być wykluczone —
// inaczej Vitest byłby zależny od internetu.
for (const [file, reason] of [
  ["scripts/test-stop-real.ts", "REAL_GTFS_ZIP"],
  ["scripts/test-pwa.ts", "dist/"],
  ["scripts/test-stops-build.ts", "dist/"],
]) {
  assert.ok(
    config.includes(file),
    `${file} jest wykluczony (${reason}) — Vitest ma działać bez sieci i bez builda`,
  );
}

// ── 3. Setup ─────────────────────────────────────────────────────────────
assert.match(
  config,
  /setupFiles:\s*\["scripts\/vitest\/setup\.ts"\]/,
  "setup rejestruje pusty test dla skryptów z assert",
);
const setup = await read("scripts/vitest/setup.ts");
assert.match(setup, /it\("skrypt testowy/, "setup wywołuje it()");
assert.match(setup, /import \{ it \} from "vitest"/, "setup importuje it z vitest");

// ── 4. Progi pokrycia ────────────────────────────────────────────────────
const thresholdBlock = /thresholds:\s*\{([^}]+)\}/.exec(config)?.[1] ?? "";
const thresholds = [...thresholdBlock.matchAll(/(lines|functions|branches|statements):\s*(\d+)/g)];
assert.equal(thresholds.length, 4, "cztery progi pokrycia");
for (const [, name, value] of thresholds) {
  assert.ok(Number(value) >= 40, `próg ${name} (${value}%) chroni przed spadkiem`);
  assert.ok(Number(value) <= 80, `próg ${name} (${value}%) nie jest wyśrubowany`);
}

// ── 5. Skrypty npm ───────────────────────────────────────────────────────
const pkg = JSON.parse(await read("package.json"));
assert.match(
  pkg.scripts["test:vitest"],
  /test-vitest-config\.ts && vitest run/,
  "test:vitest najpierw sprawdza własną konfigurację, potem uruchamia testy",
);
assert.equal(pkg.scripts["test:watch"], "vitest", "test:watch to tryb watch");
assert.equal(
  pkg.scripts["test:coverage"],
  "vitest run --coverage",
  "test:coverage mierzy pokrycie",
);

// ── 6. Bramka CI nie zależy od Vitesta ───────────────────────────────────
const unit = pkg.scripts["test:unit"];
assert.ok(!unit.includes("vitest"), "test:unit nie woła Vitesta — CI działa nawet bez niego");
assert.ok(unit.includes("test:role-store"), "test:unit obejmuje nowe store'y");

// ── 7. Zależności deweloperskie ──────────────────────────────────────────
assert.ok(pkg.devDependencies.vitest, "vitest jest w devDependencies");
assert.ok(pkg.devDependencies["@vitest/coverage-v8"], "coverage-v8 jest w devDependencies");

console.log("OK: Vitest — alias, wykluczenia z uzasadnieniem, progi pokrycia, skrypty npm");
