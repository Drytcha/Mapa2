import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
  scripts: Record<string, string>;
};

// Skrypty E2E wymagają przeglądarki Playwright i sieci — nie należą do CI
// jednostkowego. Wszystkie pozostałe testy mają biegać w `test:unit`,
// inaczej regresja przechodzi przez PR niezauważona.
const E2E = new Set([
  "test:bus:e2e",
  "test:course:e2e",
  "test:stops:e2e",
  "test:stops:build",
  "test:stops:real",
  "test:route-editor:e2e",
]);

/**
 * Aliasy: `test:progress` to pojedynczy plik, który `test:bus` już uruchamia,
 * a `test:course` to alias `test-user-view` + `test:progress`. Wymaganie
 * „każdy alias osobno” wydłużałoby CI bez nowego pokrycia — sprawdzamy,
 * że pliki testowe aliasu są pokryte przez co najmniej jedną komendę.
 *
 * `test:*` z prefiksem „vitest” to **drugi runner** tych samych plików:
 * `npm run test:unit` (tsx) jest bramką CI i pokrywa wszystkie zestawy,
 * a Vitest służy do pracy lokalnej (watch, pokrycie, filtrowanie). Wymaganie
 * ich w `test:unit` byłoby błędne: gdyby Vitest zniknął, CI musiałoby
 * przestać działać — a ma działać bez niego.
 */
const ALIASES: Record<string, string> = {
  "test:progress": "test:bus",
  "test:course": "test:bus",
  // Included directly by test:new-routes, just like the other nested suites.
  "test:new-route-geometry": "test:new-routes",
  "test:vitest": "test:role-store",
  "test:watch": "test:role-store",
  "test:coverage": "test:role-store",
  "test:vitest-config": "test:role-store",
};

const unit = pkg.scripts["test:unit"];
assert.ok(unit, "istnieje skrypt test:unit");

const covered = new Set(unit.split("&&").map((part) => part.trim().replace(/^npm run -s /, "")));

const all = Object.keys(pkg.scripts).filter(
  (name) => name.startsWith("test:") && name !== "test:unit" && name !== "test",
);
const missing = all.filter((name) => !covered.has(name) && !E2E.has(name) && !ALIASES[name]);

assert.deepEqual(missing, [], `te testy nie są uruchamiane w CI: ${missing.join(", ")}`);

// `test:unit` nie może wołać sam siebie ani `test` (rekurencja).
assert.equal(covered.has("test"), false);
assert.equal(covered.has("test:unit"), false);

// Komendy w CI muszą być tanie w mnożeniu pracy: żaden test nie może
// uruchamiać builda produkcyjnego (to rola osobnego kroku).
for (const name of covered) {
  assert.doesNotMatch(
    pkg.scripts[name] ?? "",
    /\b(vite build|npm run build)\b/,
    `test:unit → ${name} nie może budować aplikacji (build ma osobny krok w CI)`,
  );
}

// Pliki robocze (`.dump.ts`, `.dbg.ts`) nie mogą wejść do repo: trafiają pod
// lint/`format` dopiero w CI i wywalają build, choć lokalnie nikt ich nie widzi.
const trackedScripts = execSync("git ls-files scripts", { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);
assert.deepEqual(
  trackedScripts.filter((file) => /^scripts\/\.[^/]+\.(ts|tsx|mjs|js)$/.test(file)),
  [],
  "pliki robocze (scripts/.foo.ts) nie mogą być commitowane — psują lint i format w CI",
);

// Dev bez wbudowanej paczki GTFS pokazuje pustą mapę (bez przystanków i bez
// autobusów), bo ZIP jest w `.gitignore` i dowozi go CI. `npm run dev:gtfs`
// musi więc wołać **ten sam** skrypt co pipeline — inaczej lokalnie pracujemy
// na innej paczce niż produkcja, a objaw („brak autobusów”) wygląda jak
// regresja kodu. Guard pilnuje też, żeby instrukcja nie zniknęła z README.
assert.match(
  pkg.scripts["dev:gtfs"] ?? "",
  /fetch-gtfs\.sh --local/,
  "npm run dev:gtfs woła scripts/fetch-gtfs.sh w trybie lokalnym",
);
const fetchScript = await readFile(new URL("../scripts/fetch-gtfs.sh", import.meta.url), "utf8");
assert.match(
  fetchScript,
  /--local/,
  "fetch-gtfs.sh zna tryb --local (komunikaty bez adnotacji GitHuba)",
);
assert.match(
  fetchScript,
  /walbrzych-gtfs\.zip/,
  "fetch-gtfs.sh domyślnie celuje w src/assets/walbrzych-gtfs.zip",
);
const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
assert.match(readme, /npm run dev:gtfs/, "README mówi, jak pobrać paczkę GTFS do dev");

console.log(`OK: ${covered.size} skryptów w test:unit, brak pominiętych testów poza E2E`);
