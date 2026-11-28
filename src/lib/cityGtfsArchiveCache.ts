import type { CityProfile } from "./cityGtfs";
import { idbDeletePersistentKv, idbGetPersistentKv, idbSetPersistentKv } from "./engine/storage";

const CACHE_KEY_PREFIX = "city-gtfs-archive-v1:";
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

interface CachedArchiveRecord {
  source: string;
  cachedAt: number;
  bytes: ArrayBuffer;
}

export interface CityArchiveResult {
  bytes: Uint8Array;
  cachedAt: number;
  stale: boolean;
  fromCache: boolean;
}

export interface CityArchivePreloadProgress {
  complete: number;
  available: number;
  total: number;
  downloadingCityId: string | null;
  failedCityIds: string[];
}

const pendingDownloads = new Map<string, Promise<CityArchiveResult>>();

function archiveSource(city: CityProfile): string {
  return city.bundledFile ? `bundled:${city.bundledFile}` : city.feedUrl ?? "";
}

function cacheKey(cityId: string): string {
  return `${CACHE_KEY_PREFIX}${cityId}`;
}

function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function sourceCandidates(city: CityProfile): string[] {
  const source = archiveSource(city);
  const urls = city.bundledFile
    ? [`${import.meta.env.BASE_URL}data/cities/${city.bundledFile}`]
    : city.feedUrl
      ? [city.feedUrl]
      : [];
  const candidates = urls.flatMap((url) =>
    url.startsWith("http://") ? [url.replace(/^http:/, "https:"), url] : [url],
  );
  return candidates.filter(Boolean).length ? candidates : source ? [source] : [];
}

async function readRecord(cityId: string): Promise<CachedArchiveRecord | null> {
  return idbGetPersistentKv<CachedArchiveRecord>(cacheKey(cityId));
}

async function download(city: CityProfile, staleRecord: CachedArchiveRecord | null): Promise<CityArchiveResult> {
  const source = archiveSource(city);
  const errors: string[] = [];

  for (const url of sourceCandidates(city)) {
    try {
      const response = await fetch(url, { cache: "no-store", credentials: "omit" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!isZip(bytes)) throw new Error("Odpowiedź nie jest archiwum ZIP");
      const cachedAt = Date.now();
      // IndexedDB holds the compressed archive; keeping every city feed in a JS
      // Map would pin all ZIPs in RAM and make the map sluggish on low-memory devices.
      const stored = await idbSetPersistentKv<CachedArchiveRecord>(cacheKey(city.id), {
        source,
        cachedAt,
        bytes: bytes.slice().buffer,
      });
      if (!stored) throw new Error("Nie udało się zapisać feedu w IndexedDB");
      return { bytes, cachedAt, stale: false, fromCache: false };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "błąd pobierania");
    }
  }

  // If an update cannot be fetched, keep serving the last known archive instead
  // of making a previously usable city unavailable while offline/CORS blocked.
  if (staleRecord?.bytes) {
    return {
      bytes: new Uint8Array(staleRecord.bytes),
      cachedAt: staleRecord.cachedAt,
      stale: true,
      fromCache: true,
    };
  }
  throw new Error(errors.length ? errors.join("; ") : "Brak adresu źródła GTFS.");
}

export function getCityGtfsArchive(city: CityProfile, options: { forceRefresh?: boolean } = {}): Promise<CityArchiveResult> {
  const pending = pendingDownloads.get(city.id);
  if (pending) return pending;

  const task = (async () => {
    const record = await readRecord(city.id);
    const sameSource = record?.source === archiveSource(city) || record?.source === "upload";
    const fresh = Boolean(record && sameSource && Date.now() - record.cachedAt < REFRESH_AFTER_MS);
    if (record?.bytes && sameSource && fresh && !options.forceRefresh) {
      return { bytes: new Uint8Array(record.bytes), cachedAt: record.cachedAt, stale: false, fromCache: true };
    }
    return download(city, record?.bytes ? record : null);
  })().finally(() => pendingDownloads.delete(city.id));
  pendingDownloads.set(city.id, task);
  return task;
}

export async function invalidateCityGtfsArchive(cityId: string): Promise<void> {
  await idbDeletePersistentKv(cacheKey(cityId));
}

export async function cacheUploadedCityGtfs(city: CityProfile, bytes: Uint8Array): Promise<void> {
  if (!isZip(bytes)) throw new Error("Plik nie jest archiwum ZIP.");
  const stored = await idbSetPersistentKv<CachedArchiveRecord>(cacheKey(city.id), {
    source: "upload",
    cachedAt: Date.now(),
    bytes: bytes.slice().buffer,
  });
  if (!stored) throw new Error("Nie udało się zapisać ZIP-a w IndexedDB.");
}

export async function preloadCityGtfsArchives(
  cities: CityProfile[],
  onProgress: (progress: CityArchivePreloadProgress) => void,
  signal: AbortSignal,
): Promise<void> {
  const failedCityIds: string[] = [];
  let complete = 0;
  let available = 0;
  const publish = (downloadingCityId: string | null) =>
    onProgress({ complete, available, total: cities.length, downloadingCityId, failedCityIds: [...failedCityIds] });

  for (const city of cities) {
    if (signal.aborted) break;
    publish(city.id);
    try {
      await getCityGtfsArchive(city);
      available += 1;
    } catch {
      failedCityIds.push(city.id);
    }
    complete += 1;
    publish(null);
    // Yield between feeds: archives are fetched and persisted one at a time,
    // while the active city's parser remains the only GTFS dataset in memory.
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
}
