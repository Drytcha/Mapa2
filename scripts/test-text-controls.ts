/**
 * Kontrolki muszą rosnąć razem z tekstem („A−” / „A+”).
 *
 * Zgłoszenie (2026-12): „Nie wszystkie guziki są dopasowane do wielkości
 * A+ / A− — w niektórych guzikach zostaje ten sam height, mimo że litery są
 * małe i przesunięte do dolnej krawędzi, zamiast do środka”.
 *
 * Przyczyna, zmierzona w przeglądarce (92 kontrolki × 5 stopni skali):
 * rozmiar tekstu to `Npx × --text-scale`, ale wysokość była stała (`h-7`
 * = 28 px). Przy 1,5× `text-2sm` ma 18 px i `line-height` 27 px — tekst był
 * wyższy niż pudełko, więc przeglądarka malowała linię od góry i obcinała dół,
 * a przy `leading-none` glify osuwały się w stronę dolnej krawędzi.
 *
 * Rozwiązanie: kontrolki z tekstem mają `ctl-h-*` (skalowany `min-height`)
 * i są wyśrodkowane w pionie regułą z `@layer components`. Test pilnuje
 * czterech rzeczy, bo każda psuje się po cichu:
 *
 *  1. skala i reguła wyśrodkowania są w CSS (bez nich `ctl-h-*` nic nie robi),
 *  2. żadna kontrolka z tekstem nie wróciła do sztywnego `h-*`,
 *  3. `cn()` nie zjada `flex` przy `flex-1` (bug: przy „A+” karta linii
 *     traciła flexbox i chip numeru rozciągał się na całą szerokość),
 *  4. stopnie skali w CSS i w `lib/textScale.ts` się nie rozjechały.
 */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { cn } from "../src/utils/cn";
import { TEXT_SCALE_LEVELS } from "../src/lib/textScale";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ── 1. CSS: skalowana wysokość + wyśrodkowanie ────────────────────────────
const css = await read("src/app/globals.css");
/** CSS bez komentarzy — żeby reguły w komentarzach nie zaliczały asercji. */
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

assert.match(
  rules,
  /@utility\s+ctl-h-\*\s*\{[^{}]*min-height:\s*max\(\s*calc\(\s*var\(--spacing\)\s*\*\s*--value\(number\)\s*\*\s*var\(--text-scale\)\s*\)/s,
  "`ctl-h-*` musi liczyć wysokość z `--text-scale` (inaczej „A+” znowu obetnie tekst)",
);
// `--value(integer)` generuje **tylko** klasy całkowite: `ctl-h-3.5` (plakietki,
// kropki statusu) wypadało z arkusza i nie skalowało się wcale. `number`
// obejmuje oba warianty i nie zmienia wyniku dla całkowitych.
assert.doesNotMatch(
  rules,
  /--value\(integer\)/,
  "`ctl-h-*` nie może używać `--value(integer)` — gubi klasy ułamkowe (`ctl-h-3.5`)",
);
assert.match(
  rules,
  /calc\(\s*var\(--spacing\)\s*\*\s*4\s*\)/,
  "`ctl-h-*` ma dolny limit 16 px, żeby „A−” nie zrobiło plakietek nieklikalnymi",
);
assert.match(
  rules,
  /button\[class\*="ctl-h-"\][\s\S]{0,300}?align-items:\s*center/,
  "przyciski z `ctl-h-*` muszą centrować tekst w pionie (problem „przesunięte do dołu”)",
);
// **Nie** centrujemy w poziomie globalnie. Próba dodania
// `justify-content: center` dla kontrolek bez własnego `justify-*` (2026-12)
// rozsypała szynę menu: 10 przycisków „ikona + etykieta” wyrównanych do lewej
// zaczęło centrować treść, ikony odkleiły się od krawędzi, a etykiety łamały
// się na 2–4 wiersze (np. „Wyznacz dojazd” i „(A → B)” w dwóch liniach).
// W poziomie decyduje klasa kontrolki; globalnie pilnujemy tylko pionu.
{
  const start = rules.indexOf('button[class*="ctl-h-"]');
  assert.ok(start > -1, "reguła dla kontrolek z `ctl-h-` istnieje");
  const block = rules.slice(start, rules.indexOf("}", start) + 1);
  assert.match(block, /align-items:\s*center/, "kontrolki z `ctl-h-` centrują treść w pionie");
  assert.doesNotMatch(
    block,
    /justify-content/,
    "reguła kontrolek **nie** ustawia `justify-content` — centrowanie w poziomie psuje wiersze „ikona + etykieta” (szyna menu)",
  );
}

// Reguła **musi** siedzieć w `@layer components`: Tailwind układa warstwy
// `theme → base → components → utilities`, więc utilities (czyli `grid`,
// `place-items-center`, `justify-between`) wygrywają z naszą regułą. Gdyby
// reguła była poza warstwą, `display: inline-flex` nadpisałby `grid` w
// kwadratowych przyciskach z ikonami.
assert.ok(rules.includes("@layer components"), "reguła wyśrodkowania żyje w `@layer components`");
assert.ok(rules.includes("@utility ctl-h-*"), "utilita `ctl-h-*` jest w CSS");
const layerBlock = rules.slice(
  rules.indexOf("@layer components"),
  rules.indexOf("@layer components") + 700,
);
assert.match(
  layerBlock,
  /button\[class\*="ctl-h-"\]/,
  "w `@layer components` siedzą dokładnie kontrolki z `ctl-h-*`",
);

// ── 2. Żadna kontrolka z tekstem nie ma sztywnego `h-*` ───────────────────
const TEXT_SIZE =
  /(^|[\s"'`{])(text-(?:3xs|2xs|tiny|mini|2sm|sm2|body|md|lg2|xl2|2xl2|3xl2|4xl2))(?=[\s"'`}]|$)/;
const FIXED_HEIGHT = /(^|[\s"'`{(])h-(3\.5|4|4\.5|5|6|7|8|9|10|11|12)(?=[\s"'`})]|$)/;
// `min-h-*` to ta sama pułapka co `h-*`: wartość jest stała, więc nie zależy
// od „A+/A−”. `min-h-0`/`min-h-full` zostają — tam chodzi o układ, nie o rozmiar.
const FIXED_MIN_HEIGHT =
  /(^|[\s"'`{(])min-h-(3\.5|4|4\.5|5|6|7|7\.5|8|9|9\.5|10|11|12|14|15)(?=[\s"'`})]|$)/;

/**
 * Tylko przyciski wymagają `items-center` w kodzie: `input`/`select` centrują
 * tekst same (przeglądarka), a dla nich `items-center` w klasie nic nie robi.
 * Reguła z `@layer components` obejmuje też <a>/<label>/<summary>, ale to
 * rzadkie przypadki — pilnujemy ich w teście tylko wtedy, gdy mają `ctl-h-*`.
 */
const NEEDS_CENTER = new Set(["button"]);
const CONTROL_TAGS = new Set(["button", "select", "input", "textarea", "summary"]);

/** Wyciąga otwierające tagi JSX wraz z pełnym atrybutem `className`. */
function jsxTags(source: string) {
  const tags: Array<{ tag: string; cls: string; line: number }> = [];
  const open = /<([A-Za-z][\w.]*)/g;
  let match: RegExpExecArray | null;
  while ((match = open.exec(source))) {
    let i = open.lastIndex;
    let depth = 0;
    while (i < source.length) {
      const ch = source[i]!;
      if (ch === '"' && depth === 0) {
        const end = source.indexOf('"', i + 1);
        i = end < 0 ? source.length : end + 1;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth <= 0) break;
      i++;
    }
    const attrs = source.slice(open.lastIndex, i);
    const start = open.lastIndex + attrs.search(/className\s*=\s*[\s]*/);
    let cls = "";
    if (start >= open.lastIndex) {
      const assign = source.slice(start).search(/=\s*/) + 1;
      let j = start + assign;
      while (j < source.length && /\s/.test(source[j]!)) j++;
      const quote = source[j];
      if (quote === '"' || quote === "'" || quote === "`") {
        const end = source.indexOf(quote, j + 1);
        cls = end < 0 ? "" : source.slice(j + 1, end);
      } else {
        // `{cn("…", warunek && "…")}` — bierzemy całą klamrę.
        let depth2 = 0;
        let k = j;
        const from = j;
        while (k < source.length) {
          const ch = source[k]!;
          if (ch === "{") depth2++;
          else if (ch === "}") {
            depth2--;
            if (depth2 === 0) break;
          }
          k++;
        }
        cls = source.slice(from, k);
      }
    }
    tags.push({ tag: match[1]!, cls, line: source.slice(0, match.index).split("\n").length });
    open.lastIndex = i + 1;
  }
  return tags;
}

async function* sources(dir: URL): AsyncGenerator<{ url: URL; text: string }> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
    if (entry.isDirectory()) yield* sources(url);
    else if (/\.tsx$/.test(entry.name)) yield { url, text: await readFile(url, "utf8") };
  }
}

const fixedHeight: string[] = [];
const fixedMinHeight: string[] = [];
const notCentered: string[] = [];
let migrated = 0;
for await (const file of sources(new URL("../src/", import.meta.url))) {
  const name = file.url.pathname.split("/src/")[1] ?? file.url.pathname;
  for (const { tag, cls, line } of jsxTags(file.text)) {
    if (!CONTROL_TAGS.has(tag)) continue;
    if (!TEXT_SIZE.test(cls)) continue;
    if (/ctl-h-/.test(cls)) migrated++;
    const fixed = FIXED_HEIGHT.exec(cls);
    if (fixed) fixedHeight.push(`${name}:${line} <${tag}> ${fixed[2]}`);
    // Ta sama pułapka, tylko przez `min-h-*`: `min-h-7` też jest stałe —
    // różni się od `h-7` wyłącznie tym, że pudełko może urosnąć, gdy treść
    // się zawinie. Przy „A+” zostawało 28 px przy 27 px linii tekstu.
    const fixedMin = FIXED_MIN_HEIGHT.exec(cls);
    if (fixedMin) fixedMinHeight.push(`${name}:${line} <${tag}> ${fixedMin[2]}`);
    if (
      NEEDS_CENTER.has(tag) &&
      /ctl-h-/.test(cls) &&
      !/items-center|place-items-center/.test(cls)
    ) {
      notCentered.push(`${name}:${line} <${tag}>`);
    }
  }
}

assert.deepEqual(
  fixedHeight,
  [],
  "kontrolki z tekstem nie mogą mieć sztywnego `h-*` — użyj `ctl-h-*` (inaczej „A+” obcina tekst)",
);
assert.deepEqual(
  fixedMinHeight,
  [],
  "kontrolki z tekstem nie mogą mieć sztywnego `min-h-*` — użyj `ctl-h-*` (inaczej pudełko nie rośnie z „A+” i nie maleje z „A−”)",
);
assert.deepEqual(
  notCentered,
  [],
  "kontrolka z `ctl-h-*` musi mieć `items-center` (inaczej tekst zostaje przy dolnej krawędzi)",
);
assert.ok(migrated >= 200, `migracja objęła ${migrated} kontrolek (oczekiwano ≥ 200)`);

// ── 3. `cn()` nie gubi `display: flex` przy `flex-1` ──────────────────────
// `flex` (display) i `flex-1` (flex: 1 1 0%) to różne własności CSS. Merge
// traktował je jako jedną grupę „flex-*”, więc `cn("flex min-w-0 flex-1")`
// gubiło `display: flex`. Widoczne dopiero przy „A+”, gdy chip numeru linii
// rozciągał się na całą szerokość karty i ściskał tytuł.
for (const own of ["flex", "inline-flex"]) {
  for (const grow of ["flex-1", "flex-auto", "flex-none", "flex-initial"]) {
    assert.equal(
      cn(`${own} ${grow}`),
      `${own} ${grow}`,
      `cn("${own} ${grow}") nie może zgubić display`,
    );
  }
}
assert.equal(
  cn("flex min-w-0 flex-1 items-center gap-3"),
  "flex min-w-0 flex-1 items-center gap-3",
  "karta z `flex` + `flex-1` (lista linii) musi zachować obie klasy",
);
// `flex-*` (skróty `flex: …`) też nie może "wygrywać" z `flex` — to osobna
// własność. Dwa skróty naraz zostają, bo kolejność w CSS i tak rozstrzyga.
assert.equal(cn("flex-1 flex-auto"), "flex-1 flex-auto");

// ── 4. Stopnie skali: CSS ↔ `lib/textScale.ts` ────────────────────────────
const scaleStops = [...rules.matchAll(/:root\[data-text-scale="([a-z]+)"\]/g)].map((m) => m[1]);
assert.deepEqual(
  scaleStops,
  TEXT_SCALE_LEVELS.filter((level) => level !== "default"),
  "stopnie `data-text-scale` w CSS odpowiadają `TEXT_SCALE_LEVELS`",
);

console.log(
  `OK: ${migrated} kontrolek ze skalowaną wysokością; \`cn()\` zachowuje \`flex\` obok \`flex-1\``,
);
