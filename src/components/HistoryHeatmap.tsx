import { useMemo, useState } from "react";
import type { HourlyObservation } from "@/lib/analyticsHistoryStore";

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
    <section
      className="shrink-0 rounded-xl border border-line bg-surface p-3"
      data-testid="history-observation-heatmap"
    >
      <h3 className="text-2sm font-extrabold text-ink">Opóźnienia według dnia i godziny</h3>
      <p className="mt-1 text-tiny text-mute">
        Średnie z zapisanych obserwacji GPS. Puste pola oznaczają brak danych, nie brak kursów.
      </p>
      <div className="mt-2 max-h-80 overflow-auto">
        <table className="w-full min-w-[650px] border-separate border-spacing-1 text-center text-tiny">
          <thead>
            <tr>
              <th scope="col" className="text-left">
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
                <th scope="row" className="whitespace-nowrap text-left font-semibold">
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
                          className={`block h-5 w-full rounded-sm ${color} focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand`}
                          aria-label={description}
                          title={description}
                          onClick={() => setActive(description)}
                        />
                      ) : (
                        <div
                          className="h-5 rounded-sm bg-raised"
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
        {active || "Dotknij pola, aby zobaczyć szczegóły."}
      </p>
      <p className="mt-2 text-tiny text-mute">
        Ciemna zieleń: przed czasem · zielony: punktualnie · żółty: 1–3 min · pomarańczowy: 4–9 min
        · czerwony: 10+ min.
      </p>
    </section>
  );
}
