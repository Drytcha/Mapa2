/**
 * Przypisywanie brygad (kursówek) do autobusów GPS — Wałbrzych.
 *
 * Brygady są numerowane według linii WŁASNEJ brygady, a nie linii, którą wóz
 * aktualnie obsługuje. Sygnał GPS „linia 19, brygada 01” oznacza brygadę 9/01
 * (wóz z brygady 9-01 jedzie akurat kursem linii 19). Sklejanie „19/01” albo
 * „WY/04” tworzyło brygady, które nie istnieją.
 *
 * Kolejność dowodów (najmocniejszy pierwszy):
 *  1. kurs z GTFS-RT (linia + godzina startu) = kurs w rozkładzie brygady,
 *  2. rozkładowy czas najbliższego przystanku mieści się w kursie brygady,
 *  3. numer z wozu, gdy na tej linii jest tylko jedna taka brygada,
 *  4. przejazdy techniczne (PRZ/WY/ZJ): brygada potwierdzona wcześniej kursem
 *     tego samego wozu albo jedyna wolna brygada z tym numerem w przerwie.
 * Przydział jest globalny: jedna brygada = jeden wóz, jeden wóz = jedna brygada.
 *
 * Rozkład brygad: wbudowane wzorce typów dni (dni robocze, niedziele/święta),
 * wygenerowane z rozkładu operatora i sprawdzone na kilku dniach, a dla innych
 * dni — rozkład budowany z GTFS. Gdy kursy z GTFS-RT
 * przestają pasować do wzorca (np. po zmianie rozkładu), wzorzec jest
 * odrzucany na rzecz rozkładu z GTFS.
 */

import { unambiguousDutyAssignments } from "./dutyAssignment";
import { inferBrigades, soleRemainingDuty, type InferenceDuty } from "./brigadeInference";

import knownLinesJson from "@/data/live-duty-lines.json";
import dutyOperatorsJson from "@/data/live-duty-operators.json";
import { formatDutyCode, TECHNICAL_ROUTE_CODES } from "../core/text";
import { fullDutyCode } from "../core/dutyCode";
import {
  formatWarsawClock,
  formatWarsawDateId,
  parseWarsawDateId,
  shiftWarsawDayStart,
  warsawDayStartMs,
  warsawHourMinuteWeekday,
  WARSAW_ZONE,
} from "../core/time";
import type { LiveBusVehicle, WalbrzychOperatorKey } from "../types";
import { LINE_SEVEN_DUTY } from "./lineSevenDuty";
import { loadBuiltInData, peekBuiltInData, type DutySnapshotFile } from "./builtInData";
import { onRuntimeEvent } from "../core/runtimeHub";
import { dayTypeForServiceId, resolveBrigadeOperatorRule } from "./brigadeOperatorOverrides";
import type { VehicleTripDuty } from "./gtfsStore";

export const DUTY_VERIFICATION_ZONE = WARSAW_ZONE;

export type DutyStatus = "confirmed" | "inferred" | "unresolved" | "invalid";
export type DutyEvidence = "trip" | "schedule" | "signal" | "memory" | "fallback" | "history";

type TimeWindow = [number, number];

/**
 * Migawka brygad (85 kB JSON) jest ładowana leniwie, raz na sesję.
 * Do czasu jej wczytania działa rozkład budowany z GTFS oraz statyczna lista
 * linii (`live-duty-lines.json`, ~110 B) — ta sama, którą migawka zawiera.
 */
let snapshot: DutySnapshotFile | null = peekBuiltInData<DutySnapshotFile>("dutySnapshot") ?? null;
let snapshotLoad: Promise<void> | null = null;

async function ensureSnapshot(): Promise<DutySnapshotFile | null> {
  if (snapshot) return snapshot;
  if (!snapshotLoad) {
    snapshotLoad = loadBuiltInData("dutySnapshot")
      .then((file) => {
        if (!file) return;
        snapshot = file as DutySnapshotFile;
        // Nowe wzorce mogą zmienić rozkład brygad — unieważniamy pochodne.
        rosterRevision += 1;
        snapshotRosters.clear();
        tripIndexCache.clear();
      })
      .finally(() => {
        snapshotLoad = null;
      });
  }
  await snapshotLoad;
  return snapshot;
}

/** Startuje wczytywanie migawki w tle (np. po pierwszym renderze). */
export function prefetchDutySnapshot(): void {
  if (!snapshot) void ensureSnapshot();
}

/**
 * Migawka brygad (`live-duty-snapshot.json`, 83 kB / 19 kB gz) jest potrzebna
 * tylko rolom służbowym — pasażer nie widzi kursówek. `main.tsx` woła to
 * warunkowo (`startupPrefetchKeys`), więc moduł nie decyduje o polityce
 * startu; ta funkcja tylko „dogrzewa” to, co i tak zostałoby pobrane.
 */
export function prefetchDutySnapshotForRole(role: string): void {
  if (role !== "planner" && role !== "dispatcher") return;
  prefetchDutySnapshot();
}

/**
 * Przewoźnicy per kursówka (`387_NH|15/02` → ska/mzuk). To mały, stabilny plik
 * (7 kB), więc jedzie w głównym chunku — dzięki temu dopasowanie operatora
 * jest synchroniczne i działa od pierwszej klatki. Pełna migawka rozkładu
 * brygad (85 kB) pozostaje leniwa.
 */
const dynamicDutyOperators = new Map<string, "ska" | "mzuk">(
  Object.entries(dutyOperatorsJson as Record<string, "ska" | "mzuk">),
);

/**
 * Przewoźnik „domyślny” dla kodu kursówki — używany, gdy w rosterze nie ma
 * dokładnego klucza `service_id|kod` (brak identyfikatora rozkładu albo paczka
 * GTFS ma `service_id` z innego wydania niż roster, np. 387_* po odświeżeniu
 * rostera z paczek zawierających już tylko 388_*). Część kursówek ma
 * **różnych** przewoźników w zależności od typu dnia (15/02: MZUK w dni
 * robocze, ŚKA w soboty, niedziele i święta; podobnie C/03, 5/02…), więc
 * „pierwszy klucz w kolejności pliku” dawał wynik zależny od układu JSON-a.
 *
 * Kolejność: (1) ten sam typ dnia, co w podanym `service_id` (sufiks `_RS`,
 * `_SO`, `_NS`, `_NH` — wydanie nie ma znaczenia), (2) wariant `RS` (dni
 * robocze — 5 z 7 dni), (3) pierwszy wpis dla kodu.
 */
const WEEKDAY_SERVICE_SUFFIX = "_RS";
const defaultOperatorByDuty = new Map<string, "ska" | "mzuk">();

/** Sufiks typu dnia z identyfikatora rozkładu: `388_SO` → `_SO`; brak → undefined. */
export function dutyServiceDaySuffix(serviceId: string | null | undefined): string | undefined {
  if (!serviceId) return undefined;
  return /_[A-Z]{2}$/.exec(serviceId.toUpperCase())?.[0];
}

function pickDefaultOperator(code: string, serviceId?: string | null): "ska" | "mzuk" | undefined {
  const wanted = dutyServiceDaySuffix(serviceId) ?? WEEKDAY_SERVICE_SUFFIX;
  let weekday: "ska" | "mzuk" | undefined;
  let first: "ska" | "mzuk" | undefined;
  for (const [key, op] of dynamicDutyOperators) {
    const sep = key.indexOf("|");
    if (key.slice(sep + 1) !== code) continue;
    const suffix = dutyServiceDaySuffix(key.slice(0, sep));
    if (suffix === wanted) return op;
    if (suffix === WEEKDAY_SERVICE_SUFFIX) weekday ??= op;
    first ??= op;
  }
  return weekday ?? first;
}

function rebuildDefaultOperators(): void {
  defaultOperatorByDuty.clear();
  for (const key of dynamicDutyOperators.keys()) {
    const code = key.slice(key.indexOf("|") + 1);
    if (!code || defaultOperatorByDuty.has(code)) continue;
    const op = pickDefaultOperator(code);
    if (op) defaultOperatorByDuty.set(code, op);
  }
}
rebuildDefaultOperators();

export function updateDynamicDutyOperators(
  incoming: Record<string, "ska" | "mzuk"> | null | undefined,
): void {
  if (!incoming) return;
  let changed = false;
  for (const [key, op] of Object.entries(incoming)) {
    if (op !== "ska" && op !== "mzuk") continue;
    if (dynamicDutyOperators.get(key) !== op) {
      dynamicDutyOperators.set(key, op);
      changed = true;
    }
  }
  if (changed) {
    rebuildDefaultOperators();
    rosterRevision += 1;
    snapshotRosters.clear();
  }
}

export function exportDynamicDutyOperators(): Record<string, "ska" | "mzuk"> {
  return Object.fromEntries(dynamicDutyOperators);
}

/**
 * Zwraca oficjalnego przewoźnika (ŚKA lub MZUK) dla brygady i identyfikatora rozkładu (np. 387_RS, 5/02).
 * Reguły użytkownika z panelu brygad (`brigadeOperatorOverrides`) mają
 * pierwszeństwo przed automatem z paczek GTFS: najpierw oznaczenie samej
 * brygady, a gdy go nie ma — reguła domyślna „reszta brygad od dnia"
 * (`resolveBrigadeOperatorRule`). Bez podanej daty obowiązuje stan na dziś.
 */
export function resolveDutyOperator(
  serviceId: string | null | undefined,
  blockOrCode: string | null | undefined,
  dateId?: string | null,
): WalbrzychOperatorKey {
  if (!blockOrCode) return "other";
  const slashCode = formatDutyCode(blockOrCode, "/");
  const manual = resolveBrigadeOperatorRule(slashCode, dateId, dayTypeForServiceId(serviceId));
  if (manual) return manual;
  if (serviceId) {
    const exact = dynamicDutyOperators.get(`${serviceId}|${slashCode}`);
    if (exact) return exact;
    // Inne wydanie rozkładu, ale typ dnia znany z sufiksu → ten sam typ dnia.
    if (dutyServiceDaySuffix(serviceId)) {
      const byDayType = pickDefaultOperator(slashCode, serviceId);
      if (byDayType) return byDayType;
    }
  }
  return defaultOperatorByDuty.get(slashCode) ?? "other";
}

/**
 * Brygady (np. "30-01"), które rozkład operatora przewiduje dla aktywnych rozkładów
 * (np. "388_RS"). Służy do wykrycia paczki GTFS, w której brygada „uciekła" —
 * tak jak 30/01 i 30/02 w publicznym GTFS.zip, który nie ma linii 30.
 */
export function expectedDutyNumbersForServices(activeServices: Iterable<string>): string[] {
  const services = new Set(activeServices);
  const out = new Set<string>();
  for (const key of dynamicDutyOperators.keys()) {
    const [serviceId, code] = key.split("|");
    if (serviceId && code && services.has(serviceId)) {
      out.add(formatDutyCode(code, "-"));
    }
  }
  return [...out];
}

/** Zwraca oficjalnego przewoźnika (ŚKA lub MZUK) dla brygady na konkretny dzień YYYYMMDD. */
export async function resolveDutyOperatorForDate(
  dateId: string,
  blockOrCode: string | null | undefined,
  activeServices?: Iterable<string>,
): Promise<WalbrzychOperatorKey> {
  if (!blockOrCode) return "other";
  const slashCode = formatDutyCode(blockOrCode, "/");
  // Typ dnia zapytania z sufiksu aktywnych usług (jak automat poniżej);
  // bez sufiksu resolver oznaczań sam wyznaczy go z daty.
  let overrideDayType: ReturnType<typeof dayTypeForServiceId> = null;
  if (activeServices) {
    for (const sid of activeServices) {
      overrideDayType = dayTypeForServiceId(sid);
      if (overrideDayType) break;
    }
  }
  const manual = resolveBrigadeOperatorRule(slashCode, dateId, overrideDayType);
  if (manual) return manual;
  if (activeServices) {
    for (const sid of activeServices) {
      const exact = dynamicDutyOperators.get(`${sid}|${slashCode}`);
      if (exact) return exact;
    }
  }
  const file = await ensureSnapshot();
  const pattern = file?.patterns.find((p) => p.dates.includes(dateId));
  if (pattern) {
    const exact = dynamicDutyOperators.get(`${pattern.id}|${slashCode}`);
    if (exact) return exact;
    const dashCode = formatDutyCode(blockOrCode, "-");
    const patOp = pattern.duties[dashCode]?.operator;
    if (patOp === "ska" || patOp === "mzuk") return patOp;
  }
  if (activeServices) {
    for (const sid of activeServices) {
      if (!dutyServiceDaySuffix(sid)) continue;
      const byDayType = pickDefaultOperator(slashCode, sid);
      if (byDayType) return byDayType;
    }
  }
  return defaultOperatorByDuty.get(slashCode) ?? "other";
}

/** Linie z rozkładu Wałbrzycha. Tylko one mogą być prefiksem numeru brygady. */
export const KNOWN_OPERATIONAL_LINES: ReadonlySet<string> = new Set(
  (knownLinesJson as string[]).map((line) => line.trim().toUpperCase()),
);

/** Przejazdy techniczne (przejazd, wyjazd, zjazd) — to nie są linie. */
const NON_REVENUE_ROUTES = TECHNICAL_ROUTE_CODES;

const MINUTE = 60_000;
const EXACT_TRIP_MS = 90_000;
const NEAR_TRIP_MINUTES = 15;
const WINDOW_MARGIN_MS = 5 * MINUTE;
const NEAR_SCHEDULE_MINUTES = 25;
const GTFS_RETRY_MS = 3 * MINUTE;
/** Pamięć brygady wozu ważna przez całą zmianę (dateId i tak musi pasować). */
const MEMORY_MAX_AGE_MS = 12 * 60 * MINUTE;
const GAP_MAX_MINUTES = 75;
/**
 * Pamięć brygady wozu. Podbicie wersji unieważnia wpisy zapisane przez wersję,
 * która brała pole `brigade` za numer brygady (7.12.2026: wóz #10 zapamiętał
 * „5/02” mimo brygady 5/01) — inaczej zły przydział trzymałby się do 12 h.
 */
const MEMORY_STORAGE_KEY = "mapplaner.dutyMemory.v3";
/** Wzorzec jest podejrzany, gdy mniej niż połowa kursów GTFS-RT ma w nim odpowiednik. */
const SNAPSHOT_MIN_EXACT_SHARE = 0.5;
const SNAPSHOT_MIN_SAMPLE = 6;

interface DutyEntry {
  /** Rozkładowy identyfikator, np. "9-01". */
  code: string;
  /** Wyświetlany kod, np. "9/01". */
  display: string;
  line: string;
  suffix: string;
  operator?: WalbrzychOperatorKey;
  servedLines: Set<string>;
  /** Kursy według linii (absolutne ms); puste, gdy znamy tylko wszystkie kursy. */
  windowsByLine: Map<string, TimeWindow[]>;
  allWindows: TimeWindow[];
  /** Exact GTFS trip IDs for the reconstructed 7/01, never a fuzzy match. */
  tripStarts?: Map<string, number>;
}

interface DayRoster {
  dateId: string;
  source: "snapshot" | "gtfs";
  label: string;
  duties: DutyEntry[];
}

export interface DutyResolution {
  status: DutyStatus;
  code: string | null;
  dutyLine: string | null;
  evidence: DutyEvidence | "none";
  tripStartMs: number | null;
  reason: string;
}

/* -------------------------------------------------------------------------- */
/*  Codes                                                                     */
/* -------------------------------------------------------------------------- */

export function localDutyDateId(ms: number = Date.now()): string {
  return formatWarsawDateId(ms);
}

function serviceMidnight(dateId: string): number | null {
  const dayStartMs = parseWarsawDateId(dateId);
  return Number.isFinite(dayStartMs) ? dayStartMs : null;
}

function clock(ms: number): string {
  return formatWarsawClock(ms);
}

/**
 * Sam numer z sygnału operatora ("01", "1", "8/01" → "01"). Prefiks z sygnału
 * nigdy nie trafia do wyświetlanego kodu bez dopasowania do rozkładu.
 */
export function observedBrigadeSuffix(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const clean = String(raw).trim().toUpperCase().replace(/\s+/g, "");
  if (!clean) return null;
  const prefixed = clean.match(/^[A-Z0-9]+[/:-](\d{1,3})$/);
  const digits = prefixed?.[1] ?? (/^\d{1,3}$/.test(clean) ? clean : null);
  if (!digits) return null;
  const value = Number(digits);
  if (!Number.isInteger(value) || value < 1 || value > 199) return null;
  return digits.padStart(2, "0");
}

export function blockCodeFromBlock(block: string): string | null {
  const clean = block.trim().toUpperCase().replace(/\s+/g, "");
  const tail = clean.includes("_") ? (clean.split("_").at(-1) ?? "") : clean;
  const match = tail.match(/^([A-Z0-9]+)[/:-](\d{1,3})$/);
  return match ? `${match[1]}-${match[2].padStart(2, "0")}` : null;
}

/** "9-01" → "9/01", o ile prefiks jest prawdziwą linią (nigdy „WY/04”). */
export function dutyCodeFromBlock(
  block: string,
  knownLines: ReadonlySet<string> = KNOWN_OPERATIONAL_LINES,
): string | null {
  const code = blockCodeFromBlock(block);
  if (!code) return null;
  const [line, number] = code.split("-");
  return knownLines.has(line) ? `${line}/${number}` : null;
}

function makeEntry(
  rawCode: string,
  servedLines: Iterable<string>,
  windowsByLine: Map<string, TimeWindow[]>,
  allWindows: TimeWindow[],
  operator?: WalbrzychOperatorKey,
): DutyEntry | null {
  const code = blockCodeFromBlock(rawCode);
  const display = code ? dutyCodeFromBlock(code) : null;
  if (!code || !display) return null;
  const [line, suffix] = code.split("-");
  return {
    code,
    display,
    line,
    suffix,
    operator: operator ?? defaultOperatorByDuty.get(display) ?? "other",
    servedLines: new Set([...servedLines].map((entry) => entry.trim().toUpperCase())),
    windowsByLine,
    allWindows: [...allWindows].sort((a, b) => a[0] - b[0]),
  };
}

/* -------------------------------------------------------------------------- */
/*  Day rosters                                                               */
/* -------------------------------------------------------------------------- */

const snapshotRosters = new Map<string, DayRoster | null>();
const suspectSnapshots = new Set<string>();
const supplementalRosters = new Map<string, DutyEntry>();
let rosterRevision = 0;

export function getDutyRosterRevision(): number {
  return rosterRevision;
}

/** Ręczne oznaczenia brygada→firma z datą unieważniają cache'e rosterów jak podmiana paczki operatora. */
onRuntimeEvent("brigades:operator-overrides-updated", () => {
  rosterRevision += 1;
  snapshotRosters.clear();
});

/** The known duty number is supplied externally; its trips come from the active GTFS. */
export function registerLineSevenRosters(
  byDate: Map<string, Array<{ id: string; startMs: number; endMs: number }>>,
): void {
  supplementalRosters.clear();
  for (const [dateId, trips] of byDate) {
    if (!trips.length) continue;
    const windows = trips.map(({ startMs, endMs }) => [startMs, endMs] as TimeWindow);
    const duty = makeEntry(LINE_SEVEN_DUTY, ["7"], new Map([["7", windows]]), windows);
    if (!duty) continue;
    duty.tripStarts = new Map(trips.map(({ id, startMs }) => [id, startMs]));
    supplementalRosters.set(dateId, duty);
  }
  rosterRevision += 1;
  tripIndexCache.clear();
}

async function snapshotRoster(dateId: string): Promise<DayRoster | null> {
  if (snapshotRosters.has(dateId)) return snapshotRosters.get(dateId) ?? null;
  const file = await ensureSnapshot();
  const pattern = file?.patterns.find((entry) => entry.dates.includes(dateId));
  const midnight = serviceMidnight(dateId);
  let roster: DayRoster | null = null;
  if (pattern && midnight !== null) {
    const duties: DutyEntry[] = [];
    for (const [code, duty] of Object.entries(pattern.duties)) {
      const byLine = new Map<string, TimeWindow[]>();
      const all: TimeWindow[] = [];
      for (const [line, windows] of Object.entries(duty.windows)) {
        const absolute = windows.map(
          ([start, end]) => [midnight + start * MINUTE, midnight + end * MINUTE] as TimeWindow,
        );
        byLine.set(line.toUpperCase(), absolute);
        all.push(...absolute);
      }
      const op = resolveDutyOperator(pattern.id, code);
      const entry = makeEntry(
        code,
        duty.servedLines,
        byLine,
        all,
        op !== "other" ? op : duty.operator,
      );
      if (entry) duties.push(entry);
    }
    roster = { dateId, source: "snapshot", label: pattern.label, duties };
  }
  snapshotRosters.set(dateId, roster);
  return roster;
}

const gtfsRosters = new Map<string, DayRoster>();
const gtfsState = new Map<string, { loading: boolean; failedAt?: number }>();

async function mapLimit<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await worker(items[next++]);
    }),
  );
}

async function loadGtfsRoster(dateId: string): Promise<void> {
  // Rozkład brygad budowany z GTFS: kursy grupowane po kodzie brygady,
  // linie z tras kursów (brygada międzyliniowa łapie się sama).
  // Import dynamiczny, bo gtfsStore odwołuje się do tego modułu
  // (rejestracja rozkładu linii 7) — statyczny import utworzyłby cykl.
  const [{ ensureGtfsSeeded }, { resolveActiveServices }] = await Promise.all([
    import("./gtfsStore"),
    import("./brigadeBuilder"),
  ]);
  const store = await ensureGtfsSeeded();
  const resolved = resolveActiveServices(Number(dateId), store.base.serviceIdsByDate, {
    from: store.base.feedStartDate,
    to: store.base.feedEndDate,
  });
  if (!resolved.services) throw new Error("Rozkład brygad chwilowo niedostępny.");
  const activeServices = resolved.services;
  const dayStartMs = serviceMidnight(dateId);
  if (dayStartMs === null) throw new Error("Rozkład brygad chwilowo niedostępny.");

  const grouped = new Map<
    string,
    { served: Set<string>; byLine: Map<string, TimeWindow[]>; all: TimeWindow[] }
  >();
  for (const rawTrip of store.base.rawTrips) {
    if (!activeServices.has(rawTrip.serviceId) || !rawTrip.kursowkaCode) continue;
    const code = blockCodeFromBlock(formatDutyCode(rawTrip.kursowkaCode, "-"));
    if (!code) continue;
    const line = (
      rawTrip.technicalCode ||
      store.base.routesById.get(rawTrip.routeId)?.shortName ||
      rawTrip.routeShort
    ).toUpperCase();
    const window: TimeWindow = [
      dayStartMs + rawTrip.startMinutes * MINUTE,
      dayStartMs + rawTrip.endMinutes * MINUTE,
    ];
    const acc = grouped.get(code) ?? {
      served: new Set<string>(),
      byLine: new Map<string, TimeWindow[]>(),
      all: [] as TimeWindow[],
    };
    acc.served.add(line);
    const lineWindows = acc.byLine.get(line) ?? [];
    lineWindows.push(window);
    acc.byLine.set(line, lineWindows);
    acc.all.push(window);
    grouped.set(code, acc);
  }
  if (!grouped.size) throw new Error("Rozkład brygad chwilowo niedostępny.");
  const duties = [...grouped.entries()]
    .map(([code, acc]) => makeEntry(code, acc.served, acc.byLine, acc.all))
    .filter((duty): duty is DutyEntry => Boolean(duty));
  if (!duties.length) throw new Error("Rozkład brygad chwilowo niedostępny.");
  gtfsRosters.set(dateId, { dateId, source: "gtfs", label: "Rozkład z GTFS", duties });
  rosterRevision += 1;
  tripIndexCache.clear();
}

/** Buduje w tle rozkład brygad z GTFS dla dni spoza (lub z podejrzanych) wzorców. */
export function ensureDutyRosters(dateIds: string[]): void {
  for (const dateId of new Set(dateIds)) {
    if (gtfsRosters.has(dateId)) continue;
    const state = gtfsState.get(dateId);
    if (state?.loading) continue;
    if (state?.failedAt && Date.now() - state.failedAt < GTFS_RETRY_MS) continue;
    gtfsState.set(dateId, { loading: true });
    void (async () => {
      // Migawka jest leniwa: sprawdzamy ją dopiero, gdy mamy już dane.
      const trustedSnapshot = (await snapshotRoster(dateId)) && !suspectSnapshots.has(dateId);
      if (trustedSnapshot || gtfsRosters.has(dateId)) {
        gtfsState.set(dateId, { loading: false });
        return;
      }
      await loadGtfsRoster(dateId);
      gtfsState.set(dateId, { loading: false });
    })().catch(() => gtfsState.set(dateId, { loading: false, failedAt: Date.now() }));
  }
}

async function rosterFor(dateId: string): Promise<DayRoster | null> {
  const official =
    suspectSnapshots.has(dateId) && gtfsRosters.has(dateId)
      ? (gtfsRosters.get(dateId) ?? null)
      : ((await snapshotRoster(dateId)) ?? gtfsRosters.get(dateId) ?? null);
  const supplemental = supplementalRosters.get(dateId);
  if (!supplemental || official?.duties.some((duty) => duty.code === supplemental.code)) {
    return official;
  }
  if (!official) {
    return {
      dateId,
      source: "gtfs",
      label: "GTFS (uzupełnienie 7/01)",
      duties: [supplemental],
    };
  }
  return { ...official, duties: [...official.duties, supplemental] };
}

/* -------------------------------------------------------------------------- */
/*  Vehicle memory (jeden wóz jeździ zwykle całą brygadę)                     */
/* -------------------------------------------------------------------------- */

interface MemoryEntry {
  dateId: string;
  code: string;
  at: number;
}

let vehicleMemory: Map<string, MemoryEntry> | null = null;

function memory(): Map<string, MemoryEntry> {
  if (vehicleMemory) return vehicleMemory;
  vehicleMemory = new Map();
  try {
    const raw =
      typeof localStorage !== "undefined" ? localStorage.getItem(MEMORY_STORAGE_KEY) : null;
    const parsed = raw ? (JSON.parse(raw) as Record<string, MemoryEntry>) : {};
    for (const [vehicleId, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry.code === "string" &&
        typeof entry.dateId === "string" &&
        typeof entry.at === "number"
      ) {
        vehicleMemory.set(vehicleId, entry);
      }
    }
  } catch {
    /* Pamięć jest opcjonalna. */
  }
  return vehicleMemory;
}

function rememberDuties(entries: Array<[string, MemoryEntry]>): void {
  if (!entries.length) return;
  const map = memory();
  let changed = false;
  for (const [vehicleId, entry] of entries) {
    const previous = map.get(vehicleId);
    if (
      !previous ||
      previous.code !== entry.code ||
      previous.dateId !== entry.dateId ||
      entry.at - previous.at > MINUTE
    ) {
      map.set(vehicleId, entry);
      changed = true;
    }
  }
  if (!changed) return;
  const cutoff = Date.now() - 36 * 60 * MINUTE;
  for (const [vehicleId, entry] of map) if (entry.at < cutoff) map.delete(vehicleId);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(Object.fromEntries(map)));
    }
  } catch {
    /* Pamięć jest opcjonalna. */
  }
}

function rememberedDuty(vehicleId: string, dateId: string, now: number): string | null {
  const entry = memory().get(vehicleId);
  return entry && entry.dateId === dateId && now >= entry.at && now - entry.at <= MEMORY_MAX_AGE_MS
    ? entry.code
    : null;
}

/* -------------------------------------------------------------------------- */
/*  Matching                                                                  */
/* -------------------------------------------------------------------------- */

interface Pair {
  bus: LiveBusVehicle;
  duty: DutyEntry;
  score: number;
  evidence: DutyEvidence;
  windowStart: number | null;
  suffixMatch: boolean;
  /** Numer z wozu powtarza się na linii (licznik wozu) — nie wskazywał brygady. */
  signalRepeated?: boolean;
}

/**
 * Dowód mocny: dokładnie ten kurs albo zgodny numer z wozu. Słaby — samo
 * „mieści się w oknie czasowym brygady”; w szczycie okna kilku brygad
 * nachodzą na siebie, więc taki dowód nie może wygrać z mocnym (`STRONG_BONUS`
 * bije każdą różnicę w oknie, a margines 15 pkt nadal rozstrzyga remisy).
 */
const STRONG_BONUS = 120;
/** Słaby dowód „w oknie brygady”: rozkładowy czas nie dalej niż tyle od okna. */
const SCHEDULE_SLACK_MINUTES = 30;

function isStrongPair(pair: Pair): boolean {
  return pair.suffixMatch || (pair.evidence === "trip" && pair.score >= 100);
}

function serviceDateFor(bus: LiveBusVehicle, now: number): string {
  if (bus.tripServiceDate && /^\d{8}$/.test(bus.tripServiceDate)) return bus.tripServiceDate;
  const atMs = Number.isFinite(bus.timestamp) ? bus.timestamp : now;
  // Kursy nocne po północy należą jeszcze do poprzedniego dnia rozkładowego.
  const atDayStart = warsawDayStartMs(atMs);
  const serviceDayStart =
    warsawHourMinuteWeekday(atMs).hour < 3 ? shiftWarsawDayStart(atDayStart, -1) : atDayStart;
  return formatWarsawDateId(serviceDayStart);
}

function scheduledReference(bus: LiveBusVehicle): number | null {
  const next = bus.upcomingStops?.[0]?.scheduledDeparture;
  if (typeof next === "number" && Number.isFinite(next)) return next;
  if (!Number.isFinite(bus.timestamp)) return null;
  return bus.timestamp - (bus.delaySeconds || 0) * 1000;
}

function currentLine(bus: LiveBusVehicle): string {
  return (bus.tripRouteShort || bus.routeName || "").trim().toUpperCase();
}

function windowsOnLine(duty: DutyEntry, line: string): TimeWindow[] {
  const exact = duty.windowsByLine.get(line);
  if (exact) return exact;
  if (duty.windowsByLine.size) return [];
  return duty.servedLines.has(line) ? duty.allWindows : [];
}

/**
 * Brygada innego przewoźnika niż wóz nie może być jego brygadą — w tym dniu
 * rozkład przypisuje ją innej firmie. `other` po obu stronach nic nie mówi.
 */
function operatorCompatible(bus: LiveBusVehicle, duty: DutyEntry): boolean {
  const dutyOp = duty.operator;
  const busOp = bus.operatorKey;
  if (!dutyOp || dutyOp === "other" || !busOp || busOp === "other") return true;
  return dutyOp === busOp;
}

/**
 * Numery z sygnału operatora, które w danym dniu nosi więcej niż jeden wóz tej
 * samej linii. Na żywym źródle (7.12.2026) na linii 5 dwa wozy podawały „02”,
 * a na linii 12 — dwa razy „02” i raz „01”: pole `brigade` to licznik/kanał
 * wozu, nie numer brygady. Taki numer nie może wskazywać brygady (ani jej
 * blokować), bo prowadzi wprost do cudzej kursówki.
 */
function repeatedSignals(buses: readonly LiveBusVehicle[]): Set<string> {
  const seen = new Map<string, number>();
  for (const bus of buses) {
    const line = currentLine(bus);
    const suffix = observedBrigadeSuffix(bus.rawBrigade ?? bus.brigade);
    if (!line || !suffix) continue;
    const key = `${line}|${suffix}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return new Set([...seen].filter(([, count]) => count > 1).map(([key]) => key));
}

function scorePair(
  bus: LiveBusVehicle,
  duty: DutyEntry,
  remembered: string | null,
  repeated: ReadonlySet<string> = new Set(),
): Pair | null {
  const line = currentLine(bus);
  if (!KNOWN_OPERATIONAL_LINES.has(line) || !duty.servedLines.has(line)) return null;
  const suffix = observedBrigadeSuffix(bus.rawBrigade ?? bus.brigade);
  // Powtórzony numer nie jest dowodem — zostaje tylko czas kursu i operator.
  const trustedSuffix = suffix !== null && !repeated.has(`${line}|${suffix}`) ? suffix : null;
  const suffixMatch = trustedSuffix !== null && trustedSuffix === duty.suffix;
  const windows = windowsOnLine(duty, line);

  if (duty.tripStarts) {
    const start = bus.tripId ? duty.tripStarts.get(bus.tripId) : undefined;
    if (bus.tripId && start === undefined) return null;
    if (
      start !== undefined &&
      typeof bus.tripStartMs === "number" &&
      Math.abs(start - bus.tripStartMs) > EXACT_TRIP_MS
    ) {
      return null;
    }
    // Without a trip ID, only an exact start AND the on-board number are safe.
    const matchedStart =
      start ??
      (suffixMatch && typeof bus.tripStartMs === "number"
        ? windows.find(([at]) => Math.abs(at - bus.tripStartMs!) <= 15_000)?.[0]
        : undefined);
    if (matchedStart === undefined) return null;
    return {
      bus,
      duty,
      score: 120 + (suffixMatch ? 45 : 0),
      evidence: "trip",
      windowStart: matchedStart,
      suffixMatch,
    };
  }

  let timeScore: number | null = null;
  let evidence: DutyEvidence = "signal";
  let windowStart: number | null = null;

  if (typeof bus.tripStartMs === "number" && windows.length) {
    let best = Number.POSITIVE_INFINITY;
    let bestStart: number | null = null;
    for (const [start] of windows) {
      const diff = Math.abs(start - bus.tripStartMs);
      if (diff < best) {
        best = diff;
        bestStart = start;
      }
    }
    const minutes = best / MINUTE;
    if (best <= EXACT_TRIP_MS) {
      timeScore = 100;
      evidence = "trip";
      windowStart = bestStart;
    } else if (minutes <= NEAR_TRIP_MINUTES) {
      timeScore = 60 - minutes * 2;
      evidence = "trip";
      windowStart = bestStart;
    }
  }

  // Bez kursu (brak tripStartMs) i bez najbliższego przystanku nie mamy czego
  // porównać z oknem brygady — dopasowywanie po czasie dałoby fałszywy traf
  // (ono pochodzi wyłącznie z samego faktu bycia w danym momencie).
  const reference = scheduledReference(bus);
  if (timeScore === null && (typeof bus.tripStartMs === "number" || reference !== null)) {
    if (reference !== null && windows.length) {
      let best = Number.POSITIVE_INFINITY;
      let bestStart: number | null = null;
      for (const [start, end] of windows) {
        const distance =
          reference < start - WINDOW_MARGIN_MS
            ? start - WINDOW_MARGIN_MS - reference
            : reference > end + WINDOW_MARGIN_MS
              ? reference - end - WINDOW_MARGIN_MS
              : 0;
        if (distance < best) {
          best = distance;
          bestStart = start;
        }
      }
      const minutes = best / MINUTE;
      // Rozkładowy czas następnego przystanku bywa przesunięty o kilkanaście minut
      // względem okna brygady (opóźnienie wozu), więc próg „w oknie” to 30 min.
      // To nadal tylko słaby dowód — mocny (kurs albo numer) go przebija.
      if (minutes <= SCHEDULE_SLACK_MINUTES) {
        timeScore = 40;
        evidence = "schedule";
        windowStart = bestStart;
      } else if (minutes <= NEAR_SCHEDULE_MINUTES) {
        timeScore = 25 - minutes;
        evidence = "schedule";
        windowStart = bestStart;
      }
    }
  }

  // Sprzeczny operator odrzuca kandydata, zanim numer z wozu zdąży go „potwierdzić”.
  // Wóz #10 to MZUK (Solaris hydrogen), a 5/02 w tym dniu jeździ dla ŚKA — bez tego
  // numer „02” wygrywał z prawdziwą brygadą 5/01, która stoi w tym samym oknie.
  if (!operatorCompatible(bus, duty)) return null;

  const exactTrip = evidence === "trip" && timeScore === 100;
  // Bez zgodnego numeru akceptujemy twarde dowody: identyczny kurs albo
  // rozkładowy czas ścisłe w oknie brygady (dystans 0, timeScore 40).
  // Remis i margines 15 punktów rozstrzyga unambiguousDutyAssignments.
  const insideWindow = evidence === "schedule" && timeScore === 40;
  if (!suffixMatch && !exactTrip && !insideWindow) return null;

  // Zgodny operator to potwierdzenie (wóz należy do firmy, która tę brygadę
  // obsługuje), niezgodny — odrzucenie wyżej.
  const operatorBonus =
    duty.operator && duty.operator !== "other" && duty.operator === bus.operatorKey ? 18 : 0;

  return {
    bus,
    duty,
    signalRepeated: suffix !== null && trustedSuffix === null,
    score:
      (timeScore ?? -20) +
      (isStrongPair({ bus, duty, score: 0, evidence, windowStart, suffixMatch })
        ? STRONG_BONUS
        : 0) +
      (suffixMatch ? 45 : 0) +
      (duty.line === line ? 5 : 0) +
      (remembered === duty.code ? 8 : 0) +
      operatorBonus,
    evidence: timeScore === null ? "signal" : evidence,
    windowStart,
    suffixMatch,
  };
}

/**
 * Druga runda dla wozów bez przydziału: przejazdy techniczne i wozy bez kursu.
 * Pamięć wozu (brygada potwierdzona wcześniej jego kursem) albo — tylko dla
 * PRZ/WY/ZJ — jedyna wolna brygada z tym numerem, która ma teraz przerwę.
 */
function leftoverPair(
  bus: LiveBusVehicle,
  roster: DayRoster,
  taken: Map<string, Pair>,
  dateId: string,
  now: number,
  repeated: ReadonlySet<string>,
): Pair | null {
  const line = currentLine(bus);
  const observed = observedBrigadeSuffix(bus.rawBrigade ?? bus.brigade);
  // Numery powtórzone w obrębie linii to liczniki wozów, nie brygady — nie
  // wskazują brygady ani jej nie blokują.
  const suffix = observed !== null && !repeated.has(`${line}|${observed}`) ? observed : null;
  const at = Number.isFinite(bus.timestamp) ? bus.timestamp : now;
  const technical = NON_REVENUE_ROUTES.has(line);

  const remembered = rememberedDuty(bus.vehicleId, dateId, now);
  if (remembered) {
    const duty = roster.duties.find((entry) => entry.code === remembered);
    if (
      duty &&
      !taken.has(duty.code) &&
      operatorCompatible(bus, duty) &&
      (suffix === null || suffix === duty.suffix) &&
      (technical || !line || duty.servedLines.has(line))
    ) {
      return {
        bus,
        duty,
        score: 0,
        evidence: "memory",
        windowStart: null,
        suffixMatch: suffix === duty.suffix,
      };
    }
  }

  if (!technical || !suffix) return null;
  const inGap = roster.duties.filter((duty) => {
    if (!operatorCompatible(bus, duty)) return false;
    if (duty.tripStarts) return false;
    if (duty.suffix !== suffix || taken.has(duty.code) || !duty.allWindows.length) return false;
    const onTrip = duty.allWindows.some(
      ([start, end]) => at >= start - 2 * MINUTE && at <= end + 2 * MINUTE,
    );
    if (onTrip) return false;
    const nearest = Math.min(
      ...duty.allWindows.map(([start, end]) => Math.min(Math.abs(at - start), Math.abs(at - end))),
    );
    return nearest <= GAP_MAX_MINUTES * MINUTE;
  });
  return inGap.length === 1
    ? { bus, duty: inGap[0], score: 0, evidence: "schedule", windowStart: null, suffixMatch: true }
    : null;
}

function confirmedResolution(pair: Pair, roster: DayRoster): DutyResolution {
  const line = currentLine(pair.bus);
  const { duty } = pair;
  const tripClock = typeof pair.bus.tripStartMs === "number" ? clock(pair.bus.tripStartMs) : null;
  const rosterClock = pair.windowStart !== null ? clock(pair.windowStart) : null;
  let reason: string;
  if (pair.evidence === "memory") {
    reason = `${NON_REVENUE_ROUTES.has(line) ? `Przejazd techniczny (${line}). ` : ""}Ten wóz jeździ dziś w brygadzie ${duty.display} — potwierdzone wcześniej jej kursem.`;
  } else if (NON_REVENUE_ROUTES.has(line)) {
    reason = `Przejazd techniczny (${line}) z numerem ${duty.suffix}: jedyna wolna brygada z tym numerem, która ma teraz przerwę między kursami, to ${duty.display}.`;
  } else if (pair.evidence === "trip" && tripClock && rosterClock === tripClock) {
    reason = `Kurs linii ${line} z ${tripClock} należy do brygady ${duty.display}.`;
  } else if (pair.evidence === "trip" && tripClock) {
    reason = `Kurs linii ${line} z ${tripClock} odpowiada kursowi brygady ${duty.display} z ${rosterClock ?? "—"}.`;
  } else if (pair.evidence === "schedule") {
    reason = pair.suffixMatch
      ? `Rozkładowy czas kursu linii ${line} i numer z wozu wskazują brygadę ${duty.display}.`
      : `Rozkładowy czas kursu linii ${line} wskazuje brygadę ${duty.display}.`;
  } else {
    reason = `Numer z wozu wskazuje jedyną brygadę ${duty.display} kursującą na linii ${line}.`;
  }
  if (!pair.suffixMatch && pair.evidence === "trip") {
    reason += " Numer z wozu był inny — rozstrzygnął kurs.";
  }
  // Numer z wozu bywa licznikiem/kanałem (na jednej linii powtarza się u kilku
  // wozów) — mówimy to wprost, żeby nie wyglądało na zgadywanie brygady.
  if (pair.signalRepeated) {
    reason += ` Numer ${observedBrigadeSuffix(pair.bus.rawBrigade ?? pair.bus.brigade)} z wozu powtarza się dziś na linii ${line} (to licznik wozu, nie brygada) — nie brany pod uwagę.`;
  }
  return {
    status: "confirmed",
    code: duty.display,
    dutyLine: duty.line,
    evidence: pair.evidence,
    tripStartMs: pair.windowStart,
    reason: `${reason} Źródło: ${duty.tripStarts ? "GTFS (7/01)" : roster.label}.`,
  };
}

/**
 * Dopasowanie „próbą i błędem” (status `inferred`): rozkład nie rozstrzygnął
 * wozu, ale po linii, operatorze i godzinie została dokładnie jedna wolna
 * brygada. To nadal nie jest potwierdzenie z rozkładu — `evidence: "fallback"`
 * mówi to wprost, a `kursowka` pozostaje pusta, więc historia i statystyki
 * nie dostają brygady wymyślonej ze skojarzenia.
 */
function inferredResolution(
  bus: LiveBusVehicle,
  code: string,
  score: number,
  minutesOffWindow: number,
  suffixMatch: boolean,
  roster: DayRoster,
  soleRemaining = false,
): DutyResolution {
  const line = currentLine(bus);
  const suffix = observedBrigadeSuffix(bus.rawBrigade ?? bus.brigade);
  const reason =
    (soleRemaining
      ? `Brygada ${code} dobrana z rozkładu dnia: to jedyna brygada linii ${line}, która została wolna — wszystkie pozostałe wozy tej linii mają już brygadę, a ta jeździ o tej godzinie.`
      : `Brygada ${code} dobrana z rozkładu dnia: jedyna wolna brygada na linii ${line}, ` +
        `zgodna z przewoźnikiem i jeżdżąca o tej godzinie ` +
        `(${minutesOffWindow === 0 ? "w oknie kursu" : `${minutesOffWindow} min od okna kursu`}; ${Math.round(score)} pkt).`) +
    (suffixMatch ? ` Numer ${suffix} z wozu to potwierdza.` : "") +
    // Ten sam komunikat co przy braku przypisania: powtórzony numer z wozu to
    // licznik, więc nie wskazuje brygady — dopasowanie opiera się na godzinie.
    (suffix && !suffixMatch
      ? ` Numer ${suffix} z wozu powtarza się dziś na linii ${line} (to licznik wozu, nie brygada), więc rozstrzygnęły linia, operator i godzina.`
      : "") +
    ` Źródło: ${roster.label}.`;
  return {
    status: "inferred",
    code,
    dutyLine: code.split("/")[0] ?? null,
    evidence: "fallback",
    tripStartMs: null,
    reason,
  };
}

function unassignedResolution(
  bus: LiveBusVehicle,
  candidates: Pair[],
  taken: Map<string, Pair>,
  repeated: ReadonlySet<string> = new Set(),
): DutyResolution {
  const line = currentLine(bus);
  const raw = (bus.rawBrigade ?? bus.brigade ?? "").trim();
  const suffix = observedBrigadeSuffix(raw);
  const base = { code: null, dutyLine: null, evidence: "none" as const, tripStartMs: null };
  if (!line) return { ...base, status: "invalid", reason: "Wóz nie podaje numeru linii." };
  if (NON_REVENUE_ROUTES.has(line)) {
    return {
      ...base,
      status: "unresolved",
      reason: `Przejazd techniczny (${line}) — brygady z numerem ${suffix ?? "—"} nie da się teraz jednoznacznie wskazać.`,
    };
  }
  if (!KNOWN_OPERATIONAL_LINES.has(line)) {
    return {
      ...base,
      status: "unresolved",
      reason: `„${line}” nie występuje w rozkładzie brygad (linia specjalna) — brygady nie przypisujemy.`,
    };
  }
  const blocker = candidates
    .map((pair) => taken.get(pair.duty.code))
    .find((pair) => pair && pair.bus.vehicleId !== bus.vehicleId);
  if (blocker) {
    return {
      ...base,
      status: "unresolved",
      reason: `Brygada ${blocker.duty.display} jest przypisana do wozu #${blocker.bus.vehicleId}; dla tego pojazdu brak jednoznacznego przydziału.`,
    };
  }
  if (candidates.length > 0) {
    const counter =
      suffix !== null && repeated.has(`${line}|${suffix}`)
        ? ` Numer ${suffix} z wozu powtarza się dziś na linii ${line} (to licznik wozu, nie brygada), więc nie wskazuje brygady.`
        : "";
    const options = [...new Set(candidates.map((pair) => pair.duty.display))].slice(0, 3);
    return {
      ...base,
      status: "unresolved",
      reason: `Dostępne dane nie pozwalają jednoznacznie przypisać brygady do tego wozu${options.length ? ` (kandydaci: ${options.join(", ")})` : ""}.${counter}`,
    };
  }
  if (!suffix) {
    return {
      ...base,
      status: "invalid",
      reason: "Wóz nie jest na kursie z rozkładu i nie podaje numeru brygady.",
    };
  }
  if (suffix !== null && repeated.has(`${line}|${suffix}`)) {
    return {
      ...base,
      status: "unresolved",
      reason: `Numer ${suffix} z wozu powtarza się dziś na linii ${line} (to licznik wozu, nie brygada), a kurs nie pasuje do żadnej brygady.`,
    };
  }
  return {
    ...base,
    status: "unresolved",
    reason: `Na linii ${line} nie ma w tym dniu brygady z numerem ${suffix}, a kurs wozu nie pasuje do żadnej brygady.`,
  };
}

function withDutyResolution(bus: LiveBusVehicle, resolution: DutyResolution): LiveBusVehicle {
  return {
    ...bus,
    rawBrigade: bus.rawBrigade ?? bus.brigade ?? "",
    dutyCode: resolution.code,
    dutyStatus: resolution.status,
    dutyLine: resolution.dutyLine,
    dutySource: resolution.evidence,
    dutyNote: resolution.reason,
    dutyTripStartMs: resolution.tripStartMs,
    // Pełny kod brygady pokazujemy wyłącznie po przypisaniu z rozkładu albo po
    // jednoznacznym dopasowaniu zastępczym (`inferred`). Kursówka zostaje pusta
    // dla `inferred` — historia i statystyki nie dostają brygady z dopasowania.
    kursowka: resolution.status === "confirmed" ? (resolution.code ?? "") : "",
  };
}

/** Odrzuca wzorzec dnia, jeśli kursy GTFS-RT przestały mieć w nim odpowiedniki. */
function checkSnapshotHealth(dateId: string, roster: DayRoster, buses: LiveBusVehicle[]): void {
  if (roster.source !== "snapshot" || suspectSnapshots.has(dateId)) return;
  const sample = buses.filter(
    (bus) => typeof bus.tripStartMs === "number" && KNOWN_OPERATIONAL_LINES.has(currentLine(bus)),
  );
  if (sample.length < SNAPSHOT_MIN_SAMPLE) return;
  const exact = sample.filter((bus) =>
    roster.duties.some((duty) =>
      windowsOnLine(duty, currentLine(bus)).some(
        ([start]) => Math.abs(start - (bus.tripStartMs as number)) <= EXACT_TRIP_MS,
      ),
    ),
  ).length;
  if (exact / sample.length < SNAPSHOT_MIN_EXACT_SHARE) {
    suspectSnapshots.add(dateId);
    ensureDutyRosters([dateId]);
  }
}

/**
 * Przypisuje brygady całej flocie naraz. Synchroniczne — używa wbudowanych
 * wzorców lub wczytanego wcześniej rozkładu; brakujące dni zwraca w
 * `missingDates`, żeby można je było wczytać w tle.
 */
export async function resolveFleetDuties(
  vehicles: LiveBusVehicle[],
  now: number = Date.now(),
): Promise<{ vehicles: LiveBusVehicle[]; missingDates: string[] }> {
  const groups = new Map<string, LiveBusVehicle[]>();
  for (const bus of vehicles) {
    const dateId = serviceDateFor(bus, now);
    const list = groups.get(dateId) ?? [];
    list.push(bus);
    groups.set(dateId, list);
  }

  const resolved = new Map<string, LiveBusVehicle>();
  const missingDates: string[] = [];

  const inferredResolutions = new Map<string, DutyResolution>();

  for (const [dateId, buses] of groups) {
    const roster = await rosterFor(dateId);
    if (!roster) {
      missingDates.push(dateId);
      for (const bus of buses) {
        resolved.set(
          bus.vehicleId,
          withDutyResolution(bus, {
            status: "unresolved",
            code: null,
            dutyLine: null,
            evidence: "none",
            tripStartMs: null,
            reason: "Wczytywanie rozkładu brygad na ten dzień…",
          }),
        );
      }
      continue;
    }
    checkSnapshotHealth(dateId, roster, buses);

    const pairs: Pair[] = [];
    const byBus = new Map<string, Pair[]>();
    const repeated = repeatedSignals(buses);
    // Dwa wozy z tym samym kursem GTFS-RT to sprzeczność: nie wiemy, który nim
    // jedzie. Zostawiamy im tylko dowody, które nie pochodzą z kursu.
    const tripCounts = new Map<string, number>();
    for (const bus of buses) {
      const key = `${bus.tripId ?? ""}|${bus.tripStartMs ?? ""}`;
      if (!bus.tripId) continue;
      tripCounts.set(key, (tripCounts.get(key) ?? 0) + 1);
    }
    for (const bus of buses) {
      const remembered = rememberedDuty(bus.vehicleId, dateId, now);
      const list: Pair[] = [];
      const sharedTrip =
        Boolean(bus.tripId) &&
        (tripCounts.get(`${bus.tripId ?? ""}|${bus.tripStartMs ?? ""}`) ?? 0) > 1;
      for (const duty of roster.duties) {
        const pair = scorePair(bus, duty, remembered, repeated);
        if (!pair) continue;
        if (sharedTrip) continue;
        list.push(pair);
      }
      byBus.set(bus.vehicleId, list);
      pairs.push(...list);
    }
    const busTaken = new Map<string, Pair>();
    const dutyTaken = new Map<string, Pair>();
    const assignments = unambiguousDutyAssignments(
      pairs,
      (pair) => pair.bus.vehicleId,
      (pair) => pair.duty.code,
      (pair) => pair.score,
    );
    for (const pair of assignments) {
      busTaken.set(pair.bus.vehicleId, pair);
      dutyTaken.set(pair.duty.code, pair);
    }
    // Gdy sędzia „po wozie” i „po brygadzie” się nie zgadzają (dwóch wozów
    // pasuje do tej samej brygady), rozstrzyga jakość dowodu: dokładny kurs
    // albo zgodny, unikalny numer z wozu bije samo „mieści się w oknie”.
    const waiting = new Map<string, Pair>();
    for (const pair of pairs) {
      if (busTaken.has(pair.bus.vehicleId) || dutyTaken.has(pair.duty.code)) continue;
      if (!isStrongPair(pair)) continue;
      const current = waiting.get(pair.bus.vehicleId);
      if (!current || pair.score > current.score) waiting.set(pair.bus.vehicleId, pair);
    }
    const claimsByDuty = new Map<string, Pair[]>();
    for (const pair of waiting.values()) {
      claimsByDuty.set(pair.duty.code, [...(claimsByDuty.get(pair.duty.code) ?? []), pair]);
    }
    for (const [code, list] of claimsByDuty) {
      if (list.length !== 1) continue;
      const winner = list[0];
      busTaken.set(winner.bus.vehicleId, winner);
      dutyTaken.set(code, winner);
    }

    const leftovers: Pair[] = [];
    for (const bus of buses) {
      if (busTaken.has(bus.vehicleId) || (byBus.get(bus.vehicleId)?.length ?? 0) > 0) continue;
      const pair = leftoverPair(bus, roster, dutyTaken, dateId, now, repeated);
      if (pair) leftovers.push(pair);
    }
    for (const pair of unambiguousDutyAssignments(
      leftovers,
      (candidate) => candidate.bus.vehicleId,
      (candidate) => candidate.duty.code,
      (candidate) => candidate.score,
    )) {
      busTaken.set(pair.bus.vehicleId, pair);
      dutyTaken.set(pair.duty.code, pair);
    }

    // Ostatnia runda: „próba i błąd” dla wozów, którym rozkład nic nie dał.
    // Twarde warunki (linia, operator, godzina) + jednoznaczność po obu
    // stronach — patrz `brigadeInference.ts`. Bez tego jeden wóz bez kursu
    // zostawał „bez brygady”, choć na linii była dokładnie jedna wolna brygada.
    // Wspólny kurs GTFS-RT u dwóch wozów to sprzeczność — takim wozom nie
    // dobieramy brygady zastępczej, bo jedna z nich na pewno jest cudza.
    const sharedTrip = (bus: LiveBusVehicle) =>
      Boolean(bus.tripId) &&
      (tripCounts.get(`${bus.tripId ?? ""}|${bus.tripStartMs ?? ""}`) ?? 0) > 1;
    const inferenceDuties = roster.duties.map((duty): InferenceDuty => ({
      code: duty.display,
      line: duty.line,
      suffix: duty.suffix,
      operator: duty.operator,
      servedLines: [...duty.servedLines],
      windows: duty.allWindows,
    }));
    const inferred = inferBrigades(
      buses
        .filter(
          (bus) =>
            !busTaken.has(bus.vehicleId) &&
            !(byBus.get(bus.vehicleId)?.length ?? 0) &&
            !sharedTrip(bus),
        )
        .map((bus) => ({
          vehicleId: bus.vehicleId,
          line: currentLine(bus),
          operatorKey: bus.operatorKey,
          atMs: Number.isFinite(bus.timestamp) ? bus.timestamp : now,
          tripStartMs: bus.tripStartMs ?? null,
          scheduledRefMs: scheduledReference(bus),
          rawBrigade: bus.rawBrigade ?? bus.brigade ?? "",
        })),
      inferenceDuties,
      {
        takenCodes: [...dutyTaken.keys()],
        repeatedSuffixes: [...repeated],
      },
    );
    const inferredVehicles = new Set<string>();
    for (const assignment of inferred) {
      const bus = buses.find((candidate) => candidate.vehicleId === assignment.vehicleId);
      if (!bus) continue;
      inferredVehicles.add(bus.vehicleId);
      inferredResolutions.set(
        bus.vehicleId,
        inferredResolution(
          bus,
          assignment.code,
          assignment.score,
          assignment.minutesOffWindow,
          assignment.suffixMatch,
          roster,
        ),
      );
    }

    // Ostatni krok: „zostaje jedna wolna brygada”. Gdy na linii jest dokładnie
    // jeden nierozstrzygnięty wóz i dokładnie jedna wolna brygada, nie ma czego
    // losować — to jest ta brygada. `soleRemainingDuty` sam pilnuje reszty
    // warunków (linia, operator, godzina) i odmawia, gdy na linii czeka
    // jakikolwiek inny wóz albo wolnych brygad jest więcej.
    const linesWithWaiting = new Set<string>();
    for (const bus of buses) {
      if (busTaken.has(bus.vehicleId) || inferredVehicles.has(bus.vehicleId)) continue;
      const line = currentLine(bus);
      if (line) linesWithWaiting.add(line);
    }
    for (const line of linesWithWaiting) {
      const lineBuses = buses.filter((bus) => currentLine(bus) === line);
      const isSettled = (bus: LiveBusVehicle) =>
        busTaken.has(bus.vehicleId) || inferredVehicles.has(bus.vehicleId);
      // Wóz ze wspólnym kursem GTFS-RT nie może dostać brygady „na resztę” —
      // ten kurs na pewno należy też do innego wozu.
      if (lineBuses.some((bus) => !isSettled(bus) && sharedTrip(bus))) continue;
      const assignment = soleRemainingDuty(
        lineBuses.map((bus) => ({
          vehicleId: bus.vehicleId,
          line,
          operatorKey: bus.operatorKey,
          atMs: Number.isFinite(bus.timestamp) ? bus.timestamp : now,
          tripStartMs: bus.tripStartMs ?? null,
          scheduledRefMs: scheduledReference(bus),
          rawBrigade: bus.rawBrigade ?? bus.brigade ?? "",
        })),
        inferenceDuties,
        {
          line,
          takenCodes: [
            ...dutyTaken.keys(),
            ...[...inferredResolutions.values()].map((resolution) => resolution.code ?? ""),
          ],
          settledVehicles: lineBuses.filter(isSettled).map((bus) => bus.vehicleId),
          repeatedSuffixes: [...repeated],
        },
      );
      if (!assignment) continue;
      const bus = lineBuses.find((candidate) => candidate.vehicleId === assignment.vehicleId);
      if (!bus) continue;
      inferredResolutions.set(
        bus.vehicleId,
        inferredResolution(
          bus,
          assignment.code,
          assignment.score,
          assignment.minutesOffWindow,
          assignment.suffixMatch,
          roster,
          true,
        ),
      );
    }

    rememberDuties(
      [...busTaken.values()]
        .filter(
          (pair) =>
            pair.suffixMatch &&
            !repeated.has(`${currentLine(pair.bus)}|${pair.duty.suffix}`) &&
            pair.windowStart !== null &&
            ((pair.evidence === "trip" &&
              typeof pair.bus.tripStartMs === "number" &&
              Math.abs(pair.windowStart - pair.bus.tripStartMs) <= 15_000) ||
              pair.evidence === "schedule"),
        )
        .map((pair) => [pair.bus.vehicleId, { dateId, code: pair.duty.code, at: now }]),
    );

    for (const bus of buses) {
      const pair = busTaken.get(bus.vehicleId);
      const inferredResolutionForBus = inferredResolutions.get(bus.vehicleId);
      resolved.set(
        bus.vehicleId,
        withDutyResolution(
          bus,
          pair
            ? confirmedResolution(pair, roster)
            : (inferredResolutionForBus ??
                unassignedResolution(bus, byBus.get(bus.vehicleId) ?? [], dutyTaken, repeated)),
        ),
      );
    }
  }

  return {
    vehicles: vehicles.map((bus) => resolved.get(bus.vehicleId) ?? bus),
    missingDates,
  };
}

/**
 * Zapasowe przypisanie brygady z kursu: autobus obsługuje ten sam kurs ciągle,
 * więc kursówka dopasowanego kursu wprost wskazuje brygadę — także gdy rozkład
 * brygad jeszcze się wczytuje albo nie rozstrzygał wozu. Kod zajęty przez
 * inny wóz oraz kod wskazany przez więcej niż jeden wóz pomijamy (remis
 * znaczy, że nie wiemy, który wóz jedzie). Nie ustawia `tripId` ani nie
 * promuje szacunku GPS — to nadal rozkład jest źródłem.
 */
export async function assignTripFallbackDuties(
  vehicles: LiveBusVehicle[],
  now: number = Date.now(),
): Promise<LiveBusVehicle[]> {
  const eligible = vehicles.filter(
    (bus) => bus.dutyStatus !== "confirmed" && KNOWN_OPERATIONAL_LINES.has(currentLine(bus)),
  );
  if (!eligible.length) return vehicles;
  // Dynamiczny import jest tu celowy (cykl modułów): `gtfsStore` importuje
  // ten moduł, a `gtfsWorker` nie może pociągnąć `gtfsStore` do chunka Workera.
  let getVehicleTripDuty: (bus: LiveBusVehicle) => Promise<VehicleTripDuty | null>;
  try {
    ({ getVehicleTripDuty } = await import("./gtfsStore"));
  } catch {
    return vehicles;
  }

  const taken = new Set(
    vehicles
      .filter((bus) => bus.dutyStatus === "confirmed" && bus.dutyCode)
      .map((bus) => bus.dutyCode as string),
  );
  const claimCount = new Map<string, number>();
  const candidates: Array<{ bus: LiveBusVehicle; trip: VehicleTripDuty; code: string }> = [];
  await mapLimit(eligible, 4, async (bus) => {
    const trip = await getVehicleTripDuty(bus);
    if (!trip) return;
    const code = fullDutyCode(trip.kursowkaCode);
    if (!code) return;
    candidates.push({ bus, trip, code });
    claimCount.set(code, (claimCount.get(code) ?? 0) + 1);
  });

  const resolved = new Map<string, LiveBusVehicle>();
  const memories: Array<[string, MemoryEntry]> = [];
  for (const { bus, trip, code } of candidates) {
    if (taken.has(code) || (claimCount.get(code) ?? 0) > 1) continue;
    const suffix = observedBrigadeSuffix(bus.rawBrigade ?? bus.brigade);
    const codeSuffix = code.split("/")[1] ?? "";
    const suffixMatch = suffix !== null && suffix === codeSuffix;
    const line = currentLine(bus);
    const reason = trip.estimated
      ? `Kurs dopasowany do rozkładu GTFS wskazuje brygadę ${code}. Źródło: GTFS.`
      : `Kurs linii ${line} z ${clock(trip.tripStartMs)} należy do brygady ${code}. Źródło: GTFS (kursówka).`;
    resolved.set(
      bus.vehicleId,
      withDutyResolution(bus, {
        status: "confirmed",
        code,
        dutyLine: code.split("/")[0] ?? null,
        evidence: trip.estimated ? "schedule" : "trip",
        tripStartMs: trip.tripStartMs,
        reason:
          suffix !== null && !suffixMatch
            ? `${reason} Numer z wozu był inny — rozstrzygnął kurs.`
            : reason,
      }),
    );
    if (suffixMatch) {
      const dateId = serviceDateFor(bus, now);
      memories.push([bus.vehicleId, { dateId, code: blockCodeFromBlock(code) ?? code, at: now }]);
    }
  }
  if (memories.length) rememberDuties(memories);
  if (!resolved.size) return vehicles;
  return vehicles.map((bus) => resolved.get(bus.vehicleId) ?? bus);
}

/** Kursy GTFS i rozkład brygad bywają przesunięte o kilka minut. */
const NEAR_DEPARTURE_MS = 10 * MINUTE;
const tripIndexCache = new Map<string, { signature: string; assignments: Map<string, string> }>();

/**
 * Brygady rozkładowych kursów dnia (np. dla tablicy odjazdów). Kursy każdej
 * linii są parowane z kursami brygad jeden do jednego: najpierw identyczne
 * godziny, potem przesunięte o kilka minut. Gdy dwa kursy brygad pasują tak
 * samo dobrze, kurs zostaje bez brygady — nie zgadujemy.
 */
export async function rosterDutiesForTrips(
  dateId: string,
  trips: Array<{ id: string; line: string; startMs: number }>,
): Promise<Map<string, string>> {
  const roster = await rosterFor(dateId);
  if (!roster) {
    ensureDutyRosters([dateId]);
    return new Map();
  }
  const cacheKey = `${dateId}|${roster.source}|${rosterRevision}`;
  const signature = trips.map((trip) => `${trip.id}:${trip.line}:${trip.startMs}`).join("|");
  const cached = tripIndexCache.get(cacheKey);
  if (cached?.signature === signature) return cached.assignments;

  // Przy rozkładzie bez podziału kursów na linie dopuszczamy tylko identyczne godziny.
  const tolerance = roster.source === "snapshot" ? NEAR_DEPARTURE_MS : EXACT_TRIP_MS;
  const result = new Map<string, string>();
  for (const trip of trips) {
    const exact = roster.duties.find(
      (duty) =>
        duty.tripStarts?.has(trip.id) &&
        Math.abs(duty.tripStarts.get(trip.id)! - trip.startMs) <= 15_000,
    );
    if (exact && exact.servedLines.has(trip.line.trim().toUpperCase())) {
      result.set(trip.id, exact.display);
    }
  }
  const byLine = new Map<string, Array<{ id: string; startMs: number }>>();
  for (const trip of trips) {
    if (result.has(trip.id)) continue;
    const line = trip.line.trim().toUpperCase();
    const list = byLine.get(line) ?? [];
    list.push(trip);
    byLine.set(line, list);
  }

  for (const [line, lineTrips] of byLine) {
    const windowByKey = new Map<string, { duty: DutyEntry; start: number; key: string }>();
    for (const duty of roster.duties) {
      if (duty.tripStarts) continue;
      for (const [start] of windowsOnLine(duty, line)) {
        const key = `${duty.code}@${start}`;
        windowByKey.set(key, { duty, start, key });
      }
    }
    const windows = [...windowByKey.values()];
    if (!windows.length) continue;

    const contenders = new Map<
      string,
      Array<{ tripId: string; window: (typeof windows)[number]; diff: number }>
    >();
    for (const trip of lineTrips) {
      let bestDiff = Number.POSITIVE_INFINITY;
      let best: (typeof windows)[number] | null = null;
      let tied = false;
      for (const window of windows) {
        const diff = Math.abs(window.start - trip.startMs);
        if (diff > tolerance) continue;
        if (diff < bestDiff) {
          bestDiff = diff;
          best = window;
          tied = false;
        } else if (diff === bestDiff) {
          tied = true;
        }
      }
      if (best && !tied) {
        const candidates = contenders.get(best.key) ?? [];
        candidates.push({ tripId: trip.id, window: best, diff: bestDiff });
        contenders.set(best.key, candidates);
      }
    }
    for (const candidates of contenders.values()) {
      candidates.sort((a, b) => a.diff - b.diff);
      // Equal departures competing for one roster run cannot be disambiguated.
      if (candidates.length > 1 && candidates[0].diff === candidates[1].diff) continue;
      const best = candidates[0];
      result.set(best.tripId, best.window.duty.display);
    }
  }

  if (tripIndexCache.size > 8) tripIndexCache.clear();
  tripIndexCache.set(cacheKey, { signature, assignments: result });
  return result;
}

/* -------------------------------------------------------------------------- */
/*  UI helpers                                                                */
/* -------------------------------------------------------------------------- */

const EVIDENCE_LABEL: Record<DutyEvidence | "none", string> = {
  trip: "po kursie z GTFS-RT",
  schedule: "po rozkładzie brygady",
  signal: "po numerze z wozu",
  memory: "po wcześniejszym kursie wozu",
  fallback: "po linii, operatorze i godzinie (dobrana)",
  history: "z przebiegu GPS i rozkładu (dobrana)",
  none: "brak dopasowania",
};

/** Pełny kod pokazujemy tylko po przypisaniu z rozkładu — nigdy „19/01” czy „WY/04”. */
export function dutyLabel(
  bus: Pick<
    LiveBusVehicle,
    "dutyCode" | "dutyStatus" | "rawBrigade" | "brigade" | "dutyNote" | "dutySource"
  >,
): {
  code: string | null;
  short: string;
  tone: "confirmed" | "warning";
  detail: string;
  evidence: string;
} {
  const evidence = EVIDENCE_LABEL[bus.dutySource ?? "none"];
  const confirmed = bus.dutyStatus === "confirmed";
  // `inferred` to brygada dobrana, nie potwierdzona — pokazujemy kod, ale
  // ton ostrzegawczy i podpis mówią wprost, skąd się wziął.
  const code = confirmed || bus.dutyStatus === "inferred" ? fullDutyCode(bus.dutyCode) : null;
  if (code) {
    return {
      code,
      short: code,
      tone: confirmed ? "confirmed" : "warning",
      detail:
        bus.dutyNote ||
        (confirmed
          ? "Brygada przypisana z rozkładu operatora."
          : "Brygada dobrana po linii, operatorze i godzinie."),
      evidence: confirmed ? evidence : `${evidence} — dobrana, nie potwierdzona`,
    };
  }
  return {
    code: null,
    short: "brak brygady",
    tone: "warning",
    detail: bus.dutyNote || "Nie udało się przypisać brygady z rozkładu.",
    evidence,
  };
}

/**
 * Ile wozów (na liniach z rozkładu lub z przypisaną brygadą) ma brygadę.
 * `inferred` liczymy osobno: to brygada dobrana, nie potwierdzona z rozkładu,
 * więc nie może zawyżać liczby „dopasowanych po kursie”.
 */
export function dutyAssignmentStats(vehicles: LiveBusVehicle[]): {
  assigned: number;
  inferred: number;
  eligible: number;
} {
  const eligible = vehicles.filter(
    (bus) =>
      KNOWN_OPERATIONAL_LINES.has(currentLine(bus)) ||
      (bus.dutyStatus === "confirmed" && Boolean(bus.dutyCode)),
  );
  return {
    assigned: eligible.filter((bus) => bus.dutyStatus === "confirmed" && bus.dutyCode).length,
    inferred: eligible.filter((bus) => bus.dutyStatus === "inferred" && bus.dutyCode).length,
    eligible: eligible.length,
  };
}
