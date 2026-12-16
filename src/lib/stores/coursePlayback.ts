import { create } from "zustand";

/** Przystanek kursu; lat/lon opcjonalne (przystanki tylko z GPS bez mapy). */
export interface PlaybackStop {
  name: string;
  lat?: number;
  lon?: number;
}

export interface PlaybackMeta {
  /** Klucz kursu (tripId/vehicleId) — panel rozpoznaje zmianę kursu. */
  key: string;
  /** Tytuł kursu (np. „Kurs: linia 2 · 12:30”). */
  title: string;
  line: string;
  color: string;
}

// Timer żyje poza stanem sklepu — tick co1,3 s (jak stara „jazda po kursie”).
let timer: ReturnType<typeof setInterval> | null = null;
const TICK_MS = 1300;

const clearTimer = () => {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
};

interface CoursePlaybackState {
  meta: PlaybackMeta | null;
  stops: PlaybackStop[];
  /** -1 = nieodtwarzany; po dojechaniu do końca zostaje na ostatnim. */
  index: number;
  playing: boolean;
  /** Start od pierwszego przystanku (reset + odtwarzanie). */
  start: (meta: PlaybackMeta, stops: PlaybackStop[]) => void;
  /** Pauza / wznowienie; na końcu trasy wznowienie zaczyna od nowa. */
  toggle: () => void;
  /** Zatrzymaj i zresetuj (marker jazdy znika z mapy). */
  stop: () => void;
  /** Krok do kolejnego przystanku — wołane co TICK_MS przez interval. */
  step: (delta: -1 | 1) => void;
  intervalMs: number;
  setTempo: (ms: 1300 | 3000 | 6000) => void;
  tick: () => void;
}

/**
 * Odtwarzanie przejazdu kursu przystanek po przystanku — wspólne dla panelu
 * kursu (przyciski, podświetlenie listy) i HUD-a nawigacji na mapie.
 * Stan jest globalny, bo HUD żyje poza panelem bocznym (panel bywa zwinięty
 * na telefonie — wtedy mapa i HUD są jedynym interfejsem).
 */
export const useCoursePlayback = create<CoursePlaybackState>((set, get) => ({
  intervalMs: TICK_MS,
  setTempo: (intervalMs) => {
    clearTimer();
    set({ intervalMs });
    if (get().playing) timer = setInterval(() => get().tick(), intervalMs);
  },
  step: (delta) => {
    const { index, stops } = get();
    if (index < 0) return;
    clearTimer();
    set({ playing: false, index: Math.max(0, Math.min(stops.length - 1, index + delta)) });
  },
  meta: null,
  stops: [],
  index: -1,
  playing: false,
  start: (meta, stops) => {
    clearTimer();
    if (stops.length === 0) {
      set({ meta, stops: [], index: -1, playing: false });
      return;
    }
    set({ meta, stops, index: 0, playing: true });
    timer = setInterval(() => get().tick(), get().intervalMs);
  },
  toggle: () => {
    const { index, stops, playing } = get();
    if (index < 0 || stops.length === 0) return;
    if (playing) {
      clearTimer();
      set({ playing: false });
      return;
    }
    // Koniec trasy → wznowienie startuje od nowa (jak w panelu).
    if (index >= stops.length - 1) {
      get().start(get().meta ?? { key: "", title: "", line: "", color: "#10b998" }, stops);
      return;
    }
    set({ playing: true });
    timer = setInterval(() => get().tick(), get().intervalMs);
  },
  stop: () => {
    clearTimer();
    set({ meta: null, stops: [], index: -1, playing: false });
  },
  tick: () => {
    const { index, stops, playing } = get();
    if (!playing) return;
    if (index + 1 < stops.length) {
      set({ index: index + 1 });
    } else {
      clearTimer();
      set({ playing: false });
    }
  },
}));
