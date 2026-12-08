import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, BusFront } from "lucide-react";
import TripStopTimeline from "./TripStopTimeline";
import VehiclePositionReplay from "./VehiclePositionReplay";
import {
  loadStopObservations,
  loadStopVisits,
  loadVehiclePositions,
  formatLocalDateId,
  type HistoricalTripRecord,
  type StopObservation,
  type StopVisit,
  type TimeOfDayFilter,
} from "@/lib/analyticsHistoryStore";
import { matchStopProximity, type StopProximity } from "@/lib/stopProximity";
import { matchObservedTrip } from "@/lib/observedTripMatch";
import { filterHistory } from "@/lib/historyInsights";
import {
  matchHistoricalScheduledStops,
  type HistoricalScheduledStop,
} from "@/lib/historyTripStops";

const dateTime = (value: number) =>
  new Date(value).toLocaleString("pl-PL", {
    timeZone: "Europe/Warsaw",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export default function VehicleHistory({
  records,
  days,
  line,
  timeOfDay,
  selectedVehicle,
  onSelectVehicle,
  isPlanner = false,
  liveVehicleIds = [],
  vehicles: availableVehicles,
}: {
  records: readonly HistoricalTripRecord[];
  days: number;
  line: string;
  timeOfDay: TimeOfDayFilter;
  selectedVehicle: string;
  onSelectVehicle: (id: string) => void;
  isPlanner?: boolean;
  liveVehicleIds?: readonly string[];
  /**
   * Wszystkie autobusy z historii (nie tylko te, które mają kursy w bieżącym
   * filtrze) — panel jest jedynym miejscem wyboru pojazdu w analityce.
   */
  vehicles?: readonly string[];
}) {
  const [replayDate, setReplayDate] = useState(() => formatLocalDateId(Date.now()));
  const [showReplay, setShowReplay] = useState(false);
  const [selectedTrip, setSelectedTrip] = useState<HistoricalTripRecord | null>(null);
  const [stops, setStops] = useState<HistoricalScheduledStop[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [observations, setObservations] = useState<StopObservation[] | null>(null);
  const [visits, setVisits] = useState<StopVisit[] | null>(null);
  const [proximity, setProximity] = useState<Map<number, StopProximity>>(new Map());
  const [scheduleEstimated, setScheduleEstimated] = useState(false);
  const vehicles = useMemo(
    () =>
      [
        ...new Set([
          ...(availableVehicles ?? []),
          ...records.map((r) => r.vehicleId),
          ...liveVehicleIds,
        ]),
      ]
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "pl", { numeric: true })),
    [availableVehicles, records, liveVehicleIds],
  );
  const trips = useMemo(
    () =>
      filterHistory(records, days, line, timeOfDay)
        .filter((r) => r.vehicleId === selectedVehicle)
        .sort((a, b) => b.firstSeenMs - a.firstSeenMs),
    [records, days, line, timeOfDay, selectedVehicle],
  );
  useEffect(() => {
    setSelectedTrip(null);
  }, [selectedVehicle, days, line, timeOfDay]);
  useEffect(() => {
    if (selectedTrip && !trips.some((trip) => trip.id === selectedTrip.id)) setSelectedTrip(null);
  }, [selectedTrip, trips]);
  useEffect(() => {
    if (!selectedTrip) return;
    let cancelled = false;
    setStops(null);
    setObservations(null);
    setVisits(null);
    setScheduleEstimated(false);
    setProximity(new Map());
    setLoading(true);
    const prefix = `${selectedTrip.dateId}|${selectedTrip.vehicleId}|`;
    const sourceTripId = selectedTrip.id.startsWith(prefix)
      ? selectedTrip.id.slice(prefix.length)
      : "";
    const observationRequest = loadStopObservations({
      fromDate: selectedTrip.dateId,
      toDate: selectedTrip.dateId,
      line: selectedTrip.line,
      vehicle: selectedTrip.vehicleId,
    });
    const visitRequest = loadStopVisits({
      fromDate: selectedTrip.dateId,
      toDate: selectedTrip.dateId,
      line: selectedTrip.line,
      vehicle: selectedTrip.vehicleId,
    });
    void Promise.allSettled([
      import("@/lib/engine/gtfsStore").then(({ ensureGtfsSeeded }) => ensureGtfsSeeded()),
      observationRequest,
      loadVehiclePositions(selectedTrip.vehicleId, selectedTrip.dateId),
      visitRequest,
    ])
      .then(([storeResult, samplesResult, positionsResult, visitsResult]) => {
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
        const store = storeResult.value;
        const direct = matchHistoricalScheduledStops(selectedTrip, store.base);
        if (direct) {
          if (positionsResult.status === "fulfilled" && positionsResult.value) {
            setProximity(
              matchStopProximity(direct, positionsResult.value, {
                tripId: sourceTripId,
                vehicleId: selectedTrip.vehicleId,
                line: selectedTrip.line,
                dateId: selectedTrip.dateId,
              }),
            );
          }
          setStops(direct);
          return;
        }
        const candidate = matchObservedTrip(store.base, matching);
        if (!candidate) return;
        const candidateRecord = { ...selectedTrip, id: `${prefix}${candidate}` };
        const planned = matchHistoricalScheduledStops(candidateRecord, store.base);
        setStops(planned);
        setScheduleEstimated(Boolean(planned));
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
  }, [selectedTrip]);
  const lines = [...new Set(trips.map((t) => t.line).filter(Boolean))];
  const duties = [...new Set(trips.map((t) => t.brigade).filter((b) => b && b !== "—"))];
  return (
    <section
      className="shrink-0 rounded-xl border border-line bg-surface p-3"
      data-testid="vehicle-history"
    >
      <h3 className="text-2sm font-extrabold text-ink">Historia pojazdu</h3>
      <p className="mt-1 text-tiny text-mute">
        Wybór autobusu zawęża też statystyki i wykresy w całej zakładce „Historia”.
      </p>
      <label className="mt-2 flex items-center gap-2 text-2sm font-bold text-mute">
        Pojazd
        <select
          aria-label="Filtr autobusu w analityce"
          value={selectedVehicle}
          onChange={(e) => onSelectVehicle(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-line bg-raised px-2 py-1.5 text-ink"
        >
          <option value="">Wybierz autobus</option>
          {vehicles.map((id) => (
            <option key={id} value={id}>
              #{id}
            </option>
          ))}
        </select>
      </label>
      {selectedVehicle && !selectedTrip && (
        <div className="mt-3 rounded-lg border border-line p-2">
          <label className="flex items-center gap-2 text-2sm">
            Data GPS
            <input
              aria-label="Data odtwarzania GPS"
              type="date"
              className="rounded border border-line bg-raised px-2 py-1"
              value={replayDate}
              max={formatLocalDateId(Date.now())}
              onChange={(event) => {
                setReplayDate(event.target.value);
                setShowReplay(false);
              }}
            />
          </label>
          <button
            type="button"
            className="mt-2 rounded-lg border border-line px-3 py-1 text-2sm"
            onClick={() => setShowReplay(!showReplay)}
          >
            {showReplay ? "Ukryj mapę GPS" : "Odtwórz dzień na mapie"}
          </button>
          {showReplay && replayDate && (
            <VehiclePositionReplay
              vehicle={selectedVehicle}
              date={replayDate}
              isPlanner={isPlanner}
            />
          )}
        </div>
      )}
      {selectedVehicle && !selectedTrip && (
        <div className="mt-3" data-testid="vehicle-history-trips">
          <p className="text-tiny text-mute">
            Wybrany okres i filtry analityki · linie: {lines.join(", ") || "—"} · zgłoszone brygady:{" "}
            {duties.join(", ") || "brak danych"}
          </p>
          <p className="mt-1 text-tiny text-mute">
            Numery brygad i nazwy przystanków pochodzą z obserwacji. Nie potwierdzają miejsca ani
            czasu rozpoczęcia i zakończenia kursu.
          </p>
          {trips.length ? (
            <div className="mt-2 flex flex-col gap-2">
              {trips.map((t) => (
                <button
                  type="button"
                  key={t.id}
                  onClick={() => setSelectedTrip(t)}
                  className="w-full rounded-xl border border-line bg-raised p-3 text-left hover:bg-soft"
                >
                  <div className="flex items-center gap-2 text-2sm font-extrabold text-ink">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand">
                      <BusFront className="h-4 w-4" />
                    </span>
                    <span className="rounded-md bg-brand px-2 py-1 text-on-brand">
                      Linia {t.line} · brygada {t.brigade || "—"}
                    </span>
                    <span className="min-w-0 flex-1 break-words">{t.destination || "—"}</span>
                    <span className="shrink-0 rounded-full bg-surface px-2 py-1 text-tiny">
                      #{t.vehicleId}
                    </span>
                  </div>
                  <div className="ml-4 mt-2 border-l-2 border-brand pl-4 text-tiny text-ink-soft">
                    <p className="relative py-1">
                      <span
                        aria-hidden="true"
                        className="absolute -left-[22px] top-2 h-2.5 w-2.5 rounded-full border-2 border-brand bg-raised"
                      />
                      {t.firstStop || "—"}
                    </p>
                    <p className="relative py-1">
                      <span
                        aria-hidden="true"
                        className="absolute -left-[22px] top-2 h-2.5 w-2.5 rounded-full border-2 border-brand bg-raised"
                      />
                      {t.lastStop || "—"}
                    </p>
                  </div>
                  <p className="mt-1 text-tiny text-mute">
                    Obserwacje GPS: {dateTime(t.firstSeenMs)} – {dateTime(t.lastSeenMs)}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-2sm text-mute">
              Brak obserwacji tego pojazdu dla wybranych filtrów.
            </p>
          )}
        </div>
      )}
      {selectedTrip && (
        <div className="mt-3" data-testid="historical-trip-detail">
          <button
            type="button"
            onClick={() => setSelectedTrip(null)}
            className="flex items-center gap-1 text-2sm font-bold text-brand-ink"
          >
            <ArrowLeft className="h-4 w-4" /> Wróć do kursów
          </button>
          <h4 className="mt-2 text-2sm font-extrabold">
            Linia {selectedTrip.line} · {selectedTrip.destination}
          </h4>
          <p className="mt-1 text-tiny text-mute">
            Obserwacja: {dateTime(selectedTrip.firstSeenMs)} – {dateTime(selectedTrip.lastSeenMs)} ·
            brygada {selectedTrip.brigade || "—"}
          </p>
          {loading ? (
            <p className="mt-2 text-2sm text-mute">Wyszukiwanie w rozkładzie…</p>
          ) : stops ? (
            <>
              <p className="mt-2 text-tiny text-mute">
                {scheduleEstimated
                  ? "Szacunkowo dopasowany kurs rozkładowy na podstawie co najmniej trzech zgodnych obserwacji. "
                  : "Kurs dopasowany według identyfikatora. "}
                Godziny są planowane według aktualnego GTFS, nie są potwierdzonymi odjazdami.
              </p>
            </>
          ) : (
            <div className="mt-2 text-2sm text-mute">
              <p>
                Nie udało się jednoznacznie dopasować kursu do dostępnego rozkładu. Pełna lista
                przystanków jest niedostępna.
              </p>
              <p className="mt-1">
                Zapisane nazwy przystanków z obserwacji: {selectedTrip.firstStop || "—"} →{" "}
                {selectedTrip.lastStop || "—"}.
              </p>
            </div>
          )}
          {!loading && (
            <TripStopTimeline
              stops={stops}
              observations={observations}
              proximity={proximity}
              visits={visits}
            />
          )}
          <VehiclePositionReplay
            vehicle={selectedTrip.vehicleId}
            date={selectedTrip.dateId}
            isPlanner={isPlanner}
          />
        </div>
      )}
      <p className="mt-3 text-tiny text-mute">
        Dostępne są wyłącznie zapisane obserwacje; mogą być niepełne lub podzielone.
      </p>
    </section>
  );
}
