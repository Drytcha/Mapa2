// runtimeHub: event bus, LRU+TTL, dedupe, fleet demand, shared clock.
type Handler<T = unknown> = (payload: T) => void;

class EventBus {
  private map = new Map<string, Set<Handler>>();
  on<T>(event: string, fn: Handler<T>): () => void {
    if (!this.map.has(event)) this.map.set(event, new Set());
    this.map.get(event)!.add(fn as Handler);
    return () => this.map.get(event)?.delete(fn as Handler);
  }
  emit<T>(event: string, payload: T): void {
    this.map.get(event)?.forEach((fn) => (fn as Handler<T>)(payload));
  }
}
export const bus = new EventBus();

export class LruTtlCache<K, V> {
  private map = new Map<K, { value: V; expiresAt: number }>();
  constructor(private maxSize = 500) {}
  get(key: K): V | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (Date.now() > e.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, e);
    return e.value;
  }
  set(key: K, value: V, ttlMs: number): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
    while (this.map.size > this.maxSize) {
      const first = this.map.keys().next().value;
      if (first === undefined) break;
      this.map.delete(first);
    }
  }
  clear(): void {
    this.map.clear();
  }
}

const inFlight = new Map<string, Promise<unknown>>();
export function runDeduped<T>(key: string, task: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const p = task().finally(() => inFlight.delete(key));
  inFlight.set(key, p as Promise<unknown>);
  return p;
}

export type FleetDemand = "slow" | "fast" | "hidden";
let demand: FleetDemand = "slow";
const demandListeners = new Set<(d: FleetDemand) => void>();
export function setFleetDemand(d: FleetDemand): void {
  demand = d;
  demandListeners.forEach((fn) => fn(d));
}
export function getFleetDemand(): FleetDemand {
  return demand;
}
export function onFleetDemand(fn: (d: FleetDemand) => void): () => void {
  demandListeners.add(fn);
  return () => demandListeners.delete(fn);
}
export function fleetIntervalMs(): number | null {
  if (demand === "hidden") return null;
  return demand === "fast" ? 2500 : 4000;
}

// Jeden interwał 1 s dla wszystkich zegarów UI.
const clockListeners = new Set<(now: number) => void>();
let clockTimer: ReturnType<typeof setInterval> | null = null;
export function subscribeSharedClock(fn: (now: number) => void): () => void {
  clockListeners.add(fn);
  if (!clockTimer) {
    clockTimer = setInterval(() => {
      const now = Date.now();
      clockListeners.forEach((f) => f(now));
    }, 1000);
  }
  return () => {
    clockListeners.delete(fn);
    if (clockListeners.size === 0 && clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}
export function nowMs(): number {
  return Date.now();
}
