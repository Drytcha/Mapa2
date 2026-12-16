import { useEffect, useState } from "react";
import {
  loadStopObservations,
  loadStopVisits,
  loadVehiclePositions,
  type HistoricalTripRecord,
  type StopObservation,
  type StopVisit,
  type VehiclePositionObservation,
} from "@/lib/analyticsHistoryStore";
import { matchObservedTrip } from "@/lib/observedTripMatch";
import {
  matchHistoricalScheduledStops,
  matchHistoricalScheduledStopsByLine,
  type HistoricalScheduledStop,
} from "@/lib/historyTripStops";
import { matchStopProximity, type StopProximity } from "@/lib/stopProximity";
import TripStopTimeline from "./TripStopTimeline";

/**
 * Miejsce pierwszej obserwacji kursu — potrzebne, żeby wybrać kierunek kursu
 * z rozkładu, gdy źródło nie podaje `headsign` (linia 30). Bierzemy najwcześniejszą
 * pozycję z tego dnia; kurs zaczyna się tam, gdzie wóz pojawił się pierwszy raz.
 */
function firstOrigin(
  positions: readonly VehiclePositionObservation[] | null,
  record: HistoricalTripRecord,
): { lat: number; lon: number } | null {
  let best: VehiclePositionObservation | null = null;
  for (const position of positions ?? []) {
    if (position.dateId !== record.dateId) continue;
    if (position.line.trim().toUpperCase() !== record.line.trim().toUpperCase()) continue;
    if (!Number.isFinite(position.latitude) || !Number.isFinite(position.longitude)) continue;
    if (position.observedMs < record.firstSeenMs - 30 * 60_000) continue;
    if (position.observedMs > record.firstSeenMs + 30 * 60_000) continue;
    if (!best || position.observedMs < best.observedMs) best = position;
  }
  return best ? { lat: best.latitude, lon: best.longitude } : null;
}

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
      // Linia zawęża zapytanie: wóz zmienia linię w ciągu dnia, a kurs ma jedną.
      loadVehiclePositions(record.vehicleId, record.dateId, record.line),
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
        const positions = positionsResult.status === "fulfilled" ? positionsResult.value : null;
        const attachProximity = (plan: HistoricalScheduledStop[]) => {
          if (!positions) return;
          setProximity(
            matchStopProximity(plan, positions, {
              tripId: sourceTripId,
              vehicleId: record.vehicleId,
              line: record.line,
              dateId: record.dateId,
            }),
          );
        };
        const direct = matchHistoricalScheduledStops(record, base);
        if (direct) {
          attachProximity(direct);
          setStops(direct);
          return;
        }
        /*
         * Kurs bez numeru w źródle (linia 30: `tripId: null`, `upcomingStops: []`).
         * Identyfikator w D1 to `30_<kierunek>_<slot>`, więc dopasowania po
         * numerze kursu nie ma i karta zostawała pusta. Bierzemy kurs z rozkładu
         * po linii, kierunku (pierwszy przystanek przy pierwszej pozycji wozu)
         * i godzinie startu — to wciąż rozkład, nie szacunek.
         */
        const origin = firstOrigin(positions, record);
        const byLine = matchHistoricalScheduledStopsByLine(record, base, origin);
        if (byLine) {
          attachProximity(byLine);
          setStops(byLine);
          return;
        }
        const candidate = matchObservedTrip(base, matching);
        if (!candidate) return;
        const planned = matchHistoricalScheduledStops(
          { ...record, id: `${prefix}${candidate}` },
          base,
        );
        if (planned) attachProximity(planned);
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
