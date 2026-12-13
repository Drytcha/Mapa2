import { parseGtfsArchive } from "./engine/gtfsArchiveParser";
import type { GtfsMemoryStore } from "./types";

/** Pojedyncza zarchiwizowana wersja paczki GTFS (skrypt scripts/gtfs-updates.mjs). */
export interface FeedVersion {
  name: string;
  sha256: string;
  bytes: number;
  fetchedAt: string;
  lastModified: string | null;
  etag: string | null;
  url: string;
  origin: string;
  stats: {
    routes: number | null;
    stops: number | null;
    trips: number | null;
    stopTimes: number | null;
    calendar: number | null;
  };
  pruned: boolean;
}

export interface FeedHistoryManifest {
  updated: string | null;
  sources: Record<
    string,
    {
      url: string;
      origin: string;
      versions: FeedVersion[];
    }
  >;
}

/**
 * Skąd czytać historię: w dev vite serwuje `/gtfs-updates/*` z dysku repo
 * (plugin gtfs-history-dev), w produkcji Worker `/api/gtfs-history/*` ciągnie
 * z raw.githubusercontent (repo publiczne).
 */
export function feedHistoryBase(): string {
  return import.meta.env.DEV ? `${import.meta.env.BASE_URL}gtfs-updates` : "/api/gtfs-history";
}

export async function listFeedVersions(): Promise<FeedHistoryManifest> {
  const res = await fetch(`${feedHistoryBase()}/manifest.json`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Manifest historii GTFS niedostępny (HTTP ${res.status}).`);
  const data = (await res.json()) as FeedHistoryManifest;
  if (!data || typeof data.sources !== "object")
    throw new Error("Nieprawidłowy manifest historii.");
  return data;
}

export async function fetchFeedVersion(sourceId: string, name: string): Promise<Uint8Array> {
  const res = await fetch(`${feedHistoryBase()}/${sourceId}/${name}`);
  if (!res.ok) throw new Error(`Wersja ${name} niedostępna (HTTP ${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function fetchFeedVersionStore(
  sourceId: string,
  name: string,
): Promise<GtfsMemoryStore> {
  const bytes = await fetchFeedVersion(sourceId, name);
  return parseGtfsArchive(bytes);
}

export interface FeedDiffRoute {
  routeId: string;
  short: string;
  long: string;
}

export interface FeedDiff {
  stats: Array<{ key: string; before: number | null; after: number | null }>;
  routes: {
    added: FeedDiffRoute[];
    removed: FeedDiffRoute[];
    changed: Array<{ routeId: string; short: string; before: string; after: string }>;
  };
  /** Zmiany liczby kursów per linia (tylko linie z Δ ≠ 0). */
  tripsByLine: Array<{ line: string; before: number; after: number; delta: number }>;
  stops: { added: string[]; removed: string[] };
  services: { added: string[]; removed: string[] };
}

function routeShortById(store: GtfsMemoryStore): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of store.routes.values()) out.set(r.routeId, r.routeShortName);
  return out;
}

function tripsPerLine(store: GtfsMemoryStore): Map<string, number> {
  const short = routeShortById(store);
  const out = new Map<string, number>();
  for (const t of store.trips.values()) {
    const line = short.get(t.routeId) ?? t.routeId;
    out.set(line, (out.get(line) ?? 0) + 1);
  }
  return out;
}

function serviceIds(store: GtfsMemoryStore): Set<string> {
  const out = new Set<string>();
  for (const id of store.calendar.keys()) out.add(id);
  for (const id of store.calendarDates.keys()) out.add(id);
  return out;
}

/** Porównanie dwóch wersji rozkładu — co się zmieniło między nimi. */
export function diffFeedStores(before: GtfsMemoryStore, after: GtfsMemoryStore): FeedDiff {
  const count = (m: Map<unknown, unknown>): number => m.size;

  const beforeRoutes = before.routes;
  const afterRoutes = after.routes;
  const added: FeedDiffRoute[] = [];
  const removed: FeedDiffRoute[] = [];
  const changed: FeedDiff["routes"]["changed"] = [];
  for (const [id, r] of afterRoutes) {
    const prev = beforeRoutes.get(id);
    if (!prev) {
      added.push({ routeId: id, short: r.routeShortName, long: r.routeLongName });
    } else if (
      prev.routeLongName !== r.routeLongName ||
      prev.routeShortName !== r.routeShortName ||
      prev.routeColor !== r.routeColor
    ) {
      changed.push({
        routeId: id,
        short: r.routeShortName,
        before: `${prev.routeShortName} ${prev.routeLongName}`.trim(),
        after: `${r.routeShortName} ${r.routeLongName}`.trim(),
      });
    }
  }
  for (const [id, r] of beforeRoutes) {
    if (!afterRoutes.has(id))
      removed.push({ routeId: id, short: r.routeShortName, long: r.routeLongName });
  }

  const beforeTrips = tripsPerLine(before);
  const afterTrips = tripsPerLine(after);
  const lines = new Set([...beforeTrips.keys(), ...afterTrips.keys()]);
  const tripsByLine: FeedDiff["tripsByLine"] = [];
  for (const line of lines) {
    const b = beforeTrips.get(line) ?? 0;
    const a = afterTrips.get(line) ?? 0;
    if (b !== a) tripsByLine.push({ line, before: b, after: a, delta: a - b });
  }
  tripsByLine.sort((x, y) => x.line.localeCompare(y.line, "pl", { numeric: true }));

  const stopNames = (store: GtfsMemoryStore): Map<string, string> => {
    const out = new Map<string, string>();
    for (const s of store.stops.values()) out.set(s.stopId, s.stopName);
    return out;
  };
  const bStops = stopNames(before);
  const aStops = stopNames(after);
  const stops = { added: [] as string[], removed: [] as string[] };
  for (const [id, name] of aStops) if (!bStops.has(id)) stops.added.push(name);
  for (const [id, name] of bStops) if (!aStops.has(id)) stops.removed.push(name);
  stops.added.sort((a, b) => a.localeCompare(b, "pl"));
  stops.removed.sort((a, b) => a.localeCompare(b, "pl"));

  const bServices = serviceIds(before);
  const aServices = serviceIds(after);
  const services = { added: [] as string[], removed: [] as string[] };
  for (const id of aServices) if (!bServices.has(id)) services.added.push(id);
  for (const id of bServices) if (!aServices.has(id)) services.removed.push(id);
  services.added.sort();
  services.removed.sort();

  return {
    stats: [
      { key: "Linie (routes)", before: count(beforeRoutes), after: count(afterRoutes) },
      { key: "Przystanki (stops)", before: count(before.stops), after: count(after.stops) },
      { key: "Kursy (trips)", before: count(before.trips), after: count(after.trips) },
      {
        key: "Czasy (stop_times)",
        before: [...before.stopTimes.values()].reduce((n, a) => n + a.length, 0),
        after: [...after.stopTimes.values()].reduce((n, a) => n + a.length, 0),
      },
      {
        key: "Kalendarze (calendar)",
        before: count(before.calendar),
        after: count(after.calendar),
      },
    ],
    routes: { added, removed, changed },
    tripsByLine,
    stops,
    services,
  };
}

/** Raport diffu do skopiowania/pobrania (tekst PL). */
export function formatFeedDiff(diff: FeedDiff, labelA: string, labelB: string): string {
  const lines: string[] = [`Zmiany rozkładu: ${labelA} → ${labelB}`, ""];
  lines.push("Statystyki:");
  for (const s of diff.stats) {
    const delta =
      s.before != null && s.after != null
        ? ` (${s.after - s.before >= 0 ? "+" : ""}${s.after - s.before})`
        : "";
    lines.push(`- ${s.key}: ${s.before ?? "—"} → ${s.after ?? "—"}${delta}`);
  }
  if (diff.routes.added.length) {
    lines.push("", `Nowe linie (${diff.routes.added.length}):`);
    for (const r of diff.routes.added) lines.push(`+ ${r.short} ${r.long}`.trim());
  }
  if (diff.routes.removed.length) {
    lines.push("", `Usunięte linie (${diff.routes.removed.length}):`);
    for (const r of diff.routes.removed) lines.push(`- ${r.short} ${r.long}`.trim());
  }
  if (diff.routes.changed.length) {
    lines.push("", `Zmienione linie (${diff.routes.changed.length}):`);
    for (const r of diff.routes.changed) lines.push(`~ ${r.short}: ${r.before} → ${r.after}`);
  }
  if (diff.tripsByLine.length) {
    lines.push("", "Zmiany liczby kursów per linia:");
    for (const t of diff.tripsByLine)
      lines.push(
        `- linia ${t.line}: ${t.before} → ${t.after} (${t.delta >= 0 ? "+" : ""}${t.delta})`,
      );
  }
  if (diff.stops.added.length || diff.stops.removed.length) {
    lines.push("", "Przystanki:");
    for (const n of diff.stops.added) lines.push(`+ ${n}`);
    for (const n of diff.stops.removed) lines.push(`- ${n}`);
  }
  if (diff.services.added.length || diff.services.removed.length) {
    lines.push("", "Usługi rozkładowe (service_id):");
    for (const id of diff.services.added) lines.push(`+ ${id}`);
    for (const id of diff.services.removed) lines.push(`- ${id}`);
  }
  if (
    !diff.routes.added.length &&
    !diff.routes.removed.length &&
    !diff.routes.changed.length &&
    !diff.tripsByLine.length &&
    !diff.stops.added.length &&
    !diff.stops.removed.length &&
    !diff.services.added.length &&
    !diff.services.removed.length
  ) {
    lines.push("", "Brak różnic w liniach, kursach, przystankach i usługach.");
  }
  return lines.join("\n");
}
