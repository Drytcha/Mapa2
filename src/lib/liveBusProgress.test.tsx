import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildTripProgress,
  describeForecastDelta,
  describeStopDelta,
  mergeVehicleProgress,
  waitingForDeparture,
  TRIP_LEGEND,
} from "./liveBusProgress";
import type { VehicleTripStop } from "./engine/gtfsStore";
import { CourseRun } from "../components/panels/CourseRun";

/** Przeniesione ze starego scripts/test-live-bus-card.tsx (2f961fc). */

const DAY = Date.UTC(2026, 10, 22, 0, 0, 0);
const at = (hours: number, minutes: number) => DAY + (hours * 60 + minutes) * 60_000;

function stop(
  sequence: number,
  name: string,
  hours: number,
  minutes: number,
  passed = false,
): VehicleTripStop {
  const ms = at(hours, minutes);
  return { sequence, name, scheduledArrival: ms, scheduledDeparture: ms, passed };
}

const stops: VehicleTripStop[] = [
  stop(1, "Wałbrzych Rynek", 10, 0, true),
  stop(2, "Piaskowa Góra", 10, 12, true),
  { ...stop(3, "Podzamcze", 10, 22), predictedDeparture: at(10, 24) },
  stop(4, "Szczawienko", 10, 30),
  stop(5, "Kozice", 10, 40),
];

describe("buildTripProgress — schemat przystanków", () => {
  it("cała trasa: przebyte zostają, bieżący/następny/końcowy mają statusy", () => {
    const rows = buildTripProgress(stops, { complete: true, delaySeconds: 120, isRealtime: true });
    expect(rows).toHaveLength(5);
    expect(rows.filter((r) => r.status === "passed")).toHaveLength(2);
    expect(rows.filter((r) => r.status === "current")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "next")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "final")).toHaveLength(1);
    expect(rows[0].name).toBe("Wałbrzych Rynek");
    expect(rows[4].status).toBe("final");
  });

  it("prognoza GPS: delta120 s = ton late i chip „2 min opóźnienia”", () => {
    const rows = buildTripProgress(stops, { complete: true });
    const predicted = rows.find((r) => r.predictedMs !== null);
    expect(predicted?.deltaSeconds).toBe(120);
    expect(predicted?.tone).toBe("late");
    expect(predicted?.toneStyle.bg).toBe("#fca5a5");
    expect(describeForecastDelta(120)).toBe("2 min opóźnienia");
    expect(describeForecastDelta(null)).toBe("punktualnie");
    expect(describeForecastDelta(-90)).toBe("1 min wcześniej");
  });

  it("niepełny kurs (GPS tylko): brak statusu final i przebytych", () => {
    const rows = buildTripProgress(
      stops.filter((s) => !s.passed),
      { complete: false },
    );
    expect(rows.some((r) => r.status === "final")).toBe(false);
    expect(rows.some((r) => r.status === "passed")).toBe(false);
  });

  it("kurs z rozkładu (estimated): bez markera bieżący/następny", () => {
    const rows = buildTripProgress(
      stops.filter((s) => !s.passed),
      {
        complete: true,
        estimated: true,
      },
    );
    expect(rows.some((r) => r.status === "current" || r.status === "next")).toBe(false);
    expect(rows.some((r) => r.status === "final")).toBe(true);
  });

  it("pusta lista → pusty schemat", () => {
    expect(buildTripProgress([])).toEqual([]);
  });
});

describe("describeStopDelta — konwencja aplikacji", () => {
  it("planowo przy braku i przy różnicy <30 s", () => {
    expect(describeStopDelta(null)).toBe("planowo");
    expect(describeStopDelta(15)).toBe("planowo");
  });
  it("minus za rozkładem", () => {
    expect(describeStopDelta(120)).toBe("-2:00");
  });
});

describe("mergeVehicleProgress — rozkład + GPS", () => {
  const tripStops = [
    stop(1, "A", 10, 0),
    stop(2, "B", 10, 10),
    stop(3, "C", 10, 20),
    stop(4, "D", 10, 30),
  ];
  const vehicle = {
    upcomingStops: [
      { sequence: 3, name: "C", scheduledArrival: at(10, 20), scheduledDeparture: at(10, 20) },
    ],
    delaySeconds: 120,
    delayKnown: true,
  };

  it("kotwica GPS: przystanki przed nią przebyte, prognoza = rozkład + opóźnienie", () => {
    const merged = mergeVehicleProgress(tripStops, vehicle);
    expect(merged.filter((s) => s.passed)).toHaveLength(2);
    expect(merged[2].passed).toBe(false);
    expect(merged[2].predictedDeparture).toBe(at(10, 20) + 120_000);
    expect(merged[2].predictionSource).toBe("model");
    expect(merged[2].progressUnknown).toBe(false);
  });

  it("bez kotwicy: postęp nieznany, bez zmyślanych przebytych i prognoz", () => {
    const merged = mergeVehicleProgress(tripStops, {
      upcomingStops: [],
      delaySeconds: 60,
      delayKnown: true,
    });
    expect(merged.every((s) => !s.passed)).toBe(true);
    expect(merged.every((s) => s.progressUnknown)).toBe(true);
    expect(merged.every((s) => s.predictedDeparture == null)).toBe(true);
  });
});

describe("waitingForDeparture", () => {
  it("czeka na odjazd, gdy kurs jeszcze nie ruszył", () => {
    const next = stops.map((s) => ({ ...s, passed: false }));
    const now = at(9, 55);
    const res = waitingForDeparture(next, { isRealtime: false, nowMs: now });
    expect(res.waiting).toBe(true);
    expect(res.label).toContain("Czeka na odjazd o");
  });
});

describe("CourseRun — render schematu", () => {
  it("rysuje wszystkie przystanki, statusy, legendę i opisy", () => {
    const html = renderToStaticMarkup(
      <CourseRun stops={stops} complete loading={false} delaySeconds={120} isRealtime />,
    );
    expect(html.match(/data-testid="trip-stop"/g)).toHaveLength(5);
    expect(html.match(/data-status="passed"/g)).toHaveLength(2);
    expect(html.match(/data-status="current"/g)).toHaveLength(1);
    expect(html.match(/data-status="next"/g)).toHaveLength(1);
    expect(html.match(/data-status="final"/g)).toHaveLength(1);
    expect(html).toContain("line-through");
    expect(html).toContain("następny");
    expect(html).toContain("końcowy");
    expect(html).toContain("Legenda punktualności");
    expect(html).toContain("Czeka na odjazd");
    expect(html).toContain("Tylko rozkład");
    expect(TRIP_LEGEND.length).toBeGreaterThan(0);
  });

  it("niepełny kurs mówi o tym wprost; pusty — komunikat wczytywania", () => {
    const partial = renderToStaticMarkup(
      <CourseRun
        stops={stops.filter((s) => !s.passed)}
        complete={false}
        loading={false}
        delaySeconds={0}
        isRealtime={false}
      />,
    );
    expect(partial).toContain("pokazano tylko znane przystanki GPS");
    expect(partial).not.toContain('data-status="final"');

    const empty = renderToStaticMarkup(
      <CourseRun stops={[]} complete={false} loading delaySeconds={0} isRealtime={false} />,
    );
    expect(empty).toContain("Wczytywanie przebiegu kursu");
  });
});
