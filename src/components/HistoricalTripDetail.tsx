import { useEffect, useState } from "react";
import type { HistoricalTripRecord } from "@/lib/analyticsHistoryStore";
import {
  matchHistoricalScheduledStops,
  type HistoricalScheduledStop,
} from "@/lib/historyTripStops";

export default function HistoricalTripDetail({ record }: { record: HistoricalTripRecord }) {
  const [stops, setStops] = useState<HistoricalScheduledStop[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setStops(null);
    void import("@/lib/engine/gtfsStore")
      .then(({ ensureGtfsSeeded }) => ensureGtfsSeeded())
      .then((store) => {
        if (!cancelled) setStops(matchHistoricalScheduledStops(record, store.base));
      })
      .catch(() => {
        if (!cancelled) setStops(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [record]);
  return (
    <section
      data-testid="historical-trip-stops"
      className="rounded-xl border border-line bg-surface p-3"
    >
      <h3 className="text-2sm font-extrabold text-ink">Przystanki kursu</h3>
      <p className="mt-1 text-tiny leading-relaxed text-mute">
        Godziny są planowane według aktualnie dostępnego GTFS. Dane GPS nie zawierają potwierdzonych
        czasów ani opóźnień na poszczególnych przystankach.
      </p>
      {loading ? (
        <p className="mt-2 text-2sm text-mute">Wyszukiwanie w rozkładzie…</p>
      ) : stops ? (
        <ol className="mt-3 border-l-2 border-brand/50 pl-3">
          {stops.map((stop, i) => (
            <li
              key={`${stop.id}-${stop.sequence}-${i}`}
              className="relative py-2 text-2sm text-ink"
            >
              <span className="absolute -left-[19px] top-3 h-2.5 w-2.5 rounded-full border-2 border-brand bg-surface" />
              <span className="metric mr-2 font-bold text-brand-ink">
                {new Date(stop.departureMs).toLocaleTimeString("pl-PL", {
                  timeZone: "Europe/Warsaw",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              {stop.name}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-2sm text-mute">
          Nie udało się jednoznacznie dopasować kursu do dostępnego GTFS. Lista przystanków jest
          niedostępna.
        </p>
      )}
    </section>
  );
}
