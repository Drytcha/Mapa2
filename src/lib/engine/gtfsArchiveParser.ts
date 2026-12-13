// Parser ZIP -> CSV -> struktury GTFS. Pure, bez DOM. CSV z cudzysłowami, BOM, CRLF.
import { unzipSync } from "fflate";
import type { GtfsMemoryStore } from "../types";
import { parseGtfsTime } from "../core/time";

export function parseCsv(text: string): Array<Record<string, string>> {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else if (ch === "\r") {
      /* CRLF: pomiń */
    } else field += ch;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim());
  return rows
    .slice(1)
    .filter((r) => r.some((c) => c.trim() !== ""))
    .map((r) => {
      const obj: Record<string, string> = {};
      header.forEach((h, i) => {
        obj[h] = (r[i] ?? "").trim();
      });
      return obj;
    });
}

export function parseGtfsArchive(zipBytes: Uint8Array): GtfsMemoryStore {
  const files = unzipSync(zipBytes);
  const read = (name: string): string => {
    const key = Object.keys(files).find((k) => k.toLowerCase().endsWith(name.toLowerCase()));
    if (!key) return "";
    return new TextDecoder("utf-8").decode(files[key]);
  };
  const store: GtfsMemoryStore = {
    routes: new Map(),
    trips: new Map(),
    stops: new Map(),
    stopTimes: new Map(),
    calendar: new Map(),
    calendarDates: new Map(),
    shapes: new Map(),
    feedInfo: null,
    agency: new Map(),
  };
  for (const r of parseCsv(read("routes.txt"))) {
    store.routes.set(r.route_id, {
      routeId: r.route_id,
      routeShortName: r.route_short_name || r.route_id,
      routeLongName: r.route_long_name || "",
      routeColor: r.route_color || "#0d4f3b",
      routeTextColor: r.route_text_color || "#ffffff",
      agencyId: r.agency_id || "",
    });
  }
  for (const a of parseCsv(read("agency.txt"))) store.agency.set(a.agency_id, a.agency_name || "");
  for (const s of parseCsv(read("stops.txt"))) {
    const lat = Number(s.stop_lat),
      lon = Number(s.stop_lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    store.stops.set(s.stop_id, {
      stopId: s.stop_id,
      stopName: s.stop_name || s.stop_id,
      stopLat: lat,
      stopLon: lon,
      stopCode: s.stop_code || "",
    });
  }
  for (const t of parseCsv(read("trips.txt"))) {
    store.trips.set(t.trip_id, {
      tripId: t.trip_id,
      routeId: t.route_id,
      serviceId: t.service_id,
      shapeId: t.shape_id || "",
      // Stary parser (2f961fc) czytał też niestandardową kolumnę `brigade`
      // (zbiorkom/ODT) — bez tego gubimy numerację brygad.
      blockId: (t.block_id || t.brigade || "").trim(),
      directionId: Number(t.direction_id || 0),
      headsign: t.trip_headsign || "",
    });
  }
  for (const st of parseCsv(read("stop_times.txt"))) {
    const arr = parseGtfsTime(st.arrival_time || st.departure_time || "0:00:00");
    const dep = parseGtfsTime(st.departure_time || st.arrival_time || "0:00:00");
    const list = store.stopTimes.get(st.trip_id) ?? [];
    list.push({
      tripId: st.trip_id,
      stopId: st.stop_id,
      stopSequence: Number(st.stop_sequence || 0),
      arrival: arr,
      departure: dep,
    });
    store.stopTimes.set(st.trip_id, list);
  }
  store.stopTimes.forEach((list) => list.sort((a, b) => a.stopSequence - b.stopSequence));
  for (const c of parseCsv(read("calendar.txt"))) {
    store.calendar.set(c.service_id, {
      monday: c.monday === "1",
      tuesday: c.tuesday === "1",
      wednesday: c.wednesday === "1",
      thursday: c.thursday === "1",
      friday: c.friday === "1",
      saturday: c.saturday === "1",
      sunday: c.sunday === "1",
      startDate: c.start_date,
      endDate: c.end_date,
    });
  }
  for (const cd of parseCsv(read("calendar_dates.txt"))) {
    if (!store.calendarDates.has(cd.service_id)) store.calendarDates.set(cd.service_id, new Map());
    store.calendarDates.get(cd.service_id)!.set(cd.date, Number(cd.exception_type || 1));
  }
  for (const sh of parseCsv(read("shapes.txt"))) {
    const lat = Number(sh.shape_pt_lat),
      lon = Number(sh.shape_pt_lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const list = store.shapes.get(sh.shape_id) ?? [];
    list.push({ lat, lon, seq: Number(sh.shape_pt_sequence || 0) });
    store.shapes.set(sh.shape_id, list);
  }
  store.shapes.forEach((list) => list.sort((a, b) => a.seq - b.seq));
  const feed = parseCsv(read("feed_info.txt"))[0];
  if (feed)
    store.feedInfo = {
      publisherName: feed.publisher_name || "",
      feedStartDate: feed.feed_start_date || "",
      feedEndDate: feed.feed_end_date || "",
      version: feed.version || "",
    };
  return store;
}

export function isServiceActive(
  store: GtfsMemoryStore,
  serviceId: string,
  dateYyyyMmDd: string,
): boolean {
  const ymd = dateYyyyMmDd.replace(/-/g, "");
  const exc = store.calendarDates.get(serviceId)?.get(ymd);
  if (exc === 2) return false;
  if (exc === 1) return true;
  const cal = store.calendar.get(serviceId);
  if (!cal) return false;
  if (ymd < cal.startDate || ymd > cal.endDate) return false;
  const dow = new Date(`${dateYyyyMmDd}T12:00:00`).getDay(); // 0=niedz.
  return [
    cal.sunday,
    cal.monday,
    cal.tuesday,
    cal.wednesday,
    cal.thursday,
    cal.friday,
    cal.saturday,
  ][dow];
}
