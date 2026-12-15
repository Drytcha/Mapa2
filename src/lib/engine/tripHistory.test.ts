import { describe, expect, it } from "vitest";
import {
  EXECUTED_MATCH_TOLERANCE_MS,
  parseTripHistory,
  splitExecutedGlobally,
  tripHistoryUrl,
  type ExecutedTripRecord,
} from "./tripHistory";
import type { BrigadeTripView } from "../types";

function record(over: Partial<ExecutedTripRecord> = {}): ExecutedTripRecord {
  return {
    dateId: "2026-12-11",
    line: "2",
    firstStop: "Sokołowskiego - szpital",
    lastStop: "Boguszów-Gorce - Kuźnice",
    scheduledStartMs: 1_797_000_000_000,
    scheduledEndMs: 1_797_000_300_000,
    ...over,
  };
}

function trip(over: Partial<BrigadeTripView> = {}): BrigadeTripView {
  return {
    tripId: "t1",
    line: "2",
    headsign: "Kuźnice",
    startMs: 1_797_000_000_000,
    endMs: 1_797_000_300_000,
    ...over,
  };
}

describe("tripHistory: parser payloadu", () => {
  it("wybiera ostatni dzień z rekordami i odrzuca uszkodzone wiersze", () => {
    const parsed = parseTripHistory({
      records: [
        {
          date_id: "2026-12-10",
          line: "2",
          first_stop: "A",
          last_stop: "B",
          scheduled_start_ms: 1,
          scheduled_end_ms: 2,
        },
        { date_id: "2026-12-11", line: "", scheduled_start_ms: 3 },
        {
          date_id: "2026-12-11",
          line: "5",
          first_stop: "C",
          last_stop: "D",
          scheduled_start_ms: 100,
          scheduled_end_ms: 200,
        },
        { date_id: "2026-12-11", line: "9", scheduled_start_ms: "xxx" },
      ],
    });
    expect(parsed?.dateId).toBe("2026-12-11");
    expect(parsed?.records).toHaveLength(1);
    expect(parsed?.records[0].line).toBe("5");
    expect(parsed?.records[0].scheduledEndMs).toBe(200);
  });

  it("zwraca null przy pustym lub uszkodzonym payloadzie", () => {
    expect(parseTripHistory(null)).toBeNull();
    expect(parseTripHistory({})).toBeNull();
    expect(parseTripHistory({ records: [] })).toBeNull();
  });

  it("kiedy brak endu — kończy planowanym startem", () => {
    const parsed = parseTripHistory({
      records: [
        {
          date_id: "2026-12-11",
          line: "2",
          scheduled_start_ms: 500,
        },
      ],
    });
    expect(parsed?.records[0].scheduledEndMs).toBe(500);
  });
});

describe("tripHistory: URL API", () => {
  it('base „self" (build Cloudflare) = ten sam origin', () => {
    expect(tripHistoryUrl("self")).toBe("/api/history/trips?days=30&limit=20000");
    expect(tripHistoryUrl("")).toBe("/api/history/trips?days=30&limit=20000");
  });

  it("pełny URL z sufiksem bez podwójnego ukośnika", () => {
    expect(tripHistoryUrl("https://x.example/")).toBe(
      "https://x.example/api/history/trips?days=30&limit=20000",
    );
  });
});

describe("tripHistory: dopasowanie wykonanych kursów", () => {
  const ends = { first: "Sokołowskiego - szpital", last: "Boguszów-Gorce - Kuźnice" };

  it("kurs ze zgodnym rekordem = wykonany, bez rekordu = brakujący", () => {
    const entries = new Map([
      [
        "2/01",
        [
          { duty: "2/01", trip: trip(), ends },
          { duty: "2/01", trip: trip({ tripId: "t2", startMs: 1_797_004_000_000 }), ends },
        ],
      ],
    ]);
    const splits = splitExecutedGlobally(["2/01"], entries, [
      record({ scheduledStartMs: 1_797_000_050_000 }), // start z tolerancją
    ]);
    const split = splits.get("2/01")!;
    expect(split.executed).toHaveLength(1);
    expect(split.executed[0].trip.tripId).toBe("t1");
    expect(split.missing).toHaveLength(1);
    expect(split.missing[0].trip.tripId).toBe("t2");
  });

  it("rekord przypisuje się tylko jednemu kursowi", () => {
    const entries = new Map([
      [
        "2/01",
        [
          { duty: "2/01", trip: trip({ tripId: "a" }), ends },
          { duty: "2/01", trip: trip({ tripId: "b" }), ends },
        ],
      ],
    ]);
    const splits = splitExecutedGlobally(["2/01"], entries, [record()]);
    expect(splits.get("2/01")!.executed).toHaveLength(1);
    expect(splits.get("2/01")!.missing).toHaveLength(1);
  });

  it("poza tolerancją czasu = brakujący", () => {
    const entries = new Map([
      [
        "2/01",
        [
          {
            duty: "2/01",
            trip: trip({ startMs: 1_797_000_000_000 }),
            ends,
          },
        ],
      ],
    ]);
    const splits = splitExecutedGlobally(["2/01"], entries, [
      record({
        scheduledStartMs: 1_797_000_000_000 + EXECUTED_MATCH_TOLERANCE_MS + 1,
      }),
    ]);
    expect(splits.get("2/01")!.executed).toHaveLength(0);
    expect(splits.get("2/01")!.missing).toHaveLength(1);
  });

  it("różne nazwy przystanków — dopasowanie luźne (linia + czas)", () => {
    const entries = new Map([
      [
        "2/01",
        [{ duty: "2/01", trip: trip(), ends: { first: "Nowa nazwa A", last: "Nowa nazwa B" } }],
      ],
    ]);
    const splits = splitExecutedGlobally(["2/01"], entries, [record()]);
    expect(splits.get("2/01")!.executed).toHaveLength(1);
    expect(splits.get("2/01")!.missing).toHaveLength(0);
  });

  it("pusta lista rekordów = wszystkie brakujące", () => {
    const entries = new Map([["2/01", [{ duty: "2/01", trip: trip(), ends }]]]);
    const splits = splitExecutedGlobally(["2/01"], entries, []);
    expect(splits.get("2/01")!.missing).toHaveLength(1);
    expect(splits.get("2/01")!.executed).toHaveLength(0);
  });
});
