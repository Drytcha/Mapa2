/**
 * Jedno źródło prawdy o tym, jak `cn()` scala klasy Tailwinda.
 *
 * **Dlaczego nie `tailwind-merge`.** Ta biblioteka waży 94 kB kodu — 8,6%
 * wejściowego chunku (521 kB), czyli ~8 kB gzip w pierwszym ładowaniu — a jej
 * zadaniem jest tu rozstrzyganie konfliktów w obrębie kilku własności. Do tego
 * nie znała naszego `@theme`: `text-*` jest w Tailwindzie przeciążone
 * (rozmiar i kolor), więc dla nazw spoza swojej listy (`tiny`, `mini`, `body`,
 * `lg2`…) merge uznawał klasę za kolor i usuwał ją przy zderzeniu z prawdziwym
 * kolorem:
 *
 * ```ts
 * cn("text-lg2 text-mute") // -> "text-mute"   ← rozmiar czcionki GINĄŁ
 * ```
 *
 * Skutek: 63 miejsca w projekcie renderowały tekst w rozmiarze dziedziczonym,
 * a przyciski „A−” / „A+” w tych elementach nic nie robiły.
 *
 * Poniższa reguła jest wąska, ale **jawna** i pokryta testem
 * (`test:utils-config`): każda klasa należy do grupy konfliktów (własność +
 * modyfikatory), wygrywa późniejsza, a `text-*` rozstrzyga lista stopni skali.
 * Klasy spoza wiedzy merge'a przechodzą bez zmian — to bezpieczniejsze niż
 * zgadywanie.
 */
export const TEXT_SCALE_CLASS_NAMES = [
  "3xs",
  "2xs",
  "tiny",
  "mini",
  "2sm",
  "sm2",
  "body",
  "md",
  "lg2",
  "xl2",
  "2xl2",
  "3xl2",
  "4xl2",
] as const;

/** Kolory z `@theme` — używane, by grupy kolorów rozpoznawały `brand` itd. */
export const THEME_COLOR_NAMES = [
  "canvas",
  "surface",
  "raised",
  "soft",
  "ink",
  "ink-soft",
  "mute",
  "line",
  "line-strong",
  "brand",
  "brand-deep",
  "on-brand",
  "brand-soft",
  "brand-ink",
  "highlight",
  "highlight-soft",
  "warning",
  "warning-soft",
  "danger",
] as const;

/**
 * Reguła scalania, której używa `cn()` (patrz `src/utils/cn.ts`).
 *
 * Każda klasa należy do **grupy konfliktów**: własność (`p`, `bg`, `rounded`)
 * plus ewentualne modyfikatory (`md:`, `hover:`). Z dwóch klas w tej samej
 * grupie zostaje **późniejsza** — dokładnie tak, jak działa kaskada w CSS.
 *
 * Jedyny wyjątek to `text-*`, które w Tailwindzie znaczy dwie rzeczy
 * (rozmiar czcionki i kolor). Rozstrzygamy to listą stopni ze skali, więc
 * `text-tiny text-ink` zostaje w całości, a `text-lg2 text-body` redukuje się
 * do `text-body`.
 */
export function mergeClassNames(...values: Array<string | false | null | undefined>): string {
  const tokens = values.flatMap((value) => (value ? value.split(/\s+/) : [])).filter(Boolean);
  if (tokens.length < 2) return tokens.join(" ");

  // Grupa = własność (+ rozstrzygnięcie `text-*`) + modyfikatory.
  // Kolejność w wyniku zachowujemy jak w oryginale, żeby nie zmieniać
  // czytelności klas w devtoolsach; usuwamy tylko te, które zostały wyparte.
  const lastIndexByGroup = new Map<string, number>();
  tokens.forEach((token, index) => lastIndexByGroup.set(classGroupKey(token), index));

  return tokens
    .filter((token, index) => lastIndexByGroup.get(classGroupKey(token)) === index)
    .join(" ");
}

/** Stopnie skali, które `text-*` czynią rozmiarem, a nie kolorem. */
const DEFAULT_TEXT_SIZES = new Set(["xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl"]);

/**
 * Klucz grupy konfliktów dla jednej klasy.
 *
 * `text-tiny` → `text:size`, `text-mute` → `text:color`, `md:text-body` →
 * `md::text:size`, `hover:bg-brand/60` → `hover::bg`, `!p-2` → `p`.
 */
export function classGroupKey(token: string): string {
  const withoutBang = token.replace(/^!/, "");
  const parts = withoutBang.split(":");
  const utility = parts.pop() ?? withoutBang;
  const variants = parts.join("|");
  const property = utility.split(/[-/[]/)[0] ?? utility;
  let group = property;
  if (property === "text") {
    // `text-*` jest w Tailwindzie przeciążone — bez tego rozróżnienia
    // `text-tiny` i `text-ink` wpadłyby do jednej grupy i pierwszy zniknął.
    const value = utility.slice("text-".length).split("/")[0] ?? "";
    group = isTextSizeValue(value) ? "text:size" : "text:color";
  }
  return variants ? `${variants}::${group}` : group;
}

function isTextSizeValue(value: string): boolean {
  if ((TEXT_SCALE_CLASS_NAMES as readonly string[]).includes(value)) return true;
  if (DEFAULT_TEXT_SIZES.has(value)) return true;
  // Arbitralne rozmiary: `text-[Npx]`, `text-[1.1rem]`, `text-[clamp(...)]`.
  return value.startsWith("[") && /(?:px|rem|em|%)/.test(value);
}
