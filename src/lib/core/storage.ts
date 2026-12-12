// IndexedDB: baza mapplaner-walbrzych-v1, store kv + live_observations + traffic_signals.
// Fallback do pamięci — brak IDB nie może wywalić aplikacji.
const DB_NAME = "mapplaner-walbrzych-v1";
const HISTORY_DB = "mapplaner_history_v1";
const memKv = new Map<string, unknown>();
const memObs = new Map<string, unknown>();

function openDb(
  name: string,
  version: number,
  setup: (db: IDBDatabase) => void,
): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = () => setup(req.result);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
export function warmUpStorage(): void {
  void getDb();
}
function getDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = openDb(DB_NAME, 1, (db) => {
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("live_observations"))
        db.createObjectStore("live_observations", { keyPath: "tripId" });
      if (!db.objectStoreNames.contains("traffic_signals"))
        db.createObjectStore("traffic_signals", { keyPath: "bboxKey" });
    });
  }
  return dbPromise;
}
let histPromise: Promise<IDBDatabase | null> | null = null;
function getHistDb(): Promise<IDBDatabase | null> {
  if (!histPromise) {
    histPromise = openDb(HISTORY_DB, 1, (db) => {
      if (!db.objectStoreNames.contains("trip_observations"))
        db.createObjectStore("trip_observations", { keyPath: "id" });
    });
  }
  return histPromise;
}

function tx<T>(
  db: IDBDatabase,
  store: string,
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const t = db.transaction(store, mode);
      const req = run(t.objectStore(store));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbGetKv<T>(key: string): Promise<T | null> {
  const db = await getDb();
  if (!db) return (memKv.get(key) as T) ?? null;
  const v = await tx<unknown>(db, "kv", "readonly", (s) => s.get(key));
  return (v as T) ?? null;
}
export async function idbSetKv(key: string, value: unknown): Promise<void> {
  memKv.set(key, value);
  const db = await getDb();
  if (!db) return;
  await tx(db, "kv", "readwrite", (s) => s.put(value, key));
}
export async function idbDeleteKv(key: string): Promise<void> {
  memKv.delete(key);
  const db = await getDb();
  if (!db) return;
  await tx(db, "kv", "readwrite", (s) => s.delete(key));
}
export async function loadLiveObservations(): Promise<unknown[]> {
  const db = await getDb();
  if (!db) return [...memObs.values()];
  const v = await tx<unknown[]>(db, "live_observations", "readonly", (s) => s.getAll());
  return v ?? [];
}
export async function upsertLiveObservations(items: Array<{ tripId: string }>): Promise<void> {
  items.forEach((i) => memObs.set(i.tripId, i));
  const db = await getDb();
  if (!db) return;
  for (const item of items) await tx(db, "live_observations", "readwrite", (s) => s.put(item));
}
export async function getCachedTrafficSignals(bboxKey: string): Promise<unknown | null> {
  const db = await getDb();
  if (!db) return null;
  return tx(db, "traffic_signals", "readonly", (s) => s.get(bboxKey));
}
export async function setCachedTrafficSignals(bboxKey: string, value: unknown): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await tx(db, "traffic_signals", "readwrite", (s) => s.put(value, bboxKey));
}
// Historia kursów (klucz 4.3)
export async function loadHistoryRecords(): Promise<Array<Record<string, unknown>>> {
  const db = await getHistDb();
  if (!db) return [];
  const v = await tx<Array<Record<string, unknown>>>(db, "trip_observations", "readonly", (s) =>
    s.getAll(),
  );
  return v ?? [];
}
export async function upsertHistoryRecords(items: Array<Record<string, unknown>>): Promise<void> {
  const db = await getHistDb();
  if (!db) return;
  for (const item of items) await tx(db, "trip_observations", "readwrite", (s) => s.put(item));
}
export function clearAllLocalData(): void {
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* ignore */
  }
  memKv.clear();
  memObs.clear();
}
