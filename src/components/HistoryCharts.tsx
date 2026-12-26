import { useEffect, useMemo, useRef, useState } from "react";
import {
  formatLocalDateId,
  matchesTimeOfDay,
  shiftDateIdDays,
  type HourlyObservation,
  type HistoricalTripRecord,
  type TimeOfDayFilter,
} from "@/lib/analyticsHistoryStore";
import { filterHistory, historyDelayDistribution, summarizeDelay } from "@/lib/historyInsights";

export default function HistoryCharts({
  records,
  hourlyRecords = [],
  days,
  line,
  timeOfDay,
  onSelectLine,
  selectedHour,
  onSelectHour,
  onSelectDay,
}: {
  records: readonly HistoricalTripRecord[];
  hourlyRecords?: readonly HourlyObservation[];
  days: number;
  line: string;
  timeOfDay: TimeOfDayFilter;
  onSelectLine: (line: string) => void;
  selectedHour: number | null;
  onSelectHour: (hour: number | null) => void;
  onSelectDay?: (date: string) => void;
}) {
  const [activeHour, setActiveHour] = useState<number | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(720);
  useEffect(() => {
    const element = chartRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setChartWidth(Math.max(720, entry.contentRect.width)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const data = useMemo(() => {
    const filtered = filterHistory(records, days, line, timeOfDay);
    const daysMap = new Map<string, HistoricalTripRecord[]>();
    const hoursMap = new Map<number, Array<{ lastDelayMin: number }>>();
    const linesMap = new Map<string, HistoricalTripRecord[]>();
    for (const r of filtered) {
      const add = <K,>(map: Map<K, HistoricalTripRecord[]>, key: K) => {
        const group = map.get(key) ?? [];
        group.push(r);
        map.set(key, group);
      };
      add(daysMap, r.dateId);
      add(linesMap, r.line);
    }
    const end = formatLocalDateId(Date.now());
    const start = shiftDateIdDays(end, -(days - 1));
    for (const sample of hourlyRecords) {
      if (
        sample.dateId < start ||
        sample.dateId > end ||
        (line !== "all" && sample.line !== line) ||
        !matchesTimeOfDay(sample.hour, timeOfDay)
      )
        continue;
      const group = hoursMap.get(sample.hour) ?? [];
      group.push({ lastDelayMin: sample.delayMin });
      hoursMap.set(sample.hour, group);
    }
    return {
      day: [...daysMap]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, items]) => ({
          date,
          ...summarizeDelay(items),
          distribution: historyDelayDistribution(items),
        })),
      hour: [...hoursMap]
        .sort(([a], [b]) => a - b)
        .map(([hour, items]) => ({ hour, ...summarizeDelay(items) })),
      lines: [...linesMap]
        .map(([name, items]) => ({
          name,
          ...summarizeDelay(items),
          distribution: historyDelayDistribution(items),
        }))
        .sort(
          (a, b) => a.onTime - b.onTime || a.name.localeCompare(b.name, "pl", { numeric: true }),
        ),
    };
  }, [records, hourlyRecords, days, line, timeOfDay]);
  const maxDelay = Math.max(1, ...data.hour.map((h) => Math.max(h.p90, h.average)));
  const active = data.hour.find((item) => item.hour === activeHour);
  const buckets = [
    { key: "early", label: "Przed czasem (co najmniej 2 min)", color: "#15803d" },
    { key: "onTime", label: "Od 1 min przed czasem do punktualnie", color: "#10b981" },
    { key: "smallDelay", label: "Opóźnienie 1–3 min (w normie)", color: "#fbbf24" },
    { key: "late4to9", label: "Opóźnienie 4–9 min", color: "#f97316" },
    { key: "late10to14", label: "Opóźnienie 10–14 min", color: "#ef4444" },
    { key: "late15plus", label: "Opóźnienie co najmniej 15 min", color: "#991b1b" },
  ] as const;
  const plotWidth = chartWidth - 80;
  const x = (hour: number) => 52 + (hour * plotWidth) / 23;
  const y = (value: number) => 240 - (Math.max(0, value) / maxDelay) * 210;
  const point = (hour: number, value: number) => `${x(hour)},${y(value)}`;
  return (
    <>
      <section
        className="shrink-0 rounded-xl border border-line bg-surface p-3"
        data-testid="history-daily-chart"
      >
        <h3 className="text-2sm font-extrabold">Punktualność według dni</h3>
        <p className="mt-1 text-mini text-mute">
          Udział obserwacji w każdej grupie opóźnień. Dotknij słupka, aby wybrać dzień.
        </p>
        <div className="mt-3 flex h-36 items-end gap-1 overflow-x-auto border-b border-line">
          {data.day.map((d) => (
            <button
              type="button"
              key={d.date}
              onClick={() => onSelectDay?.(d.date)}
              disabled={!onSelectDay}
              className="flex h-full min-w-7 flex-1 flex-col-reverse justify-start overflow-hidden rounded-t focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
              aria-label={`${d.date}: ${d.onTime}% punktualnie, ${d.count} obserwacji`}
              title={`${d.date}: ${d.onTime}% punktualnie, ${d.count} obserwacji`}
            >
              {buckets.map((bucket) => (
                <span
                  key={bucket.key}
                  style={{
                    height: `${d.count ? (d.distribution[bucket.key] / d.count) * 100 : 0}%`,
                    backgroundColor: bucket.color,
                  }}
                  className="w-full"
                />
              ))}
            </button>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-tiny text-mute">
          <span>{data.day[0]?.date}</span>
          <span>{data.day.at(-1)?.date}</span>
        </div>
        <ul className="mt-2 grid grid-cols-1 gap-x-3 gap-y-0.5 text-tiny text-ink-soft sm:grid-cols-2">
          {buckets.map((bucket) => (
            <li key={bucket.key} className="flex items-baseline gap-1.5">
              <span aria-hidden="true" style={{ color: bucket.color }}>
                ●
              </span>
              <span className="truncate">{bucket.label}</span>
            </li>
          ))}
        </ul>
      </section>
      <section
        className="shrink-0 rounded-xl border border-line bg-surface p-3"
        data-testid="history-hourly-chart"
      >
        <h3 className="text-2sm font-extrabold">Opóźnienia według godziny</h3>
        <p className="mt-1 text-mini text-mute">
          Średnie opóźnienie w każdej godzinie. Dotknij wykresu, aby zobaczyć szczegóły.
        </p>
        <details className="mt-1 text-tiny text-mute">
          <summary className="cursor-pointer font-bold text-brand-ink">
            Jak czytać ten wykres
          </summary>
          <p className="mt-1">
            Ostatni zapis opóźnienia każdego pojazdu w danej godzinie. Starsze dane zawierają tylko
            pierwszą i ostatnią obserwację kursu, brakujące godziny nie są interpolowane. Wartości
            przed czasem pokazano na poziomie 0.
          </p>
        </details>
        <details className="mt-2" open={selectedHour !== null}>
          <summary className="cursor-pointer text-tiny font-bold text-brand-ink">
            Filtr pojedynczej godziny
          </summary>
          <div className="mt-2 flex flex-wrap gap-1" aria-label="Filtr godzin obserwacji">
            <button
              type="button"
              aria-pressed={selectedHour === null}
              onClick={() => onSelectHour(null)}
              className="rounded border border-line bg-raised px-2 py-1 text-tiny font-bold"
            >
              Wszystkie
            </button>
            {Array.from({ length: 24 }, (_, hour) => {
              const h = data.hour.find((item) => item.hour === hour);
              return (
                <button
                  key={hour}
                  disabled={!h}
                  title={!h ? "Brak zapisanych obserwacji w tej godzinie" : undefined}
                  type="button"
                  aria-pressed={selectedHour === hour}
                  onClick={() => onSelectHour(hour)}
                  className={
                    selectedHour === hour
                      ? "rounded bg-brand px-2 py-1 text-tiny font-bold text-on-brand"
                      : "rounded border border-line bg-raised px-2 py-1 text-tiny font-bold disabled:opacity-40"
                  }
                >
                  {String(hour).padStart(2, "0")}:00
                </button>
              );
            })}
          </div>
        </details>
        <div
          className="mt-2 w-full overflow-x-auto"
          aria-label="Wykres godzinowy, przewijany poziomo"
        >
          <div
            ref={chartRef}
            className="relative min-w-[720px]"
            onPointerLeave={(event) => {
              if (event.pointerType === "mouse") setActiveHour(null);
            }}
          >
            <svg
              viewBox={`0 0 ${chartWidth} 280`}
              className="block h-[280px] w-full"
              role="img"
              aria-label="Średnie opóźnienie i 90 percentyl według godziny"
            >
              {[0, 0.5, 1].map((f) => (
                <g key={f}>
                  <line
                    x1="52"
                    x2={chartWidth - 28}
                    y1={240 - f * 210}
                    y2={240 - f * 210}
                    stroke="currentColor"
                    opacity="0.2"
                  />
                  <text x="0" y={244 - f * 210} fill="currentColor" fontSize="12">
                    {Math.round(maxDelay * f * 10) / 10}m
                  </text>
                </g>
              ))}
              {data.hour.map((h) => (
                <g key={h.hour}>
                  <circle cx={x(h.hour)} cy={y(h.average)} r="3" fill="#2563eb">
                    <title>{`${h.hour}:00 średnia ${h.average} min (${h.count} obserwacji)`}</title>
                  </circle>
                  <circle cx={x(h.hour)} cy={y(h.p90)} r="3" fill="#d99400">
                    <title>{`${h.hour}:00 90%: ${h.p90} min`}</title>
                  </circle>
                </g>
              ))}
              {data.hour.slice(1).map((h, i) => {
                const prev = data.hour[i];
                return h.hour === prev.hour + 1 ? (
                  <g key={h.hour}>
                    <line
                      x1={point(prev.hour, prev.average).split(",")[0]}
                      y1={point(prev.hour, prev.average).split(",")[1]}
                      x2={point(h.hour, h.average).split(",")[0]}
                      y2={point(h.hour, h.average).split(",")[1]}
                      stroke="#2563eb"
                      strokeWidth="2"
                    />
                    <line
                      x1={point(prev.hour, prev.p90).split(",")[0]}
                      y1={point(prev.hour, prev.p90).split(",")[1]}
                      x2={point(h.hour, h.p90).split(",")[0]}
                      y2={point(h.hour, h.p90).split(",")[1]}
                      stroke="#d99400"
                      strokeWidth="2"
                      strokeDasharray="4 3"
                    />
                  </g>
                ) : null;
              })}
              {data.hour.map((h) => (
                <rect
                  key={`hit-${h.hour}`}
                  x={x(h.hour) - plotWidth / 46}
                  y="20"
                  width={plotWidth / 23}
                  height="230"
                  fill="transparent"
                  tabIndex={0}
                  role="button"
                  aria-label={`${String(h.hour).padStart(2, "0")}:00, średnie opóźnienie ${h.average} min, 90% w granicach ${h.p90} min, punktualnie ${h.onTime}%, ${h.count} obserwacji`}
                  onPointerEnter={(event) => {
                    if (event.pointerType === "mouse") setActiveHour(h.hour);
                  }}
                  onFocus={() => setActiveHour(h.hour)}
                  onBlur={() => setActiveHour(null)}
                  onClick={() => setActiveHour(h.hour)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setActiveHour(h.hour);
                    } else if (event.key === "Escape") setActiveHour(null);
                  }}
                />
              ))}
              {Array.from({ length: 24 }, (_, h) => h).map((h) => (
                <text
                  key={h}
                  x={x(h)}
                  y="262"
                  textAnchor="middle"
                  fill="currentColor"
                  fontSize="10"
                >
                  {String(h).padStart(2, "0")}:00
                </text>
              ))}
            </svg>
            {active && (
              <div
                role="status"
                data-testid="history-hour-details"
                className="pointer-events-none absolute top-3 z-10 w-48 max-w-[90%] rounded-lg border border-line bg-surface px-3 py-2 text-tiny font-semibold text-ink shadow-lg"
                style={{
                  left: `clamp(0px, calc(${(x(active.hour) / chartWidth) * 100}% - 96px), calc(100% - 12rem))`,
                }}
              >
                <div className="font-extrabold">{String(active.hour).padStart(2, "0")}:00</div>
                <div>
                  <span className="text-blue-500">●</span> Średnia: {active.average} min
                </div>
                <div>
                  <span className="text-amber-500">●</span> 90% w granicach: {active.p90} min
                </div>
                <div>
                  Punktualnie: {active.onTime}% · Obserwacje: {active.count}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-x-3 text-tiny text-mute">
          <span>
            <span className="text-blue-500">●</span> Średnia
          </span>
          <span>
            <span className="text-amber-500">●</span> 90% w granicach (min)
          </span>
        </div>
      </section>
      <section
        className="shrink-0 overflow-hidden rounded-xl border border-line bg-surface p-3"
        data-testid="history-lines-table"
      >
        <h3 className="text-2sm font-extrabold">Linie</h3>
        <p className="mt-1 text-mini text-mute">
          Wybierz linię, aby zawęzić dane. Paski pokazują rozkład ostatnich zapisanych opóźnień.
        </p>
        <details className="mt-1 text-tiny text-mute">
          <summary className="cursor-pointer font-bold text-brand-ink">Legenda kolorów</summary>
          <ul className="mt-1 grid grid-cols-1 gap-x-3 gap-y-0.5 sm:grid-cols-2">
            {buckets.map((bucket) => (
              <li key={bucket.key} className="flex items-baseline gap-1.5">
                <span aria-hidden="true" style={{ color: bucket.color }}>
                  ●
                </span>
                <span className="truncate">{bucket.label}</span>
              </li>
            ))}
          </ul>
        </details>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full text-left text-2sm">
            <thead>
              <tr className="border-b border-line text-mute">
                <th>Linia</th>
                <th>Punkt.</th>
                <th>Średnia</th>
                <th>90%</th>
              </tr>
            </thead>
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.name} className="border-b border-line/60">
                  <td>
                    <button
                      type="button"
                      onClick={() => onSelectLine(l.name)}
                      className="py-2 font-extrabold text-brand-ink"
                    >
                      {l.name || "—"}
                    </button>
                  </td>
                  <td className="min-w-36 py-2 pr-3">
                    <div className="flex items-center gap-2">
                      <div
                        role="img"
                        aria-label={buckets
                          .map(
                            (bucket) => `${bucket.label}: ${l.distribution[bucket.key]} obserwacji`,
                          )
                          .join(", ")}
                        className="flex h-3 min-w-16 flex-1 overflow-hidden rounded-full bg-raised"
                      >
                        {buckets.map((bucket) => (
                          <span
                            key={bucket.key}
                            title={`${bucket.label}: ${l.distribution[bucket.key]} obserwacji`}
                            style={{
                              backgroundColor: bucket.color,
                              width: `${l.count ? (l.distribution[bucket.key] / l.count) * 100 : 0}%`,
                            }}
                          />
                        ))}
                      </div>
                      <span className="metric shrink-0">{l.onTime}%</span>
                    </div>
                  </td>
                  <td>{l.average} min</td>
                  <td>{l.p90} min</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-mini leading-relaxed text-mute">
        Statystyki opisują zapisane obserwacje GPS, nie pełny rozkład. Punktualnie: od 1 min przed
        czasem do 3 min opóźnienia. Brak danych nie oznacza braku kursów.
      </p>
    </>
  );
}
