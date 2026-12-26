import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/utils/cn";

/**
 * Klocki wyglądu paneli statystyk (Analityka + Historia).
 *
 * Powstały przy porządkowaniu panelu „Analityka” (2026-12): każda sekcja miała
 * własne `rounded-xl border border-line p-2.5/3` i własny rozmiar nagłówka,
 * więc ekran wyglądał jak zlepka kart z trzech różnych aplikacji. Tutaj jest
 * jedno miejsce na promień, obramowanie, padding i typografię nagłówka —
 * zmiana proporcji wygląda tak samo we wszystkich sekcjach.
 *
 * Kolorystyka zostaje firmowa (limonkowo-zielony akcent Mapa2), a nie
 * przejęta z wzorca: karty są ciemniejsze od tła, z jaśniejszym obramowaniem
 * i dużymi liczbami, jak w mobilnych statystykach komunikacji miejskiej.
 */

export interface StatCardProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  testId?: string;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

/** Karta sekcji: zaokrąglenie 2xl, delikatne obramowanie, nagłówek + treść. */
export function StatCard({
  title,
  subtitle,
  action,
  testId,
  className,
  bodyClassName,
  children,
}: StatCardProps) {
  return (
    <section
      data-testid={testId}
      className={cn(
        "shrink-0 overflow-hidden rounded-2xl border border-line/70 bg-surface shadow-[0_1px_0_rgb(255_255_255/0.03)_inset]",
        className,
      )}
    >
      {(title || action) && (
        <header className="flex items-start justify-between gap-2 px-3.5 pt-3">
          <div className="min-w-0">
            {title ? (
              <h3 className="text-lg2 font-extrabold leading-tight tracking-[-0.01em] text-ink">
                {title}
              </h3>
            ) : null}
            {subtitle ? <p className="mt-0.5 text-2sm leading-snug text-mute">{subtitle}</p> : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </header>
      )}
      <div className={cn("px-3.5 pb-3.5", title ? "pt-2.5" : "pt-3.5", bodyClassName)}>
        {children}
      </div>
    </section>
  );
}

export interface StatTileProps {
  label: ReactNode;
  value: ReactNode;
  caption?: ReactNode;
  /** Klasa koloru liczby (np. `text-brand-ink`, `text-warning`). */
  tone?: string;
  testId?: string;
}

/** Kafelek liczby: etykieta, duża wartość, drobny podpis. */
export function StatTile({ label, value, caption, tone, testId }: StatTileProps) {
  return (
    <div
      data-testid={testId}
      className="min-w-0 rounded-xl bg-raised/70 px-3 py-2.5 ring-1 ring-line/60 ring-inset"
    >
      <p className="text-2sm font-semibold leading-tight text-mute">{label}</p>
      <p className={cn("metric mt-1 text-2xl2 font-extrabold leading-none", tone ?? "text-ink")}>
        {value}
      </p>
      {caption ? <p className="mt-1 text-mini leading-snug text-mute">{caption}</p> : null}
    </div>
  );
}

/** Siatka kafelków — dwie kolumny, większe odstępy między wierszami. */
export function StatTiles({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-2 gap-2", className)}>{children}</div>;
}

/** Kwadratowa kropka legendy wykresu (kolor podany wprost, jak w SVG). */
export function LegendDot({ color, className }: { color: string; className?: string }) {
  const style: CSSProperties = { backgroundColor: color };
  return (
    <span
      aria-hidden="true"
      style={style}
      className={cn("inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]", className)}
    />
  );
}

export interface LegendEntry {
  key: string;
  label: string;
  color: string;
  /** Dopisek po prawej (np. udział procentowy). */
  note?: string;
}

/** Legenda w dwóch kolumnach — jak w pasku rozkładu opóźnień. */
export function StatsLegend({
  entries,
  className,
}: {
  entries: readonly LegendEntry[];
  className?: string;
}) {
  return (
    <ul className={cn("grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-2", className)}>
      {entries.map((entry) => (
        <li key={entry.key} className="flex min-w-0 items-baseline gap-1.5 text-tiny text-ink-soft">
          <LegendDot color={entry.color} className="translate-y-px" />
          <span className="min-w-0 flex-1 truncate" title={entry.label}>
            {entry.label}
          </span>
          {entry.note ? (
            <span className="metric shrink-0 font-extrabold text-ink">{entry.note}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
