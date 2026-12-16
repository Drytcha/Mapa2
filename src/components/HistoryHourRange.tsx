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
    <div className="space-y-3" data-testid="history-hour-range">
      <div className="flex justify-between gap-2 text-2sm font-bold text-ink">
        <span>Pora dnia</span>
        <span>
          {from === 0 && to === 24
            ? "Cały dzień"
            : `${String(from).padStart(2, "0")}:00 – ${String(to).padStart(2, "0")}:00`}
        </span>
      </div>
      <div className="px-3">
        <div
          className="flex h-16 items-end gap-px"
          aria-label="Liczba obserwacji w poszczególnych godzinach"
        >
          {Array.from({ length: 24 }, (_, hour) => (
            <div
              key={hour}
              title={`${String(hour).padStart(2, "0")}:00: ${counts[hour] || 0} obserwacji`}
              className={cn("flex-1 rounded-t-sm", selected(hour) ? "bg-brand" : "bg-mute/40")}
              style={{
                height: counts[hour] ? `${Math.max(5, (counts[hour] / max) * 100)}%` : "2px",
                opacity: counts[hour] ? 1 : 0.35,
              }}
            />
          ))}
        </div>
        <div
          ref={track}
          className="relative mt-2 h-8 touch-none"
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
          <div className="pointer-events-none absolute inset-x-0 top-3.5 h-1 rounded bg-mute/40" />
          {(from < to
            ? [[from, to]]
            : [
                [0, to],
                [from, 24],
              ]
          ).map(([start, end]) => (
            <div
              key={start}
              className="pointer-events-none absolute top-3.5 h-1 rounded bg-brand"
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
              className="absolute top-0 h-8 w-8 -translate-x-1/2 rounded-full border-2 border-brand bg-surface shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
              style={{ left: `${((which === "from" ? from : to) / 24) * 100}%` }}
            />
          ))}
        </div>
        <div className="flex justify-between text-tiny font-bold text-mute">
          {["00", "06", "12", "18", "24"].map((h) => (
            <span key={h}>{h}</span>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap justify-center gap-1">
        {Object.entries(HISTORY_HOUR_PRESETS).map(([id, preset]) => (
          <button
            key={id}
            title={preset.label}
            type="button"
            aria-pressed={from === preset.fromHour && to === preset.toHour}
            onClick={() => onChange(preset.fromHour, preset.toHour)}
            className={cn(
              "rounded-lg px-2 py-1.5 text-tiny font-bold",
              from === preset.fromHour && to === preset.toHour
                ? "bg-brand text-on-brand"
                : "bg-raised text-ink hover:bg-soft",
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
        ))}
      </div>
      <p className="text-tiny text-mute">
        Słupki pokazują liczbę zapisanych obserwacji, nie liczbę kursów.
      </p>
    </div>
  );
}
