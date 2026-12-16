/**
 * Dostępność kontrolek, których nie sprawdzi żaden inny test.
 *
 * Punkt wyjścia: pomiar `axe-core` (WCAG 2.1 AA) na zbudowanej aplikacji —
 * 6 paneli × {1600×1000 jasny, 1600×1000 ciemny, 390×844} — wykazał trzy
 * powtarzalne naruszenia „serious”, wszystkie w kontrolkach z tekstem:
 *
 *   1. `label-content-name-mismatch` — przyciski „A−” / „A+” miały widoczny
 *      glif „A+”, ale `aria-label="Powiększ rozmiar tekstu"`. Sterowanie głosem
 *      („A plus”) nie trafiało w przycisk, a czytnik ekranu czytał nazwę, której
 *      na ekranie nie ma (WCAG 2.5.3 „Label in Name”). To samo dotyczyło
 *      „Odśwież przystanki w kadrze (N)” vs „Pobierz przystanki…”.
 *   2. `color-contrast` — liczniki `(N)` przy filtrach MZUK/ŚKA w ciemnym
 *      motywie: `text-mute` + `opacity-80` na `bg-raised` dało 4,37:1 przy
 *      wymaganych 4,5:1.
 *   3. `target-size` — strzałki „Poprzedni/Następny dzień” miały 20 × 24 px,
 *      czyli mniej niż 24 × 24 px (WCAG 2.5.8 / wytyczne Material).
 *
 * Test nie uruchamia przeglądarki (to robi `axe` przy okazji ręcznego pomiaru),
 * tylko pilnuje w źródle dokładnie tych miejsc. Każda z tych rzeczy psuje się
 * „po cichu”: wygląd zostaje poprawny, więc bez testu regres wraca niezauważony.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ── 1. Widoczny glif jest częścią nazwy dostępnej (WCAG 2.5.3) ────────────
{
  const controls = await read("src/components/TextSizeControls.tsx");

  // Glif musi istnieć jako tekst obok słownego opisu — jedno źródło prawdy
  // dla szyny i paska telefonu.
  assert.match(
    controls,
    /export const STEP_GLYPHS[\s\S]{0,120}?"A\+"[\s\S]{0,60}?"A−"/,
    "`STEP_GLYPHS` mapuje kroki na widoczny tekst „A+” / „A−”",
  );
  assert.match(
    controls,
    /export function textSizeStepLabel\([\s\S]{0,200}?\$\{STEP_LABELS\[direction\]\}, \$\{STEP_GLYPHS\[direction\]\}/,
    "nazwa dostępna składa się z opisu **i** widocznego glifu",
  );
  assert.match(
    controls,
    /aria-label=\{textSizeStepLabel\(direction, current\)\}/,
    "przycisk kroku używa wspólnej nazwy (bez gołego „Powiększ rozmiar tekstu”)",
  );

  const sidebar = await read("src/components/MapInfoSidebar.tsx");
  const labels = sidebar.match(
    /label=\{textSizeStepLabel\(-?1, TEXT_SCALE_LABELS\[textScale\]\)\}/g,
  );
  assert.equal(labels?.length, 2, "oba przyciski w szynie (A− i A+) mają nazwę z widocznym glifem");
  assert.doesNotMatch(
    sidebar,
    /label=\{`(?:Powiększ|Zmniejsz) rozmiar tekstu \(teraz/,
    "szyna nie wraca do nazwy bez glifu (regres axe: label-content-name-mismatch)",
  );

  // Przycisk odświeżania przystanków: widoczny tekst to „Odśwież przystanki
  // w kadrze (N)” — nazwa musi zaczynać się od tych samych słów.
  assert.match(
    sidebar,
    /aria-label=\{`Odśwież przystanki w kadrze \(\$\{mapStopCount\}\)/,
    "„Odśwież przystanki w kadrze (N)” — aria-label zawiera widoczny tekst",
  );
  assert.doesNotMatch(
    sidebar,
    /aria-label="Pobierz przystanki dla bieżącego widoku mapy"/,
    "nazwa odświeżania nie rozjeżdża się z widocznym tekstem",
  );
}

// ── 2. Liczniki przy filtrach czytelne w ciemnym motywie ──────────────────
// `text-mute` + `opacity-80` na `bg-raised` = 4,37:1 (za mało). `text-ink-soft`
// daje 9,2:1 w ciemnym i 7,65:1 w jasnym motywie — ten sam wygląd, bez utraty
// kontrastu. Liczniki są małe (10 px), więc margines błędu ma być duży.
{
  const brigades = await read("src/components/BrigadesPanel.tsx");
  assert.doesNotMatch(
    brigades,
    /metric text-tiny opacity-\d+">\(\{operatorCounts\.(?:mzuk|ska)\}\)/,
    "liczniki MZUK/ŚKA nie używają `opacity-*` (spadek kontrastu poniżej 4,5:1)",
  );
  const counts = brigades.match(
    /metric text-tiny text-ink-soft">\(\{operatorCounts\.(?:mzuk|ska)\}\)/g,
  );
  assert.equal(counts?.length, 2, "oba liczniki operatorów mają pełny kontrast");
}

// ── 3. Cele dotykowe nie mniejsze niż 24 × 24 px ─────────────────────────
// Strzałki dni w Brygadach: `h-6 w-5` = 20 × 24 px. Szerokość musi pójść za
// wysokością (`w-6`), bo przy „A+” wysokość rośnie, a szerokość zostawała.
{
  const brigades = await read("src/components/BrigadesPanel.tsx");
  assert.doesNotMatch(
    brigades,
    /ctl-h-6 min-w-5 place-items-center/,
    "strzałki dni mają co najmniej 24 px szerokości (WCAG 2.5.8)",
  );
  assert.match(
    brigades,
    /className="grid ctl-h-6 min-w-6 place-items-center rounded text-mute/,
    "oba przyciski zmiany dnia są kwadratowe (min-w-6 przy ctl-h-6)",
  );
}

// ── 4. Każdy modal ma nazwę i rolę ────────────────────────────────────────
// `role="dialog"` bez `aria-label`/`aria-labelledby` to „pusty” dialog dla
// czytnika ekranu. Sprawdzamy oba warianty (`Dialog` i `Drawer`).
{
  const modals = await read("src/components/Modals.tsx");
  const dialogs = modals.match(/role="dialog"[\s\S]{0,120}?aria-modal="true"/g) ?? [];
  assert.ok(dialogs.length >= 2, "Dialog i Drawer mają `role=dialog` + `aria-modal`");
  assert.equal(
    (modals.match(/aria-label=\{label\}/g) ?? []).length >= 2,
    true,
    "oba warianty mają nazwę z propsa `label`",
  );
}

// ── 5. Etykieta wiersza szyny w jednej linii ─────────────────────────────
// Przy „A+” napisy łamały się na 3–4 wiersze, a ikona zostawała w pionie na
// środku wysokiego pudełka — panel wyglądał jak rozsypany. `truncate` trzyma
// stałą wysokość wiersza; pełna treść jest w `title`/`aria-label`.
{
  const sidebar = await read("src/components/MapInfoSidebar.tsx");
  assert.match(
    sidebar,
    /className="min-w-0 flex-1 truncate pr-2 text-sm2 font-semibold"/,
    "etykieta wiersza szyny ma `truncate` (bez zawijania na wiele linii przy „A+”)",
  );
  // Nazwa dostępna szyny nie może zależeć od przyciętego tekstu.
  assert.match(
    sidebar,
    /aria-label=\{ariaLabel \?\? label\}/,
    "szyna przyjmuje pełną nazwę niezależną od widocznego, uciętego tekstu",
  );
}

console.log("OK: a11y — nazwa zawiera widoczny tekst, kontrast liczników, cele 24 px");
