/**
 * Opóźnienie wozu wyliczone z rozkładu **następnego** przystanku.
 *
 * Problem (2026-12-08, panel „Na żywo”): wozy #202, #9, #409, #415 pokazywały
 * „brak danych”, choć źródło podaje pozycję GPS i pełny rozkład następnych
 * przystanków. Powód był w `hasUsableDelay()`: `delay: 0` bez świeżego planu
 * odjazdu uznawano za zaślepkę źródła, więc opóźnienie zostawało nieznane
 * i tabela pokazywała „brak danych”.
 *
 * Tymczasem te wozy stoją na przystanku **początkowym**, a ich następny
 * przystanek ma planowy odjazd za 7–14 minut. To jest informacja: „jeszcze nie
 * odjechał, plan za N min”. Gdy planowy czas minął, a przystanek wciąż jest
 * następny, wóz jest co najmniej tyle spóźniony — dolne oszacowanie, bo
 * prawdziwej godziny przyjazdu nie znamy.
 *
 * Funkcja jest czysta i nie dotyka historii: `delayKnown` w analytics zostaje
 * `false`, więc te wartości nigdy nie wejdą do średnich ani do pomiarów.
 */

export type ScheduledArrivalDelay = {
  /** Ujemne = wóz jeszcze przed planem (postój), dodatnie = spóźnienie. */
  seconds: number;
  stopName: string | null;
  stopSequence: number | null;
  /** Planowy odjazd z tego przystanku (ms) — podstawa wyliczenia. */
  scheduledMs: number;
  /**
   * `true` = wóz stoi przed odjazdem z przystanku początkowego, więc nie ma
   * jeszcze żadnego opóźnienia do zmierzenia. UI mówi wtedy „jeszcze nie
   * odjechał”, a nie „brak danych”.
   */
  awaitingDeparture: boolean;
};

type ScheduleSample = {
  timestamp?: number;
  upcomingStops?: readonly {
    sequence?: number;
    name?: string;
    scheduledArrival?: number;
    scheduledDeparture?: number;
  }[];
};

/** Ile sekund do planowego odjazdu z następnego przystanku (ujemne = po planie). */
export function nextStopScheduleDelta(bus: ScheduleSample): ScheduledArrivalDelay | null {
  if (typeof bus.timestamp !== "number" || !Number.isFinite(bus.timestamp)) return null;
  const stops = bus.upcomingStops ?? [];
  if (!stops.length) return null;
  const next = stops.find((stop) => {
    const planned = stop.scheduledDeparture ?? stop.scheduledArrival;
    return typeof planned === "number" && Number.isFinite(planned);
  });
  if (!next) return null;
  const planned = next.scheduledDeparture ?? next.scheduledArrival;
  if (typeof planned !== "number" || !Number.isFinite(planned)) return null;

  const seconds = Math.round((planned - bus.timestamp) / 1000);
  // Przystanek o `sequence` 0 to początek kursu: wóz jeszcze nie ruszył.
  const atStart = (next.sequence ?? 1) === 0;
  return {
    seconds,
    stopName: next.name ?? null,
    stopSequence: next.sequence ?? null,
    scheduledMs: planned,
    awaitingDeparture: atStart && seconds > 0,
  };
}

/**
 * Opóźnienie do pokazania w UI, gdy źródło nie podało wiarygodnej wartości.
 *
 * - wóz przed odjazdem z pętli → `0 s` z `awaitingDeparture: true`
 *   (UI: „plan za N min”, nie „punktualnie” i nie „brak danych”),
 * - plan następnego przystanku już minął → `+N s` jako dolne oszacowanie.
 */
export function scheduledArrivalDelay(bus: ScheduleSample): ScheduledArrivalDelay | null {
  const delta = nextStopScheduleDelta(bus);
  if (!delta) return null;
  if (delta.awaitingDeparture) return { ...delta, seconds: 0 };
  if (delta.seconds >= 0) return null;
  return { ...delta, seconds: -delta.seconds };
}
