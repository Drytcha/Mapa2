/**
 * Ustawienie motywu **przed** pierwszym renderem.
 *
 * Wcześniej ten kod siedział inline w `<head>` w `index.html`. Działał, ale
 * uniemożliwiał włączenie CSP: skrypt inline wymaga `unsafe-inline` albo
 * hasha, a hash trzeba by aktualizować przy każdej zmianie pliku. Osobny plik
 * ładowany jako `<script>` (nie `type="module"`) wykonuje się synchronicznie,
 * więc nadal zdąża przed pierwszym malowaniem i nie ma mignięcia jasnego tła.
 *
 * Reguły są celowo identyczne z wcześniejszym skryptem inline: brak zapisu
 * w `localStorage` oznacza ciemny motyw (tło mapy), a `colorScheme` musi być
 * ustawiony, żeby kontrolki przeglądarki (scrollbary, pola formularzy) nie
 * świeciły na biało w ciemnym motywie.
 */
const THEME_KEY = "mapplaner.theme";

function applyTheme(): void {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(THEME_KEY);
  } catch {
    /* Prywatny tryb / zablokowany storage — zostajemy przy motywie ciemnym. */
  }
  const light = stored === "light";
  document.documentElement.classList.toggle("dark", !light);
  document.documentElement.style.colorScheme = light ? "light" : "dark";
}

applyTheme();
