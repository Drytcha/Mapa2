import { clsx, type ClassValue } from "clsx";
import { mergeClassNames } from "@/config/classMerge";

/**
 * Scalanie klas: `clsx` (wartości warunkowe) + merge własności z `@/config/classMerge`.
 *
 * Do 2026-12 robił to `tailwind-merge`, który ważył **94 kB kodu** — 8,6%
 * wejściowego chunku, czyli ~8 kB gzip w pierwszym ładowaniu — a używany był
 * wyłącznie do rozstrzygania konfliktów w obrębie naszych klas (`text-tiny`
 * vs `text-body`, `rounded-lg` vs `rounded`, `bg-brand` vs `bg-raised`).
 *
 * `tailwind-merge` był tu wręcz szkodliwy: nie znał skali z `@theme`, więc
 * `cn("text-lg2 text-mute")` zwracało samo `text-mute` — rozmiar czcionki
 * ginął w 63 miejscach projektu. Nasza reguła jest wąska, ale **jawna**
 * i pokryta testem: późniejsza klasa tej samej własności wygrywa, a `text-*`
 * rozstrzyga się na rozmiar vs kolor według listy ze skali.
 *
 * Klasy spoza wiedzy merge'a (np. `sm:shadow-lg`, `before:content-[""]`)
 * przechodzą bez zmian — to bezpieczniejsze niż zgadywanie.
 */
export function cn(...inputs: ClassValue[]) {
  return mergeClassNames(clsx(inputs));
}
