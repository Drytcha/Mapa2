// WŁASNY system kursówek/brygad — zamiennik zewnętrznych baz danych (bez zewnętrznych scraperów).
// Buduje roster z GTFS (block_id) + heurystyki operatora + ręczne korekty.
// Funkcjonalność podobna do zewnętrznych serwisów kursówek: lista brygad, szczegóły,
// kalkulator km, eksport CSV/PDF — ale dane wyprowadzane lokalnie z GTFS i GPS.
import type { GtfsMemoryStore, BrigadeItem, BrigadeTripView, WalbrzychOperatorKey } from "../types";
import { getOrCreateDutyRoster, type DutyCandidate } from "./dutyResolver";
import { loadTripShapeOverrides } from "./routeEditorCore";
import { compareLineCodes, parseDutyPair } from "../core/text";
import { gtfsTimeToMs } from "../core/time";
import { pathLengthM } from "../core/geo";

export function operatorForLine(line: string, _serviceId: string): WalbrzychOperatorKey {
  // Heurystyka: linie podmiejskie (30, S*) -> ŚKA, reszta -> MZUK. Nadpisania ręczne w UI.
  if (line === "30" || /^S\d+$/.test(line)) return "ska";
  return "mzuk";
}

export function getDutyCatalog(store: GtfsMemoryStore, serviceDate: string): BrigadeItem[] {
  const roster = getOrCreateDutyRoster(store, serviceDate, operatorForLine);
  return roster
    .map((c) => {
      const first = Math.min(...c.trips.map((t) => t.startMs));
      const last = Math.max(...c.trips.map((t) => t.endMs));
      const km = estimateDutyKm(store, c, serviceDate);
      return {
        duty: c.duty,
        line: c.line,
        operator: c.operator,
        trips: c.trips.length,
        firstMs: first,
        lastMs: last,
        km,
      };
    })
    .sort((a, b) => compareDutyNumbers(a.duty, b.duty));
}

/** Sortowanie brygad jak w starej wersji (2f961fc): linia, potem numer. */
function compareDutyNumbers(a: string, b: string): number {
  const pa = parseDutyPair(a);
  const pb = parseDutyPair(b);
  if (pa && pb) {
    const lineCmp = compareLineCodes(pa.line, pb.line);
    if (lineCmp !== 0) return lineCmp;
    return Number(pa.suffix) - Number(pb.suffix);
  }
  return a.localeCompare(b, "pl", { numeric: true });
}

export function getDutyDetail(
  store: GtfsMemoryStore,
  serviceDate: string,
  duty: string,
): { item: BrigadeItem; trips: BrigadeTripView[] } | null {
  const roster = getOrCreateDutyRoster(store, serviceDate, operatorForLine);
  const cand = roster.find((c) => c.duty === duty);
  if (!cand) return null;
  const trips: BrigadeTripView[] = cand.trips.map((t) => {
    const gtfsTrip = store.trips.get(t.tripId);
    return {
      tripId: t.tripId,
      line: t.routeShort,
      headsign: gtfsTrip?.headsign || "",
      startMs: t.startMs,
      endMs: t.endMs,
    };
  });
  const first = Math.min(...cand.trips.map((t) => t.startMs));
  const last = Math.max(...cand.trips.map((t) => t.endMs));
  return {
    item: {
      duty: cand.duty,
      line: cand.line,
      operator: cand.operator,
      trips: cand.trips.length,
      firstMs: first,
      lastMs: last,
      km: estimateDutyKm(store, cand, serviceDate),
    },
    trips,
  };
}

export function estimateDutyKm(
  store: GtfsMemoryStore,
  cand: DutyCandidate,
  serviceDate: string,
): number {
  let totalM = 0;
  for (const t of cand.trips) {
    const gtfsTrip = store.trips.get(t.tripId);
    // Shape efektywny („Poprawa trasy” może przenieść kurs na inny wariant).
    const overridden = loadTripShapeOverrides()[t.tripId];
    const sid =
      overridden && store.shapes.has(overridden) ? overridden : gtfsTrip?.shapeId || null;
    if (sid) {
      const shape = store.shapes.get(sid);
      if (shape && shape.length > 1) {
        totalM += pathLengthM(shape.map((p) => [p.lat, p.lon] as [number, number]));
        continue;
      }
    }
    const times = store.stopTimes.get(t.tripId) ?? [];
    const coords: Array<[number, number]> = [];
    for (const st of times) {
      const stop = store.stops.get(st.stopId);
      if (stop) coords.push([stop.stopLat, stop.stopLon]);
    }
    if (coords.length > 1) totalM += pathLengthM(coords);
  }
  void serviceDate;
  return Math.round((totalM / 1000) * 10) / 10;
}

export function computeWorkSpans(
  cand: DutyCandidate,
): Array<{ fromMs: number; toMs: number; breakMin: number }> {
  const spans: Array<{ fromMs: number; toMs: number; breakMin: number }> = [];
  const sorted = [...cand.trips].sort((a, b) => a.startMs - b.startMs);
  let curFrom = sorted[0]?.startMs ?? 0;
  let prevEnd = sorted[0]?.endMs ?? 0;
  for (let i = 1; i < sorted.length; i++) {
    const gapMin = (sorted[i].startMs - prevEnd) / 60000;
    if (gapMin > 45) {
      spans.push({ fromMs: curFrom, toMs: prevEnd, breakMin: Math.round(gapMin) });
      curFrom = sorted[i].startMs;
    }
    prevEnd = Math.max(prevEnd, sorted[i].endMs);
  }
  if (sorted.length) spans.push({ fromMs: curFrom, toMs: prevEnd, breakMin: 0 });
  return spans;
}

export function buildBrigadesCsv(items: BrigadeItem[]): string {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const rows: Array<Array<string | number>> = [
    [
      "Brygada",
      "Linia",
      "Przewoźnik",
      "Liczba kursów",
      "Pierwszy kurs",
      "Ostatni kurs",
      "Kilometry",
    ],
  ];
  items.forEach((i) =>
    rows.push([
      i.duty,
      i.line,
      i.operator === "mzuk" ? "MZUK" : i.operator === "ska" ? "ŚKA" : "Inny",
      i.trips,
      new Date(i.firstMs).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }),
      new Date(i.lastMs).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" }),
      i.km,
    ]),
  );
  return "\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
}

export function downloadText(
  filename: string,
  text: string,
  mime = "text/csv;charset=utf-8",
): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function serviceDateToGtfs(serviceDate: string): string {
  return serviceDate.replace(/-/g, "");
}
export { gtfsTimeToMs };
