/**
 * `cn()` musi znać **naszą** skalę typograficzną.
 *
 * `tailwind-merge` v3 rozpoznaje klasy domyślne Tailwinda, a `text-*` jest
 * przeciążone: to albo rozmiar, albo kolor. Dla nazw spoza swojej listy
 * (`tiny`, `mini`, `body`, `lg2`…) merge uznawał `text-*` za kolor i usuwał
 * je przy zderzeniu z prawdziwym kolorem:
 *
 * ```ts
 * cn("text-lg2 text-mute") // -> "text-mute"  ← rozmiar czcionki GINĄŁ
 * ```
 *
 * Skutek: 63 miejsca w projekcie (m.in. `ScheduleDiffDialog`, `AnalyticsPanel`,
 * `TripPlannerPanel`) renderowały tekst w rozmiarze dziedziczonym, więc
 * przyciski „A−” / „A+” w tych elementach nic nie robiły.
 *
 * Test sprawdza trzy rzeczy:
 *  1. lista nazw w `@/config/classMerge` odpowiada skali `--text-*` z CSS,
 *  2. każdy stopień skali przeżywa `cn()` obok klasy koloru (w obu kolejnościach),
 *  3. merge nadal robi to, po co istnieje: późniejsze `text-*`/`bg-*`/
 *     `rounded-*` wygrywa, a klasy spoza projektu (`bg-red-500`,
 *     `bg-[#123456]`, modyfikatory) zachowują się poprawnie.
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { cn } from "../src/utils/cn";
import { classGroupKey, mergeClassNames, TEXT_SCALE_CLASS_NAMES } from "../src/config/classMerge";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ── 1. Lista nazw = skala w CSS ───────────────────────────────────────────
const css = await read("src/app/globals.css");
const themeBlock = css.slice(css.indexOf("@theme"), css.indexOf("/* Domyślne klasy Tailwinda"));
const declared = [...themeBlock.matchAll(/--text-([a-z0-9]+)\s*:/g)]
  .map((match) => match[1]!)
  // Stopnie Tailwinda (`xs`, `sm`, `base`…) mają własne grupy w merge.
  .filter((name) => !/^(xs|sm|base|lg|xl|2xl|3xl|4xl)$/.test(name));

assert.deepEqual(
  [...declared].sort(),
  [...TEXT_SCALE_CLASS_NAMES].sort(),
  "lista w `config/classMerge` odpowiada skali `--text-*` z globals.css",
);

// ── 2. Każdy stopień przeżywa kolor (to był realny bug) ───────────────────
const colors = ["text-mute", "text-ink", "text-brand", "text-on-brand", "text-warning"];
for (const size of TEXT_SCALE_CLASS_NAMES) {
  const sizeClass = `text-${size}`;
  for (const color of colors) {
    assert.equal(
      cn(`${sizeClass} ${color}`),
      `${sizeClass} ${color}`,
      `cn("${sizeClass} ${color}") nie może zgubić rozmiaru (kolejność: rozmiar, kolor)`,
    );
    assert.equal(
      cn(`${color} ${sizeClass}`),
      `${color} ${sizeClass}`,
      `cn("${color} ${sizeClass}") nie może zgubić rozmiaru (kolejność: kolor, rozmiar)`,
    );
  }
  // Typografia i wyrównanie to osobne grupy — rozmiar zostaje.
  assert.equal(cn(`${sizeClass} font-bold text-left`), `${sizeClass} font-bold text-left`);
  assert.equal(cn(`${sizeClass} italic underline`), `${sizeClass} italic underline`);
}

// ── 2b. Dwa rozmiary: późniejszy wygrywa (merge nadal działa) ────────────
assert.equal(cn("text-body text-lg2"), "text-lg2");
assert.equal(cn("text-mini text-tiny"), "text-tiny");
// Wyrównanie i kolor to niezależne własności. Bez tego regresji `text-left`
// znikało przy późniejszym `text-brand-ink`, a etykiety menu centrowały się.
assert.equal(cn("text-left text-brand-ink"), "text-left text-brand-ink");
assert.equal(cn("text-brand-ink text-left"), "text-brand-ink text-left");
assert.equal(cn("text-left text-center"), "text-center");
assert.equal(cn("rounded-lg rounded-md"), "rounded-md");
assert.equal(cn("bg-brand bg-raised"), "bg-raised");
assert.equal(cn("p-2 p-4 px-6"), "p-4 px-6");
assert.equal(cn("shadow-sm shadow-lg"), "shadow-lg");
// Ten sam rozmiar w modyfikatorze i bez niego to różne grupy.
assert.equal(cn("text-tiny md:text-tiny"), "text-tiny md:text-tiny");
assert.equal(cn("text-tiny md:text-body"), "text-tiny md:text-body");

// ── 2c. Klasy spoza projektu działają jak dotąd ──────────────────────────
const passthrough = [
  "bg-red-500 text-ink",
  "bg-[#123456] text-surface",
  "bg-surface/60 text-ink/70",
  // `border` (szerokość) i `border-line` (kolor) to różne własności — merge
  // nie może wyrzucić żadnej z nich. Dwa odcienie tego samego koloru to
  // natomiast prawdziwy konflikt (wygrywa późniejszy, jak w CSS).
  "border border-line",
  "dark:bg-surface dark:text-ink",
  "hover:bg-soft focus-visible:ring-2",
];
for (const classes of passthrough) {
  assert.equal(cn(classes), classes, `cn("${classes}") nie może zmieniać klas poza skalę`);
}
assert.equal(cn("bg-red-500 bg-green-400"), "bg-green-400");

// ── 2d. Wartości warunkowe (falsy znikają, konflikt rozstrzyga ostatni) ──
assert.equal(cn("text-body", false, null, undefined, "text-mute"), "text-body text-mute");
assert.equal(cn(["text-tiny", "text-ink"]), "text-tiny text-ink");

// ── 3. Kontrakt helpera bez `tailwind-merge` (gdyby wrócił do gry) ───────
// `mergeClassNames` w `config/classMerge` to udokumentowana, minimalna
// implementacja tej samej reguły („późniejsza klasa tego samego przedrostka
// wygrywa”). Trzymamy ją w zgodzie z `cn()` dla przypadków, które realnie
// występują w projekcie — inaczej dwie ścieżki scalania zaczęłyby się różnić.
const shared: Array<[string, string]> = [
  ["text-tiny text-ink", "text-tiny text-ink"],
  ["text-lg2 text-mute", "text-lg2 text-mute"],
  ["rounded-lg rounded", "rounded"],
  ["bg-brand bg-raised", "bg-raised"],
  ["dark:bg-surface dark:bg-raised", "dark:bg-raised"],
];
for (const [input, expected] of shared) {
  assert.equal(mergeClassNames(input), expected, `mergeClassNames("${input}")`);
}

assert.equal(classGroupKey("text-tiny"), "text:size");
assert.equal(classGroupKey("text-mute"), "text:color");
assert.equal(classGroupKey("text-left"), "text:align");
assert.equal(classGroupKey("md:text-center"), "md::text:align");
assert.equal(classGroupKey("md:text-body"), "md::text:size");
assert.equal(classGroupKey("text-[13px]"), "text:size", "arbitralny rozmiar to rozmiar, nie kolor");
assert.equal(classGroupKey("hover:bg-brand/60"), "hover::bg");
// `ctl-h-*` (skalowana wysokość) to ta sama własność CSS co `h-*` — inaczej
// `cn("ctl-h-10 …", "h-9")` w `<Button className="h-9">` zostawiałoby obie
// klasy i stałe 36 px wygrywało przy „A−”.
assert.equal(classGroupKey("ctl-h-10"), "h");
assert.equal(cn("ctl-h-10", "h-9"), "h-9");
assert.equal(cn("h-9", "ctl-h-10"), "ctl-h-10");
assert.equal(classGroupKey("!p-2"), "p");

// ── 4. Jedna ścieżka scalania w całym projekcie ──────────────────────────
// `tailwind-merge` nie jest już częścią bundla (94 kB kodu na 289 wywołań
// `cn()`); każdy nowy import tej biblioteki w `src/` byłby powrotem do
// poprzedniego stanu, więc traktujemy go jak błąd.
const offenders: string[] = [];
const walkSource = async (dir: URL) => {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
    if (entry.isDirectory()) await walkSource(url);
    else if (/\.tsx?$/.test(entry.name)) {
      const source = await readFile(url, "utf8");
      if (/from\s+"tailwind-merge"/.test(source) || /\btwMerge\(/.test(source)) {
        offenders.push(entry.name);
      }
    }
  }
};
await walkSource(new URL("../src/", import.meta.url));
assert.deepEqual(
  offenders,
  [],
  `żaden moduł nie importuje tailwind-merge: ${offenders.join(", ")}`,
);

// `cn()` to jedyne wejście do scalania klas — komponenty nie wołają
// `mergeClassNames` bezpośrednio (poza samym `cn()`).
const cnSource = await read("src/utils/cn.ts");
assert.match(cnSource, /mergeClassNames\(clsx\(inputs\)\)/);
assert.doesNotMatch(cnSource, /clsx\([^)]*\)\.join/);

console.log(
  `OK: cn() zna ${TEXT_SCALE_CLASS_NAMES.length} stopni skali — kolor nie gubi rozmiaru czcionki`,
);
