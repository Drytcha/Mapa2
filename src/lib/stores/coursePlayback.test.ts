import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { useCoursePlayback, type PlaybackStop } from "./coursePlayback";

const META = { key: "trip-1", title: "Kurs: linia 2 · 12:30", line: "2", color: "#f97316" };
const STOPS: PlaybackStop[] = [
  { name: "Dworzec", lat: 50.77, lon: 16.28 },
  { name: "Rynek", lat: 50.78, lon: 16.29 },
  { name: "Kolejowa", lat: 50.79, lon: 16.3 },
];

describe("coursePlayback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useCoursePlayback.getState().stop();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("start odtwarzaje od pierwszego przystanku i tyka co1,3 s", () => {
    useCoursePlayback.getState().start(META, STOPS);
    const s = useCoursePlayback.getState();
    expect(s.index).toBe(0);
    expect(s.playing).toBe(true);
    expect(s.meta).toEqual(META);

    vi.advanceTimersByTime(1300);
    expect(useCoursePlayback.getState().index).toBe(1);
    vi.advanceTimersByTime(1300);
    expect(useCoursePlayback.getState().index).toBe(2);
  });

  it("na końcu trasy odtwarzanie staje na ostatnim przystanku", () => {
    useCoursePlayback.getState().start(META, STOPS);
    vi.advanceTimersByTime(1300 * 5);
    const s = useCoursePlayback.getState();
    expect(s.index).toBe(2);
    expect(s.playing).toBe(false);
    // Timer zatrzymany — dalsze ticki nic nie zmieniają.
    vi.advanceTimersByTime(1300 * 3);
    expect(useCoursePlayback.getState().index).toBe(2);
  });

  it("pauza zatrzymuje, wznowienie kontynuuje", () => {
    useCoursePlayback.getState().start(META, STOPS);
    vi.advanceTimersByTime(1300);
    useCoursePlayback.getState().toggle();
    expect(useCoursePlayback.getState().playing).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(useCoursePlayback.getState().index).toBe(1); // bez ruchu w pauzie

    useCoursePlayback.getState().toggle();
    expect(useCoursePlayback.getState().playing).toBe(true);
    vi.advanceTimersByTime(1300);
    expect(useCoursePlayback.getState().index).toBe(2);
  });

  it("wznowienie na końcu zaczyna od nowa", () => {
    useCoursePlayback.getState().start(META, STOPS);
    vi.advanceTimersByTime(1300 * 4);
    expect(useCoursePlayback.getState().index).toBe(2);
    expect(useCoursePlayback.getState().playing).toBe(false);

    useCoursePlayback.getState().toggle();
    const s = useCoursePlayback.getState();
    expect(s.index).toBe(0);
    expect(s.playing).toBe(true);
  });

  it("stop resetuje stan i marker (index -1, brak meta)", () => {
    useCoursePlayback.getState().start(META, STOPS);
    vi.advanceTimersByTime(1300);
    useCoursePlayback.getState().stop();
    const s = useCoursePlayback.getState();
    expect(s.index).toBe(-1);
    expect(s.playing).toBe(false);
    expect(s.meta).toBeNull();
    expect(s.stops).toHaveLength(0);
    vi.advanceTimersByTime(5000);
    expect(useCoursePlayback.getState().index).toBe(-1); // brak tykania
  });

  it("start bez przystanków nic nie odtwarza", () => {
    useCoursePlayback.getState().start(META, []);
    const s = useCoursePlayback.getState();
    expect(s.index).toBe(-1);
    expect(s.playing).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(useCoursePlayback.getState().index).toBe(-1);
  });
});
