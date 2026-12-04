import { useEffect, useState } from "react";
import {
  loadStopObservations,
  type HistoricalTripRecord,
  type StopObservation,
} from "@/lib/analyticsHistoryStore";
import { matchObservedTrip } from "@/lib/observedTripMatch";
import {
  matchHistoricalScheduledStops,
  type HistoricalScheduledStop,
} from "@/lib/historyTripStops";
import TripStopTimeline from "./TripStopTimeline";

export default function HistoricalTripDetail({ record }: { record: HistoricalTripRecord }) {
  const [stops, setStops] = useState<HistoricalScheduledStop[] | null>(null);
  const [observations, setObservations] = useState<StopObservation[] | null>(null);
  const [estimated, setEstimated] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setStops(null);
    setObservations(null);
    setEstimated(false);
    const prefix = `${record.dateId}|${record.vehicleId}|`;
    const sourceTripId = record.id.startsWith(prefix) ? record.id.slice(prefix.length) : "";
    void Promise.allSettled([
      import("@/lib/engine/gtfsStore").then(({ ensureGtfsSeeded }) => ensureGtfsSeeded()),
      loadStopObservations({
        fromDate: record.dateId,
        toDate: record.dateId,
        line: record.line,
        vehicle: record.vehicleId,
      }),
    ])
      .then(([storeResult, samplesResult]) => {
        if (cancelled) return;
        const samples = samplesResult.status === "fulfilled" ? samplesResult.value : null;
        const matching =
          samples?.filter((sample) => sourceTripId && sample.tripId === sourceTripId) ?? [];
        setObservations(
          samples === null ? null : matching.sort((a, b) => a.scheduledMs - b.scheduledMs),
        );
        if (storeResult.status !== "fulfilled") return;
        const base = storeResult.value.base;
        const direct = matchHistoricalScheduledStops(record, base);
        if (direct) {
          setStops(direct);
          return;
        }
        const candidate = matchObservedTrip(base, matching);
        if (!candidate) return;
        const planned = matchHistoricalScheduledStops(
          { ...record, id: `${prefix}${candidate}` },
          base,
        );
        setStops(planned);
        setEstimated(Boolean(planned));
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
      ) : (
        <>
          {estimated && (
            <p className="mt-2 text-tiny text-mute">
              Kurs rozkładowy dopasowany szacunkowo na podstawie co najmniej trzech zgodnych
              obserwacji.
            </p>
          )}
          {!stops && (
            <p className="mt-2 text-2sm text-mute">
              Nie udało się jednoznacznie dopasować kursu do dostępnego GTFS. Pełna lista
              przystanków jest niedostępna.
            </p>
          )}
          <TripStopTimeline stops={stops} observations={observations} />
        </>
      )}
    </section>
  );
}
