import { describe, it, expect } from "vitest";
import { calculateJourney, defaultScheduleSettings, localDateTimeMs } from "./schedule";
import type { ScheduleSettings } from "../types";

function baseSettings(overrides: Partial<ScheduleSettings> = {}): ScheduleSettings {
  return {
    ...defaultScheduleSettings(Date.UTC(2026, 11, 11, 12, 0)),
    ...overrides,
  };
}

describe("schedule — calculateJourney", () => {
  it("mode now: odjazd = teraz, przyjazd = travel + bufor", () => {
    const now = Date.UTC(2026, 11, 11, 12, 0);
    const j = calculateJourney(
      baseSettings({
        mode: "now",
        trafficEnabled: false,
        trafficLightsEnabled: false,
        bufferMinutes: 0,
      }),
      { baseSeconds: 600, signalCount: 0 },
      now,
    );
    expect(j.departure).toBe(now);
    expect(j.arrival).toBe(now + 600_000);
    expect(j.travelSeconds).toBe(600);
    expect(j.zone).toBe("Europe/Warsaw");
  });

  it("sygnały i szczyt doliczane do czasu przejazdu", () => {
    const now = Date.UTC(2026, 11, 11, 12, 0);
    const j = calculateJourney(
      baseSettings({
        mode: "now",
        trafficEnabled: true,
        peakDelayPercent: 50,
        trafficLightsEnabled: true,
        secondsPerSignal: 90,
        bufferMinutes: 0,
      }),
      { baseSeconds: 600, signalCount: 4 },
      now,
    );
    expect(j.signalSeconds).toBe(360); // 4 × 90 s
    expect(j.delaySeconds).toBe(300); // 50% z 600 s
    expect(j.travelSeconds).toBe(600 + 300 + 360);
    expect(j.arrival - j.departure).toBe(1260 * 1000);
  });

  it("bufor zwiększa przyjazd, ale nie czas przejazdu", () => {
    const now = Date.UTC(2026, 11, 11, 12, 0);
    const j = calculateJourney(
      baseSettings({
        mode: "now",
        trafficEnabled: false,
        trafficLightsEnabled: false,
        bufferMinutes: 10,
      }),
      { baseSeconds: 600, signalCount: 0 },
      now,
    );
    expect(j.travelSeconds).toBe(600);
    expect(j.bufferSeconds).toBe(600);
    expect(j.arrival - j.departure).toBe(1200 * 1000);
  });

  it("mode departure: odjazd z podanej godziny w Warszawie", () => {
    // 2026-12-11 08:30 Warszawa (CET +1) = 07:30 UTC
    const j = calculateJourney(
      baseSettings({
        mode: "departure",
        date: "2026-12-11",
        time: "08:30",
        trafficEnabled: false,
        trafficLightsEnabled: false,
        bufferMinutes: 0,
        occurrence: "earlier",
      }),
      { baseSeconds: 600, signalCount: 0 },
      Date.UTC(2026, 11, 11, 6, 0),
    );
    expect(j.departure).toBe(Date.UTC(2026, 11, 11, 7, 30));
    expect(j.arrival).toBe(Date.UTC(2026, 11, 11, 7, 40));
  });

  it("mode arrival z earlier/later zaokrągla odjazd do 5-minutowych slotów", () => {
    const now = Date.UTC(2026, 11, 11, 5, 0);
    const common = {
      mode: "arrival" as const,
      date: "2026-12-11",
      time: "09:03",
      trafficEnabled: false,
      trafficLightsEnabled: false,
      bufferMinutes: 0,
    };
    const earlier = calculateJourney(
      baseSettings({ ...common, occurrence: "earlier" }),
      { baseSeconds: 600, signalCount: 0 },
      now,
    );
    const later = calculateJourney(
      baseSettings({ ...common, occurrence: "later" }),
      { baseSeconds: 600, signalCount: 0 },
      now,
    );
    // 09:03 CET = 08:03 UTC; minus 10 min = 07:53 -> earlier: 07:50, later: 07:55
    expect(earlier.departure).toBe(Date.UTC(2026, 11, 11, 7, 50));
    expect(later.departure).toBe(Date.UTC(2026, 11, 11, 7, 55));
    expect(earlier.targetArrival).toBe(Date.UTC(2026, 11, 11, 8, 3));
  });

  it("mode arrival nie planuje odjazdu w przeszłość", () => {
    const now = Date.UTC(2026, 11, 11, 12, 0);
    const j = calculateJourney(
      baseSettings({
        mode: "arrival",
        date: "2026-12-11",
        time: "12:05",
        trafficEnabled: false,
        trafficLightsEnabled: false,
        bufferMinutes: 0,
        occurrence: "earlier",
      }),
      { baseSeconds: 600, signalCount: 0 },
      now,
    );
    expect(j.departure).toBeGreaterThanOrEqual(now);
    expect(j.arrival).toBe(j.departure + 600_000);
  });

  it("localDateTimeMs parsuje HH:MM w strefie Warszawy", () => {
    expect(localDateTimeMs("2026-12-11", "00:30")).toBe(Date.UTC(2026, 11, 10, 23, 30));
    expect(localDateTimeMs("2026-06-11", "12:00")).toBe(Date.UTC(2026, 5, 11, 10, 0));
  });
});
