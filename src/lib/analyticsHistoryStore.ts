import { fullDutyCode } from "@/lib/core/dutyCode";
import { isExcludedHistoryRoute } from "@/lib/core/historyRoutes";
/**
 * Trwały magazyn danych historycznych GPS (IndexedDB, retencja 30 dni)
 * oraz funkcje analityczne na żywo i historyczne (punktualność, opóźnienia, historia kursów).
 */
import { HISTORY_API_URL, STATIC_PAGES } from "@/config/env";
import type { LiveBusVehicle } from "@/lib/types";
import { inferTripEnds } from "@/lib/core/tripDirection";
import { loadOfficialStops } from "@/lib/engine/officialStops";
import { reportDiagnostic } from "./core/diagnostics";
import { scheduledArrivalDelay } from "./displayDelay";

/**
 * Retencja historii: 30 dni. Limit miejsca bazy D1 to 5 GB, a 90 dni pozycji GPS
 * (~1,17 kB na wiersz) dawało ~5,8 GB — powyżej limitu. Musi być zgodne z
 * `MAX_HISTORY_DAYS` w `worker/index.ts`.
 */
export const MAX_HISTORY_DAYS = 30;

/**
 * Presety zakresu w panelu historii. Muszą mieścić się w `MAX_HISTORY_DAYS`,
 * bo `validHistoryRange()` odrzuca daty spoza retencji.
 */
export const HISTORY_DAY_PRESETS = [7, 30] as const;
export type HistoryDayPreset = (typeof HISTORY_DAY_PRESETS)[number];
const DB_NAME = "mapplaner_history_v1";
const DB_VERSION = 1;
const STORE_TRIPS = "trip_observations";

export interface HistoricalTripRecord {
  /** Klucz unikalny: `${dateId}|${vehicleId}|${tripKey}` */
  id: string;
  /** Data w formacie YYYY-MM-DD (czas lokalny). */
  dateId: string;
  /** Godzina rozpoczęcia/obserwacji (0–23) do filtrowania pór dnia. */
  hour: number;
  line: string;
  brigade: string;
  vehicleId: string;
  destination: string;
  firstStop: string;
  lastStop: string;
  scheduledStartMs: number | null;
  actualStartMs: number | null;
  scheduledEndMs: number | null;
  actualEndMs: number | null;
  /**
   * Opóźnienie w minutach (+ = spóźniony, - = przed czasem) na początku obserwacji.
   * `null` = kurs zapisany bez wiarygodnego pomiaru (np. linia 30: `delay: 0`
   * bez rozkładu w źródle). Taki wpis jest kursem, ale nie pomiarem punktualności.
   */
  firstDelayMin: number | null;
  /** Ostatnie zaobserwowane opóźnienie w minutach; `null` jak wyżej. */
  lastDelayMin: number | null;
  /** Największe opóźnienie zaobserwowane podczas kursu (w minutach); `null` jak wyżej. */
  maxDelayMin: number | null;
  firstSeenMs: number;
  lastSeenMs: number;
}

export interface HourlyObservation {
  dateId: string;
  hour: number;
  line: string;
  vehicleId: string;
  delayMin: number;
  observedMs: number;
}

export type TimeOfDayFilter = "all" | "morning_rush" | "daytime" | "evening_rush" | "evening";

export interface LiveVehicleAnalyticsRow {
  vehicleId: string;
  line: string;
  brigade: string;
  destination: string;
  delayMin: number;
  /** `true` tylko dla pomiaru ze źródła — takie wiersze wchodzą do statystyk. */
  delayKnown: boolean;
  /** Opóźnienie z rozkładu następnego przystanku (nie pomiar, tylko podpowiedź). */
  scheduleHint?: ScheduleHint | null;
  vehicle: LiveBusVehicle;
}

export interface ScheduleHint {
  /** Ujemne = wóz przed planem, dodatnie = spóźniony (dolne oszacowanie). */
  delayMin: number;
  /** Etykieta gotowa do pokazania, np. „plan za 8 min” albo „+2 min”. */
  label: string;
  /** Przystanek, z którego wynika wyliczenie. */
  stopName: string | null;
  /** `true` = wóz jeszcze nie odjechał z pętli. */
  awaitingDeparture: boolean;
}

export interface LiveAnalyticsSummary {
  totalVehicles: number;
  measuredVehicles: number;
  highestDelay: LiveVehicleAnalyticsRow | null;
  lowestDelay: LiveVehicleAnalyticsRow | null;
  averageDelayMin: number;
  medianDelayMin: number;
  p75DelayMin: number;
  p90DelayMin: number;
  rows: LiveVehicleAnalyticsRow[];
}

export interface DelayDistributionBuckets {
  early: number; // <= -2 min
  onTime: number; // -1..3 min
  late4to9: number; // 4..9 min
  late10to14: number; // 10..14 min
  late15to24: number; // 15..24 min
  late25plus: number; // >= 25 min
}

/**
 * Punktualność kursów liczona z ostatniego pomiaru każdego kursu.
 *
 * Opóźnienia są zapisywane w zaokrąglonych minutach, więc progi „powyżej X min”
 * oznaczają wartości większe od X. Pierwsze trzy pola są rozłączne i sumują się
 * do `measuredTrips`; pola `lateOver5Min`…`lateOver20Min` są kumulatywne
 * (zawierają się w `lateOver3Min`) i nie sumują się do 100%.
 *
 * Kursy bez wiarygodnego pomiaru (`lastDelayMin === null`, np. linia 30)
 * nie wchodzą do żadnej kategorii — są widoczne tylko w `totalTrips` /
 * `unmeasuredTrips`, żeby mianownik procentów był jawny.
 */
export interface PunctualityBreakdown {
  /** Wszystkie kursy w zakresie, także bez pomiaru opóźnienia. */
  totalTrips: number;
  /** Kursy z wiarygodnym pomiarem — mianownik procentów w analityce. */
  measuredTrips: number;
  /** Kursy bez pomiaru (`totalTrips - measuredTrips`). */
  unmeasuredTrips: number;
  /** Przyspieszenie powyżej 1 min: opóźnienie ≤ -2 min. */
  earlyOver1Min: number;
  /** Punktualnie: opóźnienie -1…3 min. */
  onTime: number;
  /** Opóźnienie powyżej 3 min: opóźnienie ≥ 4 min (wszystkie spóźnione). */
  lateOver3Min: number;
  /** Kumulatywnie: opóźnienie ≥ 6 min. */
  lateOver5Min: number;
  /** Kumulatywnie: opóźnienie ≥ 11 min. */
  lateOver10Min: number;
  /** Kumulatywnie: opóźnienie ≥ 16 min. */
  lateOver15Min: number;
  /** Kumulatywnie: opóźnienie ≥ 21 min. */
  lateOver20Min: number;
}

/** Zestawienie punktualności z ostatnich pomiarów kursów; patrz `PunctualityBreakdown`. */
export function punctualityBreakdown(
  records: readonly { lastDelayMin: number | null }[],
): PunctualityBreakdown {
  const breakdown: PunctualityBreakdown = {
    totalTrips: records.length,
    measuredTrips: 0,
    unmeasuredTrips: 0,
    earlyOver1Min: 0,
    onTime: 0,
    lateOver3Min: 0,
    lateOver5Min: 0,
    lateOver10Min: 0,
    lateOver15Min: 0,
    lateOver20Min: 0,
  };
  for (const { lastDelayMin: delay } of records) {
    // Kurs bez pomiaru nie jest ani punktualny, ani przyspieszony/opóźniony.
    if (typeof delay !== "number" || !Number.isFinite(delay)) {
      breakdown.unmeasuredTrips += 1;
      continue;
    }
    breakdown.measuredTrips += 1;
    if (delay <= -2) breakdown.earlyOver1Min += 1;
    else if (delay <= 3) breakdown.onTime += 1;
    else {
      breakdown.lateOver3Min += 1;
      if (delay > 5) breakdown.lateOver5Min += 1;
      if (delay > 10) breakdown.lateOver10Min += 1;
      if (delay > 15) breakdown.lateOver15Min += 1;
      if (delay > 20) breakdown.lateOver20Min += 1;
    }
  }
  return breakdown;
}

export interface DayPunctualityStat {
  dateId: string;
  trips: number;
  onTimePct: number;
  avgDelayMin: number;
}

export interface HourPunctualityStat {
  hour: number;
  trips: number;
  onTimePct: number;
}

export interface HistoryAnalyticsSummary {
  totalTrips: number;
  /** Kursy z pomiarem opóźnienia — mianownik `onTimePct`/`latePct`/`earlyPct`/średnich. */
  measuredTrips: number;
  onTimePct: number;
  latePct: number;
  earlyPct: number;
  averageDelayMin: number;
  medianDelayMin: number;
  p90DelayMin: number;
  avgDelayGainMin: number;
  worstHour: HourPunctualityStat | null;
  worstDay: DayPunctualityStat | null;
  distribution: DelayDistributionBuckets;
  /** Liczbowe zestawienie punktualności (przyspieszone / punktualne / opóźnione powyżej progów). */
  punctuality: PunctualityBreakdown;
  byDay: DayPunctualityStat[];
  byHour: HourPunctualityStat[];
}

export function formatLocalDateId(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function shiftDateIdDays(dateId: string, deltaDays: number): string {
  const [y, m, d] = dateId.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalDateId(dt.getTime());
}

/**
 * Konwertuje opóźnienie z modelu `LiveBusVehicle` (w sekundach, dodatnie = spóźnienie)
 * na zaokrąglone minuty.
 */
export function vehicleDelayMinutes(bus: LiveBusVehicle): number {
  const sec =
    typeof bus.delaySeconds === "number" && Number.isFinite(bus.delaySeconds)
      ? bus.delaySeconds
      : 0;
  return Math.round(sec / 60);
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1),
  );
  return sortedAsc[idx] ?? 0;
}

/**
 * Podpowiedź opóźnienia z rozkładu następnego przystanku. Nie jest pomiarem —
 * `delayKnown` zostaje `false`, więc wiersz nie wejdzie do średnich ani do
 * historii. Bez tego panel pokazywał „brak danych” wozom, które stoją na pętli
 * z planem odjazdu za kilka minut, choć znamy ich pozycję GPS i rozkład.
 */
export function scheduleHintFor(bus: LiveBusVehicle): ScheduleHint | null {
  const schedule = scheduledArrivalDelay(bus);
  if (!schedule) return null;
  const minutes = Math.round(schedule.seconds / 60);
  const label =
    schedule.awaitingDeparture && schedule.stopSequence === 0
      ? `plan za ${Math.max(1, Math.ceil((schedule.scheduledMs - bus.timestamp) / 60_000))} min`
      : `${minutes > 0 ? "+" : ""}${minutes} min`;
  return {
    delayMin: minutes,
    label,
    stopName: schedule.stopName,
    awaitingDeparture: schedule.awaitingDeparture,
  };
}

export function computeLiveAnalytics(
  vehicles: readonly LiveBusVehicle[],
  destinations: ReadonlyMap<string, string> = new Map(),
): LiveAnalyticsSummary {
  const rows: LiveVehicleAnalyticsRow[] = vehicles
    .filter((v) => Boolean(v.vehicleId) && !isExcludedHistoryRoute(v.routeName))
    .map((v) => ({
      vehicleId: v.vehicleId,
      line: v.routeName || "—",
      brigade: (v.dutyStatus === "confirmed" ? fullDutyCode(v.dutyCode) : null) || "—",
      destination: destinations.get(v.vehicleId) || v.headsign || "—",
      delayMin: vehicleDelayMinutes(v),
      delayKnown: v.delayKnown !== false && v.delaySource !== "trip-update",
      scheduleHint: v.delayKnown !== false ? null : scheduleHintFor(v),
      vehicle: v,
    }));

  const measured = rows.filter((row) => row.delayKnown);
  const delays = measured.map((row) => row.delayMin).sort((a, b) => a - b);
  const absDelays = delays.map((d) => Math.max(0, d)).sort((a, b) => a - b);
  const highest = measured.reduce<LiveVehicleAnalyticsRow | null>(
    (best, row) => (!best || row.delayMin > best.delayMin ? row : best),
    null,
  );
  const lowest = measured.reduce<LiveVehicleAnalyticsRow | null>(
    (best, row) => (!best || row.delayMin < best.delayMin ? row : best),
    null,
  );
  return {
    totalVehicles: rows.length,
    measuredVehicles: measured.length,
    highestDelay: highest,
    lowestDelay: lowest,
    averageDelayMin: measured.length
      ? Math.round((delays.reduce((a, b) => a + b, 0) / measured.length) * 10) / 10
      : 0,
    medianDelayMin: percentile(delays, 50),
    p75DelayMin: percentile(absDelays, 75),
    p90DelayMin: percentile(absDelays, 90),
    rows: rows.sort(
      (a, b) =>
        Number(b.delayKnown) - Number(a.delayKnown) ||
        b.delayMin - a.delayMin ||
        a.line.localeCompare(b.line, "pl"),
    ),
  };
}

export function matchesTimeOfDay(hour: number, filter: TimeOfDayFilter): boolean {
  switch (filter) {
    case "morning_rush":
      return hour >= 6 && hour < 9;
    case "daytime":
      return hour >= 9 && hour < 15;
    case "evening_rush":
      return hour >= 15 && hour < 18;
    case "evening":
      return hour >= 18 && hour <= 23;
    default:
      return true;
  }
}

export function computeHistoryAnalytics(
  records: readonly HistoricalTripRecord[],
  options?: {
    days?: number;
    line?: string;
    timeOfDay?: TimeOfDayFilter;
    referenceDateId?: string;
  },
): HistoryAnalyticsSummary {
  const days = Math.min(MAX_HISTORY_DAYS, Math.max(1, options?.days ?? 7));
  const refDateId = options?.referenceDateId ?? formatLocalDateId(Date.now());
  const minDateId = shiftDateIdDays(refDateId, -(days - 1));
  const lineFilter = options?.line && options.line !== "all" ? options.line : null;
  const timeFilter = options?.timeOfDay ?? "all";

  const filtered = records.filter((r) => {
    if (r.dateId < minDateId || r.dateId > refDateId) return false;
    if (lineFilter && r.line !== lineFilter) return false;
    if (!matchesTimeOfDay(r.hour, timeFilter)) return false;
    return true;
  });

  const emptyDist: DelayDistributionBuckets = {
    early: 0,
    onTime: 0,
    late4to9: 0,
    late10to14: 0,
    late15to24: 0,
    late25plus: 0,
  };

  if (filtered.length === 0) {
    return {
      totalTrips: 0,
      measuredTrips: 0,
      onTimePct: 0,
      latePct: 0,
      earlyPct: 0,
      averageDelayMin: 0,
      medianDelayMin: 0,
      p90DelayMin: 0,
      avgDelayGainMin: 0,
      worstHour: null,
      worstDay: null,
      distribution: emptyDist,
      punctuality: punctualityBreakdown(filtered),
      byDay: [],
      byHour: [],
    };
  }

  let delaySum = 0;
  let gainSum = 0;
  let onTimeCount = 0;
  let lateCount = 0;
  let earlyCount = 0;
  const delays: number[] = [];
  const absDelays: number[] = [];
  const dist: DelayDistributionBuckets = { ...emptyDist };

  const dayMap = new Map<
    string,
    { trips: number; onTime: number; delaySum: number; measuredTrips: number }
  >();
  const hourMap = new Map<number, { trips: number; onTime: number; measuredTrips: number }>();

  for (const r of filtered) {
    // Kurs bez pomiaru opóźnienia (np. linia 30) liczy się jako przejazd,
    // ale nie może wchodzić do średnich i punktualności.
    const d = r.lastDelayMin;
    const measured = typeof d === "number" && Number.isFinite(d);
    const first =
      typeof r.firstDelayMin === "number" && Number.isFinite(r.firstDelayMin) ? r.firstDelayMin : d;
    const hourAcc = hourMap.get(r.hour) ?? { trips: 0, onTime: 0, measuredTrips: 0 };
    hourAcc.trips += 1;
    hourMap.set(r.hour, hourAcc);
    const dayAcc = dayMap.get(r.dateId) ?? {
      trips: 0,
      onTime: 0,
      delaySum: 0,
      measuredTrips: 0,
    };
    dayAcc.trips += 1;
    dayMap.set(r.dateId, dayAcc);
    if (!measured) continue;
    delaySum += d;
    gainSum += d - (first ?? d);
    delays.push(d);
    absDelays.push(Math.max(0, d));

    const isEarly = d <= -2;
    const isOnTime = d >= -1 && d <= 3;
    if (isEarly) {
      earlyCount += 1;
      dist.early += 1;
    } else if (isOnTime) {
      onTimeCount += 1;
      dist.onTime += 1;
    } else {
      lateCount += 1;
      if (d <= 9) dist.late4to9 += 1;
      else if (d <= 14) dist.late10to14 += 1;
      else if (d <= 24) dist.late15to24 += 1;
      else dist.late25plus += 1;
    }

    if (isOnTime) dayAcc.onTime += 1;
    dayAcc.delaySum += d;
    dayAcc.measuredTrips += 1;

    if (isOnTime) hourAcc.onTime += 1;
    hourAcc.measuredTrips += 1;
  }

  delays.sort((a, b) => a - b);
  absDelays.sort((a, b) => a - b);

  const byDay: DayPunctualityStat[] = Array.from(dayMap.entries())
    .map(([dateId, acc]) => ({
      dateId,
      trips: acc.trips,
      onTimePct: Math.round((acc.onTime / Math.max(1, acc.measuredTrips)) * 100),
      avgDelayMin: Math.round((acc.delaySum / Math.max(1, acc.measuredTrips)) * 10) / 10,
    }))
    .sort((a, b) => b.dateId.localeCompare(a.dateId));

  const byHour: HourPunctualityStat[] = Array.from(hourMap.entries())
    .map(([hour, acc]) => ({
      hour,
      trips: acc.trips,
      onTimePct: Math.round((acc.onTime / Math.max(1, acc.measuredTrips)) * 100),
    }))
    .sort((a, b) => a.hour - b.hour);

  const worstHour =
    byHour.length > 0
      ? byHour.reduce((worst, cur) => (cur.onTimePct < worst.onTimePct ? cur : worst), byHour[0])
      : null;

  const worstDay =
    byDay.length > 0
      ? byDay.reduce((worst, cur) => (cur.onTimePct < worst.onTimePct ? cur : worst), byDay[0])
      : null;

  const total = filtered.length;
  // Procenty i średnie liczymy wyłącznie spośród kursów z pomiarem — jak
  // w `byDay`/`byHour`. Wcześniej mianownikiem były wszystkie zapisy, więc
  // kursy bez pomiaru (np. linia 30) rozwalały sumę udziałów poniżej 100%
  // i zaniżały średnie, choć nie były ani punktualne, ani spóźnione.
  const measured = delays.length;
  const pct = (count: number) => (measured ? Math.round((count / measured) * 100) : 0);
  return {
    totalTrips: total,
    measuredTrips: measured,
    onTimePct: pct(onTimeCount),
    latePct: pct(lateCount),
    earlyPct: pct(earlyCount),
    averageDelayMin: measured ? Math.round((delaySum / measured) * 10) / 10 : 0,
    medianDelayMin: percentile(delays, 50),
    p90DelayMin: percentile(absDelays, 90),
    avgDelayGainMin: measured ? Math.round((gainSum / measured) * 10) / 10 : 0,
    worstHour,
    worstDay,
    distribution: dist,
    punctuality: punctualityBreakdown(filtered),
    byDay,
    byHour,
  };
}

/* -------------------------------------------------------------------------- */
/*  IndexedDB (z fallbackiem w pamięci dla środowisk testowych / SSR)         */
/* -------------------------------------------------------------------------- */

let memoryFallback: Map<string, HistoricalTripRecord> | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openHistoryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_TRIPS)) {
          const store = db.createObjectStore(STORE_TRIPS, { keyPath: "id" });
          store.createIndex("by_date", "dateId", { unique: false });
          store.createIndex("by_line", "line", { unique: false });
          store.createIndex("by_vehicle", "vehicleId", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/**
 * Kierunek kursu bez `headsign` (linia 30) — ten sam wzór co w Workerze, żeby
 * historia zdalna i lokalna scalały się po `id`, a nie dublowały kursów.
 */
function directionKey(bus: LiveBusVehicle): string {
  const headsign = String(bus.headsign ?? "").trim();
  if (headsign) return headsign;
  return "";
}

function buildTripKey(bus: LiveBusVehicle, nowMs: number): string {
  if (bus.tripId) return bus.tripId;
  const firstUpcoming = bus.upcomingStops?.[0];
  const slot = firstUpcoming?.scheduledDeparture
    ? Math.floor(firstUpcoming.scheduledDeparture / (30 * 60_000))
    : Math.floor(nowMs / (45 * 60_000));
  return `${bus.routeName || "X"}_${directionKey(bus) || "dest"}_${slot}`;
}

let stopsByLineCache: Map<string, Array<{ name: string; lat: number; lon: number }>> | null = null;

/** Maksimum z pominięciem braku pomiaru (`null` nie zeruje znanego opóźnienia). */
function maxNullable(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null) return b ?? null;
  if (b == null) return a;
  return Math.max(a, b);
}

/** Przystanki linii z migawki operatora — potrzebne tylko liniom bez `headsign`. */
function lineStopsForHistory(line: string): Array<{ name: string; lat: number; lon: number }> {
  const wanted = line.trim().toUpperCase();
  if (!wanted) return [];
  if (!stopsByLineCache) {
    stopsByLineCache = new Map();
    for (const stop of loadOfficialStops().stops) {
      for (const stopLine of stop.lines ?? []) {
        const key = String(stopLine).trim().toUpperCase();
        const group = stopsByLineCache.get(key) ?? [];
        group.push({ name: stop.name, lat: stop.lat, lon: stop.lon });
        stopsByLineCache.set(key, group);
      }
    }
  }
  return stopsByLineCache.get(wanted) ?? [];
}

/**
 * Kurs bez kierunku ze źródła (linia 30) i tak ma trafić do historii —
 * kierunek liczymy z pozycji wozu, żeby rekord nie był filtrowany jako „brak
 * szczegółów kursu” (`hasHistoryTripDetails`).
 */
function historyTripText(bus: LiveBusVehicle): { destination: string; origin: string } | null {
  if (String(bus.headsign ?? "").trim()) return null;
  if (Number.isFinite(bus.lat) && Number.isFinite(bus.lon)) {
    const ends = inferTripEnds({ lat: bus.lat, lon: bus.lon }, lineStopsForHistory(bus.routeName));
    if (ends) return { destination: ends.terminus, origin: ends.origin };
  }
  return null;
}

/**
 * Zapisuje lub aktualizuje obserwacje kursów z bieżącej paczki GPS
 * i automatycznie usuwa wpisy starsze niż 30 dni.
 */
export async function recordLiveVehiclesToHistory(
  vehicles: readonly LiveBusVehicle[],
  nowMs = Date.now(),
): Promise<number> {
  if (vehicles.length === 0) return 0;
  const dateId = formatLocalDateId(nowMs);
  const hour = new Date(nowMs).getHours();
  const cutoffDateId = shiftDateIdDays(dateId, -(MAX_HISTORY_DAYS - 1));

  const db = await openHistoryDb();
  if (!db) {
    if (!memoryFallback) memoryFallback = new Map();
    let count = 0;
    for (const bus of vehicles) {
      if (
        !bus.vehicleId ||
        !bus.routeName ||
        isExcludedHistoryRoute(bus.routeName) ||
        bus.delaySource === "trip-update"
      )
        continue;
      const id = `${dateId}|${bus.vehicleId}|${buildTripKey(bus, nowMs)}`;
      const delayMin = bus.delayKnown === false ? null : vehicleDelayMinutes(bus);
      const inferred = historyTripText(bus);
      const prev = memoryFallback.get(id);
      const firstStop = bus.upcomingStops?.[0]?.name || prev?.firstStop || inferred?.origin || "—";
      const lastStop =
        bus.upcomingStops?.[bus.upcomingStops.length - 1]?.name ||
        bus.headsign ||
        inferred?.destination ||
        "—";
      const scheduledStartMs =
        bus.upcomingStops?.[0]?.scheduledDeparture ?? prev?.scheduledStartMs ?? null;
      memoryFallback.set(id, {
        id,
        dateId,
        hour: prev?.hour ?? hour,
        line: bus.routeName,
        brigade:
          (bus.dutyStatus === "confirmed" ? fullDutyCode(bus.dutyCode) : null) ||
          fullDutyCode(prev?.brigade) ||
          "—",
        vehicleId: bus.vehicleId,
        destination: bus.headsign || prev?.destination || inferred?.destination || "—",
        firstStop: prev?.firstStop || firstStop,
        lastStop,
        scheduledStartMs,
        actualStartMs: prev?.actualStartMs ?? nowMs,
        scheduledEndMs:
          bus.upcomingStops?.[bus.upcomingStops.length - 1]?.scheduledDeparture ??
          prev?.scheduledEndMs ??
          null,
        actualEndMs: nowMs,
        firstDelayMin: prev?.firstDelayMin ?? delayMin,
        lastDelayMin: delayMin,
        maxDelayMin: maxNullable(prev?.maxDelayMin, delayMin),
        firstSeenMs: prev?.firstSeenMs ?? nowMs,
        lastSeenMs: nowMs,
      });
      count += 1;
    }
    for (const [k, rec] of memoryFallback) {
      if (rec.dateId < cutoffDateId) memoryFallback.delete(k);
    }
    return count;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TRIPS, "readwrite");
      const store = tx.objectStore(STORE_TRIPS);
      let written = 0;

      for (const bus of vehicles) {
        if (
          !bus.vehicleId ||
          !bus.routeName ||
          isExcludedHistoryRoute(bus.routeName) ||
          bus.delaySource === "trip-update"
        )
          continue;
        const id = `${dateId}|${bus.vehicleId}|${buildTripKey(bus, nowMs)}`;
        // Nieznane opóźnienie (linia 30) nie może usuwać kursu z historii —
        // trafia jako `null` i nie wchodzi do statystyk punktualności.
        const delayMin = bus.delayKnown === false ? null : vehicleDelayMinutes(bus);
        const inferred = historyTripText(bus);
        const firstStop = bus.upcomingStops?.[0]?.name || inferred?.origin || "—";
        const lastStop =
          bus.upcomingStops?.[bus.upcomingStops.length - 1]?.name ||
          bus.headsign ||
          inferred?.destination ||
          "—";
        const scheduledStartMs = bus.upcomingStops?.[0]?.scheduledDeparture ?? null;
        const scheduledEndMs =
          bus.upcomingStops?.[bus.upcomingStops.length - 1]?.scheduledDeparture ?? null;

        const getReq = store.get(id);
        getReq.onsuccess = () => {
          const prev = getReq.result as HistoricalTripRecord | undefined;
          const next: HistoricalTripRecord = {
            id,
            dateId,
            hour: prev?.hour ?? hour,
            line: bus.routeName,
            brigade:
              (bus.dutyStatus === "confirmed" ? fullDutyCode(bus.dutyCode) : null) ||
              fullDutyCode(prev?.brigade) ||
              "—",
            vehicleId: bus.vehicleId,
            destination: bus.headsign || prev?.destination || inferred?.destination || "—",
            firstStop: prev?.firstStop || firstStop,
            lastStop,
            scheduledStartMs: prev?.scheduledStartMs ?? scheduledStartMs,
            actualStartMs: prev?.actualStartMs ?? nowMs,
            scheduledEndMs: scheduledEndMs ?? prev?.scheduledEndMs ?? null,
            actualEndMs: nowMs,
            firstDelayMin: prev?.firstDelayMin ?? delayMin,
            lastDelayMin: delayMin,
            maxDelayMin: maxNullable(prev?.maxDelayMin, delayMin),
            firstSeenMs: prev?.firstSeenMs ?? nowMs,
            lastSeenMs: nowMs,
          };
          store.put(next);
          written += 1;
        };
      }

      // Automatyczne czyszczenie rekordów starszych niż 30 dni
      const dateIdx = store.index("by_date");
      const range = IDBKeyRange.upperBound(cutoffDateId, true);
      const cursorReq = dateIdx.openKeyCursor(range);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          store.delete(cursor.primaryKey);
          cursor.continue();
        }
      };

      tx.oncomplete = () => resolve(written);
      tx.onerror = () => resolve(written);
    } catch {
      resolve(0);
    }
  });
}

/**
 * Rozstrzyga adres API wspólnej historii (Cloudflare Worker + D1).
 *
 * Czysta funkcja (bez `import.meta.env`), żeby dało się przetestować wszystkie
 * warianty konfiguracji. `null` = wspólna historia wyłączona, zostaje IndexedDB:
 * na GitHub Pages ścieżka `/api/history/*` nie istnieje, więc relative fetch
 * kończył się 404 przy każdym otwarciu panelu analityki — cicho, bo błąd był
 * połykany przez `catch`.
 */
export function resolveHistoryApiBase(
  configured: string,
  staticPages: boolean,
  hostname = "",
): string | null {
  const value = configured.trim().replace(/\/+$/, "");
  if (value === "off") return null;
  if (value === "self") return "/api/history";
  if (/^https:\/\/.+/.test(value)) return `${value}/api/history`;
  // Nieznana wartość (np. host bez protokołu) — bezpieczniej wyłączyć niż
  // wysyłać żądania pod zły adres.
  if (value) return null;
  // Ten Worker serwuje aplikację i API pod tym samym originem. Stary build
  // mógł omyłkowo uznać go za statyczny i w ogóle nie wysłać zapytania.
  if (hostname.toLowerCase() === "mapa2.xdrytcha.workers.dev") return "/api/history";
  return staticPages ? null : "/api/history";
}

/** Adres API historii dla bieżącego builda; `null`, gdy backend nie istnieje. */
export function historyApiBase(): string | null {
  return resolveHistoryApiBase(
    HISTORY_API_URL,
    STATIC_PAGES,
    typeof window === "undefined" ? "" : (window.location?.hostname ?? ""),
  );
}

async function fetchHistoryPage(url: string): Promise<Response> {
  const headers = { Accept: "application/json" };
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(url, {
        headers,
        cache: "no-store",
        signal: controller.signal,
      });
      // A quota 429 is not fixed by immediately retrying and should not amplify load.
      if (response.ok || response.status < 500) return response;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
  }
  throw lastError;
}

async function fetchHistoryPages<T>(
  endpoint: "trips" | "hours",
  range?: { fromDate: string; toDate: string },
): Promise<T[] | null> {
  if (typeof window === "undefined" || typeof fetch === "undefined") return null;
  const base = historyApiBase();
  if (!base) return null;
  try {
    const all: T[] = [];
    let cursor: string | null = null;
    const seenCursors = new Set<string>();
    for (let offset = 0; ;) {
      const query = new URLSearchParams({ days: String(MAX_HISTORY_DAYS) });
      if (cursor) query.set("cursor", cursor);
      else query.set("offset", String(offset));
      if (range) {
        query.set("from", range.fromDate);
        query.set("to", range.toDate);
      }
      const res = await fetchHistoryPage(`${base}/${endpoint}?${query}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        records?: T[];
        dbConfigured?: boolean;
        limit?: number;
        nextCursor?: unknown;
      };
      if (
        data.dbConfigured !== true ||
        !Array.isArray(data.records) ||
        !Number.isFinite(data.limit) ||
        !data.limit ||
        data.limit < 1
      )
        throw new Error("Nieprawidłowa odpowiedź historii");
      all.push(...data.records);
      if (data.records.length < data.limit) return all;
      if (data.nextCursor != null) {
        if (
          typeof data.nextCursor !== "string" ||
          !data.nextCursor ||
          seenCursors.has(data.nextCursor)
        )
          throw new Error("Nieprawidłowy kursor historii");
        cursor = data.nextCursor;
        seenCursors.add(cursor);
      } else if (cursor) {
        throw new Error("Brak kursora następnej strony historii");
      }
      offset += data.records.length;
      if (offset >= 1_000_000) throw new Error("Przekroczono limit pobierania historii");
    }
  } catch (error) {
    reportDiagnostic("warn", "history-api", error, base);
    return null;
  }
}

export async function loadHourlyObservations(): Promise<HourlyObservation[] | null> {
  const records = await fetchHistoryPages<HourlyObservation>("hours");
  return records?.filter((record) => !isExcludedHistoryRoute(record.line)) ?? null;
}

export async function loadHistoryWithStatus(range?: {
  fromDate: string;
  toDate: string;
}): Promise<{ records: HistoricalTripRecord[]; remoteAvailable: boolean }> {
  const [remoteResult, allLocal] = await Promise.all([
    fetchHistoryPages<HistoricalTripRecord>("trips", range),
    (async (): Promise<HistoricalTripRecord[]> => {
      const db = await openHistoryDb();
      if (!db) return memoryFallback ? Array.from(memoryFallback.values()) : [];
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_TRIPS, "readonly");
          const req = tx.objectStore(STORE_TRIPS).getAll();
          req.onsuccess = () => resolve((req.result as HistoricalTripRecord[]) ?? []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
    })(),
  ]);
  const remoteAvailable = remoteResult !== null;
  const remote = (remoteResult ?? [])
    .filter((r) => !isExcludedHistoryRoute(r.line))
    .map((r) => ({ ...r, brigade: fullDutyCode(r.brigade) || "—" }));
  const local = allLocal
    .filter(
      (r) =>
        !isExcludedHistoryRoute(r.line) &&
        (!range || (r.dateId >= range.fromDate && r.dateId <= range.toDate)),
    )
    .map((r) => ({ ...r, brigade: fullDutyCode(r.brigade) || "—" }));
  if (remote.length === 0) return { records: local, remoteAvailable };
  if (local.length === 0) return { records: remote, remoteAvailable };

  const merged = new Map<string, HistoricalTripRecord>();
  for (const r of local) merged.set(r.id, r);
  for (const r of remote) {
    const previous = merged.get(r.id);
    if (!previous || r.lastSeenMs >= previous.lastSeenMs) {
      merged.set(r.id, {
        ...r,
        brigade: fullDutyCode(r.brigade) || fullDutyCode(previous?.brigade) || "—",
      });
    }
  }
  return { records: Array.from(merged.values()), remoteAvailable };
}

export async function loadAllHistoryRecords(range?: {
  fromDate: string;
  toDate: string;
}): Promise<HistoricalTripRecord[]> {
  return (await loadHistoryWithStatus(range)).records;
}

export async function clearAllHistoryRecords(): Promise<void> {
  memoryFallback?.clear();
  const db = await openHistoryDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_TRIPS, "readwrite");
      tx.objectStore(STORE_TRIPS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Próbka opóźnienia GPS, gdy wskazany przystanek był następny; nie potwierdza przyjazdu. */
export interface StopObservation {
  dateId: string;
  hour: number;
  line: string;
  vehicleId: string;
  destination: string;
  stopName: string;
  sequence: number;
  scheduledMs: number;
  observedMs: number;
  delayMin: number;
  tripId?: string | null;
  brigade?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  delayMs?: number | null;
}

/** Faktyczny przejazd przystanku wykryty przez kolektor, nie prognoza z GPS. */
export interface StopVisit {
  dateId: string;
  hour: number;
  line: string;
  vehicleId: string;
  tripId: string;
  /** Numer przystanku w kursie (taki sam jak w GTFS). */
  sequence: number;
  stopName: string;
  scheduledMs: number | null;
  /** Tick, w którym przejazd został wykryty. */
  observedMs: number;
  /** Najlepsze oszacowanie minięcia przystanku; `null` gdy brak dowodu (dziura w GPS). */
  arrivedMs: number | null;
  /** Tick, w którym wóz był już dalej — znany tylko przy złapanym postoju. */
  departedMs: number | null;
  windowFromMs: number;
  windowToMs: number;
  dwellS: number | null;
  delayMin: number | null;
  method: "next_advanced" | "jumped" | "coarse" | "dwell";
}

export async function loadStopVisits(params: {
  fromDate: string;
  toDate: string;
  line: string;
  vehicle: string;
}): Promise<StopVisit[] | null> {
  const base = historyApiBase();
  if (!base || typeof window === "undefined" || (!params.line && !params.vehicle)) return null;
  try {
    const response = await fetchHistoryPage(
      `${base}/visits?${new URLSearchParams({
        from: params.fromDate,
        to: params.toDate,
        line: params.line,
        vehicle: params.vehicle,
      })}`,
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as {
      records?: StopVisit[];
      dbConfigured?: boolean;
      limit?: number;
    };
    if (
      data.dbConfigured !== true ||
      !Array.isArray(data.records) ||
      !Number.isInteger(data.limit) ||
      !data.limit ||
      data.limit < 1
    )
      throw new Error("Nieprawidłowa odpowiedź przejazdów przystanków");
    return data.records.filter((record) => !isExcludedHistoryRoute(record.line));
  } catch (error) {
    reportDiagnostic("warn", "visit-history-api", error, base);
    return null;
  }
}

export async function loadStopObservations(params: {
  fromDate: string;
  toDate: string;
  line: string;
  vehicle: string;
}): Promise<StopObservation[] | null> {
  const base = historyApiBase();
  if (!base || typeof window === "undefined" || (!params.line && !params.vehicle)) return null;
  try {
    const records: StopObservation[] = [];
    let cursor: string | null = null;
    const seenCursors = new Set<string>();
    for (let offset = 0; offset < 1_000_000;) {
      const query = new URLSearchParams({
        from: params.fromDate,
        to: params.toDate,
        line: params.line,
        vehicle: params.vehicle,
      });
      if (cursor) query.set("cursor", cursor);
      else query.set("offset", String(offset));
      const response = await fetchHistoryPage(`${base}/stops?${query}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as {
        records?: StopObservation[];
        dbConfigured?: boolean;
        limit?: number;
        nextCursor?: unknown;
      };
      if (
        data.dbConfigured !== true ||
        !Array.isArray(data.records) ||
        !Number.isInteger(data.limit) ||
        !data.limit ||
        data.limit < 1
      )
        throw new Error("Nieprawidłowa odpowiedź historii przystanków");
      records.push(...data.records);
      if (data.records.length < data.limit)
        return records.filter((record) => !isExcludedHistoryRoute(record.line));
      if (data.nextCursor != null) {
        if (
          typeof data.nextCursor !== "string" ||
          !data.nextCursor ||
          seenCursors.has(data.nextCursor)
        )
          throw new Error("Nieprawidłowy kursor przystanków");
        cursor = data.nextCursor;
        seenCursors.add(cursor);
      } else if (cursor) {
        throw new Error("Brak kursora następnej strony przystanków");
      }
      offset += data.records.length;
    }
    throw new Error("Przekroczono limit pobierania historii przystanków");
  } catch (error) {
    reportDiagnostic("warn", "stop-history-api", error, base);
    return null;
  }
}

/** Surowa próbka GPS; brak oznacza brak pomiaru, nie brak ruchu. */
export interface VehiclePositionObservation {
  vehicleId: string;
  observedMs: number;
  dateId: string;
  line: string;
  latitude: number;
  longitude: number;
  tripId: string | null;
  brigade: string | null;
  delayMs: number | null;
  rawJson: string;
}

/**
 * Pozycje wozu z jednego dnia.
 *
 * `line` zawęża odpowiedź po stronie Workera (`/positions` przyjmuje `line`).
 * To NIE jest filtr kosmetyczny: wóz zmienia linię w ciągu dnia, a bez zawężenia
 * przy dużym zapisie trzeba pobrać wszystkie jego pozycje, żeby odsiać je niżej.
 * Gdy Worker nie zna parametru, zapytanie i tak zwraca poprawny zbiór — nadmiar
 * odsiewa `matchStopProximity` po linii.
 */
export async function loadVehiclePositions(
  vehicle: string,
  date: string,
  line?: string,
): Promise<VehiclePositionObservation[] | null> {
  const base = historyApiBase();
  if (!base || typeof window === "undefined" || !vehicle) return null;
  try {
    const records: VehiclePositionObservation[] = [];
    for (let offset = 0; offset < 100_000;) {
      const query = new URLSearchParams({
        vehicle,
        date,
        offset: String(offset),
        ...(line ? { line } : {}),
      });
      const response = await fetchHistoryPage(`${base}/positions?${query}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as {
        records?: VehiclePositionObservation[];
        dbConfigured?: boolean;
        limit?: number;
      };
      if (
        data.dbConfigured !== true ||
        !Array.isArray(data.records) ||
        !Number.isInteger(data.limit) ||
        !data.limit ||
        data.limit < 1
      )
        throw new Error("Nieprawidłowa odpowiedź historii pozycji");
      records.push(...data.records.filter((record) => !isExcludedHistoryRoute(record.line)));
      if (data.records.length < data.limit) return records;
      offset += data.records.length;
    }
    throw new Error("Przekroczono limit pobierania pozycji");
  } catch (error) {
    reportDiagnostic("warn", "position-history-api", error, base);
    return null;
  }
}
