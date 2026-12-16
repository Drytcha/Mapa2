/**
 * Skala typograficzna w `@theme`.
 *
 * Audyt (AUDYT-2 §2.3) policzył 1248 arbitralnych klas `text-[Npx]` w ~30
 * rozmiarach z krokiem 0.5 px. Ten test pilnuje, żeby nie wróciły: każdy
 * rozmiar tekstu ma pochodzić ze skali w `globals.css`, a nie z liczby
 * wpisanej w komponencie.
 *
 * Od 2026-12 każdy stopień to baza razy `--text-scale` (przyciski „A−” / „A+”
 * dla osób starszych); test sprawdza obie części — bazę **i** mnożnik — żeby
 * ktoś nie „poprawił” stopnia na gołe `px` i nie odciął go od suwaka.
 * Mnożniki i stopnie użytkownika pilnuje `test-text-scale`.
 */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const css = await read("src/app/globals.css");

// ── 1. Skala jest zdefiniowana w @theme ───────────────────────────────────
const steps: Array<[string, number]> = [
  ["3xs", 8],
  ["2xs", 9],
  ["tiny", 10],
  ["mini", 11],
  ["2sm", 12],
  ["sm2", 13],
  ["body", 14],
  ["md", 15],
  ["lg2", 16],
  ["xl2", 17],
  ["2xl2", 20],
  ["3xl2", 24],
  ["4xl2", 32],
];
// Historia skali (2026-12-01): migracja na nazwane stopnie zaokrąglała drobny
// tekst w górę, potem skala poszła o stopień w dół, a na końcu wróciła +1 px
// na życzenie użytkownika. Efekt netto: `tiny` = 8 (tyle co przed migracją),
// a `3xs`/`2xs` są o 1 px mniejsze niż wtedy — bo to etykiety mapy, gdzie
// liczy się każdy piksel.
//
// 2026-12-02 (czytelność dla osób starszych): podstawa skali idzie o ~2 px
// w górę na małych stopniach (6/7/8/9/10/11/12 → 8/9/10/11/12/13/14), środek
// o +1–2 px, a największe tytuły prawie bez zmian (19→20, 23→24, 31→32).
// Cel: najmniejszy tekst przestaje być mikroskopijny, a rozrzut
// największy/najmniejszy maleje z 5,2× do 4× — to ten „rozjazd liter”.
// Przyrostek `* var(--text-scale)` pozwala dodatkowo powiększyć wszystko
// przyciskami „A+” (do 1,5×) bez ruszania układu.
//
// Ważne: NIE zaokrąglamy „najbliższym stopniem” przy zmianach — to właśnie
// zaokrąglanie w górę dało poczucie „wszystko spuchło”.
// Uwaga: stopnie `lg`, `xl`, `2xl`, `3xl`, `4xl` NIE są nadpisywane, bo są
// domyślnymi klasami Tailwinda używanymi w kilkunastu miejscach. Nadpisanie
// `--text-4xl` na 34 px zmieniłoby rozmiar tekstu w tych miejscach po cichu.
// Dlatego nasze własne stopnie mają sufiks `2` (`lg2`, `xl2`, …).
for (const [name, px] of steps) {
  // Dopasowanie toleruje brak średnika i dowolne białe znaki: Prettier
  // potrafi przestawić deklaracje, a test ma pilnować wartości, nie układu.
  assert.match(
    css,
    new RegExp(`--text-${name}\\s*:\\s*calc\\(${px}px \\* var\\(--text-scale\\)\\)\\s*;`),
    `skala ma stopień text-${name} = calc(${px}px * var(--text-scale))`,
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

// ── 5b. Żaden stopień nie jest gołym `px` (odcięty od „A−” / „A+”) ─────────
{
  const bare = [...css.matchAll(/--text-([a-z0-9]+)\s*:\s*(\d+(?:\.\d+)?px)\s*;/g)].map(
    (match) => `--text-${match[1]}: ${match[2]}`,
  );
  assert.deepEqual(
    bare.filter(
      (decl) => !/^--text-(xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl):/.test(decl),
    ),
    [],
    "każdy własny stopień skali mnoży bazę przez var(--text-scale)",
  );
}

// ── 4. Komponenty nie używają domyślnych stopni Tailwinda ────────────────
// `text-xs` (12px), `text-lg` (18px), `text-2xl` (24px) itd. żyją w Tailwindzie
// niezależnie od naszego `@theme`, więc element z taką klasą jest WIĘKSZY od
// całej reszty interfejsu — dokładnie to „rozjeżdżało” tekst. Nasze stopnie
// mają własne nazwy (`tiny`, `2sm`, `body`, …), więc domyślnych nie potrzebujemy.
{
  const files: string[] = [];
  const walk = async (dir: URL) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
      if (entry.isDirectory()) await walk(url);
      else if (/\.tsx?$/.test(entry.name)) files.push(url.pathname);
    }
  };
  await walk(new URL("../src/", import.meta.url));

  // Klasy bierzemy z `className=...`, nie z całych linii: w komentarzach
  // i nazwach zmiennych słowo „text-lg2” może wystąpić w dowolnym kontekście.
  const className = /className=(?:"([^"]*)"|\{`([^`]*)`\})/g;
  const defaultScale = /(?<![\w-])text-(xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)(?![\w-])/;
  const offenders: string[] = [];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    for (const match of source.matchAll(className)) {
      const classes = match[1] ?? match[2] ?? "";
      const hit = classes.match(defaultScale);
      if (hit) offenders.push(`${file.split("/src/").pop()}: ${hit[0]}`);
    }
  }
  assert.deepEqual(
    offenders.slice(0, 5),
    [],
    `domyślne stopnie Tailwinda są większe od naszej skali — użyj nazwanych stopni: ${offenders.slice(0, 5).join(", ")}`,
  );
}

console.log(`OK: skala typograficzna @theme (${steps.length} stopni, zero arbitralnych px)`);
