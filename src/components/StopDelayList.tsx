import { delayTone } from "@/lib/delayTone";

export interface StopDelayRow {
  name: string;
  id?: string;
  sequence: number;
  isMain?: boolean;
  hours: ReadonlyMap<number, { count: number; sum: number }>;
}

/** Lista powstaje z obserwacji, a kolejność ze źródłowego numeru sekwencji, nie z geometrii trasy. */
export default function StopDelayList({
  rows,
  subtitle,
}: {
  rows: readonly StopDelayRow[];
  /** Krótki opis wybranego zakresu (np. wybranej trasy), gdy zawężono listę. */
  subtitle?: string;
}) {
  const items = rows.map((row) => {
    const values = [...row.hours.values()];
    const count = values.reduce((sum, value) => sum + value.count, 0);
    const total = values.reduce((sum, value) => sum + value.sum, 0);
    return { ...row, count, average: count ? total / count : 0 };
  });
  if (!items.length) return null;
  const max = Math.max(1, ...items.map((item) => Math.abs(item.average)));
  return (
    <section className="mt-4 border-t border-line pt-3" data-testid="history-stop-delay-list">
      <h4 className="text-2sm font-extrabold text-ink">Opóźnienie według przystanków</h4>
      <p className="mt-1 text-tiny leading-relaxed text-mute">
        Średnie opóźnienie z obserwacji, gdy przystanek był wskazany jako następny, a nie w chwili
        odjazdu. Paski porównują wartości bezwzględne. Lista obejmuje wszystkie warianty aktualnego
        GTFS; kolejność jest orientacyjna, a puste pola oznaczają brak obserwacji. Wcięto przystanki
        występujące w mniej niż połowie rozkładowych kursów każdego kierunku. To orientacyjny
        podział, nie schemat rzeczywistych rozgałęzień.
        {subtitle ? ` ${subtitle}` : ""}
      </p>
      <ol className="mt-3 space-y-3 border-l-2 border-line pl-3">
        {items.map((item) => {
          const value = Math.round(item.average * 10) / 10;
          const color =
            item.average < 0
              ? "bg-green-800"
              : item.average === 0
                ? "bg-emerald-500"
                : item.average <= 3
                  ? "bg-amber-400"
                  : item.average <= 9
                    ? "bg-orange-500"
                    : "bg-red-600";
          return (
            <li
              key={JSON.stringify([item.sequence, item.name])}
              className={`relative ${item.isMain === false ? "ml-6 border-l-2 border-brand pl-3" : ""}`}
              data-stop-kind={item.isMain === false ? "variant" : "main"}
            >
              <span
                aria-hidden="true"
                className={`absolute top-1 h-2.5 w-2.5 rounded-full border-2 border-brand bg-surface ${item.isMain === false ? "-left-[6px]" : "-left-[18px]"}`}
              />
              <div className="flex items-start justify-between gap-2 text-2sm">
                <span className="min-w-0 font-bold text-ink">
                  {item.name}
                  {item.id ? ` (${item.id})` : ""}
                </span>
                <span className={`metric shrink-0 font-extrabold ${delayTone(item.average)}`}>
                  {item.count ? `${value > 0 ? "+" : ""}${value} min` : "—"}
                </span>
              </div>
              <div
                className="mt-1 h-2 overflow-hidden rounded-full bg-raised"
                role="img"
                aria-label={
                  item.count ? `Średnio ${value} min, ${item.count} obserwacji` : "Brak obserwacji"
                }
              >
                <div
                  className={`h-full rounded-full ${color}`}
                  style={{ width: `${(Math.abs(item.average) / max) * 100}%` }}
                />
              </div>
              <div className="mt-1 text-tiny text-mute">{item.count} obserwacji</div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
