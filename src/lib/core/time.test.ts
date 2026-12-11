import { describe, it, expect } from "vitest";
import {
  warsawDateId,
  warsawHour,
  serviceDateId,
  gtfsTimeToMs,
  parseGtfsTime,
  formatClock,
  formatDelay,
  delayTone,
} from "./time";

describe("time — Europe/Warsaw", () => {
  it("warsawDateId zwraca YYYY-MM-DD wg strefy Warszawy", () => {
    // 2026-06-15 12:00 w Warszawie (CEST, UTC+2) = 10:00 UTC
    expect(warsawDateId(Date.UTC(2026, 5, 15, 10, 0))).toBe("2026-06-15");
    // 2026-06-15 23:30 UTC = 2026-06-16 01:30 w Warszawie
    expect(warsawDateId(Date.UTC(2026, 5, 15, 23, 30))).toBe("2026-06-16");
  });

  it("serviceDateId: po północy dzień rozkładowy to dzień poprzedni", () => {
    // 2026-12-12 00:30 UTC = 01:30 CET w Warszawie -> kurs należy do 2026-12-11
    expect(serviceDateId(Date.UTC(2026, 11, 12, 0, 30))).toBe("2026-12-11");
    // 2026-12-12 11:00 UTC = 12:00 CET -> ten sam dzień
    expect(serviceDateId(Date.UTC(2026, 11, 12, 11, 0))).toBe("2026-12-12");
  });

  it("warsawHour zwraca godzinę po polsku (bez 24:xx)", () => {
    expect(warsawHour(Date.UTC(2026, 11, 12, 0, 30))).toBe(1);
    expect(warsawHour(Date.UTC(2026, 11, 12, 23, 0))).toBe(0); // 00:00 CET następnego dnia
  });

  it("gtfsTimeToMs uwzględnia offset strefy (lato i zima)", () => {
    // lato (CEST +2): 08:00 GTFS -> 06:00 UTC
    expect(gtfsTimeToMs("2026-06-15", 8 * 3600)).toBe(Date.UTC(2026, 5, 15, 6, 0));
    // zima (CET +1): 08:00 GTFS -> 07:00 UTC
    expect(gtfsTimeToMs("2026-01-10", 8 * 3600)).toBe(Date.UTC(2026, 0, 10, 7, 0));
  });

  it("parseGtfsTime obsługuje godziny >24 i odrzuca śmieci", () => {
    expect(parseGtfsTime("25:30:00")).toBe(91800);
    expect(parseGtfsTime("08:05:00")).toBe(29100);
    expect(parseGtfsTime("błędne")).toBe(0);
  });

  it("formatClock i formatDelay po polsku", () => {
    expect(formatClock(Date.UTC(2026, 5, 15, 10, 5))).toBe("12:05");
    expect(formatDelay(90)).toBe("-1:30");
    expect(formatDelay(-30)).toBe("+0:30");
    expect(formatDelay(null)).toBe("brak danych");
    expect(delayTone(181)).toBe("late-high");
    expect(delayTone(-61)).toBe("early-big");
  });
});
