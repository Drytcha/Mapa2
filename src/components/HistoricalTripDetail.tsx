import { useEffect, useState } from "react";
import {
  loadStopObservations,
  loadStopVisits,
  loadVehiclePositions,
  type HistoricalTripRecord,
  type StopObservation,
  type StopVisit,
} from "@/lib/analyticsHistoryStore";
import { matchObservedTrip } from "@/lib/observedTripMatch";
import {
  matchHistoricalScheduledStops,
  type HistoricalScheduledStop,
} from "@/lib/historyTripStops";
import { matchStopProximity, type StopProximity } from "@/lib/stopProximity";
import TripStopTimeline from "./TripStopTimeline";

export default function HistoricalTripDetail({ record }: { record: HistoricalTripRecord }) {
  const [stops, setStops] = useState<HistoricalScheduledStop[] | null>(null);
  const [observations, setObservations] = useState<StopObservation[] | null>(null);
  const [visits, setVisits] = useState<StopVisit[] | null>(null);
  const [proximity, setProximity] = useState<Map<number, StopProximity>>(new Map());
  const [estimated, setEstimated] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setStops(null);
    setObservations(null);
    setVisits(null);
    setEstimated(false);
    setProximity(new Map());
    const prefix = `${record.dateId}|${record.vehicleId}|`;
    const sourceTripId = record.id.startsWith(prefix) ? record.id.slice(prefix.length) : "";
    void Promise.allSettled([
      import("@/lib/engine/gtfsStore").then(({ ensureGtfsSeeded }) => ensureGtfsSeeded()),
      loadVehiclePositions(record.vehicleId, record.dateId),
      loadStopObservations({
        fromDate: record.dateId,
        toDate: record.dateId,
        line: record.line,
        vehicle: record.vehicleId,
      }),
      loadStopVisits({
        fromDate: record.dateId,
        toDate: record.dateId,
        line: record.line,
        vehicle: record.vehicleId,
      }),
    ])
      .then(([storeResult, positionsResult, samplesResult, visitsResult]) => {
        if (cancelled) return;
        const samples = samplesResult.status === "fulfilled" ? samplesResult.value : null;
        const found = visitsResult.status === "fulfilled" ? visitsResult.value : null;
        setVisits(
          found === null
            ? null
            : found.filter((visit) => sourceTripId && visit.tripId === sourceTripId),
        );
        const matching =
          samples?.filter((sample) => sourceTripId && sample.tripId === sourceTripId) ?? [];
        setObservations(
          samples === null ? null : matching.sort((a, b) => a.scheduledMs - b.scheduledMs),
        );
        if (storeResult.status !== "fulfilled") return;
        const base = storeResult.value.base;
        const direct = matchHistoricalScheduledStops(record, base);
        if (direct) {
          if (positionsResult.status === "fulfilled" && positionsResult.value) {
            setProximity(
              matchStopProximity(direct, positionsResult.value, {
                tripId: sourceTripId,
                vehicleId: record.vehicleId,
                line: record.line,
                dateId: record.dateId,
              }),
            );
          }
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
    <section data-testid="historical-trip-stops" className="min-w-0">
      {loading ? (
        <p className="mt-2 text-2sm text-mute">Wyszukiwanie w rozkładzie…</p>
      ) : (
        <>
          {estimated && <p className="mt-2 text-body text-mute">Kurs dopasowany szacunkowo.</p>}
          {!stops && (
            <p className="mt-2 text-2sm text-mute">
              Nie udało się jednoznacznie dopasować kursu do dostępnego GTFS. Pełna lista
              przystanków jest niedostępna.
            </p>
          )}
          <TripStopTimeline
            stops={stops}
            observations={observations}
            proximity={proximity}
            visits={visits}
          />
        </>
      )}
    </section>
  );
}
