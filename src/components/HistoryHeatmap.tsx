import { useMemo, useState } from "react";
import type { HourlyObservation } from "@/lib/analyticsHistoryStore";
import { StatCard, StatsLegend } from "./StatsKit";

/*
 * Pasma kolorów komórek — te same progi, co przy wykresie godzinowym, żeby
 * legenda pod siatką miała sens: ciemna zieleń = przed czasem, limonka =
 * punktualnie, bursztyn/oranż = spóźnienia, czerwień = poważne opóźnienia.
 */
const CELL_BANDS = [
  { key: "early", label: "Przed czasem", color: "#15803d" },
  { key: "onTime", label: "Punktualnie", color: "#10b981" },
  { key: "small", label: "1–3 min", color: "#fbbf24" },
  { key: "late", label: "4–9 min", color: "#f97316" },
  { key: "veryLate", label: "10+ min", color: "#dc2626" },
] as const;

/** Komórki opisują wyłącznie dostępne obserwacje, nie przystanki ani pełne kursy. */
export default function HistoryHeatmap({ samples }: { samples: readonly HourlyObservation[] }) {
  const [active, setActive] = useState("");
  const rows = useMemo(() => {
    const days = new Map<string, Map<number, { total: number; count: number }>>();
    for (const sample of samples) {
      if (!Number.isFinite(sample.delayMin) || sample.hour < 0 || sample.hour > 23) continue;
      const hours = days.get(sample.dateId) ?? new Map();
      const cell = hours.get(sample.hour) ?? { total: 0, count: 0 };
      cell.total += sample.delayMin;
      cell.count++;
      hours.set(sample.hour, cell);
      days.set(sample.dateId, hours);
    }
    return [...days.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [samples]);
  if (!rows.length) return null;
  return (
    <StatCard
      testId="history-observation-heatmap"
      title="Opóźnienia według dnia i godziny"
      subtitle="Średnia z obserwacji w danej godzinie"
    >
      <div className="max-h-80 overflow-auto">
        <table className="w-full min-w-[650px] border-separate border-spacing-[3px] text-center text-tiny">
          <thead>
            <tr className="text-2xs font-bold uppercase tracking-wider text-mute">
              <th scope="col" className="sticky left-0 z-10 bg-surface text-left">
                Dzień
              </th>
              {Array.from({ length: 24 }, (_, h) => (
                <th scope="col" key={h}>
                  {String(h).padStart(2, "0")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([date, hours]) => (
              <tr key={date}>
                <th
                  scope="row"
                  className="metric sticky left-0 z-10 whitespace-nowrap bg-surface text-left text-tiny font-semibold text-ink-soft"
                >
                  {date}
                </th>
                {Array.from({ length: 24 }, (_, h) => {
                  const cell = hours.get(h);
                  const average = cell ? cell.total / cell.count : null;
                  const color =
                    average === null
                      ? "bg-raised"
                      : average < -1
                        ? "bg-green-800"
                        : average <= 0
                          ? "bg-emerald-500"
                          : average <= 3
                            ? "bg-amber-400"
                            : average <= 9
                              ? "bg-orange-500"
                              : "bg-red-600";
                  const description = `${date}, ${String(h).padStart(2, "0")}:00: ${cell ? `średnio ${(cell.total / cell.count).toFixed(1)} min, ${cell.count} obserwacji` : "brak danych"}`;
                  return (
                    <td key={h} className="p-0">
                      {cell ? (
                        <button
                          type="button"
                          className={`block h-5 w-full rounded-[4px] ${color} transition-transform hover:scale-[1.15] focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand`}
                          aria-label={description}
                          title={description}
                          onClick={() => setActive(description)}
                        />
                      ) : (
                        <div
                          className="h-5 rounded-[4px] bg-raised ring-1 ring-line/40 ring-inset"
                          title={description}
                          aria-label={description}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-tiny font-bold text-ink" role="status">
        {active || "Dotknij pola."}
      </p>
      <StatsLegend
        className="mt-2"
        entries={CELL_BANDS.map((band) => ({
          key: band.key,
          label: band.label,
          color: band.color,
        }))}
      />
    </StatCard>
  );
}
