import { foldStopKey } from "@/lib/core/text";
import { delayTone } from "@/lib/delayTone";
import type { StopObservation } from "@/lib/analyticsHistoryStore";
import type { HistoricalScheduledStop } from "@/lib/historyTripStops";

const clock = (value: number) =>
  new Date(value).toLocaleTimeString("pl-PL", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
  });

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

function gpsDelay(sample: StopObservation) {
  const seconds =
    typeof sample.delayMs === "number" && Number.isFinite(sample.delayMs)
      ? Math.round(sample.delayMs / 1000)
      : Math.round(sample.delayMin * 60);
  const magnitude = Math.abs(seconds);
  if (magnitude === 0) return { text: "GPS: 0 min", minutes: 0 };
  const duration =
    magnitude < 60
      ? `${magnitude} s`
      : `${Math.floor(magnitude / 60)} min${magnitude % 60 ? ` ${magnitude % 60} s` : ""}`;
  return {
    text: `GPS: ${seconds > 0 ? "opóźnienie" : "przyspieszenie"} ${duration}`,
    minutes: seconds / 60,
  };
}

function SampleStatus({ sample }: { sample: StopObservation }) {
  const delay = gpsDelay(sample);
  return (
    <p className="mt-1 text-tiny text-mute">
      <strong className={delayTone(delay.minutes)}>{delay.text}</strong>
      {" · "}odczyt {clock(sample.observedMs)}
    </p>
  );
}

export default function TripStopTimeline({
  stops,
  observations,
}: {
  stops: readonly HistoricalScheduledStop[] | null;
  observations: readonly StopObservation[] | null;
}) {
  const { byIndex, unmatched } = pairTripStops(stops ?? [], observations ?? []);
  return (
    <div className="mt-3" data-testid="trip-stop-timeline">
      <p className="text-tiny leading-relaxed text-mute">
        Plan to godzina rozkładowa. GPS pokazuje opóźnienie w chwili odczytu, gdy przystanek był
        następny — nie jest potwierdzeniem odjazdu.
      </p>
      {observations === null && (
        <p className="mt-2 text-tiny text-mute">Nie udało się pobrać obserwacji przystanków.</p>
      )}
      {stops && (
        <ol className="ml-2 mt-4 border-l-[3px] border-brand pl-5">
          {stops.map((stop, index) => {
            const sample = byIndex.get(index);
            return (
              <li
                key={`${stop.id}-${stop.sequence}-${index}`}
                className="relative min-h-[70px] pb-5 last:pb-0"
                data-testid="trip-stop-row"
              >
                <span
                  aria-hidden="true"
                  className={`absolute -left-[29px] top-1 h-4 w-4 rounded-full border-[3px] border-brand ${index === 0 || index === stops.length - 1 ? "bg-brand" : "bg-canvas"}`}
                />
                <div className="text-2sm font-semibold text-ink">
                  {stop.name} <span className="font-normal text-mute">({stop.id})</span>
                </div>
                <p className="mt-1 text-tiny text-mute">
                  {sample ? (
                    <strong className={delayTone(gpsDelay(sample).minutes)}>
                      {gpsDelay(sample).text}
                    </strong>
                  ) : observations === null ? (
                    "Brak danych o obserwacjach"
                  ) : (
                    "Brak obserwacji GPS"
                  )}
                  {" · "}Plan: <span className="metric">{clock(stop.departureMs)}</span>
                  {sample && (
                    <>
                      {" "}
                      {" · "}odczyt {clock(sample.observedMs)}
                    </>
                  )}
                </p>
              </li>
            );
          })}
        </ol>
      )}
      {unmatched.length > 0 && (
        <div className="mt-2" data-testid="unmatched-trip-observations">
          <h5 className="text-2sm font-bold text-ink">
            {stops ? "Nieprzypisane obserwacje" : "Zapisane obserwacje GPS"}
          </h5>
          <p className="mt-1 text-tiny text-mute">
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
                <div className="text-2sm font-bold text-ink">{sample.stopName}</div>
                <p className="mt-1 text-tiny text-mute">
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
