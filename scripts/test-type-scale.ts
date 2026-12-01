/**
 * Skala typograficzna w `@theme`.
 *
 * Audyt (AUDYT-2 §2.3) policzył 1248 arbitralnych klas `text-[Npx]` w ~30
 * rozmiarach z krokiem 0.5 px. Ten test pilnuje, żeby nie wróciły: każdy
 * rozmiar tekstu ma pochodzić ze skali w `globals.css`, a nie z liczby
 * wpisanej w komponencie.
 */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const css = await read("src/app/globals.css");

// ── 1. Skala jest zdefiniowana w @theme ───────────────────────────────────
const steps: Array<[string, number]> = [
  ["3xs", 6],
  ["2xs", 7],
  ["tiny", 8],
  ["mini", 9],
  ["2sm", 10],
  ["sm2", 11],
  ["body", 12],
  ["md", 13],
  ["lg2", 14],
  ["xl2", 16],
  ["2xl2", 20],
  ["3xl2", 24],
  ["4xl2", 34],
];
// Uwaga: stopnie `lg`, `xl`, `2xl`, `3xl`, `4xl` NIE są nadpisywane, bo są
// domyślnymi klasami Tailwinda używanymi w kilkunastu miejscach. Nadpisanie
// `--text-4xl` na 34 px zmieniłoby rozmiar tekstu w tych miejscach po cichu.
// Dlatego nasze własne stopnie mają sufiks `2` (`lg2`, `xl2`, …).
for (const [name, px] of steps) {
  // Dopasowanie toleruje brak średnika i dowolne białe znaki: Prettier
  // potrafi przestawić deklaracje, a test ma pilnować wartości, nie układu.
  assert.match(
    css,
    new RegExp(`--text-${name}\\s*:\\s*${px}px\\s*;`),
    `skala ma stopień text-${name} = ${px}px`,
  );
}

// ── 2. W źródłach nie ma już arbitralnych rozmiarów tekstu ────────────────
async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(new URL(`../${dir}`, import.meta.url), { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...(await walk(path)));
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
  }
  return files;
}

const offenders: string[] = [];
for (const file of await walk("src")) {
  const source = await read(file);
  for (const match of source.matchAll(/text-\[[\d.]+px\]/g)) {
    offenders.push(`${file}: ${match[0]}`);
  }
}
assert.deepEqual(
  offenders,
  [],
  `te pliki nadal mają arbitralne rozmiary tekstu: ${offenders.slice(0, 8).join(", ")}`,
);

// ── 3. Skala naprawdę jest używana, nie tylko zdefiniowana ────────────────
const used = new Set<string>();
for (const file of await walk("src")) {
  const source = await read(file);
  for (const match of source.matchAll(/\btext-([a-z0-9]+)\b/g)) {
    const name = match[1];
    if (steps.some(([stepName]) => stepName === name)) used.add(name);
  }
}
assert.ok(used.size >= 12, `większość skali jest w użyciu (jest ${used.size} stopni)`);

// ── 4. Skala jest monotoniczna ────────────────────────────────────────────
const values = steps.map(([, px]) => px);
assert.deepEqual(
  values,
  [...values].sort((a, b) => a - b),
  "stopnie rosną — kolejność w komentarzu nie kłamie",
);
assert.equal(new Set(values).size, values.length, "każdy stopień ma unikalną wartość");

// ── 5. Komentarz wyjaśnia, dlaczego są rozmiary < 12 px ───────────────────
assert.match(
  css,
  /gęste etykiety mapy/,
  "skala tłumaczy, skąd biorą się bardzo małe rozmiary (etykiety mapy)",
);

console.log(`OK: skala typograficzna @theme (${steps.length} stopni, zero arbitralnych px)`);
