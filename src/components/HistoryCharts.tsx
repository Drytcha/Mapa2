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
import { StatCard, StatsLegend } from "./StatsKit";

/*
 * Paleta pasm opóźnień jest wspólna dla wykresów, legendy i tabeli linii.
 * „Średnia” na wykresie godzinowym idzie firmowym akcentem (`--color-brand`),
 * a 90 percentyl bursztynem — wcześniej były to niebieski i żółty, które nie
 * miały nic wspólnego z resztą interfejsu.
 */
const BRAND_STROKE = "var(--color-brand)";
const P90_STROKE = "#d99400";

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
      <StatCard
        testId="history-daily-chart"
        title="Punktualność według dni"
        subtitle="Udział kursów w pasmach opóźnień, dzień po dniu"
      >
        <div className="flex h-36 items-end gap-1 overflow-x-auto border-b border-line/70 pb-px">
          {data.day.map((d) => (
            <button
              type="button"
              key={d.date}
              onClick={() => onSelectDay?.(d.date)}
              disabled={!onSelectDay}
              className="group flex h-full min-w-7 flex-1 flex-col-reverse justify-start overflow-hidden rounded-t-md transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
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
        <StatsLegend
          className="mt-2.5"
          entries={buckets.map((bucket) => ({
            key: bucket.key,
            label: bucket.label,
            color: bucket.color,
          }))}
        />
      </StatCard>
      <StatCard
        testId="history-hourly-chart"
        title="Opóźnienia według godziny"
        subtitle="Średnia i 90% w granicach, z obserwacji GPS"
      >
        <details className="mt-0.5" open={selectedHour !== null}>
          <summary className="ctl-h-7 cursor-pointer text-tiny font-bold text-brand-ink">
            Filtr pojedynczej godziny
          </summary>
          <div className="mt-2 flex flex-wrap gap-1" aria-label="Filtr godzin obserwacji">
            <button
              type="button"
              aria-pressed={selectedHour === null}
              onClick={() => onSelectHour(null)}
              className={cnPill(selectedHour === null)}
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
                      ? "metric rounded-md bg-brand px-2 py-1 text-tiny font-bold text-on-brand"
                      : "metric rounded-md border border-line bg-raised px-2 py-1 text-tiny font-bold disabled:opacity-40"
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
            className="relative min-w-[720px] text-mute"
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
              <defs>
                <linearGradient id="history-average-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={BRAND_STROKE} stopOpacity="0.28" />
                  <stop offset="100%" stopColor={BRAND_STROKE} stopOpacity="0" />
                </linearGradient>
              </defs>
              {[0, 0.5, 1].map((f) => (
                <g key={f}>
                  <line
                    x1="52"
                    x2={chartWidth - 28}
                    y1={240 - f * 210}
                    y2={240 - f * 210}
                    stroke="currentColor"
                    strokeDasharray={f === 0 ? undefined : "3 4"}
                    opacity="0.35"
                  />
                  <text x="0" y={244 - f * 210} fill="currentColor" fontSize="12">
                    {Math.round(maxDelay * f * 10) / 10}m
                  </text>
                </g>
              ))}
              {data.hour.length > 1 && (
                <path
                  d={`M ${data.hour.map((h) => point(h.hour, h.average)).join(" L ")} L ${x(
                    data.hour.at(-1)!.hour,
                  )},240 L ${x(data.hour[0].hour)},240 Z`}
                  fill="url(#history-average-fill)"
                  stroke="none"
                />
              )}
              {data.hour.map((h) => (
                <g key={h.hour}>
                  <circle
                    cx={x(h.hour)}
                    cy={y(h.average)}
                    r="3.5"
                    fill={BRAND_STROKE}
                    stroke="var(--color-surface)"
                    strokeWidth="1.5"
                  >
                    <title>{`${h.hour}:00 średnia ${h.average} min (${h.count} obserwacji)`}</title>
                  </circle>
                  <circle
                    cx={x(h.hour)}
                    cy={y(h.p90)}
                    r="3"
                    fill={P90_STROKE}
                    stroke="var(--color-surface)"
                    strokeWidth="1.5"
                  >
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
                      stroke={BRAND_STROKE}
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                    <line
                      x1={point(prev.hour, prev.p90).split(",")[0]}
                      y1={point(prev.hour, prev.p90).split(",")[1]}
                      x2={point(h.hour, h.p90).split(",")[0]}
                      y2={point(h.hour, h.p90).split(",")[1]}
                      stroke={P90_STROKE}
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
                className="pointer-events-none absolute top-3 z-10 w-48 max-w-[90%] rounded-xl border border-line bg-surface px-3 py-2 text-tiny font-semibold text-ink shadow-lg"
                style={{
                  left: `clamp(0px, calc(${(x(active.hour) / chartWidth) * 100}% - 96px), calc(100% - 12rem))`,
                }}
              >
                <div className="text-2sm font-extrabold">
                  {String(active.hour).padStart(2, "0")}:00
                </div>
                <div>
                  <span className="text-brand-ink">●</span> Średnia: {active.average} min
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
            <span className="text-brand-ink">●</span> Średnia
          </span>
          <span>
            <span className="text-amber-500">●</span> 90% w granicach (min)
          </span>
        </div>
      </StatCard>
      <StatCard
        testId="history-lines-table"
        title="Linie"
        subtitle="Punktualność, średnia i 90% w granicach"
      >
        <details className="mt-0.5 text-tiny text-mute">
          <summary className="ctl-h-7 cursor-pointer font-bold text-brand-ink">
            Legenda kolorów
          </summary>
          <StatsLegend
            className="mt-1"
            entries={buckets.map((bucket) => ({
              key: bucket.key,
              label: bucket.label,
              color: bucket.color,
            }))}
          />
        </details>
        <div className="mt-1 overflow-x-auto">
          <table className="w-full text-left text-2sm">
            <thead>
              <tr className="text-tiny font-bold uppercase tracking-wider text-mute">
                <th className="border-b border-line/70 py-1.5">Linia</th>
                <th className="border-b border-line/70 py-1.5">Punkt.</th>
                <th className="border-b border-line/70 py-1.5 text-right">Średnia</th>
                <th className="border-b border-line/70 py-1.5 text-right">90%</th>
              </tr>
            </thead>
            <tbody>
              {data.lines.map((l) => (
                <tr
                  key={l.name}
                  className="border-b border-line/40 transition-colors last:border-0 hover:bg-raised/60"
                >
                  <td>
                    <button
                      type="button"
                      onClick={() => onSelectLine(l.name)}
                      className="metric py-2 font-extrabold text-brand-ink"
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
                        className="flex h-2.5 min-w-16 flex-1 overflow-hidden rounded-full bg-raised"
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
                      <span className="metric shrink-0 font-bold">{l.onTime}%</span>
                    </div>
                  </td>
                  <td className="metric text-right">{l.average} min</td>
                  <td className="metric text-right">{l.p90} min</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </StatCard>
      <p className="text-mini text-mute">Dane z obserwacji GPS.</p>
    </>
  );
}

/** Wspólny wygląd pigułki filtra (aktywna = firmowy akcent). */
function cnPill(active: boolean): string {
  return active
    ? "rounded-md bg-brand px-2 py-1 text-tiny font-bold text-on-brand"
    : "rounded-md border border-line bg-raised px-2 py-1 text-tiny font-bold";
}
