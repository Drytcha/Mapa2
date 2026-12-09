import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { CLASS_MERGE_CONFIG } from "@/config/classMerge";

/**
 * Scalanie klas z wiedzą o **naszym** motywie.
 *
 * Sam `twMerge` z domyślną konfiguracją nie zna stopni skali z `@theme`
 * (`text-tiny`, `text-body`, `text-lg2`…). Ponieważ `text-*` jest w
 * Tailwindzie przeciążone (rozmiar i kolor), merge traktował te klasy jak
 * kolor i usuwał je, gdy obok stał prawdziwy kolor:
 *
 * ```ts
 * cn("text-lg2 text-mute") // -> "text-mute"  ← rozmiar czcionki ginął
 * ```
 *
 * Konfiguracja w `@/config/classMerge` dopisuje nazwy stopni do grupy
 * `font-size`, więc `text-tiny text-ink` zostaje w całości, a dwa różne
 * rozmiary nadal się zastępują (`text-body text-lg2` → `text-lg2`).
 * Regresję pilnuje `test:utils-config`.
 */
const twMerge = extendTailwindMerge(CLASS_MERGE_CONFIG);

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
