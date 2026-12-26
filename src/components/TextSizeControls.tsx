import { ALargeSmall } from "lucide-react";
import { cn } from "@/utils/cn";
import {
  TEXT_SCALE_LABELS,
  TEXT_SCALE_LEVELS,
  canStepTextScale,
  textScaleIndex,
  type TextScaleLevel,
} from "@/lib/textScale";

/**
 * Sterowanie rozmiarem tekstu („A−” / „A+”).
 *
 * Zgłoszenie (2026-12): interfejs był nieczytelny dla osób starszych — najwięcej
 * tekstu siedziało w stopniach 8–10 px, a rozrzut rozmiarów na jednym ekranie
 * dawał wrażenie „rozjazdu”. Skala bazowa została podniesiona i ściśnięta
 * (patrz `@theme` w `globals.css`), a te przyciski pozwalają dopasować
 * rozmiar do wzroku: jeden stopień w dół, trzy w górę.
 *
 * Przyciski znajdują się w dolnej części menu lub szyny.
 *
 * Znak „A+” / „A−” to zwykły tekst, nie ikona SVG: to utrwalony symbol
 * (serwisy publiczne, czytniki), a przy `font-black` jest czytelny bez
 * powiększania. `aria-label` nazywa akcję słowami.
 */
export type TextSizeStepDirection = 1 | -1;

export function TextSizeGlyph({
  direction,
  className,
}: {
  direction: TextSizeStepDirection;
  className?: string;
}) {
  /*
   * `leading-none` + `items-baseline` dawało linię o wysokości równej samemu
   * „A” (19,5 px przy „A+”), więc największe litery („+”, 16,5 px) wystawały
   * ponad linię i pudełko przycisku. `leading-tight` (1,25) obejmuje oba
   * stopnie, a `items-center` trzyma je w pionie — bez tego glify osuwały się
   * do dolnej krawędzi przy każdym stopniu skali.
   */
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex items-center font-black leading-tight tracking-tight", className)}
    >
      <span className="text-sm2">A</span>
      <span className="text-mini">{direction === 1 ? "+" : "−"}</span>
    </span>
  );
}

const STEP_LABELS: Record<TextSizeStepDirection, string> = {
  1: "Powiększ rozmiar tekstu",
  [-1]: "Zmniejsz rozmiar tekstu",
};

/**
 * Widoczny glif jako tekst dla czytnika: „A+”, „A−”.
 *
 * WCAG 2.5.3 (Label in Name): nazwa dostępna kontrolki musi **zawierać** jej
 * widoczny tekst. Samo `aria-label="Powiększ rozmiar tekstu"` przy widocznym
 * „A+” sprawiało, że użytkownik sterowania głosem mówił „A plus”, a przycisk
 * nie reagował (axe: `label-content-name-mismatch`). Teraz widoczny glif jest
 * w nazwie, a słowny opis zostaje na początku — czytnik ekranu czyta
 * „Powiększ rozmiar tekstu, A+”.
 */
export const STEP_GLYPHS: Record<TextSizeStepDirection, string> = {
  1: "A+",
  [-1]: "A−",
};

/**
 * Pełna nazwa dostępna przycisku kroku: „Powiększ rozmiar tekstu, A+ (teraz:
 * Średni)”. Jedno źródło dla szyny (`RailButton`) i paska telefonu, żeby oba
 * warianty nie rozjechały się w nazwie — oba mają ten sam widoczny glif.
 */
export function textSizeStepLabel(direction: TextSizeStepDirection, current: string): string {
  return `${STEP_LABELS[direction]}, ${STEP_GLYPHS[direction]} (teraz: ${current})`;
}

export function TextSizeStepButton({
  direction,
  textScale,
  onStep,
  size = "md",
  testId,
  className,
}: {
  direction: TextSizeStepDirection;
  textScale: TextScaleLevel;
  onStep: (delta: TextSizeStepDirection) => void;
  /** `md` — panel boczny (36 px), `sm` — górny pasek panelu (32 px). */
  size?: "sm" | "md";
  testId?: string;
  className?: string;
}) {
  const disabled = !canStepTextScale(textScale, direction);
  const current = TEXT_SCALE_LABELS[textScale];
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={textSizeStepLabel(direction, current)}
      title={`${STEP_LABELS[direction]} ${STEP_GLYPHS[direction]} (teraz: ${current})`}
      disabled={disabled}
      onClick={() => onStep(direction)}
      className={cn(
        "grid shrink-0 place-items-center text-ink-soft transition-colors hover:bg-soft hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-soft",
        // `ctl-h-*` zamiast `h-*`: przy „A+” glif „A” rośnie do 19,5 px i nie
        // mieścił się w 32 px pudełka (tekst wychodził poza przycisk).
        size === "md"
          ? "ctl-h-9 min-w-9 rounded-[10px] bg-soft/70"
          : "ctl-h-8 min-w-8 rounded-lg bg-soft/60",
        className,
      )}
    >
      <TextSizeGlyph direction={direction} />
    </button>
  );
}

/**
 * Pełny wiersz ustawienia do panelu głównego: ikona, nazwa, bieżący stopień
 * z pięcioma kropkami (wskaznik zakresu) i przyciski kroku.
 */
export function TextSizeControl({
  textScale,
  onStep,
}: {
  textScale: TextScaleLevel;
  onStep: (delta: TextSizeStepDirection) => void;
}) {
  const index = textScaleIndex(textScale);
  return (
    <div
      role="group"
      aria-label="Rozmiar tekstu"
      data-testid="text-size-control"
      className="flex items-center gap-3 rounded-[10px] px-2.5 py-2.5"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-soft text-brand-ink">
        <ALargeSmall className="h-4.5 w-4.5" strokeWidth={2} />
      </span>
      <div className="min-w-0 flex-1">
        <span className="block text-md font-bold text-ink">Rozmiar tekstu</span>
        <span className="mt-0.5 flex items-center gap-2 text-sm2 text-mute">
          <span data-testid="text-size-level" aria-live="polite">
            {TEXT_SCALE_LABELS[textScale]}
          </span>
          <span className="flex items-center gap-0.5" aria-hidden="true">
            {TEXT_SCALE_LEVELS.map((level, levelIndex) => (
              <span
                key={level}
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  levelIndex <= index ? "bg-brand" : "bg-line-strong",
                )}
              />
            ))}
          </span>
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <TextSizeStepButton
          direction={-1}
          textScale={textScale}
          onStep={onStep}
          testId="text-size-down"
        />
        <TextSizeStepButton
          direction={1}
          textScale={textScale}
          onStep={onStep}
          testId="text-size-up"
        />
      </div>
    </div>
  );
}
