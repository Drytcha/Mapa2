/**
 * Rozmiar tekstu — ustawienie czytelności (Osoby starsze, słabowidzący).
 *
 * Cała typografia interfejsu pochodzi ze skali `--text-*` w `globals.css`, a
 * każdy stopień jest mnożony przez jedną zmienną `--text-scale` na `<html>`.
 * To jeden przełącznik zamiast 1300 klas: zmiana `data-text-scale` na `<html>`
 * przeskalowuje panele, listy, okna dialogowe i etykiety na mapie naraz, a
 * odstępy (Tailwind, `rem`) zostają bez zmian — układ nie „rozjeżdża” się tak
 * jak przy zmianie `font-size` na `<html>`.
 *
 * Mnożniki nie są tu powtarzane: prawdziwe wartości są w CSS (jedno źródło
 * prawdy dla przeglądarki), a ten moduł zna tylko **kolejność stopni** — jej
 * potrzebuje, żeby przyciski „A−” / „A+” wiedziały, gdzie jest koniec zakresu.
 * Test `test-text-scale` pilnuje, że lista w obu miejscach jest ta sama.
 *
 * Dlaczego pięć stopni, a nie suwak: przyciski z nazwami („Duży”, „Bardzo
 * duży”) są czytelniejsze dla kogoś, kto nie chce zgadywać, co oznacza
 * procent. Domyślny stopień to „Standardowy” — rozsądne środkowe ustawienie:
 * można zejść o jeden stopień w dół i o trzy w górę.
 */
import { readStorageText, writeStorageText } from "@/lib/core/time";

export const TEXT_SCALE_STORAGE_KEY = "mapplaner.textScale";

/** Stopnie od najmniejszego do największego. Kolejność ma znaczenie. */
export const TEXT_SCALE_LEVELS = ["compact", "default", "large", "xlarge", "xxlarge"] as const;

export type TextScaleLevel = (typeof TEXT_SCALE_LEVELS)[number];

export const DEFAULT_TEXT_SCALE: TextScaleLevel = "default";

/** Nazwy pokazywane w panelu i w etykietach przycisków. */
export const TEXT_SCALE_LABELS: Record<TextScaleLevel, string> = {
  compact: "Mniejszy",
  default: "Standardowy",
  large: "Duży",
  xlarge: "Bardzo duży",
  xxlarge: "Największy",
};

export function isTextScaleLevel(value: unknown): value is TextScaleLevel {
  return typeof value === "string" && (TEXT_SCALE_LEVELS as readonly string[]).includes(value);
}

export function textScaleIndex(level: TextScaleLevel): number {
  return TEXT_SCALE_LEVELS.indexOf(level);
}

/** Odczyt z `localStorage`; nieznana wartość (stara, uszkodzona) → domyślna. */
export function loadTextScale(): TextScaleLevel {
  const stored = readStorageText(TEXT_SCALE_STORAGE_KEY);
  return isTextScaleLevel(stored) ? stored : DEFAULT_TEXT_SCALE;
}

/**
 * Krok o jeden stopień w górę (`1`) albo w dół (`-1`).
 * Na końcach zakresu zwraca bieżący stopień — przycisk jest wtedy wyłączony,
 * więc funkcja musi być bezpieczna również przy wywołaniu z klawiatury.
 */
export function stepTextScale(current: TextScaleLevel, delta: 1 | -1): TextScaleLevel {
  const next = textScaleIndex(current) + delta;
  const clamped = Math.min(TEXT_SCALE_LEVELS.length - 1, Math.max(0, next));
  return TEXT_SCALE_LEVELS[clamped] ?? current;
}

export function canStepTextScale(current: TextScaleLevel, delta: 1 | -1): boolean {
  return stepTextScale(current, delta) !== current;
}

/**
 * Ustawia atrybut na `<html>`. Zrobią to też reguły CSS: `:root[data-text-scale]`.
 * `themeBoot.ts` ustawia to samo przed pierwszym renderem (bez mignięcia),
 * a store — przy każdej zmianie, bez przeładowywania strony.
 */
export function applyTextScaleToDocument(level: TextScaleLevel): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.textScale = level;
}

/** Zapis wybora, żeby przetrwał odświeżenie i uruchomienie PWA. */
export function saveTextScale(level: TextScaleLevel): boolean {
  return writeStorageText(TEXT_SCALE_STORAGE_KEY, level);
}
