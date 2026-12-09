/**
 * Jedno źródło prawdy o tym, jak `cn()` scala klasy Tailwinda.
 *
 * `tailwind-merge` (v3) zna klasy **domyślne** Tailwinda, ale nie nasze
 * rozszerzenia z `@theme` w `globals.css`. Efekt był cichy i groźny:
 *
 * ```ts
 * cn("text-lg2 text-mute")  // -> "text-mute"       ← rozmiar czcionki GINIE
 * cn("text-tiny text-ink")  // -> "text-ink"
 * ```
 *
 * Klasa `text-*` jest w Tailwindzie przeciążona (rozmiar i kolor), a merge
 * rozstrzyga ją walidatorami. Dla nazw spoza swojej listy uznawał ją za kolor
 * i „wygrywał” z nią kolejną klasą koloru — więc stopnie `tiny`, `mini`,
 * `sm2`, `body`, `lg2`… trafiały do DOM-u bez rozmiaru (dziedziczony z rodzica)
 * i przyciski „A−” / „A+” w tych miejscach nic nie robiły.
 *
 * Rozwiązanie: dopisujemy **nazwy** stopni skali do grupy `font-size`. Nie
 * ruszamy grup kolorów, bo kolory projektu (`bg-brand`, `text-mute`) są
 * rozpoznawane poprawnie — a ich nadpisanie własną listą zabrałoby merge'owi
 * obsługę `bg-red-500`, `bg-[#123]`, `bg-surface/60` itd.
 *
 * ⚠️ Lista musi odpowiadać skali `--text-*` z `globals.css`. Pilnuje tego
 * `test:utils-config` (`scripts/test-utils-class-merge.ts`), który czyta oba
 * pliki i sprawdza, że `cn()` zachowuje każdy stopień skali.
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
 * Konfiguracja dla `extendTailwindMerge`.
 *
 * Kształt `{ extend: { classGroups: { "font-size": [{ text: [...] }] } } }`
 * dopisuje nazwy do istniejącej grupy: `text-lg2` jest odtąd rozmiarem, więc
 * `text-mute` go nie usuwa, a dwa rozmiary nadal się nawzajem zastępują
 * (`text-lg2 text-body` → `text-body`).
 */
export const CLASS_MERGE_CONFIG = {
  extend: {
    classGroups: {
      "font-size": [{ text: [...TEXT_SCALE_CLASS_NAMES] }],
    },
  },
} as const;

/**
 * Minimalna implementacja merge'owania dla okresu, w którym `tailwind-merge`
 * nie jest częścią bundla (jest ciężki — ~94 kB kodu, 8% wejściowego chunku,
 * a używamy go wyłącznie do rozstrzygania konfliktów między klasami *naszej*
 * skali i podstawowych grup układu).
 *
 * Reguła jest jedna i celowo prosta: **późniejsza klasa tego samego
 * przedrostka wygrywa**. Wcześniej robił to `tailwind-merge` z pełną wiedzą o
 * Tailwindzie; dla 289 wywołań `cn()` w tym projekcie wystarcza grupowanie po
 * przedrostku, bo konflikty dotyczą zawsze tej samej własności
 * (`rounded-lg` vs `rounded-md`, `bg-brand` vs `bg-raised`, `text-tiny` vs
 * `text-body`).
 *
 * Świadome różnice względem `tailwind-merge` (bez wpływu na ten projekt, ale
 * warte zapisania):
 *  - `text-[13px]` i `text-red-500` są w osobnych grupach (rozmiar vs kolor),
 *  - klasy z modyfikatorem (`dark:`, `hover:`, `focus-visible:`) są porównywane
 *    w obrębie tego samego modyfikatora — `dark:bg-x dark:bg-y` → `dark:bg-y`.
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
  // Arbitralne rozmiary: `text-[13px]`, `text-[1.1rem]`, `text-[clamp(...)]`.
  return value.startsWith("[") && /(?:px|rem|em|%)/.test(value);
}
