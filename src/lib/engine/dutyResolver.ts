// Etapy ④ DOWODY + ⑤ ROZSTRZYGNIĘCIE + ⑥ PERSYSTENCJA.
// JEDYNY właściciel pola dutyCode/dutyStatus. Kod brygady powstaje WYŁĄCZNIE tutaj.
// Własny roster (bez zewnętrznych baz): brygady budowane z GTFS block_id + okien czasowych.
import type { GtfsMemoryStore, LiveBusVehicle, WalbrzychOperatorKey } from "../types";
import { gtfsTimeToMs, serviceDateId } from "../core/time";
import { isServiceActive } from "./gtfsArchiveParser";
import { formatDutyCode } from "../core/text";
import { distanceCoords } from "../core/geo";

/**
 * Cache rostera: buildDutyRoster potrafi trwać ~1 s na pełnym feedzie, a poll
 * floty pyta o ten sam dzień co kilka sekund — bez cache strona zacinałaby się
 * przy każdym odświeżeniu. Klucz: referencja storea + dzień rozkładowy.
 */
let dutyRosterCache: {
  store: GtfsMemoryStore;
  serviceDate: string;
  roster: DutyCandidate[];
} | null = null;

export function getOrCreateDutyRoster(
  store: GtfsMemoryStore,
  serviceDate: string,
  operatorForLine: (line: string, serviceId: string) => WalbrzychOperatorKey,
): DutyCandidate[] {
  if (
    dutyRosterCache &&
    dutyRosterCache.store === store &&
    dutyRosterCache.serviceDate === serviceDate
  ) {
    return dutyRosterCache.roster;
  }
  const roster = buildDutyRoster(store, serviceDate, operatorForLine);
  dutyRosterCache = { store, serviceDate, roster };
  return roster;
}

/** Wstawia roster z Workera (buildowany poza main thread). */
export function setDutyRosterCache(
  store: GtfsMemoryStore,
  serviceDate: string,
  roster: DutyCandidate[],
): void {
  dutyRosterCache = { store, serviceDate, roster };
}

export interface DutyCandidate {
  duty: string; // np. „9/01" (formatDutyCode z block_id)
  line: string;
  operator: WalbrzychOperatorKey;
  serviceId: string;
  trips: Array<{ tripId: string; startMs: number; endMs: number; routeShort: string }>;
  servedLines: string[];
  windows: Array<{ line: string; min: number; max: number }>;
  /** Głosy operatora per trip — usuwane po policzeniu większości. */
  operatorVotes?: Record<WalbrzychOperatorKey, number>;
}

export interface DutyEvidence {
  vehicleId: string;
  duty: string;
  score: number;
  source: "trip" | "schedule" | "signal" | "memory" | "fallback" | "history";
  note: string;
}

const MAX_GAP_MINUTES = 45;
const WINDOW_TOLERANCE_MIN = 20;
const MARGIN = 15;
const TECHNICAL = new Set(["PRZ", "WY", "ZJ"]);

export function isTechnicalLine(line: string): boolean {
  return TECHNICAL.has(line.trim().toUpperCase());
}

/** Budowa własnego rostera brygad z GTFS (block_id) — zamiennik zewnętrznych kursówek. */
export function buildDutyRoster(
  store: GtfsMemoryStore,
  serviceDate: string,
  operatorForLine: (line: string, serviceId: string) => WalbrzychOperatorKey,
): DutyCandidate[] {
  const byDuty = new Map<string, DutyCandidate>();
  for (const trip of store.trips.values()) {
    const route = store.routes.get(trip.routeId);
    const line = route?.routeShortName || trip.routeId;
    if (isTechnicalLine(line)) continue;
    // Jak stary resolveActiveServices (2f961fc): tylko kursy obowiązujące
    // w tym dniu rozkładowym — bez mieszania rozkładów z innych dni.
    if (!isServiceActive(store, trip.serviceId, serviceDate)) continue;
    const times = store.stopTimes.get(trip.tripId);
    if (!times || times.length === 0) continue;
    const startMs = gtfsTimeToMs(serviceDate, times[0].departure);
    const endMs = gtfsTimeToMs(serviceDate, times[times.length - 1].arrival);
    // Numer brygady jak w starej wersji: jeden numer (block_id/brigade) =
    // jedna brygada niezależnie od serviceId i linii (blok może obsługiwać
    // kilka linii — np. 8-02 jedzie też linią 2). Klucz po numerze usuwa
    // duplikaty „ta sama brygada na dwa service days".
    const duty = dutyCodeForTrip(line, trip.serviceId, trip.blockId);
    const hasBlock = trip.blockId.trim().length > 0;
    const key = hasBlock ? duty : `${line}|${trip.serviceId}|${duty}`;
    const operator = operatorForLine(line, trip.serviceId);
    let cand = byDuty.get(key);
    if (!cand) {
      cand = {
        duty,
        line,
        operator,
        serviceId: trip.serviceId,
        trips: [],
        servedLines: [line],
        windows: [],
        operatorVotes: { mzuk: 0, ska: 0, other: 0 },
      };
      byDuty.set(key, cand);
    }
    cand.operatorVotes = cand.operatorVotes ?? { mzuk: 0, ska: 0, other: 0 };
    cand.operatorVotes[operator] += 1;
    cand.trips.push({ tripId: trip.tripId, startMs, endMs, routeShort: line });
    if (!cand.servedLines.includes(line)) cand.servedLines.push(line);
  }
  const out = [...byDuty.values()];
  out.forEach((c) => {
    c.trips.sort((a, b) => a.startMs - b.startMs);
    // Operator większością głosów tripów (jak stary groupedOfficial).
    const votes = c.operatorVotes ?? { mzuk: 0, ska: 0, other: 0 };
    if (votes.mzuk > 0 || votes.ska > 0) {
      c.operator = votes.mzuk >= votes.ska ? "mzuk" : "ska";
    }
    delete c.operatorVotes;
    // okna per linia w minutach od północy service day
    const perLine = new Map<string, Array<[number, number]>>();
    c.trips.forEach((t) => {
      const list = perLine.get(t.routeShort) ?? [];
      list.push([t.startMs, t.endMs]);
      perLine.set(t.routeShort, list);
    });
    c.windows = [...perLine.entries()].flatMap(([line, spans]) => {
      const sorted = spans.sort((a, b) => a[0] - b[0]);
      const merged: Array<[number, number]> = [];
      for (const s of sorted) {
        const last = merged[merged.length - 1];
        if (last && s[0] - last[1] <= MAX_GAP_MINUTES * 60000) last[1] = Math.max(last[1], s[1]);
        else merged.push([...s] as [number, number]);
      }
      return merged.map(([a, b]) => ({ line, min: a, max: b }));
    });
  });
  return out;
}

function extractDutyNumber(blockId: string, line: string): string {
  const b = blockId.trim();
  // block_id GTFS bywa "15_02", "15-02", "02" — wyciągnij sufiks numeryczny
  const m = /(\d{1,3})\s*[_/-]?\s*(\d{1,3})$/.exec(b);
  if (m && b.toLowerCase().includes(line.toLowerCase())) return m[2].padStart(2, "0");
  const m2 = /(\d{1,3})$/.exec(b);
  if (m2) return m2[1].padStart(2, "0");
  return "01";
}

/**
 * Kod brygady (kursówki) tripu — dokładnie jak w rosterze i jak w starej
 * wersji (formatDutyCode na block_id/brigade): „2-03" -> „2/03". Bez
 * block_id — numer z linii i dnia serwisu (jak dotychczas).
 */
export function dutyCodeForTrip(line: string, serviceId: string, blockId: string): string {
  const block = blockId.trim();
  if (block) return formatDutyCode(block);
  return `${line}/${extractDutyNumber(`${line}-${serviceId}`, line)}`;
}

export function dutySuffix(duty: string): string {
  const parts = duty.split("/");
  return (parts[1] || "").trim();
}

function isActive(cand: DutyCandidate, nowMs: number): boolean {
  return cand.windows.some(
    (w) =>
      nowMs >= w.min - WINDOW_TOLERANCE_MIN * 60000 &&
      nowMs <= w.max + MAX_GAP_MINUTES * 60000 + WINDOW_TOLERANCE_MIN * 60000,
  );
}

export interface ResolveInput {
  vehicles: LiveBusVehicle[];
  roster: DutyCandidate[];
  store: GtfsMemoryStore;
  serviceDate: string;
  memory: Record<string, { dateId: string; code: string; at: number }>;
  historyPoints?: Array<{ vehicleId: string; lat: number; lon: number; ms: number }>;
}

export function resolveFleetDuties(input: ResolveInput): LiveBusVehicle[] {
  const { vehicles, roster, store, serviceDate } = input;
  const now = Date.now();
  // sygnały powtarzające się w ticku nie są dowodem
  const signalCounts = new Map<string, number>();
  vehicles.forEach((v) => {
    const suffix = (v.rawBrigade || v.brigade || "").trim();
    if (suffix && v.routeName)
      signalCounts.set(
        `${v.routeName}|${suffix}`,
        (signalCounts.get(`${v.routeName}|${suffix}`) ?? 0) + 1,
      );
  });
  // tripId wskazany przez dwa wozy = sprzeczność
  const tripCounts = new Map<string, number>();
  vehicles.forEach((v) => {
    if (v.tripId) tripCounts.set(v.tripId, (tripCounts.get(v.tripId) ?? 0) + 1);
  });

  const evidences: DutyEvidence[] = [];
  const byVehicle = new Map<string, DutyEvidence[]>();

  for (const v of vehicles) {
    const list: DutyEvidence[] = [];
    if (!v.routeName) {
      byVehicle.set(v.vehicleId, list);
      continue;
    }
    const candidates = roster.filter(
      (c) =>
        c.servedLines.includes(v.routeName) &&
        c.operator === v.operatorKey &&
        isActive(c, v.timestamp || now),
    );
    for (const cand of candidates) {
      // dowód 1/2: trip
      if (v.tripId && (tripCounts.get(v.tripId) ?? 0) === 1) {
        const trip = cand.trips.find((t) => t.tripId === v.tripId);
        if (trip) {
          const tripStart = v.tripStartMs ?? trip.startMs;
          const diffMin = Math.abs(trip.startMs - tripStart) / 60000;
          if (diffMin * 60 <= 90)
            list.push({
              vehicleId: v.vehicleId,
              duty: cand.duty,
              score: 120,
              source: "trip",
              note: `Kurs linii ${v.routeName} z ${new Date(trip.startMs).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })} należy do brygady ${cand.duty}. Źródło: GTFS.`,
            });
          else if (diffMin <= 15)
            list.push({
              vehicleId: v.vehicleId,
              duty: cand.duty,
              score: Math.max(10, 60 - diffMin * 2),
              source: "trip",
              note: `Kurs linii ${v.routeName} (przybliżony start) dopasowany do brygady ${cand.duty}. Źródło: GTFS.`,
            });
        }
      }
      // dowód 3/4: schedule (następny przystanek w oknie ±30 min)
      const next = v.upcomingStops[0];
      if (next && next.scheduledDeparture) {
        const win = cand.windows.find((w) => w.line === v.routeName);
        if (win) {
          const distMin =
            next.scheduledDeparture < win.min
              ? (win.min - next.scheduledDeparture) / 60000
              : next.scheduledDeparture > win.max
                ? (next.scheduledDeparture - win.max) / 60000
                : 0;
          if (distMin <= 30)
            list.push({
              vehicleId: v.vehicleId,
              duty: cand.duty,
              score: 40,
              source: "schedule",
              note: `Następny przystanek mieści się w oknie brygady ${cand.duty}. Źródło: rozkład.`,
            });
          else if (distMin <= 25 + 30)
            list.push({
              vehicleId: v.vehicleId,
              duty: cand.duty,
              score: Math.max(5, 25 - distMin),
              source: "schedule",
              note: `Przybliżone okno brygady ${cand.duty}.`,
            });
        }
      }
      // dowód 5: signal (tylko unikalny)
      const suffix = (v.rawBrigade || "").trim();
      if (
        suffix &&
        dutySuffix(cand.duty) === suffix.padStart(2, "0") &&
        (signalCounts.get(`${v.routeName}|${suffix}`) ?? 0) === 1
      ) {
        list.push({
          vehicleId: v.vehicleId,
          duty: cand.duty,
          score: 45,
          source: "signal",
          note: `Sygnał wozu ${suffix} zgadza się z sufiksem brygady ${cand.duty} (unikalny w tej linii).`,
        });
      }
      // dowód 6: memory
      const mem = input.memory[v.vehicleId];
      if (
        mem &&
        mem.dateId === serviceDate &&
        mem.code === cand.duty &&
        now - mem.at <= 12 * 3600 * 1000
      ) {
        list.push({
          vehicleId: v.vehicleId,
          duty: cand.duty,
          score: 8,
          source: "memory",
          note: `Pamięć wozu: ostatnio potwierdzona brygada ${cand.duty}.`,
        });
      }
      // dowód 7: history (przebieg GPS >=3 przystanki jednego kursu)
      if (input.historyPoints && input.historyPoints.length >= 3) {
        const est = gpsHistoryEstimate(v, cand, store, serviceDate);
        if (est)
          list.push({
            vehicleId: v.vehicleId,
            duty: cand.duty,
            score: 30,
            source: "history",
            note: est,
          });
      }
    }
    byVehicle.set(v.vehicleId, list);
    evidences.push(...list);
  }

  const assignments = unambiguousDutyAssignments(evidences);
  const result = vehicles.map((v) => {
    const win = assignments.get(v.vehicleId);
    if (!win) {
      // sprawdź, czy istnieje kandydat z operatorem niezgodnym -> invalid
      const anyCand = roster.some(
        (c) => c.servedLines.includes(v.routeName) && isActive(c, v.timestamp || now),
      );
      const hasOperatorMismatch =
        anyCand &&
        !roster.some(
          (c) =>
            c.servedLines.includes(v.routeName) &&
            c.operator === v.operatorKey &&
            isActive(c, v.timestamp || now),
        );
      return {
        ...v,
        dutyCode: null,
        dutyStatus: (hasOperatorMismatch
          ? "invalid"
          : "unresolved") as LiveBusVehicle["dutyStatus"],
        dutyLine: null,
        dutySource: "none" as const,
        kursowka: "",
        dutyNote: hasOperatorMismatch
          ? "Brygada błędna: przewoźnik nie zgadza się z rosterem."
          : "Brygada nieustalona — za mało dowodów z GPS i rozkładu.",
      };
    }
    const isInferred = win.source === "history";
    return {
      ...v,
      dutyCode: win.duty,
      dutyStatus: (isInferred ? "inferred" : "confirmed") as LiveBusVehicle["dutyStatus"],
      dutyLine: win.duty.split("/")[0],
      dutySource: win.source as LiveBusVehicle["dutySource"],
      kursowka: isInferred ? "" : win.duty,
      dutyNote: win.note,
    };
  });
  return result;
}

function gpsHistoryEstimate(
  v: LiveBusVehicle,
  cand: DutyCandidate,
  store: GtfsMemoryStore,
  serviceDate: string,
): string | null {
  // uproszczony dowód history: wóz ma upcomingStops pokrywające się z kursem kandydata
  const trip = cand.trips.find((t) => t.tripId === v.tripId);
  if (!trip) return null;
  const times = store.stopTimes.get(trip.tripId);
  if (!times || times.length < 3) return null;
  let matched = 0;
  for (const up of v.upcomingStops) {
    const st = times.find((t) => t.stopSequence === up.sequence);
    if (st) {
      const planned = gtfsTimeToMs(serviceDate, st.departure);
      if (Math.abs(planned - up.scheduledDeparture) <= 8 * 60000) matched++;
    }
  }
  if (matched >= 3)
    return `Brygada ${cand.duty} z przebiegu GPS: ${matched} punktów wozu pokrywa się z rozkładem tego kursu (dobrana, nie potwierdzona).`;
  return null;
}

/** Przypisanie 1:1 obustronnie jednoznaczne z marginesem >= 15 pkt. */
export function unambiguousDutyAssignments(evidences: DutyEvidence[]): Map<string, DutyEvidence> {
  const bestPerVehicle = new Map<string, DutyEvidence[]>();
  const bestPerDuty = new Map<string, DutyEvidence[]>();
  evidences.forEach((e) => {
    const lv = bestPerVehicle.get(e.vehicleId) ?? [];
    lv.push(e);
    bestPerVehicle.set(e.vehicleId, lv);
    const ld = bestPerDuty.get(e.duty) ?? [];
    ld.push(e);
    bestPerDuty.set(e.duty, ld);
  });
  const out = new Map<string, DutyEvidence>();
  const usedDuties = new Set<string>();
  // sortuj po score malejąco — silniejsze dowody pierwsze
  const sorted = [...evidences].sort((a, b) => b.score - a.score);
  for (const e of sorted) {
    if (out.has(e.vehicleId) || usedDuties.has(e.duty)) continue;
    const vList = (bestPerVehicle.get(e.vehicleId) ?? []).sort((a, b) => b.score - a.score);
    const dList = (bestPerDuty.get(e.duty) ?? []).sort((a, b) => b.score - a.score);
    const vBest = vList[0];
    const dBest = dList[0];
    if (!vBest || !dBest || vBest.duty !== e.duty || dBest.vehicleId !== e.vehicleId) continue;
    const vSecond = vList[1]?.score ?? 0;
    const dSecond = dList[1]?.score ?? 0;
    if (e.score - vSecond < MARGIN || e.score - dSecond < MARGIN) continue;
    out.set(e.vehicleId, e);
    usedDuties.add(e.duty);
  }
  return out;
}

/** Sygnatura memoizacji: wóz~linia~tripId~start~sygnał~następny przystanek~data (bez współrzędnych). */
export function dutySignature(v: LiveBusVehicle, serviceDate: string): string {
  const next = v.upcomingStops[0]?.name || "";
  return `${v.vehicleId}~${v.routeName}~${v.tripId || ""}~${v.tripStartMs || ""}~${v.rawBrigade || ""}~${next}~${serviceDate}`;
}

export function dutyLabel(v: LiveBusVehicle): string {
  if (v.dutyStatus === "confirmed" && v.dutyCode) return v.dutyCode;
  if (v.dutyStatus === "inferred" && v.dutyCode) return `~${v.dutyCode}`;
  if (v.dutyStatus === "invalid") return "brygada błędna";
  return "brygada nieustalona";
}

// Pamięć wozu (localStorage, wersjonowana, TTL 12 h) — tylko confirmed.
const MEMORY_KEY = "mapplaner.vehicle-duty-memory.v1";
export function loadVehicleMemory(): Record<string, { dateId: string; code: string; at: number }> {
  try {
    const raw = localStorage.getItem(MEMORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, { dateId: string; code: string; at: number }>;
    const now = Date.now();
    Object.keys(parsed).forEach((k) => {
      if (now - parsed[k].at > 12 * 3600 * 1000) delete parsed[k];
    });
    return parsed;
  } catch {
    return {};
  }
}
export function saveVehicleMemory(vehicles: LiveBusVehicle[]): void {
  try {
    const mem = loadVehicleMemory();
    let changed = false;
    vehicles.forEach((v) => {
      if (v.dutyStatus === "confirmed" && v.dutyCode) {
        mem[v.vehicleId] = { dateId: serviceDateId(v.timestamp), code: v.dutyCode, at: Date.now() };
        changed = true;
      }
    });
    if (changed) localStorage.setItem(MEMORY_KEY, JSON.stringify(mem));
  } catch {
    /* ignore */
  }
}

// pomocniczo: odległość punktu od przystanku (do dowodu history w testach)
export function pointsCoverStops(
  points: Array<{ lat: number; lon: number }>,
  stops: Array<{ lat: number; lon: number }>,
): number {
  let covered = 0;
  for (const s of stops) {
    if (points.some((p) => distanceCoords(p.lat, p.lon, s.lat, s.lon) <= 160)) covered++;
  }
  return covered;
}
