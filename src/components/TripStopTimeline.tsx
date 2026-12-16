import { foldStopKey } from "@/lib/core/text";
import type { StopObservation, StopVisit } from "@/lib/analyticsHistoryStore";
import type { StopProximity } from "@/lib/stopProximity";
import type { HistoricalScheduledStop } from "@/lib/historyTripStops";

const clock = (value: number) =>
  new Date(value).toLocaleTimeString("pl-PL", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * Przejazdy mają numer przystanku ze źródła GTFS, więc dopasowanie jest
 * dokładniejsze niż przy próbkach: najpierw po `sequence`, potem po nazwie i
 * planie. Kilka przejazdów tego samego przystanku (różne kursy) trafia do listy.
 */
export function pairTripVisits(
  stops: readonly HistoricalScheduledStop[],
  visits: readonly StopVisit[],
) {
  const byIndex = new Map<number, StopVisit[]>();
  const unmatched: StopVisit[] = [];
  for (const visit of visits) {
    const bySequence = stops.findIndex((stop) => stop.sequence === visit.sequence);
    const index =
      bySequence >= 0 && foldStopKey(stops[bySequence].name) === foldStopKey(visit.stopName)
        ? bySequence
        : stops.findIndex(
            (stop) =>
              foldStopKey(stop.name) === foldStopKey(visit.stopName) &&
              stop.departureMs === visit.scheduledMs,
          );
    if (index < 0) {
      unmatched.push(visit);
      continue;
    }
    const list = byIndex.get(index) ?? [];
    list.push(visit);
    byIndex.set(index, list);
  }
  return { byIndex, unmatched };
}

/** Minuty różnicy między dowodem przejazdu a planem; `null` bez dowodu. */
export function visitDelayMinutes(visit: StopVisit): number | null {
  if (visit.delayMin !== null) return visit.delayMin;
  if (visit.arrivedMs === null || visit.scheduledMs === null) return null;
  return roundedGpsMinutes(visit.arrivedMs - visit.scheduledMs);
}

const delayText = (minutes: number) =>
  minutes === 0
    ? "Punktualnie"
    : `${minutes > 0 ? "Opóźnienie" : "Przyspieszenie"} ${Math.abs(minutes)} min`;

/** No assignment when multiple planned stops share the same name and time. */
export function pairTripStops(
  stops: readonly HistoricalScheduledStop[],
  samples: readonly StopObservation[],
) {
  const byIndex = new Map<number, StopObservation>();
  const unmatched: StopObservation[] = [];
  for (const sample of samples) {
    const candidates: number[] = [];
    stops.forEach((stop, index) => {
      if (
        stop.departureMs === sample.scheduledMs &&
        foldStopKey(stop.name) === foldStopKey(sample.stopName)
      )
        candidates.push(index);
    });
    if (candidates.length !== 1) {
      unmatched.push(sample);
      continue;
    }
    const index = candidates[0];
    const previous = byIndex.get(index);
    if (!previous || sample.observedMs > previous.observedMs) byIndex.set(index, sample);
  }
  return { byIndex, unmatched };
}

/** Próg 30 s jest włącznie; dokładnie 1:30 to nadal jedna minuta. */
export function roundedGpsMinutes(delayMs: number): number {
  if (!Number.isFinite(delayMs)) return 0;
  const magnitude = Math.max(0, Math.ceil((Math.abs(delayMs) - 30_000) / 60_000));
  return magnitude && delayMs < 0 ? -magnitude : magnitude;
}

function gpsDelay(sample: StopObservation) {
  const ms =
    typeof sample.delayMs === "number" && Number.isFinite(sample.delayMs)
      ? sample.delayMs
      : sample.delayMin * 60_000;
  const minutes = roundedGpsMinutes(ms);
  return {
    minutes,
    ms,
    text:
      minutes === 0
        ? "Punktualnie"
        : `${minutes > 0 ? "Opóźnienie" : "Przyspieszenie"} ${Math.abs(minutes)} min`,
  };
}

function tone(minutes: number): string {
  if (minutes === 0) return "text-emerald-700 dark:text-emerald-300";
  if (minutes > 0)
    return minutes >= 5 ? "text-red-800 dark:text-red-400" : "text-red-600 dark:text-red-300";
  return minutes <= -5
    ? "text-green-800 dark:text-green-400"
    : "text-green-700 dark:text-green-300";
}

function SampleStatus({ sample }: { sample: StopObservation }) {
  const delay = gpsDelay(sample);
  return (
    <p className={`mt-1 text-body font-semibold ${tone(delay.minutes)}`}>
      {delay.text} · plan {clock(sample.scheduledMs)}
    </p>
  );
}

export default function TripStopTimeline({
  stops,
  observations,
  proximity,
  visits,
}: {
  stops: readonly HistoricalScheduledStop[] | null;
  observations: readonly StopObservation[] | null;
  proximity?: ReadonlyMap<number, StopProximity>;
  visits?: readonly StopVisit[] | null;
}) {
  const { byIndex, unmatched } = pairTripStops(stops ?? [], observations ?? []);
  const visitPairs = pairTripVisits(stops ?? [], visits ?? []);
  const hasVisits = Boolean(visits && visits.length);
  return (
    <div className="mt-3" data-testid="trip-stop-timeline">
      <p className="text-body leading-snug text-mute">
        {hasVisits
          ? "Faktyczny przejazd wykryty z kolejności przystanków. Postój (przyjazd i odjazd) tylko wtedy, gdy dwa pomiary trafiły przy przystanku."
          : proximity && proximity.size > 0
            ? "Czas przy przystanku z odczytu GPS (≤ 25 m od słupka) wobec planu. To nie jest potwierdzony odjazd."
            : "GPS: pozycja przed przystankiem, nie potwierdzony odjazd."}
      </p>
      {stops && (
        <ol className="ml-2 mt-3 border-l-[3px] border-brand pl-5">
          {stops.map((stop, index) => {
            const sample = byIndex.get(index);
            return (
              <li
                key={`${stop.id}-${stop.sequence}-${index}`}
                className="relative ctl-h-15 pb-3 last:pb-0"
                data-testid="trip-stop-row"
              >
                <span
                  aria-hidden="true"
                  className={`absolute -left-[29px] top-1 h-4 w-4 rounded-full border-[3px] border-brand ${index === 0 || index === stops.length - 1 ? "bg-brand" : "bg-canvas"}`}
                />
                <div className="text-lg2 font-semibold text-ink">
                  {stop.name} <span className="font-normal text-mute">({stop.id})</span>
                </div>
                <p className="mt-0.5 text-body text-mute">
                  {sample ? (
                    (() => {
                      const delay = gpsDelay(sample);
                      return (
                        <>
                          <strong className={tone(delay.minutes)}>{delay.text}</strong>
                          {" · "}
                          {delay.minutes === 0 ? (
                            <span className="metric">{clock(stop.departureMs)}</span>
                          ) : (
                            <>
                              <s className="metric">{clock(stop.departureMs)}</s>{" "}
                              <strong
                                className={`metric ${tone(delay.minutes)}`}
                                title="Godzina według GPS"
                              >
                                {clock(stop.departureMs + delay.minutes * 60_000)}
                              </strong>
                            </>
                          )}
                        </>
                      );
                    })()
                  ) : (
                    <>
                      Planowo · <span className="metric">{clock(stop.departureMs)}</span>
                    </>
                  )}
                </p>
                {(visitPairs.byIndex.get(index) ?? []).map((visit) => {
                  const minutes = visitDelayMinutes(visit);
                  return (
                    <p
                      key={`${visit.tripId}|${visit.sequence}|${visit.scheduledMs}`}
                      className="mt-1 text-body font-semibold"
                      data-testid="stop-visit"
                    >
                      {visit.arrivedMs === null ? (
                        <>
                          Przejazd wykryty ({clock(visit.windowFromMs)}–{clock(visit.windowToMs)}),
                          czas niepewny
                        </>
                      ) : (
                        <span className={minutes === null ? "text-ink" : tone(minutes)}>
                          {minutes === null ? "Przejazd" : delayText(minutes)} ·{" "}
                          <span className="metric">{clock(visit.arrivedMs)}</span>
                        </span>
                      )}
                      {visit.departedMs !== null && visit.dwellS !== null && (
                        <>
                          {" "}
                          · odjazd <span className="metric">{clock(visit.departedMs)}</span> ·
                          postój {visit.dwellS} s
                        </>
                      )}
                    </p>
                  );
                })}
                {proximity?.get(index) &&
                  (() => {
                    const sample = proximity.get(index)!;
                    /*
                     * Opóźnienie z GPS liczymy tylko wtedy, gdy plan jest znany
                     * (kurs dopasowany do GTFS). Wcześniej pokazywaliśmy sam
                     * „GPS w pobliżu o …" — dla linii 30, której źródło nie
                     * podaje kursu ani przystanków, to była jedyna informacja
                     * i wyglądało to jak brak opóźnień.
                     */
                    const minutes =
                      stop.departureMs > 0
                        ? roundedGpsMinutes(sample.observedMs - stop.departureMs)
                        : null;
                    return (
                      <p className="mt-1 text-body" data-testid="stop-gps-proximity">
                        {minutes !== null ? (
                          <span className={tone(minutes)}>
                            {delayText(minutes)} ·{" "}
                            <span className="metric">{clock(sample.observedMs)}</span> (GPS)
                          </span>
                        ) : (
                          <>GPS w pobliżu o {clock(sample.observedMs)}</>
                        )}{" "}
                        <span className="text-mute">
                          · ~{Math.ceil(sample.distanceMeters)} m od przystanku, nie potwierdzony
                          odjazd
                        </span>
                      </p>
                    );
                  })()}
              </li>
            );
          })}
        </ol>
      )}
      {unmatched.length > 0 && (
        <div className="mt-2" data-testid="unmatched-trip-observations">
          <h5 className="text-lg2 font-bold text-ink">
            {stops ? "Nieprzypisane obserwacje" : "Zapisane obserwacje GPS"}
          </h5>
          <p className="mt-1 text-body text-mute">
            {stops
              ? "Nie udało się jednoznacznie powiązać tych próbek z numerem przystanku w rozkładzie."
              : "Nie ustalono pełnej listy przystanków tego kursu."}
          </p>
          <ol className="ml-2 mt-3 border-l-2 border-brand pl-4">
            {unmatched.map((sample) => (
              <li key={`${sample.sequence}|${sample.scheduledMs}`} className="relative pb-4">
                <span
                  aria-hidden="true"
                  className="absolute -left-[23px] top-1 h-3 w-3 rounded-full border-2 border-brand bg-surface"
                />
                <div className="text-lg2 font-bold text-ink">{sample.stopName}</div>
                <p className="mt-1 text-body text-mute">
                  Plan ze źródła GPS: {clock(sample.scheduledMs)}
                </p>
                <SampleStatus sample={sample} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
