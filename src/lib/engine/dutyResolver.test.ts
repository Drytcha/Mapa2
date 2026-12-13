import { describe, it, expect } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { parseGtfsArchive } from "./gtfsArchiveParser";
import { buildDutyRoster, getOrCreateDutyRoster } from "./dutyResolver";
import { resolveDutyOperator } from "./dutyOperators";
import { operatorForLine } from "./dutyRoster";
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
    // Jak stary formatDutyCode(2f961fc): „2-03" -> „2/03", sam numer bez
    // pary linia-numer zostaje bez zmian („01" -> „01").
    expect(dutyCodeForTrip("2", "WKD", "2-07")).toBe("2/07");
    expect(dutyCodeForTrip("2", "WKD", "01")).toBe("01");
    expect(dutyCodeForTrip("15", "WKD", "15_02")).toBe("15_02");
    // Brak block_id — ten sam fallback co w buildDutyRoster.
    expect(dutyCodeForTrip("2", "WKD", "")).toBe("2/01");
  });
});

/* Mini-feed: dedup numeru na2 service days, filtr dnia, blok między liniami,
   kolumna `brigade` zamiast block_id (jak zbiorkom/ODT). */
function miniFeedZip(): Uint8Array {
  const csv = (rows: string[][]) => rows.map((r) => r.join(",")).join("\n") + "\n";
  const trips = [
    ["trip_id", "route_id", "service_id", "trip_headsign", "block_id", "brigade"],
    // ten sam blok na dwóch service days -> JEDNA brygada „2/03"
    ["T1", "R2", "SERV1", "Kuźnice", "2-03", ""],
    ["T2", "R2", "SERV2", "Kuźnice", "2-03", ""],
    // blok obsługujący dwie linie -> jeden wpis z servedLines [2, 8]
    ["T3", "R8", "SERV1", "Dworzec", "2-03", ""],
    // service obowiązuje tylko do20260102 -> poza dniem2026-12-12
    ["T4", "R2", "SERV3", "Stare Miasto", "2-09", ""],
    // brak block_id, numer z niestandardowej kolumny `brigade`
    ["T5", "R2", "SERV1", "Galeria", "", "2-07"],
  ];
  const stopTimes = [
    ["trip_id", "stop_id", "arrival_time", "departure_time", "stop_sequence"],
    ...["T1", "T2", "T3", "T4", "T5"].flatMap((t) => [
      [t, "S1", "06:00:00", "06:00:00", "1"],
      [t, "S2", "06:10:00", "06:10:00", "2"],
    ]),
  ];
  return zipSync({
    "agency.txt": strToU8(
      csv([
        ["agency_id", "agency_name", "agency_timezone"],
        ["A", "Test", "Europe/Warsaw"],
      ]),
    ),
    "routes.txt": strToU8(
      csv([
        ["route_id", "route_short_name", "route_long_name"],
        ["R2", "2", "Linia 2"],
        ["R8", "8", "Linia 8"],
      ]),
    ),
    "calendar.txt": strToU8(
      csv([
        [
          "service_id",
          "monday",
          "tuesday",
          "wednesday",
          "thursday",
          "friday",
          "saturday",
          "sunday",
          "start_date",
          "end_date",
        ],
        ["SERV1", "1", "1", "1", "1", "1", "1", "1", "20260101", "20271231"],
        ["SERV2", "1", "1", "1", "1", "1", "1", "1", "20260101", "20271231"],
        ["SERV3", "1", "1", "1", "1", "1", "1", "1", "20260101", "20260102"],
      ]),
    ),
    "trips.txt": strToU8(csv(trips)),
    "stop_times.txt": strToU8(csv(stopTimes)),
    "stops.txt": strToU8(
      csv([
        ["stop_id", "stop_name", "stop_lat", "stop_lon"],
        ["S1", "Pętla", "50.74", "16.29"],
        ["S2", "Rynek", "50.75", "16.30"],
      ]),
    ),
  });
}

describe("buildDutyRoster — naprawy wg starej wersji (2f961fc)", () => {
  const store = parseGtfsArchive(miniFeedZip());
  const date = "2026-12-12";
  const roster = buildDutyRoster(store, date, operatorForLine);

  it("ten sam blok na dwóch service days = jedna brygada (bez duplikatów)", () => {
    const duties = roster.map((c) => c.duty);
    expect(duties.filter((d) => d === "2/03")).toHaveLength(1);
    expect(new Set(duties).size).toBe(duties.length);
  });

  it("blok między liniami = jeden wpis obsługujący obie linie", () => {
    const c = roster.find((x) => x.duty === "2/03");
    expect(c).toBeTruthy();
    expect([...c!.servedLines].sort()).toEqual(["2", "8"]);
    expect(c!.trips).toHaveLength(3); // T1 + T2 + T3
  });

  it("filtr dnia: trip z nieaktywnym service nie trafia do rosteru", () => {
    expect(roster.find((x) => x.duty === "2/09")).toBeUndefined();
    expect(roster.some((x) => x.trips.some((t) => t.tripId === "T4"))).toBe(false);
  });

  it("kolumna `brigade` zamiast block_id (zbiorkom/ODT)", () => {
    expect(roster.find((x) => x.duty === "2/07")).toBeTruthy();
  });

  it("numer w formacie starej apki (2-03 -> 2/03)", () => {
    expect(dutyCodeForTrip("2", "SERV1", "2-03")).toBe("2/03");
    expect(dutyCodeForTrip("2", "SERV1", "01")).toBe("01");
    expect(dutyCodeForTrip("2", "SERV1", "")).toBe("2/01"); // fallback bez block_id
  });
});

describe("getOrCreateDutyRoster — cache (bez rebuildu w każdym pollu)", () => {
  const store = parseGtfsArchive(miniFeedZip());
  const date = "2026-12-12";

  it("drugie wywołanie zwraca ten sam obiekt — build raz na dzień", () => {
    const a = getOrCreateDutyRoster(store, date, operatorForLine);
    const b = getOrCreateDutyRoster(store, date, operatorForLine);
    expect(b).toBe(a);
  });

  it("inny dzień rozkładowy = nowy roster (nie stary z cache)", () => {
    const a = getOrCreateDutyRoster(store, date, operatorForLine);
    const b = getOrCreateDutyRoster(store, "2026-12-13", operatorForLine);
    expect(b).not.toBe(a);
    // cache trzyma ostatni dzień — ponowne pytanie o niego zwraca ten sam obiekt
    expect(getOrCreateDutyRoster(store, "2026-12-13", operatorForLine)).toBe(b);
    expect(getOrCreateDutyRoster(store, date, operatorForLine)).not.toBe(b);
  });
});

describe("przewoźnik kursówki — live-duty-operators (nie zawsze MZUK)", () => {
  it("ta sama kursówka: MZUK w robocze, ŚKA w soboty — jak w danych „1 - SKA”/„2 - MZUK”", () => {
    const store = parseGtfsArchive(miniFeedZip());
    // SERV1/SERV2 są aktywne codziennie (sufiksu brak → exact z mapy nie trafia);
    // dla realnych rozkładów 388_RS vs 388_SO patrzymy wprost na resolver:
    expect(resolveDutyOperator(["388_RS"], "15/02", "mzuk")).toBe("mzuk");
    expect(resolveDutyOperator(["388_SO"], "15/02", "mzuk")).toBe("ska");
    expect(resolveDutyOperator(["388_NH"], "15/02", "mzuk")).toBe("ska");
    // wydanie „390_*” nie ma kluczy — po sufiksie dnia sięga po388 (inne wydanie)
    expect(resolveDutyOperator(["390_SO"], "15/02", "mzuk")).toBe("ska");
    expect(resolveDutyOperator(["390_RS"], "15/02", "mzuk")).toBe("mzuk");
    // brak danych → fallback heurystyczny
    expect(resolveDutyOperator(["388_RS"], "nie/istnieje", "mzuk")).toBe("mzuk");
    void store;
  });
});
