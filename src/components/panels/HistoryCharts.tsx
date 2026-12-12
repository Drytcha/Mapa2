import { useMemo } from "react";
import { cn } from "../../config/classMerge";
import {
  delayTone,
  groupByDay,
  groupByHour,
  heatmapCells,
  summarizeDelays,
  TONE_BG,
  type HistoryInsightRecord,
} from "../../lib/core/historyInsights";

/** Cztery karty podsumowania — liczba kursów, punktualność, średnia, P90. */
export function HistoryStats({ records }: { records: readonly HistoryInsightRecord[] }) {
  const s = useMemo(() => summarizeDelays(records), [records]);
  const items: Array<{ label: string; value: string }> = [
    { label: "Kursy", value: String(s.count) },
    { label: "Na czas (≤3 min)", value: s.withDelay ? `${s.onTimePct}%` : "—" },
    { label: "Śr. opóźnienie", value: s.withDelay ? `${s.average} min` : "—" },
    { label: "P90", value: s.withDelay ? `${s.p90} min` : "—" },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="history-stats">
      {items.map((it) => (
        <div key={it.label} className="rounded-[10px] border border-white/10 bg-white/5 px-3 py-2">
          <p className="text-tiny text-slate-400">{it.label}</p>
          <p className="text-lg2 font-bold text-slate-100">{it.value}</p>
        </div>
      ))}
    </div>
  );
}

/** Ciepła mapa: dzień × godzina, średnie opóźnienie z zapisanych obserwacji. */
export function HistoryHeatmap({ records }: { records: readonly HistoryInsightRecord[] }) {
  const rows = useMemo(() => {
    const cells = heatmapCells(records);
    return [...cells.entries()].sort(([a], [b]) => b.localeCompare(a)).slice(0, 31);
  }, [records]);
  if (!rows.length) return null;
  return (
    <section
      className="rounded-[10px] border border-white/10 bg-white/5 p-3"
      data-testid="history-heatmap"
    >
      <p className="text-body font-semibold">Opóźnienia według dnia i godziny</p>
      <p className="mt-0.5 text-tiny text-slate-500">
        Średnie z zapisanych obserwacji. Puste pola = brak danych, nie brak kursów.
      </p>
      <div className="mt-2 max-h-72 overflow-auto">
        <table className="w-full min-w-[640px] border-separate border-spacing-1 text-center text-tiny">
          <thead>
            <tr>
              <th scope="col" className="text-left text-slate-400">
                Dzień
              </th>
              {Array.from({ length: 24 }, (_, h) => (
                <th key={h} scope="col" className="font-normal text-slate-500">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([date, hours]) => (
              <tr key={date}>
                <th
                  scope="row"
                  className="whitespace-nowrap text-left font-semibold text-slate-300"
                >
                  {date.slice(5)}
                </th>
                {Array.from({ length: 24 }, (_, h) => {
                  const cell = hours.get(h);
                  const avg = cell ? Math.round(cell.avgDelay * 10) / 10 : null;
                  return (
                    <td key={h} className="p-0">
                      <div
                        className={cn("h-6 min-w-[20px] rounded-[4px]", TONE_BG[delayTone(avg)])}
                        title={
                          cell
                            ? `${date} · ${String(h).padStart(2, "0")}:00 — śr. ${avg} min (n=${cell.count})`
                            : `${date} · ${String(h).padStart(2, "0")}:00 — brak danych`
                        }
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Wykres dzienny: liczba kursów (wysokość) + kolor od średniego opóźnienia. */
export function HistoryDayChart({
  records,
  selectedDay,
  onSelectDay,
}: {
  records: readonly HistoryInsightRecord[];
  selectedDay: string | null;
  onSelectDay: (day: string | null) => void;
}) {
  const days = useMemo(() => groupByDay(records), [records]);
  if (!days.length) return null;
  const max = Math.max(1, ...days.map((d) => d.count));
  return (
    <section
      className="rounded-[10px] border border-white/10 bg-white/5 p-3"
      data-testid="history-day-chart"
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-body font-semibold">Kursy wg dnia</p>
        <p className="text-tiny text-slate-500">Kliknij dzień, aby odfiltrować listę</p>
      </div>
      <div className="mt-3 flex h-28 items-end gap-1 overflow-x-auto">
        {days.map((d) => (
          <button
            key={d.date}
            type="button"
            onClick={() => onSelectDay(selectedDay === d.date ? null : d.date)}
            title={`${d.date} — ${d.count} kursów${
              d.avgDelay !== null ? `, śr. opóźnienie ${d.avgDelay} min` : ""
            }`}
            className={cn(
              "flex h-full min-w-[26px] flex-1 flex-col items-center justify-end gap-1 rounded-[6px] px-0.5 pt-1",
              selectedDay && selectedDay !== d.date && "opacity-40",
            )}
          >
            <span className="text-tiny text-slate-400">{d.count}</span>
            <div
              className={cn("w-full rounded-t-[4px]", TONE_BG[delayTone(d.avgDelay)])}
              style={{ height: `${Math.max(8, (d.count / max) * 100)}%` }}
            />
            <span className="text-tiny text-slate-500">{d.date.slice(5)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Histogram godzinowy z zakresem (od–do, z obsługą zakresu nocnego). */
export function HistoryHourFilter({
  records,
  from,
  to,
  onChange,
}: {
  records: readonly HistoryInsightRecord[];
  from: number;
  to: number;
  onChange: (from: number, to: number) => void;
}) {
  const hours = useMemo(() => groupByHour(records), [records]);
  const max = Math.max(1, ...hours);
  const inRange = (h: number) => (from <= to ? h >= from && h <= to : h >= from || h <= to);
  return (
    <section
      className="rounded-[10px] border border-white/10 bg-white/5 p-3"
      data-testid="history-hour-filter"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-body font-semibold">Zakres godzin</p>
        <p className="text-tiny text-slate-500">
          {from === 0 && to === 23
            ? "cały dzień"
            : `${String(from).padStart(2, "0")}:00–${String(to).padStart(2, "0")}:00`}
          {from > to ? " (przez północ)" : ""}
        </p>
      </div>
      <div className="mt-2 flex h-16 items-end gap-[3px]">
        {hours.map((count, h) => (
          <div
            key={h}
            title={`${String(h).padStart(2, "0")}:00 — ${count}`}
            className={cn(
              "flex-1 rounded-t-[3px]",
              inRange(h) ? "bg-emerald-500/70" : "bg-white/10",
              count === 0 && "bg-white/5",
            )}
            style={{ height: `${Math.max(4, (count / max) * 100)}%` }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-tiny text-slate-500">
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>23</span>
      </div>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-mini text-slate-300">
          Od
          <input
            type="range"
            min={0}
            max={23}
            value={from}
            aria-label="Godzina od"
            onChange={(e) => onChange(Number(e.target.value), to)}
            className="h-6 flex-1 accent-emerald-500"
          />
          <span className="w-6 text-right font-bold text-slate-100">
            {String(from).padStart(2, "0")}
          </span>
        </label>
        <label className="flex items-center gap-2 text-mini text-slate-300">
          Do
          <input
            type="range"
            min={0}
            max={23}
            value={to}
            aria-label="Godzina do"
            onChange={(e) => onChange(from, Number(e.target.value))}
            className="h-6 flex-1 accent-emerald-500"
          />
          <span className="w-6 text-right font-bold text-slate-100">
            {String(to).padStart(2, "0")}
          </span>
        </label>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {(
          [
            ["Cały dzień", 0, 23],
            ["Rano (6–10)", 6, 10],
            ["Dzień (10–16)", 10, 16],
            ["Wieczór (16–22)", 16, 22],
          ] as Array<[string, number, number]>
        ).map(([label, f, t]) => (
          <button
            key={label}
            type="button"
            onClick={() => onChange(f, t)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-tiny",
              from === f && to === t
                ? "border-emerald-500/60 bg-emerald-600/25 text-emerald-200"
                : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10",
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
