import { describe, expect, it } from "vitest";
import { groupDeparturesByLine } from "./departureGroups";
import type { StopDepartureItem } from "./types";

function dep(partial: Partial<StopDepartureItem>): StopDepartureItem {
  return {
    tripId: "T1",
    serviceDateId: "20261212",
    kursowkaId: "",
    kursowka: "",
    brigadeSource: "gtfs",
    routeShort: "2",
    routeColor: "#123456",
    routeTextColor: "#ffffff",
    routeLong: "",
    headsign: "",
    finalStop: "",
    direction: 0,
    minutes: 0,
    atMs: 1_000,
    clock: "10:00",
    dateLabel: "2026-12-12",
    isRealtime: false,
    delaySeconds: 0,
    vehicleId: null,
    operatorName: null,
    operatorKey: null,
    ...partial,
  };
}

describe("groupDeparturesByLine", () => {
  it("grupuje po linii i sortuje numerycznie", () => {
    const groups = groupDeparturesByLine([
      dep({ tripId: "a", routeShort: "18" }),
      dep({ tripId: "b", routeShort: "2" }),
      dep({ tripId: "c", routeShort: "5" }),
    ]);
    expect(groups.map((g) => g.line)).toEqual(["2", "5", "18"]);
  });

  it("linia z oficjalną legendą: litera wariantu z kierunku (headsign)", () => {
    const groups = groupDeparturesByLine([
      dep({
        tripId: "a",
        headsign: "Boguszów-Gorc - Kuźnice",
        finalStop: "Boguszów-Gorc - Kuźnice",
      }),
      dep({
        tripId: "b",
        headsign: "Boguszów-Gorc - Kuźnice",
        finalStop: "Boguszów-Gorc - Kuźnice",
      }),
      dep({ tripId: "c", headsign: "Rynek", finalStop: "Rynek" }),
    ]);
    const [group] = groups;
    const kuznice = group.directions.find((d) => d.suffix === "k");
    expect(kuznice).toBeTruthy();
    expect(kuznice?.legendText).toBe("kurs przedłużony do Boguszowa-Gorc - Kuźnic");
    // Kurs bez pasującego wzorca zostaje kierunkiem podstawowym.
    expect(group.directions.some((d) => d.main && d.suffix === "")).toBe(true);
  });

  it("linia bez legendy: dominujący kierunek bez litery, odchylenia z literą", () => {
    const departures = [
      dep({ tripId: "a", routeShort: "99", finalStop: "Jedlina-Zdrój" }),
      dep({ tripId: "b", routeShort: "99", finalStop: "Jedlina-Zdrój" }),
      dep({ tripId: "c", routeShort: "99", finalStop: "Jedlina-Zdrój" }),
      dep({ tripId: "d", routeShort: "99", finalStop: "Wałbrzych Miasto" }),
    ];
    const [group] = groupDeparturesByLine(departures);
    const main = group.directions.find((d) => d.main);
    expect(main?.suffix).toBe("");
    expect(main?.label).toBe("Jedlina-Zdrój");
    const deviation = group.directions.find((d) => !d.main);
    expect(deviation?.suffix).toBeTruthy();
    expect(deviation?.label).toBe("Wałbrzych Miasto");
  });

  it("duplikaty tripId|atMs nie są liczone dwa razy", () => {
    const same = dep({ tripId: "a" });
    const groups = groupDeparturesByLine([same, same, dep({ tripId: "b" })]);
    expect(groups[0].departures).toHaveLength(2);
  });
});
