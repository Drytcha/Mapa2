// Kreator własnej linii GTFS (5.10): rysowana trasa + przystanki -> paczka ZIP.
import { zipSync, strToU8, unzipSync } from "fflate";
import { distanceM } from "../core/geo";
import type { AuditStop } from "./routeAudit";

export interface CustomGtfsInput {
  line: string; // np. "N1" (≤24 znaki)
  headsign: string;
  path: Array<[number, number]>;
  stops: AuditStop[];
  serviceDate: string; // YYYY-MM-DD
  speedKmh?: number; // domyślnie 30 km/h
}

export interface CustomGtfsResult {
  zip: Uint8Array | null;
  errors: string[];
}

const TECHNICAL = new Set(["PRZ", "WY", "ZJ"]);

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csv(rows: Array<Array<string | number>>): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function gtfsClock(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function validateCustomGtfs(input: CustomGtfsInput): string[] {
  const errors: string[] = [];
  const line = input.line.trim();
  if (!line) errors.push("Podaj oznaczenie linii.");
  if (line.length > 24) errors.push("Oznaczenie linii maks. 24 znaki.");
  if (TECHNICAL.has(line))
    errors.push("Oznaczenie techniczne (PRZ/WY/ZJ) nie jest linią pasażerską.");
  if (input.path.length < 2) errors.push("Trasa musi mieć co najmniej 2 punkty.");
  if (input.stops.length < 2) errors.push("Podaj co najmniej 2 przystanki.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.serviceDate)) errors.push("Nieprawidłowa data usługi.");
  for (const s of input.stops) {
    if (!s.name.trim()) errors.push("Każdy przystanek musi mieć nazwę.");
    if (s.lat < 49 || s.lat > 52 || s.lon < 14 || s.lon > 19)
      errors.push(`Przystanek „${s.name}” poza zakresem Polski.`);
  }
  return errors;
}

/** Buduje kompletną paczkę GTFS (agency/stops/routes/trips/stop_times/calendar/shapes). */
export function buildCustomGtfs(input: CustomGtfsInput): CustomGtfsResult {
  const errors = validateCustomGtfs(input);
  if (errors.length) return { zip: null, errors };

  const line = input.line.trim();
  const speed = input.speedKmh && input.speedKmh > 0 ? input.speedKmh : 30;
  const ymd = input.serviceDate.replace(/-/g, "");

  // Czasy: start 08:00, każdy odcinek = dystans / prędkość (min. 60 s).
  let seconds = 8 * 3600;
  const stopTimes: Array<Array<string | number>> = [
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
  ];
  const stopsTxt: Array<Array<string | number>> = [
    ["stop_id", "stop_name", "stop_lat", "stop_lon"],
  ];
  input.stops.forEach((s, i) => {
    const id = `C${i + 1}`;
    stopsTxt.push([id, s.name.trim(), s.lat.toFixed(6), s.lon.toFixed(6)]);
    if (i > 0) {
      const prev = input.stops[i - 1];
      const d = distanceM([prev.lat, prev.lon], [s.lat, s.lon]);
      seconds += Math.max(60, Math.round(d / ((speed * 1000) / 3600) / 60) * 60);
    }
    const t = gtfsClock(seconds);
    stopTimes.push([`custom-${line}-1`, t, t, id, i + 1]);
  });

  const routesTxt = csv([
    ["route_id", "agency_id", "route_short_name", "route_long_name", "route_color", "route_type"],
    [`R-${line}`, "CUSTOM", line, input.headsign.trim() || line, "0d4f3b", "3"],
  ]);
  const tripsTxt = csv([
    ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id", "shape_id"],
    [`R-${line}`, "CUSTOM", `custom-${line}-1`, input.headsign.trim() || line, 0, `S-${line}`],
  ]);
  const calendarTxt = csv([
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
    ["CUSTOM", 1, 1, 1, 1, 1, 1, 1, ymd, ymd],
  ]);
  const shapesTxt: Array<Array<string | number>> = [
    ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
  ];
  input.path.forEach(([lat, lon], i) => {
    shapesTxt.push([`S-${line}`, lat.toFixed(6), lon.toFixed(6), i + 1]);
  });
  const agencyTxt = csv([
    ["agency_id", "agency_name", "agency_url", "agency_timezone"],
    ["CUSTOM", "Mapa2 (linia własna)", "https://example.invalid", "Europe/Warsaw"],
  ]);

  const files: Record<string, Uint8Array> = {
    "agency.txt": strToU8(agencyTxt),
    "stops.txt": strToU8(csv(stopsTxt)),
    "routes.txt": strToU8(routesTxt),
    "trips.txt": strToU8(tripsTxt),
    "stop_times.txt": strToU8(csv(stopTimes)),
    "calendar.txt": strToU8(calendarTxt),
    "shapes.txt": strToU8(csv(shapesTxt)),
  };

  const zip = zipSync(files, { level: 6 });
  return { zip, errors: [] };
}

/** Import istniejącej paczki (podgląd) — minimalny odczyt do formatu edytora. */
export function customGtfsSummary(zip: Uint8Array): {
  lines: string[];
  stops: number;
  trips: number;
} {
  const files = unzipSync(zip);
  const read = (name: string): string => (files[name] ? new TextDecoder().decode(files[name]) : "");
  const countRows = (text: string): number =>
    text.trim() ? text.trim().split(/\r?\n/).length - 1 : 0;
  const routes = read("routes.txt")
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.split(",")[2] ?? "");
  return {
    lines: routes.filter(Boolean),
    stops: countRows(read("stops.txt")),
    trips: countRows(read("trips.txt")),
  };
}
