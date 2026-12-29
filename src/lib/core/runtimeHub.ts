"use client";

import { useEffect, useState } from "react";
import type { LiveBusVehicle, LiveTrafficSummary } from "@/lib/types";

export interface LiveFleetSnapshot {
  vehicles: LiveBusVehicle[];
  traffic: LiveTrafficSummary;
  source: string;
}

/* -------------------------------------------------------------------------- */
/*  1. Bounded LRU + TTL Cache                                                */
/* -------------------------------------------------------------------------- */

export class LruTtlCache<K, V> {
  private readonly map = new Map<K, { at: number; value: V }>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number,
  ) {}

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.at > this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  hasFresh(key: K): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    if (Date.now() - entry.at > this.ttlMs) {
      this.map.delete(key);
      return false;
    }
    return true;
  }

  set(key: K, value: V, customAt = Date.now()): V {
    this.map.delete(key);
    this.map.set(key, { at: customAt, value });
    if (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    return value;
  }

  delete(key: K): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }
}

/* -------------------------------------------------------------------------- */
/*  2. Shared In-Flight Task Deduplicator                                     */
/* -------------------------------------------------------------------------- */

const inFlightTasks = new Map<string, Promise<unknown>>();

/**
 * Deduplicates concurrent async operations across modules.
 * While `key` is in flight, every caller shares the exact same Promise.
 */
export function runDeduped<T>(key: string, task: () => Promise<T>): Promise<T> {
  const existing = inFlightTasks.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = task().finally(() => {
    if (inFlightTasks.get(key) === promise) {
      inFlightTasks.delete(key);
    }
  });
  inFlightTasks.set(key, promise);
  return promise;
}

/* -------------------------------------------------------------------------- */
/*  3. Typed Cross-Module Event Bus                                           */
/* -------------------------------------------------------------------------- */

export interface RuntimeEventMap {
  "gtfs:updated": { version: string };
  "observations:updated": void;
  "operators:updated": { vehicleId: string };
  "fleet:updated": { snapshot: LiveFleetSnapshot; signature: string };
  "fleet:loading": boolean;
  "routes:overrides-updated": { revision: number };
  "brigades:operator-overrides-updated": { brigade: string };
}

type EventListener<K extends keyof RuntimeEventMap> = (payload: RuntimeEventMap[K]) => void;

const listeners = new Map<keyof RuntimeEventMap, Set<EventListener<keyof RuntimeEventMap>>>();

export function onRuntimeEvent<K extends keyof RuntimeEventMap>(
  event: K,
  listener: EventListener<K>,
): () => void {
  let set = listeners.get(event);
  if (!set) {
    set = new Set();
    listeners.set(event, set);
  }
  set.add(listener as EventListener<keyof RuntimeEventMap>);
  return () => {
    set?.delete(listener as EventListener<keyof RuntimeEventMap>);
  };
}

export function emitRuntimeEvent<K extends keyof RuntimeEventMap>(
  event: K,
  payload: RuntimeEventMap[K],
): void {
  const set = listeners.get(event);
  if (!set?.size) return;
  for (const fn of set) {
    try {
      (fn as EventListener<K>)(payload);
    } catch {
      /* Subscriber errors never break other connected modules. */
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  4. Multiplexed Visibility-Aware Clock                                     */
/* -------------------------------------------------------------------------- */

interface ClockBucket {
  subs: Set<(now: number) => void>;
  timer: ReturnType<typeof setInterval> | null;
}

const clockBuckets = new Map<number, ClockBucket>();
let clockVisibilityAttached = false;

function syncClockTimers(): void {
  if (typeof document === "undefined") return;
  const hidden = document.hidden;
  const now = Date.now();
  for (const [intervalMs, bucket] of clockBuckets) {
    if (hidden || bucket.subs.size === 0) {
      if (bucket.timer !== null) {
        clearInterval(bucket.timer);
        bucket.timer = null;
      }
      continue;
    }
    if (bucket.timer === null) {
      bucket.timer = setInterval(() => {
        if (document.hidden) return;
        const tick = Date.now();
        for (const cb of bucket.subs) cb(tick);
      }, intervalMs);
    }
    for (const cb of bucket.subs) cb(now);
  }
}

function ensureClockVisibilityListener(): void {
  if (clockVisibilityAttached || typeof document === "undefined") return;
  clockVisibilityAttached = true;
  document.addEventListener("visibilitychange", syncClockTimers);
}

export function subscribeSharedClock(
  intervalMs: number,
  callback: (now: number) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  ensureClockVisibilityListener();
  let bucket = clockBuckets.get(intervalMs);
  if (!bucket) {
    bucket = { subs: new Set(), timer: null };
    clockBuckets.set(intervalMs, bucket);
  }
  bucket.subs.add(callback);
  if (!document.hidden && bucket.timer === null) {
    bucket.timer = setInterval(() => {
      if (document.hidden) return;
      const tick = Date.now();
      for (const cb of bucket!.subs) cb(tick);
    }, intervalMs);
  }
  return () => {
    const current = clockBuckets.get(intervalMs);
    if (!current) return;
    current.subs.delete(callback);
    if (current.subs.size === 0 && current.timer !== null) {
      clearInterval(current.timer);
      current.timer = null;
    }
  };
}

/** React hook connected to the shared visibility-aware clock multiplexer. */
export function useSharedClock(intervalMs: number, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    return subscribeSharedClock(intervalMs, setNow);
  }, [intervalMs, enabled]);
  return now;
}

/* -------------------------------------------------------------------------- */
/*  5. Adaptive Single-Timer Live Fleet Coordinator                           */
/* -------------------------------------------------------------------------- */

export interface FleetDemand {
  /** True when live buses, trip planner, stop timetable, or kursówki are open. */
  active: boolean;
  /**
   * True when a single bus card is open. **Nie zmienia już rytmu pobierania** —
   * od 2026-12 pozycje z zewnętrznych API schodzą raz na 10 s w każdym trybie
   * (`FLEET_POLL_INTERVAL_MS`). Flaga zostaje, bo UI oznacza nią „śledzenie”
   * jednego wozu (i może po niej wymusić odświeżenie), ale nie przyspiesza
   * harmonogramu.
   */
  fast?: boolean;
}

type FleetFetcher = (force?: boolean) => Promise<LiveFleetSnapshot>;

let fleetFetcher: FleetFetcher | null = null;
let latestFleet: { at: number; snapshot: LiveFleetSnapshot; signature: string } | null = null;
let fleetLoading = false;
let fleetTimer: ReturnType<typeof setTimeout> | null = null;
/** Liczba nieudanych pobrań floty z rzędu — steruje backoffem antywykładniczym. */
let fleetFailureCount = 0;
let fleetVisibilityAttached = false;
const fleetDemands = new Map<string, FleetDemand>();

/**
 * Sygnatura floty bez budowania wielkiego stringa.
 *
 * Wcześniej każdy poll składał `join("|")` z ~50 pól na autobus — przy 120
 * wozach i 2,5 s odpytywaniu to kilkadziesiąt kB alokacji na sekundę. Teraz
 * liczymy 32-bitowy FNV-1a po tych samych polach; porównanie dwóch liczb
 * wystarcza do wykrycia każdej realnej zmiany pozycji/kursu.
 */
export function computeFleetSignature(snapshot: LiveFleetSnapshot): string {
  let hash = 0x811c9dc5;
  const mix = (value: number) => {
    hash ^= value & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= (value >>> 8) & 0xffff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  const mixText = (text: string | number | null | undefined) => {
    if (text === null || text === undefined) {
      mix(0);
      return;
    }
    const value = String(text);
    mix(value.length);
    for (let i = 0; i < value.length; i += 1) {
      mix(value.charCodeAt(i));
    }
  };

  for (const v of snapshot.vehicles) {
    mixText(v.vehicleId);
    // Pozycja z dokładnością ~1 m — taka sama jak wcześniej (toFixed(5)).
    mix(Math.round(v.lat * 100_000));
    mix(Math.round(v.lon * 100_000));
    mix(v.delaySeconds ?? 0);
    mix(v.delayKnown === false ? 0 : 1);
    mixText(v.delaySource);
    mixText(JSON.stringify(v.legacyPositionDelay ?? null));
    mixText(JSON.stringify(v.modelForecast ?? null));
    mixText(JSON.stringify(v.liveGpsProximity ?? null));
    mixText(JSON.stringify(v.modelDeparture ?? null));
    mixText(v.rtUpdateMs);
    mixText(JSON.stringify(v.rtStopUpdates ?? []));
    mixText(v.gpsDutyEstimate?.code);
    mixText(v.gpsDutyEstimate?.tripId);
    mixText(v.gpsDutyEstimate?.dayStartMs);
    mixText(v.gpsDutyEstimate?.matchedStops);
    mixText(JSON.stringify(v.gpsDutyEstimate?.proximity ?? null));
    mixText(v.dutyCode);
    mixText(v.operatorKey);
    mix(v.speedKmh === null || v.speedKmh === undefined ? 0 : Math.round(v.speedKmh));
    mixText(v.routeName);
    mixText(v.tripId);
    // Postęp kursu (kolejny przystanek + godzina) musi zmieniać sygnaturę:
    // bez tego panel autobusu i pasek „za nami / przed nami” nie odświeżały
    // się, gdy wóz przejeżdżał przystanek bez zmiany pozycji z dokładnością 1 m.
    const next = v.upcomingStops[0];
    mix(next?.sequence ?? -1);
    mix(next?.scheduledDeparture ?? -1);
    mix(v.upcomingStops.length);
    mix(snapshot.vehicles.length);
  }

  return `${snapshot.vehicles.length}:${snapshot.traffic.recommendedPeakPercent}:${hash.toString(36)}`;
}

/**
 * Sygnatura pojedynczego pojazdu i szybkie „czy lista się zmieniła”.
 *
 * `useLiveFleetState` odświeża stan przy każdym evencie floty. Porównanie
 * pełnej sygnatury przez `join("|")` alokowało nowy, kilkudziesięciokilobajtowy
 * string co 2,5 s. Tutaj liczby wystarczają: to tylko detekcja zmiany.
 */
export function isSameFleetVehicles(prev: LiveBusVehicle[], next: LiveBusVehicle[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < next.length; i += 1) {
    if (fleetVehicleToken(prev[i]) !== fleetVehicleToken(next[i])) return false;
  }
  return true;
}

function fleetVehicleToken(vehicle: LiveBusVehicle): string {
  return `${vehicle.vehicleId}|${vehicle.lat.toFixed(5)}|${vehicle.lon.toFixed(5)}|${
    vehicle.delaySeconds
  }|${vehicle.delayKnown === false ? 0 : 1}|${vehicle.delaySource ?? ""}|${JSON.stringify(vehicle.legacyPositionDelay ?? null)}|${JSON.stringify(vehicle.modelForecast ?? null)}|${JSON.stringify(vehicle.liveGpsProximity ?? null)}|${JSON.stringify(vehicle.modelDeparture ?? null)}|${vehicle.rtUpdateMs ?? ""}|${JSON.stringify(vehicle.rtStopUpdates ?? [])}|${vehicle.gpsDutyEstimate?.code ?? ""}|${vehicle.gpsDutyEstimate?.tripId ?? ""}|${vehicle.gpsDutyEstimate?.dayStartMs ?? ""}|${vehicle.gpsDutyEstimate?.matchedStops ?? ""}|${JSON.stringify(vehicle.gpsDutyEstimate?.proximity ?? null)}|${vehicle.speedKmh?.toFixed(1) ?? ""}|${vehicle.routeName}|${vehicle.kursowka ?? ""}|${
    vehicle.bearing?.toFixed(0) ?? ""
  }|${vehicle.tripId ?? ""}|${vehicle.upcomingStops[0]?.sequence ?? ""}|${
    vehicle.upcomingStops[0]?.scheduledDeparture ?? ""
  }`;
}

export function registerFleetFetcher(fetcher: FleetFetcher): void {
  fleetFetcher = fetcher;
}

export function recordFleetSnapshot(snapshot: LiveFleetSnapshot): LiveFleetSnapshot {
  const signature = computeFleetSignature(snapshot);
  const changed = !latestFleet || latestFleet.signature !== signature;
  latestFleet = { at: Date.now(), snapshot, signature };
  if (changed) {
    emitRuntimeEvent("fleet:updated", { snapshot, signature });
  }
  return snapshot;
}

export function getLatestFleetSnapshot(
  maxAgeMs = FLEET_POLL_INTERVAL_MS + 2_000,
): LiveFleetSnapshot | null {
  if (!latestFleet) return null;
  if (Date.now() - latestFleet.at > maxAgeMs) return null;
  return latestFleet.snapshot;
}

/**
 * Rytm odpytywania zewnętrznych źródeł pozycji: **10 s, w każdym trybie**.
 *
 * Wcześniej harmonogram zmieniał się z kontekstem (2,5 s przy otwartej karcie
 * jednego wozu, 4 s przy widocznych warstwach „na żywo”, 20 s w tle). Efekt:
 * zewnętrzne API dostawało serię zapytań o nieregularnym rytmie, zależną od
 * tego, co ktoś miał otwarte — trudno to było wytłumaczyć po stronie źródła
 * danych i trudno przewidzieć (timer przeskakiwał między trybami w trakcie
 * sesji). Teraz rytm jest jeden: pozycje pobieramy raz na 10 s, a płynność
 * między odczytami zapewnia interpolacja po stronie mapy.
 *
 * Czego to nie zmienia: przy awarii nadal działa backoff
 * (`computeFleetPollDelay`, do 60 s), a przy ukrytej karcie polling stoi.
 */
export const FLEET_POLL_INTERVAL_MS = 10_000;

/**
 * Rytm obowiązuje wszystkich konsumentów UI — `fast`/`active` nie mają już
 * wpływu na interwał; `null` oznacza brak harmonogramu (ukryta karta albo
 * zero konsumentów), a nie „wolniejszy tryb”.
 */
export function desiredPollIntervalMs(): number | null {
  if (typeof document !== "undefined" && document.hidden) return null;
  if (fleetDemands.size === 0) return null;
  return FLEET_POLL_INTERVAL_MS;
}

function clearFleetTimer(): void {
  if (fleetTimer !== null) {
    clearTimeout(fleetTimer);
    fleetTimer = null;
  }
}

/**
 * Odstęp do kolejnego pobrania floty. Po serii nieudanych pobrań nie
 * bombardujemy serwera co 2,5 s — opóźnienie rośnie wykładniczo (×2, ×4, …)
 * i nigdy nie przekracza 60 s. Pierwsze udane pobranie natychmiast wraca do
 * normalnego rytmu.
 */
export function computeFleetPollDelay(baseMs: number, failures: number): number {
  if (failures <= 0) return baseMs;
  const backoff = Math.min(2 ** (Math.min(failures, 6) - 1), 32);
  return Math.min(baseMs * backoff, 60_000);
}

function scheduleNextFleetPoll(): void {
  clearFleetTimer();
  const delay = desiredPollIntervalMs();
  if (delay === null || !fleetFetcher) return;
  fleetTimer = setTimeout(
    () => {
      void triggerFleetRefresh(false);
    },
    computeFleetPollDelay(delay, fleetFailureCount),
  );
}

export async function triggerFleetRefresh(force = false): Promise<LiveFleetSnapshot | null> {
  if (!fleetFetcher) return latestFleet?.snapshot ?? null;
  if (!fleetLoading) {
    fleetLoading = true;
    emitRuntimeEvent("fleet:loading", true);
  }
  try {
    const data = await fleetFetcher(force);
    fleetFailureCount = 0;
    return recordFleetSnapshot(data);
  } catch {
    fleetFailureCount = Math.min(fleetFailureCount + 1, 6);
    return latestFleet?.snapshot ?? null;
  } finally {
    if (fleetLoading) {
      fleetLoading = false;
      emitRuntimeEvent("fleet:loading", false);
    }
    scheduleNextFleetPoll();
  }
}

function ensureFleetVisibilityListener(): void {
  if (fleetVisibilityAttached || typeof document === "undefined") return;
  fleetVisibilityAttached = true;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearFleetTimer();
    } else if (fleetDemands.size > 0) {
      // Bez `force`: TTL w źródle (10 s) pilnuje, żeby powrót do karty nie
      // wywołał drugiego pobrania w tym samym oknie.
      void triggerFleetRefresh(false);
    }
  });
}

/**
 * Registers or updates a UI consumer's live-bus demand and returns an unsubscribe cleanup.
 */
export function setFleetDemand(consumerId: string, demand: FleetDemand): () => void {
  ensureFleetVisibilityListener();
  const previous = fleetDemands.get(consumerId);
  fleetDemands.set(consumerId, demand);

  // Rytm jest wspólny (10 s), więc nie ma już „skracania interwału”: nowa
  // warstwa może co najwyżej poprosić o jedno pobranie od razu — i to tylko
  // wtedy, gdy w ogóle nie mamy snapshotu albo gdy warstwa właśnie się
  // pojawiła, a timer nie jest uzbrojony. Powtórzenia w tym samym oknie
  // i tak odbije TTL w źródle (`LIVE_CACHE_TTL_MS`).
  const becameActive = demand.active && !previous?.active;
  if (!latestFleet || (becameActive && fleetTimer === null)) {
    void triggerFleetRefresh(false);
  } else if (fleetTimer === null) {
    scheduleNextFleetPoll();
  }

  return () => {
    fleetDemands.delete(consumerId);
    if (fleetDemands.size === 0) clearFleetTimer();
    else scheduleNextFleetPoll();
  };
}
