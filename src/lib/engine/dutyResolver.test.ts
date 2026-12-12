import { describe, it, expect } from "vitest";
import {
  unambiguousDutyAssignments,
  dutySuffix,
  isTechnicalLine,
  dutySignature,
  dutyCodeForTrip,
} from "./dutyResolver";
import { hasUsableDelay, trackSpeed, resetSpeedHistory } from "./fleetEnrich";
import { formatDelay, delayTone } from "../core/time";
import { detectStopVisit } from "./passageDetector";
import { parseCsv } from "./gtfsArchiveParser";

describe("dutyResolver — jednoznaczność 1:1", () => {
  it("przypisuje parę wygrywającą po obu stronach z marginesem >= 15", () => {
    const map = unambiguousDutyAssignments([
      { vehicleId: "24", duty: "9/01", score: 120, source: "trip", note: "a" },
      { vehicleId: "24", duty: "9/02", score: 40, source: "schedule", note: "b" },
      { vehicleId: "25", duty: "9/02", score: 45, source: "signal", note: "c" },
    ]);
    expect(map.get("24")?.duty).toBe("9/01");
  });
  it("remis oznacza brak przypisania", () => {
    const map = unambiguousDutyAssignments([
      { vehicleId: "24", duty: "9/01", score: 50, source: "schedule", note: "a" },
      { vehicleId: "24", duty: "9/02", score: 48, source: "schedule", note: "b" },
    ]);
    expect(map.has("24")).toBe(false);
  });
  it("dutySuffix i techniczne", () => {
    expect(dutySuffix("9/01")).toBe("01");
    expect(isTechnicalLine("WY")).toBe(true);
    expect(isTechnicalLine("15")).toBe(false);
  });
  it("sygnatura bez współrzędnych", () => {
    const v = {
      vehicleId: "24",
      routeName: "15",
      tripId: "t1",
      tripStartMs: 1000,
      rawBrigade: "02",
      upcomingStops: [{ name: "Rynek" }],
    } as never;
    expect(dutySignature(v, "2026-12-11")).toContain("24~15~t1");
  });
});

describe("hasUsableDelay — delay:0 bez headsign nie jest pomiarem", () => {
  it("linia 30: delay 0 bez pól -> false", () => {
    expect(hasUsableDelay({ delay: 0 })).toBe(false);
  });
  it("delay z headsign -> true", () => {
    expect(hasUsableDelay({ delay: 120000, headsign: "Biały Kamień" })).toBe(true);
  });
  it("delay z upcomingStops -> true", () => {
    expect(hasUsableDelay({ delay: 60000, upcomingStops: [{ sequence: 1 }] })).toBe(true);
  });
});

describe("trackSpeed — dwa fixy, reset 180 s", () => {
  it("liczy prędkość i resetuje po przerwie", () => {
    resetSpeedHistory();
    expect(trackSpeed("v1", 50.77, 16.28, 1000000)).toBeNull();
    const s = trackSpeed("v1", 50.771, 16.28, 1010000);
    expect(s).not.toBeNull();
    expect(trackSpeed("v1", 50.772, 16.28, 1010000 + 200000)).toBeNull();
  });
});

describe("formatDelay — minus = opóźnienie", () => {
  it("formatuje wg konwencji pasażerskiej", () => {
    expect(formatDelay(90)).toBe("-1:30");
    expect(formatDelay(-30)).toBe("+0:30");
    expect(formatDelay(0)).toBe("0:00");
    expect(formatDelay(null)).toBe("brak danych");
    expect(delayTone(200)).toBe("late-high");
    expect(delayTone(-70)).toBe("early-big");
  });
});

describe("passageDetector", () => {
  it("next_advanced przy sequence +1", () => {
    const r = detectStopVisit({
      prevSequence: 5,
      nextSequence: 6,
      prevLat: 50.77,
      prevLon: 16.28,
      lat: 50.771,
      lon: 16.28,
      stopLat: 50.771,
      stopLon: 16.28,
      prevMs: 1000000,
      nowMs: 1010000,
      nearSinceMs: null,
    });
    expect(r.method).toBe("next_advanced");
  });
  it("coarse przy przerwie > 3 min", () => {
    const r = detectStopVisit({
      prevSequence: 5,
      nextSequence: 6,
      prevLat: null,
      prevLon: null,
      lat: 50.771,
      lon: 16.28,
      stopLat: 50.771,
      stopLon: 16.28,
      prevMs: 1000000,
      nowMs: 1000000 + 200000,
      nearSinceMs: null,
    });
    expect(r.method).toBe("coarse");
    expect(r.arrivedMs).toBeNull();
  });
});

describe("parseCsv — cudzysłowy, BOM, CRLF", () => {
  it("parsuje poprawnie", () => {
    const csv = '\uFEFFa,b\r\n"x,y",2\r\n3,4';
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0].a).toBe("x,y");
  });
});

describe("dutyCodeForTrip", () => {
  it("kod brygady zgodny z rosterem (block_id i fallback)", () => {
    expect(dutyCodeForTrip("2", "WKD", "01")).toBe("2/01");
    expect(dutyCodeForTrip("15", "WKD", "15_02")).toBe("15/02");
    expect(dutyCodeForTrip("2", "WKD", "2-07")).toBe("2/07");
    // Brak block_id — ten sam fallback co w buildDutyRoster.
    expect(dutyCodeForTrip("2", "WKD", "")).toBe("2/01");
  });
});
