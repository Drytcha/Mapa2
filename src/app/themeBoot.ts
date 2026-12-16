/**
 * Ustawienie motywu i rozmiaru tekstu **przed** pierwszym renderem.
 *
 * Wcześniej ten kod siedział inline w `<head>` w `index.html`. Działał, ale
 * uniemożliwiał włączenie CSP: skrypt inline wymaga `unsafe-inline` albo
 * hasha, a hash trzeba by aktualizować przy każdej zmianie pliku. Osobny plik
 * ładowany jako `<script>` (nie `type="module"`) wykonuje się synchronicznie,
 * więc nadal zdąża przed pierwszym malowaniem i nie ma mignięcia jasnego tła.
 *
 * Reguły motywu są celowo identyczne z wcześniejszym skryptem inline: brak
 * zapisu w `localStorage` oznacza ciemny motyw (tło mapy), a `colorScheme` musi
 * być ustawiony, żeby kontrolki przeglądarki (scrollbary, pola formularzy) nie
 * świeciły na biało w ciemnym motywie.
 *
 * Rozmiar tekstu działa tak samo: `data-text-scale` na `<html>` wybiera
 * mnożnik `--text-scale` z `globals.css`. Bez tego strony otwieranej z dużym
 * tekstem mignęłaby najpierw mała typografia, a dopiero po starcie Reacta
 * powiększyłaby się na oczach użytkownika.
 *
 * Plik jest **celowo samodzielny** (bez importów z `src/lib`): wychodzi jako
 * zwykły, klasyczny `<script>`, więc nie może mieć `import`-ów. Klucz i lista
 * stopni muszą więc być te same co w `src/lib/textScale.ts` — pilnuje tego
 * test `test-text-scale`.
 */
const THEME_KEY = "mapplaner.theme";
const TEXT_SCALE_KEY = "mapplaner.textScale";
const TEXT_SCALE_LEVELS = ["compact", "default", "large", "xlarge", "xxlarge"] as const;
type TextScaleLevel = (typeof TEXT_SCALE_LEVELS)[number];

function applyTheme(): void {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(THEME_KEY);
  } catch {
    /* Prywatny tryb / zablokowany storage — zostajemy przy motywie ciemnym. */
  }
  const light =
    stored === "light" ||
    (stored !== "dark" && globalThis.matchMedia?.("(prefers-color-scheme: light)").matches);
  document.documentElement.classList.toggle("dark", !light);
  document.documentElement.style.colorScheme = light ? "light" : "dark";
}

function applyTextScale(): void {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(TEXT_SCALE_KEY);
  } catch {
    /* jw. — zostajemy przy stopniu standardowym */
  }
  const level: TextScaleLevel = (TEXT_SCALE_LEVELS as readonly string[]).includes(stored ?? "")
    ? (stored as TextScaleLevel)
    : "default";
  document.documentElement.dataset.textScale = level;
}

applyTheme();
applyTextScale();
