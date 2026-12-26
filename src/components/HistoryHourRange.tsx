import { useRef } from "react";
import type { PointerEvent, KeyboardEvent } from "react";
import { HISTORY_HOUR_PRESETS } from "@/lib/historyRange";
import { cn } from "@/utils/cn";

interface Props {
  from: number;
  to: number;
  counts: number[];
  onChange: (from: number, to: number) => void;
}

/**
 * „Pora dnia”: histogram obserwacji + dwuuchwytowy suwak godzin.
 *
 * Wygląd (2026-12): słupki są wyższe i zaokrąglone, aktywny zakres świeci
 * firmowym akcentem, a uchwyty to białe kółka z obwódką — czyli dokładnie ten
 * wzorzec, po którym od razu widać, że przesuwa się zakres, a nie pojedynczą
 * godzinę. Zachowanie (pointer capture, klawiatura, `role="slider"`) bez zmian.
 */
export default function HistoryHourRange({ from, to, counts, onChange }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const max = Math.max(1, ...counts);
  const selected = (hour: number) =>
    from < to ? hour >= from && hour < to : hour >= from || hour < to;
  const update = (which: "from" | "to", value: number) => {
    const hour = Math.round(value);
    if (which === "from") onChange(Math.max(0, Math.min(23, hour === to ? to - 1 : hour)), to);
    else onChange(from, Math.max(1, Math.min(24, hour === from ? from + 1 : hour)));
  };
  const pointer = (e: PointerEvent<HTMLDivElement>, which: "from" | "to") => {
    const rect = track.current?.getBoundingClientRect();
    if (rect && rect.width) update(which, ((e.clientX - rect.left) / rect.width) * 24);
  };
  const key = (e: KeyboardEvent<HTMLButtonElement>, which: "from" | "to") => {
    const current = which === "from" ? from : to;
    const value =
      e.key === "Home"
        ? which === "from"
          ? 0
          : 1
        : e.key === "End"
          ? which === "from"
            ? 23
            : 24
          : e.key === "ArrowRight" || e.key === "ArrowUp"
            ? current + 1
            : e.key === "ArrowLeft" || e.key === "ArrowDown"
              ? current - 1
              : null;
    if (value !== null) {
      e.preventDefault();
      update(which, value);
    }
  };
  return (
    <div className="space-y-2.5" data-testid="history-hour-range">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-2sm font-extrabold text-ink">Pora dnia</span>
        <span className="metric text-2sm font-bold text-brand-ink">
          {from === 0 && to === 24
            ? "Cały dzień"
            : `${String(from).padStart(2, "0")}:00 – ${String(to).padStart(2, "0")}:00`}
        </span>
      </div>
      <div className="rounded-xl bg-raised/60 px-2 pb-2 pt-3 ring-1 ring-line/50 ring-inset">
        <div
          className="flex h-20 items-end gap-[2px] px-1"
          aria-label="Liczba obserwacji w poszczególnych godzinach"
        >
          {Array.from({ length: 24 }, (_, hour) => (
            <div
              key={hour}
              title={`${String(hour).padStart(2, "0")}:00: ${counts[hour] || 0} obserwacji`}
              className={cn(
                "flex-1 rounded-t-[3px] transition-colors",
                selected(hour) ? "bg-brand" : "bg-mute/30",
              )}
              style={{
                height: counts[hour] ? `${Math.max(6, (counts[hour] / max) * 100)}%` : "2px",
                opacity: counts[hour] ? 1 : 0.4,
              }}
            />
          ))}
        </div>
        <div
          ref={track}
          className="relative mt-1 h-9 touch-none"
          onPointerDown={(e) => {
            if (e.target !== e.currentTarget) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const h = ((e.clientX - rect.left) / rect.width) * 24;
            const which = Math.abs(h - from) <= Math.abs(h - to) ? "from" : "to";
            e.currentTarget.setPointerCapture(e.pointerId);
            e.currentTarget.dataset.drag = which;
            pointer(e, which);
          }}
          onPointerMove={(e) => {
            const which = e.currentTarget.dataset.drag;
            if (
              e.currentTarget.hasPointerCapture(e.pointerId) &&
              (which === "from" || which === "to")
            )
              pointer(e, which);
          }}
          onPointerUp={(e) => {
            delete e.currentTarget.dataset.drag;
          }}
          onPointerCancel={(e) => {
            delete e.currentTarget.dataset.drag;
          }}
        >
          <div className="pointer-events-none absolute inset-x-0 top-4 h-1 rounded-full bg-mute/30" />
          {(from < to
            ? [[from, to]]
            : [
                [0, to],
                [from, 24],
              ]
          ).map(([start, end]) => (
            <div
              key={start}
              className="pointer-events-none absolute top-4 h-1 rounded-full bg-brand"
              style={{ left: `${(start / 24) * 100}%`, width: `${((end - start) / 24) * 100}%` }}
            />
          ))}
          {(["from", "to"] as const).map((which) => (
            <button
              key={which}
              type="button"
              role="slider"
              aria-label={which === "from" ? "Początek zakresu godzin" : "Koniec zakresu godzin"}
              aria-valuemin={which === "from" ? 0 : 1}
              aria-valuemax={which === "from" ? 23 : 24}
              aria-valuenow={which === "from" ? from : to}
              aria-valuetext={`${String(which === "from" ? from : to).padStart(2, "0")}:00`}
              onKeyDown={(e) => key(e, which)}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  const rect = track.current?.getBoundingClientRect();
                  if (rect && rect.width)
                    update(which, ((e.clientX - rect.left) / rect.width) * 24);
                }
              }}
              className="absolute top-0 h-9 w-9 -translate-x-1/2 rounded-full border-[3px] border-brand bg-surface shadow-md transition-transform focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand active:scale-95"
              style={{ left: `${((which === "from" ? from : to) / 24) * 100}%` }}
            />
          ))}
        </div>
        <div className="flex justify-between px-1 text-2xs font-bold text-mute">
          {["00", "06", "12", "18", "24"].map((h) => (
            <span key={h}>{h}</span>
          ))}
        </div>
      </div>
      <div className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1">
        {Object.entries(HISTORY_HOUR_PRESETS).map(([id, preset]) => {
          const isActive = from === preset.fromHour && to === preset.toHour;
          return (
            <button
              key={id}
              title={preset.label}
              type="button"
              aria-pressed={isActive}
              onClick={() => onChange(preset.fromHour, preset.toHour)}
              className={cn(
                "ctl-h-8 shrink-0 items-center whitespace-nowrap rounded-full px-3 py-1 text-tiny font-bold transition-colors",
                isActive
                  ? "bg-brand text-on-brand"
                  : "bg-raised text-ink-soft hover:bg-soft hover:text-ink",
              )}
            >
              {
                (
                  {
                    all: "Cały dzień",
                    morning: "Szczyt poranny",
                    daytime: "Dzień",
                    afternoon: "Szczyt popołudniowy",
                    evening: "Wieczór",
                  } as Record<string, string>
                )[id]
              }
            </button>
          );
        })}
      </div>
      <p className="text-tiny text-mute">Obserwacje, nie kursy.</p>
    </div>
  );
}
