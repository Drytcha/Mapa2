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
  //
  // Wyjątek: klasy, które nie są pełną wartością, tylko **cząstką łańcucha**
  // kilku własności — w projekcie `border` i `border-b` (szerokość i kolor
  // ramki używane razem, `border border-b border-line/55`) oraz `rounded`.
  // `border` to skrót (`border-width` + `border-style` + `border-color`), więc
  // w CSS nie „wygrywa” z `border-line` — a nasza reguła oparta wyłącznie na
  // przedrostku wyrzuciłaby jedno z nich. Dla tych klas nie scalamy wcale:
  // zostaje oba, a kolejność w CSS rozstrzyga, kto wygrywa.
  // Kolejność w wyniku zachowujemy jak w oryginale, żeby nie zmieniać
  // czytelności klas w devtoolsach; usuwamy tylko te, które zostały wyparte.
  const lastIndexByGroup = new Map<string, number>();
  tokens.forEach((token, index) => {
    const group = classGroupKey(token);
    if (group !== null) lastIndexByGroup.set(group, index);
  });

  return tokens
    .filter((token, index) => {
      const group = classGroupKey(token);
      return group === null || lastIndexByGroup.get(group) === index;
    })
    .join(" ");
}

/**
 * Klasy, które są cząstką łańcucha „skrót + konkret”, a nie pełną wartością.
 * `border` (skrót) żyje w CSS razem z `border-line` (kolor) i `border-b`
 * (krawędź) — oba muszą zostać w DOM. `rounded` bez wartości jest w projekcie
 * nadpisywane przez `rounded-lg`/`rounded-xl`, więc „późniejszy wygrywa”
 * działa tam poprawnie i nie ma po co go wyłączać.
 */
/**
 * `flex` (2026-12) to ta sama pułapka: `flex` to `display: flex`, a `flex-1`
 * to `flex: 1 1 0%`. Grupa `flex-*` (zob. `utilityProperty`) brała oba pod
 * jeden klucz, więc `cn("flex min-w-0 flex-1 …")` **gubiło `display: flex`**.
 * Skutek widoczny tylko przy „A+”: karta linii przestawała być flexboxem,
 * chip z numerem linii rozciągał się na całą szerokość i ściskał tytuł.
 */
const PARTIAL_UTILITIES = new Set(["border", "flex"]);

/** Stopnie skali, które `text-*` czynią rozmiarem, a nie kolorem. */
const DEFAULT_TEXT_SIZES = new Set(["xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl"]);

/**
 * `text-*` nie oznacza wyłącznie koloru. Klasy wyrównania są osobną
 * własnością CSS i muszą przeżyć scalanie razem z `text-ink`, `text-mute`
 * itd. — inaczej `cn()` usuwa `text-left`, a etykieta dziedziczy domyślne
 * wyśrodkowanie przycisku.
 */
const TEXT_ALIGNMENT_CLASS_NAMES = new Set(["left", "center", "right", "justify", "start", "end"]);

/**
 * Klucz grupy konfliktów dla jednej klasy.
 *
 * `text-tiny` → `text:size`, `text-mute` → `text:color`, `md:text-body` →
 * `md::text:size`, `hover:bg-brand/60` → `hover::bg`, `!p-2` → `p`.
 */
export function classGroupKey(token: string): string | null {
  // `!p-2` i `[&>svg]:p-2` to nadal `padding` z innym modyfikatorem.
  const withoutBang = token.replace(/^!/, "");
  if (PARTIAL_UTILITIES.has(withoutBang)) return null;
  const parts = withoutBang.split(":");
  const utility = parts.pop() ?? withoutBang;
  let variants = parts.join("|");
  // Warianty złożone (`[&>svg]`, `[@supports(display:grid)]`, `group-hover`)
  // mogą zawierać myślnik — traktujemy cały blok jako jedną etykietę.
  const bracketVariant = /^\[[^\]]*\]/.exec(utility);
  const raw = bracketVariant ? utility : utility;
  // Nazwa własności: wszystko przed pierwszą wartością, ale **z prefiksami**
  // (`max-h`, `min-w`, `grid-cols`). Wcześniej cięcie na pierwszym myślniku
  // dawało `max` dla `max-h-[...]` i `max-w-[...]` — a to dwie różne
  // własności, więc jedna z nich znikała (`cn` wyrzucał `max-h`).
  const property = utilityProperty(raw);
  let group: string;
  if (variants.includes("[") && property.includes("]")) {
    // np. `[&>svg]:p-2` — modyfikator zawierał dwukropek, więc `parts`
    // rozjechało się na kawałki; bierzemy wszystko przed ostatnim `:`.
    const lastColon = withoutBang.lastIndexOf(":");
    variants = withoutBang.slice(0, lastColon).replace(/:/g, "|");
    const realUtility = withoutBang.slice(lastColon + 1);
    const realProperty = utilityProperty(realUtility);
    group = realProperty;
  } else {
    group = property;
  }
  if (property === "text") {
    // `text-*` jest w Tailwindzie przeciążone — bez tego rozróżnienia
    // `text-tiny` i `text-ink` wpadłyby do jednej grupy i pierwszy zniknął.
    // Wyrównanie (`text-left`, `text-center`, …) to trzecia, niezależna
    // własność: kolor nie może go wypierać.
    const value = utility.slice("text-".length).split("/")[0] ?? "";
    group = TEXT_ALIGNMENT_CLASS_NAMES.has(value)
      ? "text:align"
      : isTextSizeValue(value)
        ? "text:size"
        : "text:color";
  }
  return variants ? `${variants}::${group}` : group;
}

/**
 * Własność CSS z nazwy klasy: `max-h-[10px]` → `max-h`, `w-40` → `w`,
 * `grid-cols-3` → `grid-cols`, `p-2` → `p`. Zostawiamy prefiksy (max/min/
 * grid/flex/aspect/translate…), bo `max-h` i `max-w` to różne rzeczy.
 */
function utilityProperty(utility: string): string {
  const value = utility.split("/")[0] ?? utility;
  // `ctl-h-*` to nasza własna, **skalowana** wysokość: ta sama własność CSS co
  // `h-*`/`min-h-*`. Bez tego `cn("ctl-h-10 …", "h-9")` zostawiałoby obie klasy
  // i stałe `h-9` (36 px) wygrywało przy „A−” — a `<Button className="h-9">`
  // ma dostawać skalowany odpowiednik, nie sztywne 36 px.
  if (value.startsWith("ctl-h-")) return "h";
  const prefix = /^(max|min)-([a-z]+)/.exec(value);
  if (prefix) return `${prefix[1]}-${prefix[2]}`;
  // `rounded-lg` i `rounded-md` to **ta sama** własność (promień), tak samo
  // `shadow-sm`/`shadow-lg`. Te prefiksy nie tworzą więc pod-grup.
  const compound =
    /^(grid|flex|place|object|aspect|translate|inset|scroll|overflow|overscroll|border|ring|divide|space|gap|outline|transition|transform|origin|filter|backdrop|animation|columns|order|col|row)-([a-z]+)/.exec(
      value,
    );
  return compound ? `${compound[1]}-${compound[2]}` : (value.split("-")[0] ?? value);
}

function isTextSizeValue(value: string): boolean {
  if ((TEXT_SCALE_CLASS_NAMES as readonly string[]).includes(value)) return true;
  if (DEFAULT_TEXT_SIZES.has(value)) return true;
  // Arbitralne rozmiary: `text-[Npx]`, `text-[1.1rem]`, `text-[clamp(...)]`.
  return value.startsWith("[") && /(?:px|rem|em|%)/.test(value);
}
