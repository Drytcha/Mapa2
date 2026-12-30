import { validPath } from "../src/lib/routeDrag";
import { fetchOdtPositions } from "../src/lib/engine/odtPositions";
import { sanitizeVariantPaths, type VariantBranchPath } from "../src/lib/sometimesRouteSegments";
import { validLine, type PrivateLine } from "../src/lib/privateLine";
import { majorUpdate } from "../src/config/majorUpdate";
import { distanceCoords } from "../src/lib/core/spatial";
import { captureStopProximity } from "./stopProximity";
import {
  NEAR_STOP_M,
  detectStopVisit,
  estimateLineSchedule,
  lineStops,
  mergeFeedStops,
  passageDelayMinutes,
  progressChanged,
  type LineStop,
  type TickSample,
  type VehicleProgress,
} from "./stopPassages";
import { inferTripEnds } from "../src/lib/core/tripDirection";
import { statisticsDelay } from "../src/lib/core/delayQuality";
import {
  decodeGtfsRtEvidence,
  isCurrentRtEvidence,
  usableRtDelay,
  type RtEvidence,
} from "../src/lib/core/rtEvidence";
export { decodeGtfsRtEvidence } from "../src/lib/core/rtEvidence";
import { hasUsableDelay } from "../src/lib/core/delayQuality";
import { stopObservationCandidate } from "./stopObservations";
import {
  DYNAMIC_PAIR_STALE_MS,
  PROMOTION_MIN_MISMATCHES,
  discoverCandidateUrls,
  matchAssignments,
  normalizeBrigade,
  normalizeFleetId,
  normalizeLine,
  pairKeyFor,
  parseSipVehicles,
  shouldPromote,
  type FeedVehicleForMatch,
  type SipVehicle,
} from "./mybusCrosscheck";
import {
  formatBrigadeSlashCode,
  isOverrideScope,
  normalizeOverrideDateKey,
  parseOverrideInput,
  type BrigadeOverrideScope,
} from "./brigadeOverrides";
import {
  normalizeVehicleNumberInput,
  parseVehicleNumberOverrideInput,
  type VehicleNumberOverrideRow,
} from "./vehicleNumberOverrides";
import { historyRouteSql, isExcludedHistoryRoute } from "../src/lib/core/historyRoutes";
import {
  TRIP_OBSERVATIONS_TABLE,
  delayColumnsNeedMigration,
  nullableDelayMigrationSql,
} from "./migrations";
import {
  authenticateStaffUser,
  verifyStaffSession,
  logoutStaffSession,
  changeStaffPassword,
  purgeExpiredStaffSessions,
  logoutStaffSessionsBefore,
  listStaffUsers,
  createStaffUser,
  updateStaffUser,
  deleteStaffUser,
  getUserSettings,
  saveUserSettings,
  isAdministratorStaffRole,
  type StaffRole,
} from "./auth";
export * from "./auth";

/**
 * Cloudflare Worker: wspólna historia kursów (D1, retencja 30 dni) + serwowanie aplikacji.
 *
 * 1. Cron (co minutę): pobiera pozycje GPS z zbiorkom.live i zapisuje/aktualizuje
 *    obserwacje kursów w D1 — tak samo, jak przeglądarka robi to w IndexedDB.
 * 2. API: `/api/history/trips`, `/api/history/health` (CORS `*`, dane publiczne).
 * 3. Assets: serwuje zbudowaną aplikację z `./dist` (SPA, base `/`).
 *
 * SPÓJNOŚĆ Z FRONTENDEM (`src/lib/analyticsHistoryStore.ts`) jest wymagana, bo
 * `loadAllHistoryRecords()` scala rekordy zdalne z lokalnymi po `id`. Gdyby klucz
 * albo jednostki się różniły, ten sam kurs trafiałby do historii dwa razy:
 * - klucz rekordu: `${dateId}|${vehicleId}|${tripKey}`,
 * - `tripKey`: `tripId` z GTFS-RT, a bez niego `${linia}_${kierunek}_${slot30min}`,
 * - `delay` z API zbiorkom.live jest w MILISEKUNDACH (frontend: `delay / 1000` → s),
 * - `dateId`/`hour` w strefie Europe/Warsaw (przeglądarka liczy je z czasu lokalnego,
 *   który dla użytkowników w Polsce jest tą samą strefą).
 */

// Retencja 30 dni: limit bazy D1 to 5 GB, a 90 dni przy ~1,17 kB na wiersz pozycji
// dawało ~5,8 GB. Musi być zgodne z `MAX_HISTORY_DAYS` w `src/lib/analyticsHistoryStore.ts`.
const MAX_HISTORY_DAYS = 30;
/**
 * Surowy JSON pozycji (`raw_json`, ~1,17 kB/wiersz) zostaje w całości tylko
 * przez ten okres — tyle realnie sięga rebuild historii i replay świeżych dat.
 * Starsze wiersze zamieniamy w `{}` przy okazji retencji (kolumny pozycji
 * i opóźnienia zostają), co tnie rozmiar bazy D1 o ok. 3/4. Kolumna jest
 * `NOT NULL`, więc tombstone'em jest pusty obiekt, nie NULL; konsumenci
 * (rebuild, `stopProximity`, replay) traktują `{}` jak brak danych.
 */
const RAW_JSON_RETENTION_DAYS = 7;
/**
 * Zamienione nadajniki GPS wozów #26/#414 oraz #27/#352 (identyczna korekta
 * jak frontend — `VEHICLE_ID_CORRECTIONS` w `src/lib/engine/fleetOperators.ts`;
 * Worker nie importuje modułów Reacta, więc mapa jest tu zduplikowana): feed
 * raportuje fizycznego eCitaro FC #26 jako „414", fizyczne Citaro G #414 jako
 * „26", a fizycznego ŚKA #352 (brygada 20-01) jako „27" (prawdziwa #27 stoi
 * w bazie i nie wyjeżdża).
 * Kolektor zamienia numery przy zapisie, żeby historia D1 pokazywała te same
 * numery fizyczne co mapa na żywo. Klucze dowodu GTFS-RT (`rtEvidence`)
 * nadal używają numerów z feedu. Usunąć wpis po naprawie w zajezdni.
 */
const VEHICLE_ID_CORRECTIONS: Record<string, string> = {
  "414": "26",
  "26": "414",
  "27": "352",
  "352": "27",
};

/* ------------------------------------------------------------------ */
/* Cross-check numeracji z SIP/myBus (auto-korekty zamienionych nadajników) */
/* ------------------------------------------------------------------ */

/**
 * SIP (R&G PLUS, rozklad.walbrzych.eu) wystawia numery fizyczne zgodne
 * z przydziałem dyspozytora, niezależnie od tego, który nadajnik GPS
 * fizycznie jedzie w wozie — to niezależne źródło prawdy wobec feedu
 * zbiorkom. Worker co ~5 minut pobiera przydziały SIP, porównuje je
 * z surowymi ID z feedu i po trwałej niezgodności tej samej pary numerów
 * dopisuje ją do aktywnych auto-korekt (`vehicle_id_corrections`).
 * Czysta logika (parsowanie/dopasowanie/promocja): `worker/mybusCrosscheck.ts`.
 * Diagnostyka sond: `GET /api/mybus-status`; aktywne korekty dla frontendu:
 * `GET /api/vehicle-corrections` (auto-korekty SIP + ręczne oznaczenia
 * planisty, które wygrywają ze statyczną mapą).
 */
const SIP_BASE = "https://rozklad.walbrzych.eu";
let sipSchemaReady = false;
let lastSipPollMs = 0;
let sipCandidateCache: { atMs: number; urls: string[] } | null = null;

async function ensureSipSchema(db: D1Database): Promise<void> {
  if (sipSchemaReady) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS sip_probe_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, probed_ms INTEGER NOT NULL,
      url TEXT NOT NULL, status INTEGER, content_type TEXT, sample TEXT,
      parsed_count INTEGER NOT NULL DEFAULT 0
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS vehicle_swap_candidates (
      feed_id TEXT NOT NULL, physical_id TEXT NOT NULL,
      mismatch_count INTEGER NOT NULL DEFAULT 0, agree_count INTEGER NOT NULL DEFAULT 0,
      first_seen_ms INTEGER NOT NULL, last_seen_ms INTEGER NOT NULL,
      promoted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(feed_id, physical_id)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS vehicle_id_corrections (
      feed_id TEXT PRIMARY KEY, physical_id TEXT NOT NULL, pair_key TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, created_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL
    )`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_sip_probe_time ON sip_probe_log(probed_ms)`),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_dyn_corr_pair ON vehicle_id_corrections(pair_key, active)`,
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_swap_candidates_physical ON vehicle_swap_candidates(physical_id)`,
    ),
    db.prepare(`CREATE TABLE IF NOT EXISTS vehicle_number_overrides (
      feed_id TEXT PRIMARY KEY, physical_id TEXT NOT NULL,
      created_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL
    )`),
  ]);
  sipSchemaReady = true;
}

interface DynamicCorrectionRow {
  feedId: string;
  physicalId: string;
  pairKey: string;
}

/** Aktywne auto-korekty z SIP (bez mapy statycznej — ona ma pierwszeństwo). */
async function loadDynamicCorrections(db: D1Database): Promise<Record<string, string>> {
  try {
    await ensureSipSchema(db);
    const rows =
      (
        await db
          .prepare(
            `SELECT feed_id AS feedId, physical_id AS physicalId, pair_key AS pairKey
             FROM vehicle_id_corrections WHERE active = 1`,
          )
          .all<DynamicCorrectionRow>()
      ).results ?? [];
    const map: Record<string, string> = {};
    for (const row of rows) {
      const feedId = String(row.feedId ?? "").trim();
      const physicalId = String(row.physicalId ?? "").trim();
      if (!feedId || !physicalId || feedId === physicalId) continue;
      if (VEHICLE_ID_CORRECTIONS[feedId]) continue; // statyczna wygrywa
      map[feedId] = physicalId;
    }
    return map;
  } catch (error) {
    console.error("sip: odczyt auto-korekt nie powiódł się", error);
    return {};
  }
}

interface VehicleNumberOverrideDbRow {
  feedId: string;
  physicalId: string;
  createdMs: number;
  updatedMs: number;
}

/**
 * Ręczne korekty numerów wpisane przez planistę wg myBus (osobna tabela —
 * dezaktywacja auto-korekt SIP ich nie dotyczy, bo tamte wygasają po 48 h
 * bez świeżych niezgodności, a ręczne mają działać do odwołania).
 */
async function loadVehicleNumberOverrides(db: D1Database): Promise<VehicleNumberOverrideRow[]> {
  try {
    await ensureSipSchema(db);
    const rows =
      (
        await db
          .prepare(
            `SELECT feed_id AS feedId, physical_id AS physicalId,
                    created_ms AS createdMs, updated_ms AS updatedMs
             FROM vehicle_number_overrides`,
          )
          .all<VehicleNumberOverrideDbRow>()
      ).results ?? [];
    return rows
      .map((row) => ({
        feedNumber: String(row.feedId ?? "").trim(),
        trueNumber: String(row.physicalId ?? "").trim(),
        createdMs: Number(row.createdMs ?? 0),
        updatedMs: Number(row.updatedMs ?? 0),
      }))
      .filter((row) => row.feedNumber && row.trueNumber && row.feedNumber !== row.trueNumber)
      .sort((a, b) => a.feedNumber.localeCompare(b.feedNumber, undefined, { numeric: true }));
  } catch (error) {
    console.error("sip: odczyt ręcznych korekt numerów nie powiódł się", error);
    return [];
  }
}

/** Ręczne korekty planisty jako mapa feed → prawdziwy numer. */
async function loadManualVehicleCorrections(db: D1Database): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  for (const row of await loadVehicleNumberOverrides(db)) {
    map[row.feedNumber] = row.trueNumber;
  }
  return map;
}

function correctWithMap(map: Record<string, string>, vehicleId: string): string {
  const clean = String(vehicleId ?? "").trim();
  return map[clean] ?? clean;
}

function invertCorrectionMap(map: Record<string, string>): Record<string, string> {
  const inverse: Record<string, string> = {};
  for (const [feedId, physicalId] of Object.entries(map)) {
    if (!(physicalId in inverse)) inverse[physicalId] = feedId;
  }
  return inverse;
}

async function fetchSipText(
  url: string,
  timeoutMs: number,
): Promise<{ status: number; contentType: string; text: string; error?: string }> {
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json, text/html;q=0.9, */*;q=0.5",
        "User-Agent": "Mapa2-Walbrzych-SIPCheck/1.0",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return {
      status: res.status,
      contentType: res.headers.get("content-type") ?? "",
      text: await res.text(),
    };
  } catch (error) {
    return {
      status: 0,
      contentType: "",
      text: "",
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
  }
}

/**
 * Odkrywa kandydatów na endpoint pojazdów SIP: pobiera stronę główną
 * aplikacji webowej i jej skrypty, wyciąga z nich ścieżki wyglądające na
 * API pojazdów (patrz `discoverCandidateUrls`) i dokleja typowe ścieżki
 * zapasowe. Wynik cache'owany w pamięci Workera na 24 h; sondy i tak idą
 * co ~5 minut, więc zły trop kosztuje tylko kilka martwych zapytań.
 */
async function discoverSipCandidateUrls(): Promise<string[]> {
  const now = Date.now();
  if (sipCandidateCache && now - sipCandidateCache.atMs < 24 * 3600_000) {
    return sipCandidateCache.urls;
  }
  const texts: string[] = [];
  let base = SIP_BASE;
  let home = await fetchSipText(`${SIP_BASE}/`, 10_000);
  if (!home?.text) {
    const httpHome = await fetchSipText("http://rozklad.walbrzych.eu/", 10_000);
    if (httpHome?.text) {
      home = httpHome;
      base = "http://rozklad.walbrzych.eu";
    }
  }
  if (home?.text) texts.push(home.text.slice(0, 500_000));
  const scriptUrls = [...(home?.text ?? "").matchAll(/<script[^>]*\ssrc=["']([^"']+)["']/gi)]
    .slice(0, 6)
    .map((m) => {
      try {
        return new URL(m[1], base).toString();
      } catch {
        return null;
      }
    })
    .filter((u): u is string => Boolean(u));
  const scripts = await Promise.all(scriptUrls.map((u) => fetchSipText(u, 10_000)));
  for (const script of scripts) {
    if (script?.text) texts.push(script.text.slice(0, 600_000));
  }
  const discovered = discoverCandidateUrls(texts, base);
  // Ścieżki zapasowe przeplatane wariantami http/www: sonda ma twardy budżet
  // ~25 s przy 8-sekundowych timeoutach, więc http musi trafić do pierwszej
  // rundy, jeśli host po https jest czarną dziurą (produkcja: same timeouty).
  const fallbacks = [
    "https://rozklad.walbrzych.eu/api/vehicles",
    "http://rozklad.walbrzych.eu/api/vehicles",
    "https://rozklad.walbrzych.eu/api/pojazdy",
    "http://rozklad.walbrzych.eu/api/pojazdy",
    "https://rozklad.walbrzych.eu/api/v1/vehicles",
    "https://rozklad.walbrzych.eu/vehicles",
    "http://rozklad.walbrzych.eu/vehicles",
    "https://rozklad.walbrzych.eu/pojazdy",
    "https://rozklad.walbrzych.eu/api/positions",
    "https://www.rozklad.walbrzych.eu/api/vehicles",
    "http://www.rozklad.walbrzych.eu/api/vehicles",
  ];
  const urls = [...new Set([...discovered, ...fallbacks])].slice(0, 12);
  sipCandidateCache = { atMs: now, urls };
  return urls;
}

/**
 * Pobiera listę pojazdów z SIP: próbuje kandydatów po kolei, każdą sondę
 * zapisuje do `sip_probe_log` (status, fragment odpowiedzi, ile sparsowano),
 * więc kształt prawdziwego endpointu da się poznać z `/api/mybus-status`
 * i dopisać parser bez zgadywania. Zwraca `null`, gdy żaden kandydat nie
 * dał parsowalnych pojazdów.
 */
async function fetchSipVehicles(
  db: D1Database,
  env: Env,
  nowMs: number,
): Promise<SipVehicle[] | null> {
  const override = String(env.MYBUS_VEHICLES_URL ?? "").trim();
  const urls = override ? [override] : await discoverSipCandidateUrls();
  const startedMs = Date.now();
  for (const url of urls) {
    // Twardy budżet sondy: martwy kandydat nie może zjeść całego crona.
    if (Date.now() - startedMs > 25_000) break;
    const res = await fetchSipText(url, 8_000);
    let parsed: SipVehicle[] = [];
    if (res && res.status >= 200 && res.status < 300) {
      try {
        parsed = parseSipVehicles(JSON.parse(res.text) as unknown);
      } catch {
        parsed = [];
      }
    }
    try {
      await db
        .prepare(
          `INSERT INTO sip_probe_log (probed_ms, url, status, content_type, sample, parsed_count)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          nowMs,
          url,
          res?.status ?? 0,
          res?.contentType ?? "",
          res?.error ? `Błąd fetch: ${res.error}`.slice(0, 400) : res ? res.text.slice(0, 400) : "",
          parsed.length,
        )
        .run();
    } catch {
      // Sonda diagnostyczna nigdy nie wykłada cross-checka.
    }
    if (parsed.length) return parsed;
  }
  try {
    await db
      .prepare(`DELETE FROM sip_probe_log WHERE probed_ms < ?`)
      .bind(nowMs - 7 * 24 * 3600_000)
      .run();
  } catch {
    // Retencja logu sond jest best-effort.
  }
  return null;
}

interface SwapCandidateRow {
  feedId: string;
  physicalId: string;
  mismatchCount: number;
  agreeCount: number;
  firstSeenMs: number;
  lastSeenMs: number;
}

/**
 * Jedno wywołanie cross-checka: SIP ↔ surowe ID feedu, aktualizacja
 * liczników kandydatów, dezaktywacja nieświeżych par i promocje trwałych
 * niezgodności do aktywnych auto-korekt (obie kierunki pary, pod wspólnym
 * `pair_key`). Wyłącznie błędy zapisywane w logu — wołający i tak ma
 * osobny try/catch, ale metoda sama też niczego nie rzuca poza błędami D1.
 */
async function runMybusCrossCheck(
  db: D1Database,
  env: Env,
  rawList: RawZbiorkomPosition[],
  nowMs: number,
): Promise<void> {
  await ensureSipSchema(db);
  const sipVehicles = await fetchSipVehicles(db, env, nowMs);
  if (!sipVehicles?.length) {
    console.log("sip: brak sparsowanych pojazdów z SIP (szczegóły: /api/mybus-status)");
    return;
  }
  const feed: FeedVehicleForMatch[] = [];
  for (const pos of rawList) {
    const vehicleId = normalizeFleetId(pos.vehicle?.id) ?? String(pos.vehicle?.id ?? "").trim();
    if (!vehicleId) continue;
    const loc = Array.isArray(pos.location) ? pos.location : [];
    const lon = Number(loc[0]);
    const lat = Number(loc[1]);
    feed.push({
      vehicleId,
      line: normalizeLine(String(pos.routeName ?? "")),
      ...(pos.brigade ? { brigade: normalizeBrigade(pos.brigade) ?? undefined } : {}),
      ...(Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : {}),
    });
  }
  const { mismatches, agreements } = matchAssignments(sipVehicles, feed);

  const statements: D1PreparedStatement[] = [];
  for (const m of mismatches) {
    statements.push(
      db
        .prepare(
          `INSERT INTO vehicle_swap_candidates
             (feed_id, physical_id, mismatch_count, agree_count, first_seen_ms, last_seen_ms, promoted)
           VALUES (?, ?, 1, 0, ?, ?, 0)
           ON CONFLICT(feed_id, physical_id) DO UPDATE SET
             mismatch_count = mismatch_count + 1, last_seen_ms = excluded.last_seen_ms`,
        )
        .bind(m.feedId, m.physicalId, nowMs, nowMs),
    );
  }
  for (const physicalId of agreements) {
    statements.push(
      db
        .prepare(
          `UPDATE vehicle_swap_candidates SET agree_count = agree_count + 1
           WHERE physical_id = ? AND promoted = 0`,
        )
        .bind(physicalId),
    );
  }
  for (let i = 0; i < statements.length; i += D1_BATCH_CHUNK) {
    await db.batch(statements.slice(i, i + D1_BATCH_CHUNK));
  }

  const activeRows =
    (
      await db
        .prepare(
          `SELECT feed_id AS feedId, physical_id AS physicalId, pair_key AS pairKey
           FROM vehicle_id_corrections WHERE active = 1`,
        )
        .all<DynamicCorrectionRow>()
    ).results ?? [];
  const activeFeedIds = new Set(activeRows.map((r) => String(r.feedId)));
  const activePhysicalIds = new Set(activeRows.map((r) => String(r.physicalId)));
  const activePairKeys = new Set(activeRows.map((r) => String(r.pairKey)));

  // Dezaktywacja par bez świeżych niezgodności (np. zajezdnia zamieniła nadajniki z powrotem).
  for (const pairKey of [...activePairKeys]) {
    const [a, b] = pairKey.split("|");
    const seen =
      (
        await db
          .prepare(
            `SELECT MAX(last_seen_ms) AS lastSeenMs FROM vehicle_swap_candidates
             WHERE (feed_id = ? AND physical_id = ?) OR (feed_id = ? AND physical_id = ?)`,
          )
          .bind(a, b, b, a)
          .first<{ lastSeenMs: number | null }>()
      )?.lastSeenMs ?? null;
    if (seen === null || nowMs - seen > DYNAMIC_PAIR_STALE_MS) {
      await db
        .prepare(
          `UPDATE vehicle_id_corrections SET active = 0, updated_ms = ?
           WHERE pair_key = ? AND active = 1`,
        )
        .bind(nowMs, pairKey)
        .run();
      activeFeedIds.delete(a);
      activeFeedIds.delete(b);
      activePhysicalIds.delete(a);
      activePhysicalIds.delete(b);
      activePairKeys.delete(pairKey);
      console.log(
        `sip: dezaktywowano auto-korektę pary ${pairKey} (brak niezgodności od ${
          seen ? new Date(seen).toISOString() : "brak danych kandydatów"
        })`,
      );
    }
  }

  // Promocje: trwałe niezgodności bez kolizji ze statyczną mapą i aktywnymi parami.
  const staticFeedIds = new Set(Object.keys(VEHICLE_ID_CORRECTIONS));
  const staticPhysicalIds = new Set(Object.values(VEHICLE_ID_CORRECTIONS));
  // Ręczne korekty planisty blokują auto-promocję tych numerów (planista
  // jest źródłem prawdy o numerach z myBus).
  const manualIds = new Set(
    (await loadVehicleNumberOverrides(db)).flatMap((row) => [row.feedNumber, row.trueNumber]),
  );
  const candidates =
    (
      await db
        .prepare(
          `SELECT feed_id AS feedId, physical_id AS physicalId,
                  mismatch_count AS mismatchCount, agree_count AS agreeCount,
                  first_seen_ms AS firstSeenMs, last_seen_ms AS lastSeenMs
           FROM vehicle_swap_candidates
           WHERE promoted = 0 AND mismatch_count >= ? ORDER BY mismatch_count DESC LIMIT 20`,
        )
        .bind(PROMOTION_MIN_MISMATCHES)
        .all<SwapCandidateRow>()
    ).results ?? [];
  let promotedCount = 0;
  for (const candidate of candidates) {
    const feedId = String(candidate.feedId);
    const physicalId = String(candidate.physicalId);
    if (
      staticFeedIds.has(feedId) ||
      staticFeedIds.has(physicalId) ||
      staticPhysicalIds.has(feedId) ||
      staticPhysicalIds.has(physicalId)
    ) {
      continue;
    }
    if (manualIds.has(feedId) || manualIds.has(physicalId)) {
      continue;
    }
    if (
      !shouldPromote(
        {
          mismatchCount: Number(candidate.mismatchCount),
          agreeCount: Number(candidate.agreeCount),
          firstSeenMs: Number(candidate.firstSeenMs),
          lastSeenMs: Number(candidate.lastSeenMs),
        },
        feedId,
        physicalId,
        activeFeedIds,
        activePhysicalIds,
        activePairKeys.size,
      )
    ) {
      continue;
    }
    const pairKey = pairKeyFor(feedId, physicalId);
    const upsert = (feed: string, physical: string) =>
      db
        .prepare(
          `INSERT INTO vehicle_id_corrections (feed_id, physical_id, pair_key, active, created_ms, updated_ms)
           VALUES (?, ?, ?, 1, ?, ?)
           ON CONFLICT(feed_id) DO UPDATE SET
             physical_id = excluded.physical_id, pair_key = excluded.pair_key,
             active = 1, updated_ms = excluded.updated_ms`,
        )
        .bind(feed, physical, pairKey, nowMs, nowMs);
    await db.batch([
      upsert(feedId, physicalId),
      upsert(physicalId, feedId),
      db
        .prepare(
          `UPDATE vehicle_swap_candidates SET promoted = 1
           WHERE (feed_id = ? AND physical_id = ?) OR (feed_id = ? AND physical_id = ?)`,
        )
        .bind(feedId, physicalId, physicalId, feedId),
    ]);
    activeFeedIds.add(feedId);
    activeFeedIds.add(physicalId);
    activePhysicalIds.add(feedId);
    activePhysicalIds.add(physicalId);
    activePairKeys.add(pairKey);
    promotedCount++;
    console.log(
      `sip: AUTO-KOREKTA numerów ${feedId}<->${physicalId} (niezgodności: ${candidate.mismatchCount}, zgodności: ${candidate.agreeCount})`,
    );
  }
  if (mismatches.length || agreements.length) {
    console.log(
      `sip: pojazdów SIP ${sipVehicles.length}, niezgodności ${mismatches.length}, zgodności ${agreements.length}${
        promotedCount ? `, promocji ${promotedCount}` : ""
      }`,
    );
  }
}

/* ------------------------------------------------------------------ */
/* Oznaczenia „brygada → firma od dnia" (współdzielone dla wszystkich */
/* użytkowników; frontend: `brigadeOperatorOverrides.ts`)            */
/* ------------------------------------------------------------------ */

let brigadeOverridesSchemaReady = false;

async function ensureBrigadeOverridesSchema(db: D1Database): Promise<void> {
  if (brigadeOverridesSchemaReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS brigade_operator_overrides (
         brigade_code TEXT NOT NULL,
         from_date TEXT NOT NULL,
         day_type TEXT NOT NULL DEFAULT 'all' CHECK (day_type IN ('all', 'RS', 'SO', 'NS')),
         operator TEXT NOT NULL CHECK (operator IN ('ska', 'mzuk')),
         updated_ms INTEGER NOT NULL,
         updated_by TEXT NOT NULL DEFAULT '',
         PRIMARY KEY (brigade_code, from_date, day_type)
       )`,
    )
    .run();
  // Migracja tabeli sprzed zakresów dni (PK bez day_type): przepisujemy ją
  // raz na nowy kształt z day_type='all' — dotychczasowe oznaczenia działały
  // dla wszystkich dni i ta semantyka zostaje zachowana.
  const schemaRow =
    (
      await db
        .prepare(
          `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'brigade_operator_overrides'`,
        )
        .first<{ sql: string | null }>()
    )?.sql ?? "";
  const needsRebuild =
    !schemaRow.includes("day_type") ||
    !/PRIMARY KEY\s*\(\s*brigade_code\s*,\s*from_date\s*,\s*day_type\s*\)/i.test(schemaRow);
  if (needsRebuild) {
    await db.batch([
      db.prepare(
        `CREATE TABLE IF NOT EXISTS brigade_operator_overrides_new (
           brigade_code TEXT NOT NULL,
           from_date TEXT NOT NULL,
           day_type TEXT NOT NULL DEFAULT 'all' CHECK (day_type IN ('all', 'RS', 'SO', 'NS')),
           operator TEXT NOT NULL CHECK (operator IN ('ska', 'mzuk')),
           updated_ms INTEGER NOT NULL,
           updated_by TEXT NOT NULL DEFAULT '',
           PRIMARY KEY (brigade_code, from_date, day_type)
         )`,
      ),
      db.prepare(
        `INSERT OR IGNORE INTO brigade_operator_overrides_new
           (brigade_code, from_date, day_type, operator, updated_ms, updated_by)
         SELECT brigade_code, from_date, 'all', operator, updated_ms, updated_by
         FROM brigade_operator_overrides`,
      ),
      db.prepare(`DROP TABLE brigade_operator_overrides`),
      db.prepare(`ALTER TABLE brigade_operator_overrides_new RENAME TO brigade_operator_overrides`),
    ]);
  }
  brigadeOverridesSchemaReady = true;
}

interface BrigadeOverrideRow {
  brigade: string;
  fromDate: string;
  dayType: string;
  operator: string;
}

/** Wszystkie oznaczenia (do GET i odpowiedzi po zapisie), posortowane po kodzie i dacie. */
async function loadBrigadeOperatorOverrides(
  db: D1Database,
): Promise<Array<{ brigade: string; fromDate: string; dayType: string; operator: string }>> {
  await ensureBrigadeOverridesSchema(db);
  const rows =
    (
      await db
        .prepare(
          `SELECT brigade_code AS brigade, from_date AS fromDate, day_type AS dayType, operator
           FROM brigade_operator_overrides ORDER BY brigade_code, from_date, day_type`,
        )
        .all<BrigadeOverrideRow>()
    ).results ?? [];
  return rows.map((row) => ({
    brigade: String(row.brigade),
    fromDate: String(row.fromDate),
    dayType: String(row.dayType ?? "all"),
    operator: String(row.operator),
  }));
}

async function brigadeOverridesResponse(db: D1Database): Promise<Response> {
  const overrides = await loadBrigadeOperatorOverrides(db);
  return Response.json(overrides, {
    headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=60" },
  });
}

/**
 * Zapis/usunięcie oznaczenia. Wymaga zalogowanej sesji służbowej
 * (planista/dyspozytor) — odczyt jest publiczny, żeby oznaczenie widzieli
 * wszyscy użytkownicy; zapis tylko zalogowani, żeby przypadkowy odwiedzający
 * nie mógł zmieniać rozliczeń. Zwraca pełną listę po zmianie.
 */
async function brigadeOverrideWrite(request: Request, env: Env): Promise<Response> {
  const db = getDb(env);
  const authDb = getAuthDb(env);
  if (!db || !authDb) return jsonError(503, "D1 unavailable");
  const authHeader = request.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7)
    : (request.headers.get("x-staff-token") ?? "");
  const session = token ? await verifyStaffSession(authDb, token) : null;
  if (!session) {
    return jsonError(401, "Zapis oznaczeń wymaga zalogowania jako planista/dyspozytor.");
  }
  await ensureBrigadeOverridesSchema(db);
  const nowMs = Date.now();
  const noStore = { ...CORS_HEADERS, "Cache-Control": "no-store" };
  if (request.method === "POST") {
    const input = parseOverrideInput(await request.json().catch(() => null));
    if (!input) {
      return jsonError(400, "Nieprawidłowe oznaczenie (brygada, data RRRR-MM-DD, firma ska/mzuk).");
    }
    await db
      .prepare(
        `INSERT INTO brigade_operator_overrides (brigade_code, from_date, day_type, operator, updated_ms, updated_by)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(brigade_code, from_date, day_type) DO UPDATE SET
           operator = excluded.operator,
           updated_ms = excluded.updated_ms,
           updated_by = excluded.updated_by`,
      )
      .bind(
        input.brigade,
        input.fromDate,
        input.dayType,
        input.operator,
        nowMs,
        String(session.userId ?? ""),
      )
      .run();
    return Response.json(
      { ok: true, overrides: await loadBrigadeOperatorOverrides(db) },
      { headers: noStore },
    );
  }
  const params = new URL(request.url).searchParams;
  const brigade = formatBrigadeSlashCode(params.get("brigade"));
  const fromDate = normalizeOverrideDateKey(params.get("fromDate"));
  const dayTypeRaw = params.get("dayType");
  const dayType: BrigadeOverrideScope | null =
    dayTypeRaw === null ? "all" : isOverrideScope(dayTypeRaw) ? dayTypeRaw : null;
  if (!brigade || !fromDate || !dayType) {
    return jsonError(400, "Brak parametrów: brigade, fromDate (RRRR-MM-DD) i dayType.");
  }
  await db
    .prepare(
      `DELETE FROM brigade_operator_overrides WHERE brigade_code = ? AND from_date = ? AND day_type = ?`,
    )
    .bind(brigade, fromDate, dayType)
    .run();
  return Response.json(
    { ok: true, overrides: await loadBrigadeOperatorOverrides(db) },
    { headers: noStore },
  );
}

/**
 * Lista ręcznych korekt numerów (feed → prawdziwy numer z myBus) dla edytora
 * w panelu planisty. Odczyt publiczny jak przy oznaczeniach brygad.
 */
async function vehicleNumberOverridesResponse(db: D1Database): Promise<Response> {
  return Response.json(await loadVehicleNumberOverrides(db), {
    headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=60" },
  });
}

/**
 * Zapis/usunięcie ręcznej korekty numeru. Wymaga sesji służbowej
 * (planista/dyspozytor) — korekta działa potem dla wszystkich użytkowników.
 * Zwraca pełną listę po zmianie.
 */
async function vehicleNumberOverrideWrite(request: Request, env: Env): Promise<Response> {
  const db = getDb(env);
  const authDb = getAuthDb(env);
  if (!db || !authDb) return jsonError(503, "D1 unavailable");
  const authHeader = request.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7)
    : (request.headers.get("x-staff-token") ?? "");
  const session = token ? await verifyStaffSession(authDb, token) : null;
  if (!session) {
    return jsonError(401, "Zapis korekt numerów wymaga zalogowania jako planista/dyspozytor.");
  }
  await ensureSipSchema(db);
  const nowMs = Date.now();
  const noStore = { ...CORS_HEADERS, "Cache-Control": "no-store" };
  if (request.method === "POST") {
    const input = parseVehicleNumberOverrideInput(await request.json().catch(() => null));
    if (!input) {
      return jsonError(
        400,
        "Nieprawidłowa korekta (numer z feedu i prawdziwy numer z myBus — liczby, różne).",
      );
    }
    await db
      .prepare(
        `INSERT INTO vehicle_number_overrides (feed_id, physical_id, created_ms, updated_ms)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(feed_id) DO UPDATE SET
           physical_id = excluded.physical_id,
           updated_ms = excluded.updated_ms`,
      )
      .bind(input.feedNumber, input.trueNumber, nowMs, nowMs)
      .run();
    return Response.json(
      { ok: true, overrides: await loadVehicleNumberOverrides(db) },
      { headers: noStore },
    );
  }
  const feedNumber = normalizeVehicleNumberInput(
    new URL(request.url).searchParams.get("feedNumber"),
  );
  if (!feedNumber) {
    return jsonError(400, "Brak parametru feedNumber.");
  }
  await db.prepare(`DELETE FROM vehicle_number_overrides WHERE feed_id = ?`).bind(feedNumber).run();
  return Response.json(
    { ok: true, overrides: await loadVehicleNumberOverrides(db) },
    { headers: noStore },
  );
}

/**
 * Aktywne korekty dla frontendu: auto-korekty SIP (Worker odfiltrował je
 * przeciw statycznej) + ręczne oznaczenia planisty, które wygrywają ze
 * statyczną mapą po stronie frontendu.
 */
async function vehicleCorrectionsResponse(db: D1Database): Promise<Response> {
  const map = {
    ...(await loadDynamicCorrections(db)),
    ...(await loadManualVehicleCorrections(db)),
  };
  return Response.json(map, {
    headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=300" },
  });
}

/** Diagnostyka SIP: ostatnie sondy endpointów, kandydaci na pary i aktywne auto-korekty. */
async function mybusStatusResponse(db: D1Database): Promise<Response> {
  await ensureSipSchema(db);
  const probes =
    (
      await db
        .prepare(
          `SELECT probed_ms AS probedMs, url, status, parsed_count AS parsedCount, sample
           FROM sip_probe_log ORDER BY probed_ms DESC LIMIT 10`,
        )
        .all()
    ).results ?? [];
  const candidates =
    (
      await db
        .prepare(
          `SELECT feed_id AS feedId, physical_id AS physicalId,
                  mismatch_count AS mismatchCount, agree_count AS agreeCount,
                  first_seen_ms AS firstSeenMs, last_seen_ms AS lastSeenMs, promoted
           FROM vehicle_swap_candidates ORDER BY mismatch_count DESC LIMIT 20`,
        )
        .all()
    ).results ?? [];
  const active =
    (
      await db
        .prepare(
          `SELECT feed_id AS feedId, physical_id AS physicalId, pair_key AS pairKey,
                  created_ms AS createdMs, updated_ms AS updatedMs
           FROM vehicle_id_corrections WHERE active = 1 ORDER BY pair_key`,
        )
        .all()
    ).results ?? [];
  return Response.json(
    {
      ok: true,
      lastPollMs: lastSipPollMs,
      probes,
      candidates,
      activeCorrections: active,
      manualCorrections: await loadVehicleNumberOverrides(db),
    },
    { headers: CORS_HEADERS },
  );
}
/** Maksymalna liczba rekordów w jednej odpowiedzi API (frontend i tak filtruje po dniach). */
const MAX_ROWS_PER_RESPONSE = 20_000;
/** D1 przyjmuje do 100 statementów w `batch()`; zostawiamy zapas na limit rozmiaru. */
const D1_BATCH_CHUNK = 50;

type BatchGroup = { label: string; statements: D1PreparedStatement[] };

/**
 * Wypisuje partie po `D1_BATCH_CHUNK` statementów. Każda partia i każdy jej
 * kawałek mają własny `try/catch`, więc np. odrzucony kurs bez pomiaru nie
 * zabiera ze sobą pozycji GPS. Błąd trafia do `wrangler tail` jako `console.error`.
 */
async function flushBatches(db: D1Database, groups: BatchGroup[]): Promise<void> {
  for (const group of groups) {
    for (let i = 0; i < group.statements.length; i += D1_BATCH_CHUNK) {
      const slice = group.statements.slice(i, i + D1_BATCH_CHUNK);
      let saved = false;
      let lastError: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await db.batch(slice);
          saved = true;
          break;
        } catch (error) {
          lastError = error;
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
        }
      }
      if (!saved)
        console.error(
          `cron: zapis nie powiódł się po 3 próbach (${group.label}, statementy ${i}–${i + slice.length - 1})`,
          lastError,
        );
    }
  }
}

const API_BASE = "https://api.zbiorkom.live/api6-open/walbrzych";
/** Ten sam bbox co w `src/lib/engine/gtfsRt.ts` — obszar Wałbrzycha i okolic. */
const POSITIONS_URL = `${API_BASE}/positions/16.00,50.55,16.60,50.95`;
const GTFS_RT_URL = `${API_BASE}/gtfsRealtime/default/vehiclePositions,tripUpdates`;
const STOPS_URL = `${API_BASE}/stops`;
/** Do testów: adres, pod który zbieracz uderza po przystanki linii. */
export const FEED_STOPS_URL = STOPS_URL;

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<unknown>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

interface Env {
  DB?: D1Database;
  /**
   * Opcjonalna dedykowana baza kont użytkowników (AUTH_DB).
   * Gdy nie jest ustawiona, Worker używa głównej bazy DB.
   */
  AUTH_DB?: D1Database;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  /**
   * Klucz do zapisu tras w planerze nowych tras (sekret Workera:
   * `wrangler secret put PLANNER_WRITE_KEY`). Bez niego API tylko czyta.
   */
  PLANNER_WRITE_KEY?: string;
  /**
   * Klucz do jednorazowego odtworzenia przejazdów z pozycji, które już są w D1
   * (`/api/history/rebuild`). Osobny od `PLANNER_WRITE_KEY`, żeby nie dało się
   * nim zapisywać tras, a odtworzenie historii nie wymagało klucza planisty.
   */
  HISTORY_REBUILD_KEY?: string;
  /**
   * Opcjonalny bezpośredni URL listy pojazdów SIP/myBus (cross-check numeracji).
   * Bez niego Worker odkrywa endpointy z aplikacji webowej SIP (strona główna + jej skrypty).
   */
  MYBUS_VEHICLES_URL?: string;
}

/** Surowy wpis z `positions` — pole `vehicle.id`, nie płaskie `vehicleId`. */
interface RawZbiorkomPosition {
  vehicle?: { id?: string | number; model?: string | null };
  routeName?: string;
  brigade?: string;
  location?: [number, number];
  timestamp?: number;
  /** Opóźnienie w MILISEKUNDACH (jak w `gtfsRt.ts`). */
  delay?: number;
  /** Azymut jazdy w stopniach (0 = północ) — dowód kierunku dla linii bez rozkładu. */
  bearing?: number;
  headsign?: string | null;
  upcomingStops?: Array<{
    sequence?: number;
    name?: string;
    scheduledArrival?: number;
    scheduledDeparture?: number;
  }>;
}

/**
 * Długość szacowanego kursu dla woza bez rozkładu (linia 30). Przeciętny
 * przejazd Wałbrzych – Świebodzice to ~35–40 min; bierzemy 45 min, bo plan
 * zbyt krótki sztucznie zawyżałby opóźnienia. Wartość jest oznaczona jako
 * szacunek w `method`, więc nie udaje rozkładu.
 */
const ESTIMATED_TRIP_MS = 45 * 60_000;

/**
 * Promień, w którym uznajemy, że wóz jest **przy** przystanku z planu — używany
 * do wykrycia zawrócenia na pętli. Pętla w Świebodzicach ma peron i plac
 * zawracania kilkadziesiąt metrów od siebie, a GPS w mieście dryfuje.
 */
const TURNAROUND_M = 100;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

/** Cache odpowiedzi historii dla zakresów kończących się przed dziś. */
const HISTORY_CLOSED_CACHE = "public, max-age=86400";

/**
 * Zakres historii kończący się wczoraj jest niemutowalny: collector dopisuje
 * wiersze wyłącznie pod bieżącą datą (Warszawa), więc przeszłe dni nie dostaną
 * nowych rekordów. Wyjątkiem jest ręczny rebuild — dlatego 1 dzień cache'u,
 * nie `immutable`. Zakres obejmujący dziś dostaje `mutableCache` (domyślnie
 * `no-store`, żeby analityka odpytywała świeże dane).
 */
function historyCacheControl(
  lastDateId: string,
  todayDateId: string,
  mutableCache = "no-store",
): string {
  return lastDateId < todayDateId ? HISTORY_CLOSED_CACHE : mutableCache;
}

/**
 * Binding D1 jest opcjonalny: bez niego Worker nadal serwuje aplikację, a API
 * uczciwie odpowiada `dbConfigured: false` (frontend zostaje przy IndexedDB).
 */
function getDb(env: Env): D1Database | null {
  return env.DB ?? null;
}

/** Dedykowana baza kont lub główna baza D1. */
function getAuthDb(env: Env): D1Database | null {
  return env.AUTH_DB ?? env.DB ?? null;
}

function formatWarsawDateId(ms: number): { dateId: string; hour: number } {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return {
    dateId: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")) % 24,
  };
}

function shiftDateId(dateId: string, deltaDays: number): string {
  const [y, m, d] = dateId.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/* ----------------------- GTFS-RT: identyfikator kursu ----------------------- */
/* Minimalny dekoder protobuf (wire format) — ten sam schemat co w `gtfsRt.ts`.
   Bez `tripId` klucz kursu spadałby na slot 30-minutowy i nie pokrywał się z
   kluczem liczonym w przeglądarce, więc historia się dublowała.              */

/**
 * Przystanki ze źródła, z numerami linii. Snapshot w repo jest z 19.11.2026 i nie
 * zna linii 30 (od 1.12.2026), więc bez tego przejazdy tej linii byłyby bez czasu.
 * Odświeżane raz na dobę na izolat; awaria nie blokuje przejazdów ze snapshotu.
 */
let feedStopsAt = 0;
const FEED_STOPS_TTL_MS = 24 * 60 * 60_000;

export async function ensureFeedStops(): Promise<void> {
  if (Date.now() - feedStopsAt < FEED_STOPS_TTL_MS) return;
  try {
    const res = await fetch(STOPS_URL, {
      headers: { Accept: "application/json", "User-Agent": "Mapa2-Walbrzych-Collector/1.1" },
    });
    if (!res.ok) return;
    const json = (await res.json()) as { stops?: unknown };
    if (!Array.isArray(json.stops)) return;
    const rows: Array<{ name: string; lat: number; lon: number; lines: string[] }> = [];
    for (const row of json.stops) {
      // api6-open: krotki [id, miasto, nazwa, "", [lon, lat], [linie...], ...].
      if (!Array.isArray(row) || typeof row[2] !== "string" || !Array.isArray(row[4])) continue;
      const [lon, lat] = row[4];
      if (typeof lat !== "number" || typeof lon !== "number") continue;
      const lines = Array.isArray(row[5]) ? (row[5] as unknown[]).map(String) : [];
      rows.push({ name: row[2], lat, lon, lines });
    }
    const added = mergeFeedStops(rows);
    if (added) console.log(`cron: przystanków spoza snapshotu ${added}`);
    feedStopsAt = Date.now();
  } catch {
    /* Snapshot z repo wystarcza dla linii, które zna. */
  }
}

async function fetchGtfsRtEvidence(): Promise<Map<string, RtEvidence>> {
  try {
    const res = await fetch(GTFS_RT_URL, {
      headers: { Accept: "application/x-protobuf", "User-Agent": "Mapa2-Walbrzych-Collector/1.1" },
    });
    if (res.ok) return decodeGtfsRtEvidence(new Uint8Array(await res.arrayBuffer()));
  } catch {
    /* GPS remains available if the feed fails. */
  }
  return new Map();
}

/* --------------------------------- Schemat -------------------------------- */

let schemaReady = false;

/**
 * `CREATE TABLE IF NOT EXISTS` to operacja ZAPISU w D1, więc nie wolno jej
 * wołać przy każdym żądaniu GET (limit darmowego planu to 100 tys. zapisów/dzień).
 * Izolat trzyma flagę, więc w praktyce wykonuje się raz na rozgrzany izolat.
 */
async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS trip_observations (
        id TEXT PRIMARY KEY,
        date_id TEXT NOT NULL,
        hour INTEGER NOT NULL,
        line TEXT NOT NULL,
        brigade TEXT NOT NULL,
        vehicle_id TEXT NOT NULL,
        destination TEXT NOT NULL,
        first_stop TEXT NOT NULL,
        last_stop TEXT NOT NULL,
        scheduled_start_ms INTEGER,
        actual_start_ms INTEGER,
        scheduled_end_ms INTEGER,
        actual_end_ms INTEGER,
        -- NULL = kurs zapisany bez wiarygodnego pomiaru opóźnienia (np. linia 30
        -- z delay: 0 i bez rozkładu w źródle). Kurs ma być widoczny w historii,
        -- ale nie może udawać punktualności w statystykach.
        first_delay_min INTEGER,
        last_delay_min INTEGER,
        max_delay_min INTEGER,
        first_seen_ms INTEGER NOT NULL,
        last_seen_ms INTEGER NOT NULL
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS hourly_observations (
    date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL, vehicle_id TEXT NOT NULL,
    delay_min INTEGER NOT NULL, observed_ms INTEGER NOT NULL,
    PRIMARY KEY (date_id, hour, line, vehicle_id)
  )`,
    )
    .run();
  // Indeksy z `worker/schema.sql` — bez nich filtrowanie po dacie/linii to full scan.
  await db.batch([
    db.prepare("CREATE INDEX IF NOT EXISTS idx_trip_obs_date ON trip_observations (date_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_trip_obs_line ON trip_observations (line, date_id)"),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_trip_obs_vehicle ON trip_observations (vehicle_id, date_id)",
    ),
  ]);
  await ensureNullableDelayColumns(db);
  schemaReady = true;
}

/**
 * Baza założona przed zmianą zachowuje `NOT NULL` na kolumnach opóźnień, bo
 * `CREATE TABLE IF NOT EXISTS` nie rusza istniejącej tabeli — a migracja z
 * `worker/migrations/` nie jest uruchamiana przy deployu. Skutek: kurs bez
 * pomiaru (np. linia 30) wywalał całą partię zapisów w `db.batch()`, razem z
 * pozycjami GPS. Dlatego schema naprawia się sama przy pierwszym użyciu bazy
 * w izolacie; po migracji DDL nie zawiera już `NOT NULL` i funkcja nic nie robi.
 *
 * Błąd migracji jest logowany, ale nie blokuje kolektora: lepiej zbierać dane
 * na starym schemacie niż nie zbierać ich wcale.
 */
async function ensureNullableDelayColumns(db: D1Database): Promise<void> {
  try {
    const row = await db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .bind(TRIP_OBSERVATIONS_TABLE)
      .first<{ sql: string | null }>();
    if (!delayColumnsNeedMigration(row?.sql)) return;
    console.warn("cron: trip_observations ma NOT NULL na opóźnieniach — uruchamiam migrację");
    await db.batch([
      ...nullableDelayMigrationSql().map((sql) => db.prepare(sql)),
      // `DROP TABLE` zabiera ze sobą indeksy — odtwarzamy je w tej samej transakcji.
      db.prepare("CREATE INDEX IF NOT EXISTS idx_trip_obs_date ON trip_observations (date_id)"),
      db.prepare(
        "CREATE INDEX IF NOT EXISTS idx_trip_obs_line ON trip_observations (line, date_id)",
      ),
      db.prepare(
        "CREATE INDEX IF NOT EXISTS idx_trip_obs_vehicle ON trip_observations (vehicle_id, date_id)",
      ),
    ]);
    console.log("cron: migracja opóźnień zakończona (kolumny przyjmują NULL)");
  } catch (error) {
    console.error("cron: migracja opóźnień nie powiodła się", error);
  }
}

// Oddzielny schemat: awaria nowej kolekcji nie może zatrzymać dotychczasowej historii.
let stopSchemaReady = false;
async function ensureStopSchema(db: D1Database): Promise<void> {
  if (stopSchemaReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS stop_observations (
    date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL, vehicle_id TEXT NOT NULL,
    destination TEXT NOT NULL, stop_name TEXT NOT NULL, stop_sequence INTEGER NOT NULL,
    scheduled_ms INTEGER NOT NULL, observed_ms INTEGER NOT NULL, delay_min INTEGER NOT NULL,
    PRIMARY KEY(line, vehicle_id, stop_name, stop_sequence, scheduled_ms)
  )`,
    )
    .run();
  await db.batch([
    db.prepare("CREATE INDEX IF NOT EXISTS idx_stop_obs_date ON stop_observations (date_id)"),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_stop_obs_line_date ON stop_observations (line, date_id)",
    ),
    db.prepare(
      "CREATE INDEX IF NOT EXISTS idx_stop_obs_vehicle_date ON stop_observations (vehicle_id, date_id)",
    ),
  ]);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS stop_observation_details (
    line TEXT NOT NULL, vehicle_id TEXT NOT NULL, stop_name TEXT NOT NULL, stop_sequence INTEGER NOT NULL,
    scheduled_ms INTEGER NOT NULL, date_id TEXT NOT NULL, trip_id TEXT, brigade TEXT,
    latitude REAL, longitude REAL, delay_ms INTEGER, observed_ms INTEGER NOT NULL,
    PRIMARY KEY(line, vehicle_id, stop_name, stop_sequence, scheduled_ms)
  )`,
    )
    .run();
  await db
    .prepare(
      "CREATE INDEX IF NOT EXISTS idx_stop_detail_date ON stop_observation_details (date_id)",
    )
    .run();
  stopSchemaReady = true;
}

// Ten sam wzór co w `worker/schema.sql`; wdrożenie zakłada tabele przy pierwszym cronie.
let visitSchemaReady = false;
async function ensureVisitSchema(db: D1Database): Promise<void> {
  if (visitSchemaReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS stop_visits (
    date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL, vehicle_id TEXT NOT NULL,
    trip_id TEXT NOT NULL, stop_sequence INTEGER NOT NULL, stop_name TEXT NOT NULL,
    scheduled_ms INTEGER, observed_ms INTEGER NOT NULL, arrived_ms INTEGER, departed_ms INTEGER,
    window_from_ms INTEGER NOT NULL, window_to_ms INTEGER NOT NULL, dwell_s INTEGER,
    delay_min INTEGER, method TEXT NOT NULL,
    PRIMARY KEY (date_id, line, vehicle_id, trip_id, stop_sequence, scheduled_ms)
  )`,
    )
    .run();
  await db
    .prepare(
      "CREATE INDEX IF NOT EXISTS idx_stop_visits_vehicle ON stop_visits (vehicle_id, date_id)",
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS vehicle_progress (
    vehicle_id TEXT PRIMARY KEY, date_id TEXT NOT NULL, trip_id TEXT,
    next_sequence INTEGER NOT NULL, next_stop_name TEXT NOT NULL, scheduled_ms INTEGER,
    observed_ms INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, near_since_ms INTEGER
  )`,
    )
    .run();
  /*
   * Plan kursu bez rozkładu (linia 30) liczymy **raz na kurs** i zapisujemy.
   * Wcześniej plan powstawał przy każdym ticku od bieżącej pozycji wozu, więc
   * numer „następnego przystanku” przesuwał się razem z wozem i detektor nigdy
   * nie widział wzrostu kolejności — czyli nie zapisywał żadnego przejazdu.
   */
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS estimated_trip_plans (
    trip_id TEXT PRIMARY KEY, plan_json TEXT NOT NULL, created_ms INTEGER NOT NULL
  )`,
    )
    .run();
  visitSchemaReady = true;
}

let positionSchemaReady = false;
async function ensurePositionSchema(db: D1Database): Promise<void> {
  if (positionSchemaReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS vehicle_position_observations (
    vehicle_id TEXT NOT NULL, observed_ms INTEGER NOT NULL, date_id TEXT NOT NULL,
    line TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL,
    trip_id TEXT, brigade TEXT, delay_ms REAL, raw_json TEXT NOT NULL,
    PRIMARY KEY(vehicle_id, observed_ms)
  )`,
    )
    .run();
  await db
    .prepare(
      "CREATE INDEX IF NOT EXISTS idx_vehicle_position_date ON vehicle_position_observations (date_id)",
    )
    .run();
  positionSchemaReady = true;
}

/* -------------------------- Przejazdy przystanków -------------------------- */

/**
 * Jeden SELECT po kluczu głównym, potem decyzja per wóz: czy `next_sequence`
 * wzrosło (przejazd), czy wóz stoi przy przystanku (postój z przyjazdem i
 * odjazdem). Stan zapisujemy tylko wtedy, gdy naprawdę się zmienił.
 */
export async function storeStopVisits(
  db: D1Database,
  list: RawZbiorkomPosition[],
  tripIds: Map<string, string>,
  cutoffDateId: string,
): Promise<number> {
  const vehicleIds = [...new Set(list.map((pos) => String(pos.vehicle?.id ?? "").trim()))].filter(
    Boolean,
  );
  const progressRows = vehicleIds.length
    ? await db
        .prepare(
          `SELECT vehicle_id AS vehicleId, trip_id AS tripId, next_sequence AS nextSequence,
           next_stop_name AS nextStopName, scheduled_ms AS scheduledMs, observed_ms AS observedMs,
           lat, lon, near_since_ms AS nearSinceMs, date_id AS dateId
           FROM vehicle_progress WHERE vehicle_id IN (${vehicleIds.map(() => "?").join(",")})`,
        )
        .bind(...vehicleIds)
        .all<VehicleProgress & { dateId: string }>()
    : { results: [] as Array<VehicleProgress & { dateId: string }> };
  const previous = new Map(
    (progressRows.results ?? []).map((row) => [String(row.vehicleId), row] as const),
  );

  /*
   * Kurs szacowany ma **trwały** identyfikator i plan: gdyby `startMs` pochodził
   * z bieżącego ticku, każde wywołanie dawałoby nowe `tripId`, `detectStopVisit()`
   * widziałby „nowy kurs” i nie zapisałby ani jednego przejazdu. Dlatego plan
   * z poprzednich ticków czytamy tutaj, zanim policzymy cokolwiek nowego.
   */
  const wantedPlans = list
    .map((pos) => {
      const vehicleId = String(pos.vehicle?.id ?? "").trim();
      const state = previous.get(vehicleId) ?? null;
      const tripId = state?.tripId ?? "";
      return /^estimated:.*:\d+$/.test(tripId) ? tripId : "";
    })
    .filter(Boolean);
  const storedPlans = new Map<string, LineStop[]>();
  const planIds = [...new Set(wantedPlans)];
  if (planIds.length) {
    const rows = await db
      .prepare(
        `SELECT trip_id AS tripId, plan_json AS planJson FROM estimated_trip_plans
         WHERE trip_id IN (${planIds.map(() => "?").join(",")})`,
      )
      .bind(...planIds)
      .all<{ tripId: string; planJson: string }>();
    for (const row of rows.results ?? []) {
      try {
        const plan = JSON.parse(row.planJson) as LineStop[];
        if (Array.isArray(plan) && plan.length >= 2) storedPlans.set(String(row.tripId), plan);
      } catch {
        // Uszkodzony plan to brak planu — policzymy go od nowa.
      }
    }
  }

  /*
   * Wozy bez `upcomingStops` (linia 30: Mercedesy eCitaro fuel cell nie dostają
   * z feedu ani kursu, ani listy przystanków) wcześniej wypadały z zbieracza
   * w całości, więc `stop_visits` nie miało dla nich **ani jednego** wiersza —
   * panel pokazywał zero opóźnień i żaden przebieg kursu. Dla nich kolejność
   * i plan liczymy z geometrii linii (`estimateLineSchedule`), a wynik jest
   * oznaczony jako szacunek (`estimated:<linia>:<start>`).
   */
  const estimated = new Map<string, { stops: LineStop[]; startMs: number }>();
  const plansToStore: Array<{ tripId: string; plan: LineStop[]; createdMs: number }> = [];
  for (const pos of list) {
    const vehicleId = String(pos.vehicle?.id ?? "").trim();
    const line = String(pos.routeName ?? "").trim();
    const location = pos.location;
    const observedMs = Number(pos.timestamp);
    if (
      !vehicleId ||
      !line ||
      (pos.upcomingStops?.length ?? 0) > 0 ||
      tripIds.has(vehicleId) ||
      !Array.isArray(location) ||
      typeof location[0] !== "number" ||
      typeof location[1] !== "number" ||
      !Number.isFinite(observedMs)
    )
      continue;
    if (estimated.has(vehicleId)) continue;
    /*
     * Kontynuacja kursu: jeśli wóz ma już stan z kursem szacowanym na tej samej
     * linii i w tym samym dniu, plan liczymy od **tamtego** początku. Inaczej
     * każdy tick tworzyłby nowy kurs i detektor przejazdów nigdy by nie zadziałał.
     * Nowy kurs zaczynamy dopiero po ciszy dłuższej niż `ESTIMATED_TRIP_MS`.
     * Plan liczymy zawsze od pozycji z tego ticku, ale identyfikator kursu
     * (`startMs`) zostaje z początku kursu — inaczej detektor widziałby nowy kurs
     * co minutę i nie zapisałby żadnego przejazdu.
     */
    const state = previous.get(vehicleId) ?? null;
    const previousStart = Number(/^estimated:.*:(\d+)$/.exec(state?.tripId ?? "")?.[1] ?? NaN);
    const continues =
      Number.isFinite(previousStart) &&
      state?.dateId === formatWarsawDateId(observedMs).dateId &&
      observedMs >= previousStart &&
      observedMs - previousStart <= ESTIMATED_TRIP_MS * 1.5;
    const continuingId = `estimated:${line}:${vehicleId}:${previousStart}`;
    const stored = continues ? storedPlans.get(continuingId) : undefined;
    /*
     * Zawrócenie: wóz jest znowu przy przystanku, który ma **wyraźnie** przed
     * sobą (nie tuż za sobą — 30 m za słupkiem to wciąż ten sam przystanek).
     * Plan jest monotoniczny tylko w obrębie jednego kursu, więc tutaj kurs się
     * kończy, a nowy liczy od bieżącej pozycji (w produkcji brak tego dawał
     * opóźnienia ±50 min i `dwell` 3540 s po powrocie z pętli).
     */
    const own = { lat: location[1], lon: location[0] };
    let nearestStored = -1;
    let nearestStoredDistance = Number.POSITIVE_INFINITY;
    stored?.forEach((stop, index) => {
      const distance = distanceCoords(own.lat, own.lon, stop.lat, stop.lon);
      if (distance < nearestStoredDistance) {
        nearestStoredDistance = distance;
        nearestStored = index;
      }
    });
    const reversed =
      Boolean(stored) &&
      state !== null &&
      nearestStored >= 0 &&
      nearestStored < state.nextSequence - 1 &&
      nearestStoredDistance <= TURNAROUND_M;
    const startMs = continues && !reversed ? previousStart : observedMs;
    /*
     * Wóz jest częścią identyfikatora. Dwa wozy tej samej linii, ruszające
     * w tej samej minucie w przeciwne strony, dzieliły wcześniej jeden
     * `estimated:30:<start>` — a z nim **jeden plan**. Plan kierunku A trafiał
     * do wozu jadącego w kierunku B, więc „opóźnienia” wychodziły po ±30–50 min.
     */
    const tripId = `estimated:${line}:${vehicleId}:${startMs}`;
    if (reversed && state !== null) {
      /*
       * Nowy kurs liczy się od bieżącej pozycji **i z nowym planem** — kurs
       * dostaje własny identyfikator, który trafia też do `vehicle_progress`,
       * więc kolejny tick go odziedziczy i detektor zobaczy ruch w jego obrębie.
       */
      estimated.set(vehicleId, {
        stops:
          estimateLineSchedule(
            line,
            { lat: location[1], lon: location[0] },
            observedMs,
            observedMs + ESTIMATED_TRIP_MS,
            typeof pos.bearing === "number" ? pos.bearing : null,
          ) ?? [],
        startMs: observedMs,
      });
      if (!estimated.get(vehicleId)!.stops.length) estimated.delete(vehicleId);
      else
        plansToStore.push({ tripId, plan: estimated.get(vehicleId)!.stops, createdMs: observedMs });
      continue;
    }
    if (stored) {
      estimated.set(vehicleId, { stops: stored, startMs });
      continue;
    }
    // Nowy kurs: plan od miejsca pierwszej obserwacji, stały do końca kursu.
    const schedule = estimateLineSchedule(
      line,
      { lat: location[1], lon: location[0] },
      startMs,
      startMs + ESTIMATED_TRIP_MS,
      typeof pos.bearing === "number" ? pos.bearing : null,
    );
    if (!schedule) continue;
    estimated.set(vehicleId, { stops: schedule, startMs });
    plansToStore.push({ tripId, plan: schedule, createdMs: observedMs });
  }

  const samples: TickSample[] = [];
  for (const pos of list) {
    const vehicleId = String(pos.vehicle?.id ?? "").trim();
    const line = String(pos.routeName ?? "").trim();
    const location = pos.location;
    const observedMs = Number(pos.timestamp);
    const stop = pos.upcomingStops?.[0];
    const estimate = estimated.get(vehicleId);
    if (
      !vehicleId ||
      !line ||
      !Array.isArray(location) ||
      typeof location[0] !== "number" ||
      typeof location[1] !== "number" ||
      location[0] === 0 ||
      location[1] === 0 ||
      (typeof stop?.sequence !== "number" && !estimate)
    )
      continue;
    if (typeof stop?.sequence !== "number" && estimate) {
      /*
       * Przystanek „następny” wyznaczamy geometrycznie: `sequence` jest indeksem
       * w szacowanym planie, więc detektor działa bez zmian.
       */
      /*
       * Następny przystanek to **najbliższy** przystanek planu, a nie pierwszy
       * w promieniu: przystanki linii 30 bywają 200 m od siebie, więc „pierwszy
       * w promieniu 400 m” trzymałoby się przystanku, który wóz już minął,
       * i kolejność nigdy by nie wzrosła (czyli zero przejazdów).
       */
      let ahead = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      estimate.stops.forEach((candidate, index) => {
        const distance = distanceCoords(location[1], location[0], candidate.lat, candidate.lon);
        if (distance < bestDistance) {
          bestDistance = distance;
          ahead = index;
        }
      });
      if (ahead < 0) continue;
      const aheadDistance = bestDistance;
      // Poza trasą (albo daleko od każdego przystanku) nie zgubujemy kolejności.
      if (aheadDistance > Math.max(NEAR_STOP_M, 400)) continue;
      samples.push({
        vehicleId,
        line,
        tripId: `estimated:${line}:${vehicleId}:${estimate.startMs}`,
        observedMs,
        lat: location[1],
        lon: location[0],
        nextSequence: ahead,
        nextStopName: estimate.stops[ahead].name,
        scheduledMs: estimate.stops[ahead].scheduledMs ?? null,
      });
      continue;
    }
    samples.push({
      vehicleId,
      line,
      tripId: tripIds.get(vehicleId) ?? null,
      observedMs: Number(pos.timestamp),
      lat: location[1],
      lon: location[0],
      // Tu wiemy, że `stop.sequence` jest liczbą: inaczej próbka nie weszłaby wyżej.
      nextSequence: stop!.sequence!,
      nextStopName: typeof stop?.name === "string" ? stop.name : null,
      scheduledMs:
        typeof stop?.scheduledDeparture === "number"
          ? stop.scheduledDeparture
          : typeof stop?.scheduledArrival === "number"
            ? stop.scheduledArrival
            : null,
    });
  }
  if (!samples.length) return 0;
  await ensureFeedStops();
  // Tabele stanu i przejazdów: `pollAndStore()` woła to przed nami, ale funkcja
  // jest też używana samodzielnie (testy, przyszłe wywołania), a bez tabeli
  // `stop_visits` zapis przejazdów kończy się błędem i cicho ginie.
  await ensureVisitSchema(db);

  const visitStmt = db.prepare(`INSERT INTO stop_visits
    (date_id, hour, line, vehicle_id, trip_id, stop_sequence, stop_name, scheduled_ms,
     observed_ms, arrived_ms, departed_ms, window_from_ms, window_to_ms, dwell_s, delay_min, method)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
  const progressStmt = db.prepare(`INSERT INTO vehicle_progress
    (vehicle_id, date_id, trip_id, next_sequence, next_stop_name, scheduled_ms, observed_ms, lat, lon, near_since_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(vehicle_id) DO UPDATE SET
      date_id = excluded.date_id, trip_id = excluded.trip_id,
      next_sequence = excluded.next_sequence, next_stop_name = excluded.next_stop_name,
      scheduled_ms = excluded.scheduled_ms, observed_ms = excluded.observed_ms,
      lat = excluded.lat, lon = excluded.lon, near_since_ms = excluded.near_since_ms`);

  const visitBatch: D1PreparedStatement[] = [];
  const progressBatch: D1PreparedStatement[] = [];
  let visits = 0;
  for (const sample of samples) {
    const before = previous.get(sample.vehicleId) ?? null;
    const { visit, progress } = detectStopVisit(before, sample);
    if (!progress) continue;
    if (visit) {
      const observed = formatWarsawDateId(visit.observedMs);
      visitBatch.push(
        visitStmt.bind(
          observed.dateId,
          observed.hour,
          visit.line,
          visit.vehicleId,
          visit.tripId,
          visit.stopSequence,
          visit.stopName,
          visit.scheduledMs,
          visit.observedMs,
          visit.arrivedMs,
          visit.departedMs,
          visit.windowFromMs,
          visit.windowToMs,
          visit.dwellS,
          passageDelayMinutes(visit),
          visit.method,
        ),
      );
      visits += 1;
    }
    if (progressChanged(before, progress)) {
      const observed = formatWarsawDateId(progress.observedMs);
      progressBatch.push(
        progressStmt.bind(
          progress.vehicleId,
          observed.dateId,
          progress.tripId,
          progress.nextSequence,
          progress.nextStopName,
          progress.scheduledMs,
          progress.observedMs,
          progress.lat,
          progress.lon,
          progress.nearSinceMs,
        ),
      );
    }
  }
  // Przejazdy i stan wozów w osobnych transakcjach: nieudany przejazd nie może
  // skasować zapisu stanu, od którego zależy wykrycie kolejnego postoju.
  const planStmt = db.prepare(
    `INSERT INTO estimated_trip_plans (trip_id, plan_json, created_ms) VALUES (?, ?, ?)
     ON CONFLICT(trip_id) DO NOTHING`,
  );
  await flushBatches(db, [
    { label: "przejazdy przystanków", statements: visitBatch },
    { label: "stan wozów", statements: progressBatch },
    {
      label: "plany kursów bez rozkładu",
      statements: plansToStore.map((entry) =>
        planStmt.bind(entry.tripId, JSON.stringify(entry.plan), entry.createdMs),
      ),
    },
    {
      label: "retencja przejazdów",
      statements: [
        db.prepare("DELETE FROM stop_visits WHERE date_id < ?").bind(cutoffDateId),
        db
          .prepare("DELETE FROM estimated_trip_plans WHERE created_ms < ?")
          .bind(Date.now() - 7 * 24 * 3600_000),
      ],
    },
  ]);
  return visits;
}

/* --------------------- Odtworzenie historii z D1 -------------------------- */

/** Porównanie kluczy o stałym czasie (długość klucza i tak nie jest sekretem). */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Przejazdy przystanków z pozycji, które już są w `vehicle_position_observations`.
 *
 * Po co: zbieracz zapisuje pozycje od początku, ale przed poprawką z 12.12.2026
 * przejazdy linii 30 nie powstawały wcale. Gdy źródło pozycji padnie, cron nie
 * ma czego czytać i historia zostaje pusta, mimo że GPS w bazie jest. Tutaj
 * przepuszczamy zapisane pozycje przez **ten sam** `storeStopVisits()`, co cron,
 * więc wynik jest taki, jakby dane przyszły na żywo.
 *
 * Domyślnie liczy tylko podsumowanie (`commit: false`) — zapis do D1 dopiero po
 * jawnym `commit=1`. Retencja bez zmian: bierzemy najwyżej `MAX_HISTORY_DAYS`.
 */
async function rebuildStopVisits(
  db: D1Database,
  options: {
    fromDate: string;
    toDate: string;
    line: string;
    commit: boolean;
    /** Odetnij starsze pozycje (np. tylko ostatnie 90 min przy awarii feedu). */
    sinceMs?: number;
  },
): Promise<{
  fromDate: string;
  toDate: string;
  line: string;
  vehicles: number;
  positions: number;
  visits: number;
  committed: boolean;
}> {
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const fromDate = dateRe.test(options.fromDate) ? options.fromDate : "";
  const toDate = dateRe.test(options.toDate) ? options.toDate : fromDate;
  if (!fromDate || !toDate || fromDate > toDate)
    throw new Error("Zakres dat: podaj `from` i `to` w formacie RRRR-MM-DD");
  await ensureVisitSchema(db);

  const line = options.line.toUpperCase();
  /*
   * Jedno zapytanie na cały zakres: przy odtwarzaniu liczy się komplet pozycji
   * danego wozu w kolejności czasu — inaczej detektor widzi „nowy kurs” co wiersz.
   */
  const rows = await db
    .prepare(
      `SELECT vehicle_id AS vehicleId, observed_ms AS observedMs, date_id AS dateId,
              line, latitude, longitude, trip_id AS tripId, brigade, delay_ms AS delayMs,
              raw_json AS rawJson
       FROM vehicle_position_observations
       WHERE date_id BETWEEN ? AND ?${line ? " AND UPPER(TRIM(line)) = ?" : ""}${
         options.sinceMs ? " AND observed_ms >= ?" : ""
       }
       ORDER BY vehicle_id, observed_ms`,
    )
    .bind(
      ...(line ? [fromDate, toDate, line] : [fromDate, toDate]),
      ...(options.sinceMs ? [options.sinceMs] : []),
    )
    .all<{ rawJson: string }>();

  /*
   * Detektor jest stanowy (`vehicle_progress`), więc odtwarzanie musi zacząć od
   * czystego stanu — inaczej pierwszy wiersz „dziedziczy” kurs dnia dzisiejszego
   * i powstaje fałszywy przejazd na styku.
   */
  const positions: RawZbiorkomPosition[] = [];
  for (const row of rows.results ?? []) {
    try {
      const parsed = JSON.parse(String(row.rawJson)) as RawZbiorkomPosition;
      if (parsed && typeof parsed === "object") positions.push(parsed);
    } catch {
      // Uszkodzony wiersz pomijamy — reszta ma większą wartość niż całość.
    }
  }
  const state = new Map<string, VehicleProgress>();
  let visits = 0;
  // Partie po jednym wozie: `storeStopVisits()` czyta stan z D1, więc czyścimy
  // go między wozami i grupujemy pozycje po wozie (zapytanie już tak sortuje).
  for (let i = 0; i < positions.length;) {
    const vehicleId = String(positions[i].vehicle?.id ?? "").trim();
    let end = i;
    while (end < positions.length && String(positions[end].vehicle?.id ?? "").trim() === vehicleId)
      end += 1;
    const slice = positions.slice(i, end);
    if (options.commit && vehicleId) {
      await db.prepare("DELETE FROM vehicle_progress WHERE vehicle_id = ?").bind(vehicleId).run();
      /*
       * Sprzątanie po starym formacie kursu szacowanego (`estimated:<linia>:<start>`
       * bez wozu). Takie wiersze powstały, gdy dwa wozy dzieliły jeden plan i gdy
       * kurs nie kończył się po zawróceniu — czyli niosą opóźnienia ±50 min.
       * Usuwamy je tylko w oknie, które właśnie odtwarzamy: poza nim są jedynym
       * śladem jazdy i kasowanie ich byłoby utratą historii.
       */
      await db
        .prepare(
          `DELETE FROM stop_visits
           WHERE vehicle_id = ? AND date_id BETWEEN ? AND ? AND observed_ms >= ?
             AND trip_id GLOB 'estimated:*' AND trip_id NOT GLOB 'estimated:*:*:*'`,
        )
        .bind(vehicleId, fromDate, toDate, options.sinceMs ?? 0)
        .run();
      /*
       * Okno, które przeliczamy, czyścimy **przed** zapisem. Odtworzenie jest
       * deterministyczne (te same pozycje → te same przejazdy), więc wynik jest
       * identyczny, a wiersze policzone starym, błędnym kodem znikają: kursy
       * widmo (wskaźnik „następnego przystanku” cofał się przy postoju) i ich
       * opóźnienia ±50 min. Poza oknem nic nie ruszamy — tamte wiersze są
       * jedynym śladem jazdy.
       */
      await db
        .prepare(
          `DELETE FROM stop_visits
           WHERE vehicle_id = ? AND date_id BETWEEN ? AND ? AND observed_ms >= ?`,
        )
        .bind(vehicleId, fromDate, toDate, options.sinceMs ?? 0)
        .run();
      /*
       * Kurs, który **zaczął się przed oknem**, ma nieaktualny plan: jego start
       * jest starszy niż 90 min, czyli dawno powinien się skończyć. Takie wiersze
       * powstały przy błędnym wykrywaniu zawrócenia i niosą opóźnienia ±50 min —
       * a nowe przeliczenie i tak zaczyna kurs od początku okna (`sinceMs`).
       * `trip_id` kończy się 13-cyfrowym `startMs`, więc porównanie tekstowe =
       * porównanie liczb (do 2286 roku).
       */
      if (options.sinceMs) {
        await db
          .prepare(
            `DELETE FROM stop_visits
             WHERE vehicle_id = ? AND date_id BETWEEN ? AND ? AND trip_id GLOB 'estimated:*'
               AND LENGTH(trip_id) > 13 AND CAST(substr(trip_id, -13) AS INTEGER) < ?`,
          )
          .bind(vehicleId, fromDate, toDate, options.sinceMs)
          .run();
      }
      for (let offset = 0; offset < slice.length; offset += 1) {
        visits += await storeStopVisits(db, [slice[offset]], new Map(), fromDate);
      }
    }
    i = end;
  }
  void state;
  return {
    fromDate,
    toDate,
    line: line || "wszystkie",
    vehicles: new Set(positions.map((pos) => String(pos.vehicle?.id ?? ""))).size,
    positions: positions.length,
    visits,
    committed: options.commit,
  };
}

/**
 * Przejazdy z pozycji, które są już w D1, gdy feed milczy.
 *
 * Awaria źródła (11.12.2026, ponad 4 h bez odpowiedzi) nie może kasować historii:
 * pozycje GPS są w bazie, więc jazda jest odtwarzalna. Bierzemy okno ostatnich
 * 90 minut i przepuszczamy je przez `storeStopVisits()`. Zapis jest idempotentny
 * (`stop_visits` ma klucz główny), więc powtórka nie dubluje wierszy.
 *
 * Dławik 5 minut: cron chodzi co minutę, a bez niego każdy tick czytałby ten sam
 * zakres — poprawnie, ale niepotrzebnie. Dodatkowo zapamiętujemy najnowszą
 * pozycję, którą już przetworzyliśmy: dopóki D1 nie rośnie, nie ma czego robić,
 * więc martwy feed nie generuje pracy w nieskończoność.
 */
let lastFallbackRebuildMs = 0;
let lastFallbackPositionMs = 0;
let lastFallbackVersion = 0;
const FALLBACK_REBUILD_EVERY_MS = 5 * 60_000;
/**
 * Wersja logiki odtwarzania. Zmiana w sposobie liczenia przejazdów musi
 * unieważnić „już przetworzone”, inaczej martwy feed (D1 się nie zmienia)
 * zostawia w bazie wiersze policzone starym, błędnym kodem — dokładnie tak
 * przetrwały kursy z opóźnieniami +58 min.
 */
const FALLBACK_LOGIC_VERSION = 3;

async function rebuildRecentStopVisits(db: D1Database, nowMs: number): Promise<number> {
  if (nowMs - lastFallbackRebuildMs < FALLBACK_REBUILD_EVERY_MS) return 0;
  lastFallbackRebuildMs = nowMs;
  /*
   * Zakres bierzemy z danych, nie z zegara: feed bywa martwy godzinami, więc
   * „ostatnie 90 minut od teraz” trafiałoby w pustkę. `sinceMs` to najnowsza
   * pozycja w D1 — odtwarzamy to, co naprawdę jest, i tylko ostatnie 90 minut
   * tego zapisu (starsze przejazdy już powstały albo są poza oknem cronu).
   */
  await ensurePositionSchema(db);
  await ensureVisitSchema(db);
  const newest = await db
    .prepare("SELECT MAX(observed_ms) AS lastMs FROM vehicle_position_observations")
    .first<{ lastMs: number | null }>();
  const lastMs = Number(newest?.lastMs);
  if (!Number.isFinite(lastMs) || lastMs <= 0) return 0;
  if (lastMs === lastFallbackPositionMs && lastFallbackVersion === FALLBACK_LOGIC_VERSION) return 0;
  lastFallbackPositionMs = lastMs;
  lastFallbackVersion = FALLBACK_LOGIC_VERSION;
  const summary = await rebuildStopVisits(db, {
    fromDate: formatWarsawDateId(lastMs - 3 * 3600_000).dateId,
    toDate: formatWarsawDateId(lastMs).dateId,
    line: "",
    commit: true,
    sinceMs: lastMs - 90 * 60_000,
  });
  if (summary.visits) console.log(`cron: przejazdów odtworzonych z D1 ${summary.visits}`);
  return summary.visits;
}

/* ------------------------------ Zbieracz GPS ------------------------------ */

/** `location` w źródle to `[lon, lat]` — kierunek liczymy z `{lat, lon}`. */
function positionFix(pos: RawZbiorkomPosition): { lat: number; lon: number } | null {
  const location = pos.location;
  if (!Array.isArray(location) || location.length < 2) return null;
  const [lon, lat] = location;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}

/** Klucz kursu — identyczny wzór jak `buildTripKey()` w frontendzie. */
function buildTripKey(
  pos: RawZbiorkomPosition,
  tripId: string,
  nowMs: number,
  /** Kierunek wyliczony dla linii bez `headsign` (patrz `inferTripEnds`). */
  direction = "",
): string {
  if (tripId) return tripId;
  const firstUpcoming = pos.upcomingStops?.[0];
  const slot = firstUpcoming?.scheduledDeparture
    ? Math.floor(firstUpcoming.scheduledDeparture / (30 * 60_000))
    : Math.floor(nowMs / (45 * 60_000));
  const line = String(pos.routeName ?? "").trim() || "X";
  // Bez tego slotu każdy kurs linii 30 (bez `headsign`) miał własny klucz
  // `30_dest_<slot>`. Ten sam wzór jest w `buildTripKey()` frontendu.
  const dest = String(pos.headsign ?? "").trim() || direction.trim() || "dest";
  return `${line}_${dest}_${slot}`;
}

async function pollAndStore(env: Env): Promise<{ saved: number; parsed: number }> {
  const db = getDb(env);
  if (!db) return { saved: 0, parsed: 0 };
  // Najpierw sprawdź GPS. Przy pustej lub nieaktualnej odpowiedzi nie dotykamy D1.
  let allPositions: RawZbiorkomPosition[] = [];
  let zbiorkomAnswered = false;
  try {
    const posRes = await fetch(POSITIONS_URL, {
      headers: { Accept: "application/json", "User-Agent": "Mapa2-Walbrzych-Collector/1.1" },
    });
    if (posRes.ok) {
      const payload = (await posRes.json()) as { positions?: RawZbiorkomPosition[] };
      // Odpowiedź to `{ positions: [...] }` (nie tablica i nie `vehicles`) — tak samo
      // parsuje ją `src/lib/engine/gtfsRt.ts`.
      allPositions = Array.isArray(payload?.positions) ? payload.positions : [];
      zbiorkomAnswered = true;
    }
  } catch (error) {
    console.error("cron: odczyt pozycji zbiorkom nie powiódł się", error);
  }
  // Zbiorkom pusty lub martwy → drugie źródło (ODT, organizacja 11 Wałbrzych),
  // żeby historia rosła także podczas awarii głównego feedu.
  if (!allPositions.length) {
    try {
      allPositions = await fetchOdtPositions();
    } catch (error) {
      console.error("cron: odczyt pozycji ODT nie powiódł się", error);
    }
  }
  const nowMs = Date.now();
  /*
   * Puste `positions` to nie „nic się nie dzieje”, tylko brak danych ze źródła.
   * Pozycje, które już są w D1, zostają wtedy bez przejazdów przystanków — a to
   * one są dowodem jazdy. Przetwarzamy je tym samym detektorem, więc wynik jest
   * taki, jakby przyszły na żywo. Tylko ostatnie 90 min i z dławikiem, żeby
   * awaria feedu nie zamieniła się w pętlę zapisów.
   */
  if (!allPositions.length) {
    if (zbiorkomAnswered) {
      try {
        await rebuildRecentStopVisits(db, nowMs);
      } catch (error) {
        console.error("cron: odtworzenie przejazdów z D1 nie powiodło się", error);
      }
    }
    return { saved: 0, parsed: 0 };
  }
  const list = allPositions.filter((position) => {
    const timestamp = position.timestamp;
    return (
      Boolean(String(position.vehicle?.id ?? "").trim()) &&
      !isExcludedHistoryRoute(position.routeName) &&
      typeof timestamp === "number" &&
      Number.isFinite(timestamp) &&
      timestamp >= nowMs - 120_000 &&
      timestamp <= nowMs + 30_000
    );
  });
  if (list.length === 0) return { saved: 0, parsed: allPositions.length };
  await ensureSchema(db);
  await ensurePositionSchema(db);
  // Korekty numerów: ręczne oznaczenia planisty (myBus) wygrywają ze
  // statyczną mapą, a statyczna — z auto-korektami cross-checka SIP/myBus.
  const dynamicCorrections = await loadDynamicCorrections(db);
  const manualCorrections = await loadManualVehicleCorrections(db);
  const effectiveCorrections = {
    ...dynamicCorrections,
    ...VEHICLE_ID_CORRECTIONS,
    ...manualCorrections,
  };
  const inverseCorrections = invertCorrectionMap(effectiveCorrections);
  const rtEvidence = await fetchGtfsRtEvidence();
  const tripIds = new Map<string, string>();
  for (const pos of list) {
    // Dowód GTFS-RT jest kluczowany numerem z feedu; mapa kursów — już
    // numerem fizycznym po korekcie zamienionych nadajników (wyżej).
    const feedVehicleId = String(pos.vehicle?.id ?? "").trim();
    const evidence = rtEvidence.get(feedVehicleId);
    if (isCurrentRtEvidence(evidence, pos, nowMs))
      tripIds.set(correctWithMap(effectiveCorrections, feedVehicleId), evidence!.tripId);
  }
  // Korekta zamienionych nadajników: od tego miejsca `pos.vehicle.id` jest
  // numerem fizycznego wozu, więc zapisy D1 i `raw_json` (odtwarzanie historii
  // czyta numer wozu z JSON-a) są zgodne z mapą na żywo frontendu.
  const correctedList = list.map((pos) => {
    const feedVehicleId = String(pos.vehicle?.id ?? "").trim();
    const vehicleId = correctWithMap(effectiveCorrections, feedVehicleId);
    return vehicleId === feedVehicleId
      ? pos
      : { ...pos, vehicle: { ...pos.vehicle, id: vehicleId } };
  });
  // Cross-check numeracji z SIP/myBus co ~5 minut, na SUROWYCH id z feedu
  // (przed korektą). Osobny try/catch: awaria sondy SIP nie zatrzymuje historii.
  if (new Date(nowMs).getUTCMinutes() % 5 === 0 && nowMs - lastSipPollMs >= 4 * 60_000) {
    lastSipPollMs = nowMs;
    try {
      await runMybusCrossCheck(db, env, list, nowMs);
    } catch (error) {
      console.error("sip: cross-check numeracji nie powiódł się", error);
    }
  }
  const { dateId, hour } = formatWarsawDateId(nowMs);
  const cutoffDateId = shiftDateId(dateId, -(MAX_HISTORY_DAYS - 1));
  const rawJsonCutoffDateId = shiftDateId(dateId, -(RAW_JSON_RETENTION_DAYS - 1));

  const stmt = db.prepare(
    `INSERT INTO trip_observations (
      id, date_id, hour, line, brigade, vehicle_id, destination,
      first_stop, last_stop, scheduled_start_ms, actual_start_ms,
      scheduled_end_ms, actual_end_ms, first_delay_min, last_delay_min,
      max_delay_min, first_seen_ms, last_seen_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      last_stop = excluded.last_stop,
      scheduled_end_ms = COALESCE(excluded.scheduled_end_ms, trip_observations.scheduled_end_ms),
      actual_end_ms = excluded.actual_end_ms,
      last_delay_min = excluded.last_delay_min,
      -- MAX(NULL, x) w SQLite daje NULL, więc brak pomiaru nie może wyzerować
      -- wcześniej zmierzonego opóźnienia kursu.
      max_delay_min = MAX(
        COALESCE(trip_observations.max_delay_min, excluded.max_delay_min),
        COALESCE(excluded.max_delay_min, trip_observations.max_delay_min)
      ),
      first_delay_min = COALESCE(trip_observations.first_delay_min, excluded.first_delay_min),
      last_seen_ms = excluded.last_seen_ms`,
  );

  const hourlyStmt =
    db.prepare(`INSERT INTO hourly_observations (date_id, hour, line, vehicle_id, delay_min, observed_ms)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(date_id, hour, line, vehicle_id) DO UPDATE SET
    delay_min = excluded.delay_min, observed_ms = excluded.observed_ms
    WHERE excluded.observed_ms > hourly_observations.observed_ms`);
  const positionStmt = db.prepare(`INSERT INTO vehicle_position_observations
    (vehicle_id, observed_ms, date_id, line, latitude, longitude, trip_id, brigade, delay_ms, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(vehicle_id, observed_ms) DO NOTHING`);
  // Osobne partie = osobne transakcje. Wcześniej wszystko lądowało w jednej
  // `batch`, więc jeden odrzucony wiersz (np. `NOT NULL` na opóźnieniu kursu
  // bez pomiaru) wywalał też pozycje GPS i historia stawała na kilka godzin.
  const positionBatch: D1PreparedStatement[] = [];
  const hourlyBatch: D1PreparedStatement[] = [];
  const tripBatch: D1PreparedStatement[] = [];
  for (const pos of correctedList) {
    const vehicleId = String(pos.vehicle?.id ?? "").trim();
    // Numer z feedu dla kluczy GTFS-RT: odwrotność efektywnej mapy korekty
    // (mapa jest symetryczną zamianą par numerów, więc odwracanie jest ścisłe).
    const feedVehicleId = inverseCorrections[vehicleId] ?? vehicleId;
    const line = String(pos.routeName ?? "").trim();
    if (!vehicleId) continue;

    const observedMs = Number(pos.timestamp);
    if (!Number.isFinite(observedMs) || observedMs <= 0 || observedMs > nowMs + 30_000) continue;

    const location = pos.location;
    if (
      Array.isArray(location) &&
      typeof location[0] === "number" &&
      typeof location[1] === "number" &&
      Number.isFinite(location[0]) &&
      Number.isFinite(location[1]) &&
      location[0] >= -180 &&
      location[0] <= 180 &&
      location[1] >= -90 &&
      location[1] <= 90 &&
      !(location[0] === 0 && location[1] === 0)
    ) {
      positionBatch.push(
        positionStmt.bind(
          vehicleId,
          observedMs,
          formatWarsawDateId(observedMs).dateId,
          line,
          location[1],
          location[0],
          tripIds.get(vehicleId) ?? null,
          String(pos.brigade ?? "").trim() || null,
          // Keep the raw source intact, but do not promote a placeholder zero to a measured delay.
          hasUsableDelay(pos) ? pos.delay : null,
          JSON.stringify({
            ...pos,
            _stopProximity: captureStopProximity(
              pos,
              tripIds.has(vehicleId) ? rtEvidence.get(feedVehicleId) : undefined,
              nowMs,
            ),
            _gtfsRtEvidence: tripIds.has(vehicleId)
              ? {
                  capturedMs: nowMs,
                  tripId: rtEvidence.get(feedVehicleId)!.tripId,
                  sourceMs: rtEvidence.get(feedVehicleId)!.sourceMs,
                  updateMs: rtEvidence.get(feedVehicleId)!.updateMs,
                  reportedDelaySeconds: rtEvidence.get(feedVehicleId)!.reportedDelaySeconds,
                  stopUpdates: rtEvidence.get(feedVehicleId)!.stopUpdates,
                  usableReportedDelaySeconds: usableRtDelay(
                    rtEvidence.get(feedVehicleId),
                    pos,
                    nowMs,
                  ),
                  tripUpdateBase64: rtEvidence.get(feedVehicleId)!.tripUpdateBase64,
                }
              : null,
          }),
        ),
      );
    }

    if (!line) continue;
    // GPS podaje tylko numer; bez dopasowania do rozkładu nie znamy brygady.
    const brigade = "—";
    const stops = Array.isArray(pos.upcomingStops) ? pos.upcomingStops : [];
    // Opóźnienie bywa nieznane (linia 30: `delay: 0` bez `headsign` i bez
    // rozkładu). Kurs nadal istnieje — zapisujemy go z `delay_min = NULL`,
    // zamiast gubić cały przejazd i zostawiać historię linii pustą.
    const delayUsable = hasUsableDelay(pos);
    const delayMin: number | null = delayUsable
      ? Math.round(Math.round(Number(pos.delay ?? 0) / 1000) / 60)
      : null;
    // Gdy źródło nie podaje ani kierunku, ani przystanków (linia 30), kierunek
    // liczymy z pozycji wozu względem przystanków linii, a nie zostawiamy „—”.
    const sourceHeadsign = String(pos.headsign ?? "").trim();
    const fix = positionFix(pos);
    const ends =
      sourceHeadsign || stops.length || !fix ? null : inferTripEnds(fix, lineStops(line));
    const destination = sourceHeadsign || ends?.terminus || "—";
    const firstStop = stops[0]?.name || ends?.origin || "—";
    const lastStop = stops[stops.length - 1]?.name || destination;
    const schedStart = stops[0]?.scheduledDeparture ?? null;
    const schedEnd = stops[stops.length - 1]?.scheduledDeparture ?? null;

    const tripKey = buildTripKey(pos, tripIds.get(vehicleId) ?? "", nowMs, destination);
    // Numery taborowe bywają współdzielone przez dwie brygady; ten sam slot bez
    // rozkładu (np. linia 30) sklejał wtedy dwa różne kursy w jeden wpis.
    const id = `${dateId}|${vehicleId}|${tripKey}`;

    // Zapis godzinowy tylko dla świeżego sygnału z rzeczywistą wartością opóźnienia.
    if (
      delayMin !== null &&
      typeof pos.delay === "number" &&
      Number.isFinite(pos.delay) &&
      Number.isFinite(observedMs) &&
      observedMs <= nowMs + 30_000 &&
      observedMs >= nowMs - 120_000
    ) {
      const observed = formatWarsawDateId(observedMs);
      hourlyBatch.push(
        hourlyStmt.bind(observed.dateId, observed.hour, line, vehicleId, delayMin, observedMs),
      );
    }

    tripBatch.push(
      stmt.bind(
        id,
        dateId,
        hour,
        line,
        brigade,
        vehicleId,
        destination,
        firstStop,
        lastStop,
        schedStart,
        nowMs,
        schedEnd,
        nowMs,
        delayMin,
        delayMin,
        // Ostatnia kolumna to `max_delay_min`: bez pomiaru zostaje NULL, ale gdy
        // pomiar jest, musi być liczbą jak `first_/last_delay_min`.
        statisticsDelay(delayUsable, delayMin),
        nowMs,
        nowMs,
      ),
    );
  }

  // Retencja: usuń rekordy starsze niż 30 dni (porównanie tekstowe YYYY-MM-DD jest
  // poprawne leksykalnie i korzysta z indeksu idx_trip_obs_date). Przy okazji
  // zerujemy `raw_json` starszy niż tydzień (patrz RAW_JSON_RETENTION_DAYS).
  const retentionBatch = [
    db.prepare("DELETE FROM trip_observations WHERE date_id < ?").bind(cutoffDateId),
    db.prepare("DELETE FROM hourly_observations WHERE date_id < ?").bind(cutoffDateId),
    db.prepare("DELETE FROM vehicle_position_observations WHERE date_id < ?").bind(cutoffDateId),
    db
      .prepare(
        "UPDATE vehicle_position_observations SET raw_json = '{}' WHERE date_id < ? AND raw_json != '{}'",
      )
      .bind(rawJsonCutoffDateId),
  ];

  const saved = list.length;
  // Partie są niezależne — awaria jednej nie zatrzymuje pozostałych.
  await flushBatches(db, [
    { label: "pozycje GPS", statements: positionBatch },
    { label: "obserwacje godzinowe", statements: hourlyBatch },
    { label: "kursy", statements: tripBatch },
    { label: "retencja", statements: retentionBatch },
  ]);
  // Zapis najwyżej jednej próbki na pojazd i planowany przystanek. Osobna
  // transakcja i obsługa błędów chronią istniejące serie przed awarią dodatku.
  try {
    await ensureStopSchema(db);
    const insert = db.prepare(`INSERT INTO stop_observations
      (date_id, hour, line, vehicle_id, destination, stop_name, stop_sequence, scheduled_ms, observed_ms, delay_min)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
    const details = db.prepare(`INSERT INTO stop_observation_details
      (line, vehicle_id, stop_name, stop_sequence, scheduled_ms, date_id, trip_id, brigade, latitude, longitude, delay_ms, observed_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
    const stopBatch: D1PreparedStatement[] = [];
    let stopCount = 0;
    for (const pos of correctedList) {
      const sample = stopObservationCandidate(pos, nowMs);
      if (!sample) continue;
      const observed = formatWarsawDateId(sample.observedMs);
      stopCount++;
      stopBatch.push(
        insert.bind(
          observed.dateId,
          observed.hour,
          sample.line,
          sample.vehicleId,
          sample.destination,
          sample.stopName,
          sample.sequence,
          sample.scheduledMs,
          sample.observedMs,
          sample.delayMin,
        ),
      );
      const location = Array.isArray(pos.location) ? pos.location : [];
      const lat = Number(location[1]),
        lon = Number(location[0]);
      const validLocation =
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        lat >= -90 &&
        lat <= 90 &&
        lon >= -180 &&
        lon <= 180;
      stopBatch.push(
        details.bind(
          sample.line,
          sample.vehicleId,
          sample.stopName,
          sample.sequence,
          sample.scheduledMs,
          observed.dateId,
          tripIds.get(sample.vehicleId) ?? null,
          String(pos.brigade ?? "").trim() || null,
          validLocation ? lat : null,
          validLocation ? lon : null,
          typeof pos.delay === "number" && Number.isFinite(pos.delay) ? pos.delay : null,
          sample.observedMs,
        ),
      );
    }
    stopBatch.push(
      db.prepare("DELETE FROM stop_observations WHERE date_id < ?").bind(cutoffDateId),
    );
    stopBatch.push(
      db.prepare("DELETE FROM stop_observation_details WHERE date_id < ?").bind(cutoffDateId),
    );
    for (let i = 0; i < stopBatch.length; i += D1_BATCH_CHUNK)
      await db.batch(stopBatch.slice(i, i + D1_BATCH_CHUNK));
    console.log(`cron: próbek przed przystankiem ${stopCount}`);
  } catch (error) {
    console.error("cron: zapis obserwacji przed przystankiem nie powiódł się", error);
  }
  // Przejazdy przystanków: dowód z `upcomingStops[0].sequence`, nie prognoza.
  // Osobna transakcja i własny `catch`, żeby awaria tej kolekcji nie zatrzymała historii.
  try {
    const visitCount = await storeStopVisits(db, correctedList, tripIds, cutoffDateId);
    if (visitCount) console.log(`cron: przejazdów przystanków ${visitCount}`);
  } catch (error) {
    console.error("cron: zapis przejazdów przystanków nie powiódł się", error);
  }
  return { saved: Math.max(0, saved), parsed: allPositions.length };
}

/* --------------------------------- Handler -------------------------------- */

function jsonError(status: number, message: string): Response {
  return Response.json({ ok: false, error: message }, { status, headers: CORS_HEADERS });
}

/**
 * Paginacja API historii.
 *
 * Frontend (`fetchHistoryPages()`) pobiera strony, dopóki backend podaje
 * `nextCursor`; strona bez kursora kończy zbiór. Worker **nie** zwracał kursora
 * wcale, więc przy pełnej stronie (20 000 wierszy) frontend kończył pracę
 * wyjątkiem „Brak kursora następnej strony historii” i po cichu odrzucał CAŁĄ
 * zdalną historię — zostawało lokalne IndexedDB z jednej przeglądarki. Skutek
 * widoczny w praktyce: kursy linii 30 (które są w D1, np. 05:02 i 05:10) nie
 * pojawiały się w panelu, a reszta historii była niepełna.
 *
 * Kursor to po prostu następny `offset` — dla `ORDER BY` z unikalnym ostatnim
 * kluczem (`id` w tripeach, `vehicle_id` w godzinach) strony są rozłączne.
 */
function readHistoryPage(url: URL, maxRows: number): { offset: number; limit: number } {
  // Starsze wdrożenia frontendu wysyłają `days`; limit nadal ogranicza rozmiar odpowiedzi.
  const limitParam = Number(url.searchParams.get("limit") ?? maxRows);
  const limit = Math.min(
    maxRows,
    Math.max(1, Number.isFinite(limitParam) ? Math.floor(limitParam) : maxRows),
  );
  const cursorParam = Number(url.searchParams.get("cursor") ?? NaN);
  const offsetParam = Number(url.searchParams.get("offset") ?? 0);
  const cursor = Number.isFinite(cursorParam) ? cursorParam : null;
  const raw = cursor ?? (Number.isFinite(offsetParam) ? offsetParam : 0);
  return { offset: Math.max(0, Math.floor(raw)), limit };
}

/** Dzieli wiersze na stronę `limit` i kursor następnej strony (`null` = koniec). */
function historyPage<T>(
  rows: T[] | undefined,
  offset: number,
  limit: number,
): { records: T[]; nextCursor: string | null } {
  const all = rows ?? [];
  const hasMore = all.length > limit;
  const records = hasMore ? all.slice(0, limit) : all;
  return { records, nextCursor: hasMore ? String(offset + records.length) : null };
}

/**
 * ───────────────────────── Planer nowych tras ─────────────────────────
 *
 * Trasy rysowane przez planistę (punkty = przystanki) trafiają do D1, żeby dało
 * się je udostępnić krótkim linkiem — a nie tylko w pamięci autora. Dwie zasady:
 *
 * 1. **Nic nie jest „autoryzowane” samo z siebie.** Każda trasa startuje jako
 *    `status = 'nieautoryzowana'` i publiczna lista mówi to wprost („NOWE TRASY,
 *    NIEAUTORYZOWANE”). Bez tego użytkownik mógłby pomyśleć, że to oficjalny
 *    rozkład przewoźnika.
 * 2. **Zapis wymaga klucza planisty** (`env.PLANNER_WRITE_KEY`). Link do trasy
 *    jest publiczny, klucz — nie; bez klucza API przyjmuje tylko odczyt.
 *
 * `slug` jest losowy (12 znaków base32), nie jest numerem linii: link ma się
 * dać wysłać osobno od nazwy, a odgadnięcie kolejnego nie może być trywialne.
 */

export const NEW_ROUTES_TABLE = "new_routes";
export const NEW_ROUTES_STATUS = "nieautoryzowana" as const;
/** Bez `0/O/1/I/L`, żeby slug dało się przeczytać z ekranu i przepisać. */
const SLUG_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const MAX_NEW_ROUTE_STOPS = 400;
const MAX_NEW_ROUTE_VIA_POINTS = 200;
const MAX_NEW_ROUTE_NAME = 120;
const MAX_NEW_ROUTE_NOTE = 600;
const MAX_NEW_ROUTES_RESPONSE = 50;

export interface NewRoutePoint {
  /** Nazwa przystanku z bazy — punkt zawsze jest przystankiem, nie dowolnym miejscem. */
  name: string;
  lat: number;
  lon: number;
  /** Identyfikator przystanku w bazie (do ponownego podpięcia trasy). */
  stopId?: string | null;
  /** Obsługiwany tylko na wybranych kursach. */
  sometimes?: boolean;
  /** False only for a geometry-only routing anchor; legacy stops omit it. */
  isStop?: boolean;
}

export interface NewRouteRecord {
  path?: [number, number][];
  /** Independent trimmed variant polylines for `sometimes` stops. */
  variantPaths?: VariantBranchPath[];
  /** Routing-only anchors; these never appear in the stop list. */
  viaPoints?: Array<{ lat: number; lon: number; legIndex: number }>;
  slug: string;
  groupName: string;
  line: string;
  label: string;
  note: string;
  status: string;
  points: NewRoutePoint[];
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export function newRouteSlug(length = 12): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let slug = "";
  for (const byte of bytes) slug += SLUG_ALPHABET[byte % SLUG_ALPHABET.length];
  return slug;
}

/**
 * Slug trafia do adresu i do SQL, więc akceptujemy wyłącznie własny alfabet.
 * Bez tego `?slug='; DROP…` albo `slug=../../` byłoby osobnym problemem.
 */
export function isNewRouteSlug(value: unknown): value is string {
  return typeof value === "string" && /^[2-9A-HJKMNP-Z]{6,24}$/.test(value);
}

function clampText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * Normalizacja punktów przed zapisem. Odrzucamy wszystko, co nie jest
 * przystankiem z sensownymi współrzędnymi: trasa z punktem (0, 0) albo bez
 * nazwy nie da się później pokazać na mapie ani opisać w rozkładzie.
 */
export function sanitizeNewRoutePoints(raw: unknown): NewRoutePoint[] {
  if (!Array.isArray(raw)) return [];
  const points: NewRoutePoint[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const lat = Number(entry.lat);
    const lon = Number(entry.lon);
    const name = clampText(entry.name, 120);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    if (!name) continue;
    points.push({
      name,
      lat: Math.round(lat * 1e6) / 1e6,
      lon: Math.round(lon * 1e6) / 1e6,
      stopId: typeof entry.stopId === "string" && entry.stopId.trim() ? entry.stopId.trim() : null,
      sometimes: entry.sometimes === true,
      ...(entry.isStop === false ? { isStop: false as const } : {}),
    });
    if (points.length >= MAX_NEW_ROUTE_STOPS) break;
  }
  return points;
}

export function sanitizeNewRouteViaPoints(
  raw: unknown,
  stopCount: number,
): Array<{ lat: number; lon: number; legIndex: number }> {
  if (!Array.isArray(raw) || stopCount < 2) return [];
  const viaPoints: Array<{ lat: number; lon: number; legIndex: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const lat = Number(entry.lat);
    const lon = Number(entry.lon);
    const legIndex = Number(entry.legIndex);
    if (!Number.isInteger(legIndex) || legIndex < 0 || legIndex >= stopCount - 1) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    viaPoints.push({
      lat: Math.round(lat * 1e6) / 1e6,
      lon: Math.round(lon * 1e6) / 1e6,
      legIndex,
    });
    if (viaPoints.length >= MAX_NEW_ROUTE_VIA_POINTS) break;
  }
  return viaPoints;
}

export function newRouteRowToRecord(
  row: Record<string, unknown>,
  includePath = true,
): NewRouteRecord {
  let points: NewRoutePoint[] = [];
  let path: [number, number][] | undefined;
  let variantPaths: VariantBranchPath[] = [];
  let viaPoints: Array<{ lat: number; lon: number; legIndex: number }> = [];
  try {
    const data = JSON.parse(String(row.points_json ?? "[]"));
    points = sanitizeNewRoutePoints(Array.isArray(data) ? data : data.points);
    const stopCount = points.filter((point) => point.isStop !== false).length;
    if (validPath(data.path)) path = data.path;
    if (!Array.isArray(data)) {
      viaPoints = sanitizeNewRouteViaPoints(data.viaPoints, stopCount);
      variantPaths = sanitizeVariantPaths(data.variantPaths, stopCount);
    }
  } catch {
    points = [];
    viaPoints = [];
    variantPaths = [];
  }
  return {
    slug: String(row.slug ?? ""),
    groupName: String(row.group_name ?? NEW_ROUTES_GROUP),
    line: String(row.line ?? ""),
    label: String(row.label ?? ""),
    note: String(row.note ?? ""),
    status: String(row.status ?? NEW_ROUTES_STATUS),
    points,
    // Lista kafelków nie potrzebuje geometrii. `summary=1` znacząco zmniejsza
    // odpowiedź przy trasach z tysiącami punktów; szczegóły pobierane są po slug.
    path: includePath ? path : undefined,
    ...(includePath && variantPaths.length ? { variantPaths } : {}),
    viaPoints,
    sortOrder: Math.trunc(Number(row.sort_order ?? 0)) || 0,
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  };
}

export const NEW_ROUTES_GROUP = "Nowe trasy (nieautoryzowane)";

/**
 * Schemat planera tras. `CREATE TABLE IF NOT EXISTS` jest operacją zapisu
 * w D1, więc wołamy to raz na izolat i tylko przy pierwszym użyciu tabeli.
 */
let newRoutesSchemaReady: Promise<void> | null = null;
async function ensureNewRoutesSchema(db: D1Database): Promise<void> {
  if (newRoutesSchemaReady) return newRoutesSchemaReady;
  newRoutesSchemaReady = (async () => {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS ${NEW_ROUTES_TABLE} (
          slug TEXT PRIMARY KEY,
          group_name TEXT NOT NULL,
          line TEXT NOT NULL,
          label TEXT NOT NULL,
          note TEXT NOT NULL,
          status TEXT NOT NULL,
          points_json TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
      )
      .run();
    // Existing D1 databases were created before manual card ordering existed.
    // Adding the column is idempotent across older tables and concurrent isolates.
    try {
      await db
        .prepare(`ALTER TABLE ${NEW_ROUTES_TABLE} ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`)
        .run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/duplicate column name.*sort_order/i.test(message)) throw error;
    }
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_new_routes_created ON ${NEW_ROUTES_TABLE} (created_at DESC)`,
      )
      .run();
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_new_routes_order ON ${NEW_ROUTES_TABLE} (sort_order ASC, created_at DESC)`,
      )
      .run();
  })().catch((error) => {
    // Nieudana migracja nie może zostać zapamiętana jako sukces — następne
    // żądanie spróbuje ponownie.
    newRoutesSchemaReady = null;
    throw error;
  });
  return newRoutesSchemaReady;
}

/** Klucz planisty trzymamy w sekretach Workera, nie w kodzie frontendu. */
function plannerWriteKey(env: Env): string {
  return typeof env.PLANNER_WRITE_KEY === "string" ? env.PLANNER_WRITE_KEY.trim() : "";
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = (await request.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// Public release assets only. D1 is a read-through catalog, never a ZIP store.
async function archiveResponse(url: URL, env: Env) {
  const asset = url.pathname.slice("/api/history/gtfs/".length);
  const catalog = asset === "index.json";
  if (!catalog && !/^[a-f0-9]{64}\.zip$/.test(asset)) return jsonError(404, "Nieznana paczka");
  const headers = {
    ...CORS_HEADERS,
    "Content-Type": catalog ? "application/json" : "application/zip",
    "Cache-Control": catalog ? "public, max-age=60" : "public, max-age=31536000, immutable",
  };
  const db = catalog ? env.DB : null;
  let cached: { data: string; updated: number } | null = null;
  if (db) {
    await db
      .prepare(
        "CREATE TABLE IF NOT EXISTS gtfs_catalog (id INTEGER PRIMARY KEY,data TEXT NOT NULL,updated INTEGER NOT NULL)",
      )
      .run();
    cached = await db.prepare("SELECT data,updated FROM gtfs_catalog WHERE id=1").first();
    if (cached && Date.now() - cached.updated < 300000)
      return new Response(cached.data, { headers });
  }
  const upstream = await fetch(
    `https://github.com/Drytcha/Mapa2/releases/download/gtfs-archive/${asset}`,
    { headers: { "User-Agent": "Mapa2-GTFS" }, redirect: "follow" },
  ).catch(() => null);
  if (!upstream?.ok) {
    if (cached)
      return new Response(cached.data, {
        headers: {
          ...headers,
          "X-Archive-Stale": "1",
          "Access-Control-Expose-Headers": "X-Archive-Stale",
        },
      });
    return jsonError(503, "Archiwum niedostępne");
  }
  if (!catalog)
    return new Response(upstream.body, {
      headers: { ...headers, "Content-Disposition": `attachment; filename="${asset}"` },
    });
  const data = await upstream.text();
  if (!Array.isArray(JSON.parse(data))) return jsonError(502, "Niepoprawny katalog");
  if (db)
    await db
      .prepare("INSERT OR REPLACE INTO gtfs_catalog VALUES(1,?,?)")
      .bind(data, Date.now())
      .run();
  return new Response(data, { headers });
}
async function privateLines(req: Request, env: Env, url: URL) {
  const headers = {
    ...CORS_HEADERS,
    "Cache-Control": "private, no-store",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-planner-key",
  };
  const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const key = plannerWriteKey(env);
  if (!key || !env.DB) return reply(null, 503);
  if (req.headers.get("x-planner-key") !== key) return reply(null, 401);
  const db = env.DB;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS private_lines(id TEXT PRIMARY KEY, data TEXT NOT NULL, modified INTEGER NOT NULL)",
    )
    .run();
  const id = url.searchParams.get("id");
  if (req.method === "GET") {
    if (id) {
      const row = await db
        .prepare("SELECT data FROM private_lines WHERE id=?")
        .bind(id)
        .first<{ data: string }>();
      return row ? reply(JSON.parse(row.data)) : reply(null, 404);
    }
    return reply(
      (
        await db
          .prepare(
            `SELECT id,json_extract(data,'$.line') AS line,json_extract(data,'$.variant') AS variant FROM private_lines ORDER BY modified DESC`,
          )
          .all()
      ).results ?? [],
    );
  }
  if (req.method === "DELETE" && id) {
    await db.prepare("DELETE FROM private_lines WHERE id=?").bind(id).run();
    return reply(true);
  }
  if (req.method !== "POST") return reply(null, 405);
  const p = (await readJsonBody(req)) as PrivateLine | null;
  if (!p || !validLine(p) || JSON.stringify(p).length > 1200000) return reply(null, 400);
  await db
    .prepare("INSERT OR REPLACE INTO private_lines VALUES(?,?,?)")
    .bind(p.id, JSON.stringify(p), Date.now())
    .run();
  return reply(true);
}
async function handleNewRoutes(request: Request, env: Env, url: URL): Promise<Response> {
  const db = getDb(env);
  if (!db) {
    return Response.json(
      { ok: false, error: "D1 nie jest skonfigurowana", dbConfigured: false },
      { status: 503, headers: CORS_HEADERS },
    );
  }
  await ensureNewRoutesSchema(db);

  // ── odczyt jednej trasy: to robi każdy, kto zeskanuje kod QR ──
  if (request.method === "GET") {
    const slug = url.searchParams.get("slug");
    if (!slug) {
      const summary = url.searchParams.get("summary") === "1";
      const rows = await db
        .prepare(
          `SELECT slug, group_name, line, label, note, status, points_json, sort_order, created_at, updated_at
           FROM ${NEW_ROUTES_TABLE} ORDER BY sort_order ASC, created_at DESC LIMIT ?`,
        )
        .bind(MAX_NEW_ROUTES_RESPONSE)
        .all<Record<string, unknown>>();
      const routes = (rows.results ?? []).map((row) => newRouteRowToRecord(row, !summary));
      return Response.json(
        {
          ok: true,
          dbConfigured: true,
          status: NEW_ROUTES_STATUS,
          groupName: NEW_ROUTES_GROUP,
          routes,
        },
        { headers: CORS_HEADERS },
      );
    }
    if (!isNewRouteSlug(slug)) {
      return Response.json(
        { ok: false, error: "Nieprawidłowy link trasy" },
        {
          status: 400,
          headers: CORS_HEADERS,
        },
      );
    }
    const row = await db
      .prepare(
        `SELECT slug, group_name, line, label, note, status, points_json, sort_order, created_at, updated_at
         FROM ${NEW_ROUTES_TABLE} WHERE slug = ?`,
      )
      .bind(slug)
      .first<Record<string, unknown>>();
    if (!row) {
      return Response.json(
        { ok: false, error: "Nie ma takiej trasy" },
        {
          status: 404,
          headers: CORS_HEADERS,
        },
      );
    }
    return Response.json(
      { ok: true, dbConfigured: true, route: newRouteRowToRecord(row) },
      {
        headers: CORS_HEADERS,
      },
    );
  }

  // ── zapis: tylko z kluczem planisty ──
  if (request.method === "POST" || request.method === "DELETE") {
    const expected = plannerWriteKey(env);
    const provided = request.headers.get("x-planner-key") ?? "";
    if (!expected) {
      // Brak sekretu w Workerze = zapis wyłączony. Lepiej odmówić niż przyjąć
      // dowolny klucz, bo wtedy każdy mógłby dopisywać trasy.
      return Response.json(
        { ok: false, error: "Zapis tras nie jest skonfigurowany (PLANNER_WRITE_KEY)" },
        { status: 503, headers: CORS_HEADERS },
      );
    }
    if (provided !== expected) {
      return Response.json(
        { ok: false, error: "Brak uprawnień do zapisu tras" },
        {
          status: 401,
          headers: CORS_HEADERS,
        },
      );
    }

    if (request.method === "DELETE") {
      const slug = url.searchParams.get("slug");
      if (!isNewRouteSlug(slug)) {
        return Response.json(
          { ok: false, error: "Nieprawidłowy link trasy" },
          {
            status: 400,
            headers: CORS_HEADERS,
          },
        );
      }
      await db.prepare(`DELETE FROM ${NEW_ROUTES_TABLE} WHERE slug = ?`).bind(slug).run();
      return Response.json({ ok: true, dbConfigured: true, slug }, { headers: CORS_HEADERS });
    }

    const body = await readJsonBody(request);
    if (!body) {
      return Response.json(
        { ok: false, error: "Treść żądania musi być JSON-em" },
        {
          status: 400,
          headers: CORS_HEADERS,
        },
      );
    }
    if (body.action === "reorder") {
      if (
        !Array.isArray(body.slugs) ||
        body.slugs.length < 2 ||
        body.slugs.length > MAX_NEW_ROUTES_RESPONSE ||
        !body.slugs.every(isNewRouteSlug) ||
        new Set(body.slugs).size !== body.slugs.length
      ) {
        return Response.json(
          { ok: false, error: "Nieprawidłowa kolejność tras" },
          { status: 400, headers: CORS_HEADERS },
        );
      }
      const slugs = body.slugs as string[];
      const existing = await db
        .prepare(
          `SELECT slug FROM ${NEW_ROUTES_TABLE} ORDER BY sort_order ASC, created_at DESC LIMIT ?`,
        )
        .bind(MAX_NEW_ROUTES_RESPONSE + 1)
        .all<{ slug: string }>();
      const existingSlugs = (existing.results ?? []).map((row) => row.slug);
      if (
        existingSlugs.length > MAX_NEW_ROUTES_RESPONSE ||
        existingSlugs.length !== slugs.length ||
        slugs.some((slug) => !existingSlugs.includes(slug))
      ) {
        return Response.json(
          { ok: false, error: "Lista tras zmieniła się. Odśwież ją i spróbuj ponownie." },
          { status: 409, headers: CORS_HEADERS },
        );
      }
      const orderCases = slugs.map((_, index) => `WHEN ? THEN ${index}`).join(" ");
      await db
        .prepare(
          `UPDATE ${NEW_ROUTES_TABLE} SET sort_order = CASE slug ${orderCases} ELSE sort_order END`,
        )
        .bind(...slugs)
        .run();
      return Response.json({ ok: true, dbConfigured: true }, { headers: CORS_HEADERS });
    }
    const line = clampText(body.line, 24);
    const points = sanitizeNewRoutePoints(body.points);
    const stopCount = points.filter((point) => point.isStop !== false).length;
    const viaPoints = sanitizeNewRouteViaPoints(body.viaPoints, stopCount);
    const variantPaths = sanitizeVariantPaths(body.variantPaths, stopCount);
    if (body.path !== undefined && !validPath(body.path))
      return jsonError(400, "Nieprawidłowa geometria trasy");
    const routeData: Record<string, unknown> = { points };
    if (body.path) routeData.path = body.path;
    if (viaPoints.length) routeData.viaPoints = viaPoints;
    if (variantPaths.length) routeData.variantPaths = variantPaths;
    const serializedRoute =
      body.path || viaPoints.length || variantPaths.length
        ? JSON.stringify(routeData)
        : JSON.stringify(points);
    if (!line) {
      return Response.json(
        { ok: false, error: "Podaj numer lub nazwę linii" },
        {
          status: 400,
          headers: CORS_HEADERS,
        },
      );
    }
    if (stopCount < 2) {
      return Response.json(
        { ok: false, error: "Trasa musi mieć co najmniej dwa przystanki" },
        {
          status: 400,
          headers: CORS_HEADERS,
        },
      );
    }
    const label = clampText(body.label, MAX_NEW_ROUTE_NAME) || `Linia ${line}`;
    const note = clampText(body.note, MAX_NEW_ROUTE_NOTE);
    const groupName = clampText(body.groupName, MAX_NEW_ROUTE_NAME) || NEW_ROUTES_GROUP;
    const now = Date.now();
    const requested = body.slug;
    // Edycja istniejącej trasy pod tym samym linkiem albo nowa trasa.
    const slug = isNewRouteSlug(requested) ? requested : newRouteSlug();
    const existing = isNewRouteSlug(requested)
      ? await db
          .prepare(`SELECT created_at, sort_order FROM ${NEW_ROUTES_TABLE} WHERE slug = ?`)
          .bind(slug)
          .first<{ created_at: number; sort_order: number }>()
      : null;
    const createdAt = existing?.created_at ?? now;
    await db
      .prepare(
        `INSERT INTO ${NEW_ROUTES_TABLE}
          (slug, group_name, line, label, note, status, points_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           group_name = excluded.group_name,
           line = excluded.line,
           label = excluded.label,
           note = excluded.note,
           points_json = excluded.points_json,
           updated_at = excluded.updated_at`,
      )
      .bind(
        slug,
        groupName,
        line,
        label,
        note,
        // Statusu nie da się ustawić z żądania: trasa jest nieautoryzowana,
        // dopóki ktoś nie zrobi osobnego, świadomego kroku zatwierdzenia.
        NEW_ROUTES_STATUS,
        serializedRoute,
        createdAt,
        now,
      )
      .run();
    return Response.json(
      {
        ok: true,
        dbConfigured: true,
        slug,
        route: newRouteRowToRecord({
          slug,
          group_name: groupName,
          line,
          label,
          note,
          status: NEW_ROUTES_STATUS,
          points_json: serializedRoute,
          sort_order: existing?.sort_order ?? 0,
          created_at: createdAt,
          updated_at: now,
        }),
      },
      { headers: CORS_HEADERS },
    );
  }

  return Response.json(
    { ok: false, error: "Metoda nieobsługiwana" },
    {
      status: 405,
      headers: CORS_HEADERS,
    },
  );
}

// One atomic claim per release and public IP, shared across Pages and Worker.
const salts = new WeakMap<D1Database, Promise<string>>();
async function releaseClaim(request: Request, env: Env, url: URL) {
  const headers = {
    ...CORS_HEADERS,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
  };
  const origin = request.headers.get("Origin");
  if (origin !== url.origin && origin !== "https://drytcha.github.io")
    return new Response(null, { status: 403 });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const db = env.DB,
    ip = request.headers.get("CF-Connecting-IP");
  if (
    request.method !== "POST" ||
    !db ||
    !ip ||
    url.pathname !== `/api/history/release/${majorUpdate.id}`
  )
    return Response.json({ show: false }, { headers });
  try {
    let salt = salts.get(db);
    if (!salt) {
      salt = (async () => {
        await db.prepare("CREATE TABLE IF NOT EXISTS release_seen (token TEXT PRIMARY KEY)").run();
        await db
          .prepare(
            "CREATE TABLE IF NOT EXISTS release_salt (id TEXT PRIMARY KEY, salt TEXT NOT NULL)",
          )
          .run();
        await db
          .prepare("INSERT OR IGNORE INTO release_salt VALUES (?, hex(randomblob(32)))")
          .bind(majorUpdate.id)
          .run();
        const row = await db
          .prepare("SELECT salt FROM release_salt WHERE id=?")
          .bind(majorUpdate.id)
          .first<{ salt: string }>();
        if (!row) throw new Error("Missing release salt");
        return row.salt;
      })();
      salts.set(db, salt);
    }
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${await salt}:${ip}`),
    );
    const token = btoa(String.fromCharCode(...new Uint8Array(digest)));
    const inserted = await db
      .prepare("INSERT OR IGNORE INTO release_seen(token) VALUES (?) RETURNING token")
      .bind(token)
      .first();
    return Response.json({ show: !!inserted }, { headers });
  } catch {
    salts.delete(db);
    return Response.json({ show: false }, { status: 503, headers });
  }
}

async function ensureStaffTables(db: D1Database): Promise<void> {
  try {
    await db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS staff_users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        email TEXT,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        role TEXT NOT NULL,
        display_name TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        created_at_ms INTEGER NOT NULL,
        last_login_ms INTEGER,
        settings_json TEXT
      )`),
      db.prepare(`CREATE INDEX IF NOT EXISTS idx_staff_users_username ON staff_users (username)`),
      db.prepare(`CREATE INDEX IF NOT EXISTS idx_staff_users_email ON staff_users (email)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS staff_sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        username TEXT NOT NULL,
        display_name TEXT,
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES staff_users(id) ON DELETE CASCADE
      )`),
      db.prepare(`CREATE INDEX IF NOT EXISTS idx_staff_sessions_user ON staff_sessions (user_id)`),
      db.prepare(
        `CREATE INDEX IF NOT EXISTS idx_staff_sessions_expires ON staff_sessions (expires_at_ms)`,
      ),
    ]);
  } catch (error) {
    console.warn("ensureStaffTables skipped or failed", error);
  }
  try {
    await db.prepare(`ALTER TABLE staff_users ADD COLUMN settings_json TEXT`).run();
  } catch {
    // Kolumna już istnieje
  }
}

async function handleAuthRequest(request: Request, env: Env, url: URL): Promise<Response> {
  const db = getAuthDb(env);
  if (!db) {
    return Response.json(
      { ok: false, error: "Baza danych D1 nie jest podłączona." },
      { status: 503, headers: CORS_HEADERS },
    );
  }

  const authHeaders = {
    ...CORS_HEADERS,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, x-staff-token",
    "Cache-Control": "no-store",
  };

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: authHeaders });
  }

  await ensureStaffTables(db);

  // POST /api/auth/login
  if (url.pathname === "/api/auth/login" && request.method === "POST") {
    try {
      const body = ((await request.json().catch(() => ({}))) || {}) as {
        username?: string;
        password?: string;
      };
      const result = await authenticateStaffUser(db, body.username ?? "", body.password ?? "");
      return Response.json(result, {
        status: result.ok ? 200 : 401,
        headers: authHeaders,
      });
    } catch (error) {
      console.error("auth login error", error);
      return Response.json(
        { ok: false, error: "Błąd serwera podczas logowania." },
        { status: 500, headers: authHeaders },
      );
    }
  }

  // GET /api/auth/verify (lub /api/auth/me)
  if (
    (url.pathname === "/api/auth/verify" || url.pathname === "/api/auth/me") &&
    request.method === "GET"
  ) {
    const authHeader = request.headers.get("Authorization") ?? "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : (request.headers.get("x-staff-token") ?? url.searchParams.get("token") ?? "");
    const session = await verifyStaffSession(db, token);
    if (!session) {
      return Response.json(
        { ok: false, error: "Sesja wygasła lub jest nieprawidłowa." },
        { status: 401, headers: authHeaders },
      );
    }
    return Response.json({ ok: true, session }, { status: 200, headers: authHeaders });
  }

  // POST /api/auth/logout
  if (url.pathname === "/api/auth/logout" && request.method === "POST") {
    const authHeader = request.headers.get("Authorization") ?? "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : (request.headers.get("x-staff-token") ?? "");
    await logoutStaffSession(db, token);
    return Response.json({ ok: true }, { status: 200, headers: authHeaders });
  }

  // POST /api/auth/change-password
  if (url.pathname === "/api/auth/change-password" && request.method === "POST") {
    const authHeader = request.headers.get("Authorization") ?? "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : (request.headers.get("x-staff-token") ?? "");
    const session = await verifyStaffSession(db, token);
    if (!session) {
      return Response.json(
        { ok: false, error: "Brak autoryzacji do zmiany hasła." },
        { status: 401, headers: authHeaders },
      );
    }
    const body = ((await request.json().catch(() => ({}))) || {}) as {
      oldPassword?: string;
      newPassword?: string;
    };
    const result = await changeStaffPassword(
      db,
      session.userId,
      body.oldPassword ?? "",
      body.newPassword ?? "",
    );
    return Response.json(result, {
      status: result.ok ? 200 : 400,
      headers: authHeaders,
    });
  }

  // ── Ustawienia i ulubione użytkownika (synchronizacja z kontem w D1) ──
  if (url.pathname === "/api/auth/settings") {
    const authHeader = request.headers.get("Authorization") ?? "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : (request.headers.get("x-staff-token") ?? "");
    const session = await verifyStaffSession(db, token);
    if (!session) {
      return Response.json(
        { ok: false, error: "Wymagane logowanie do synchronizacji ustawień." },
        { status: 401, headers: authHeaders },
      );
    }

    if (request.method === "GET") {
      const settings = (await getUserSettings(db, session.userId)) || session.settings || {};
      return Response.json({ ok: true, settings }, { headers: authHeaders });
    }

    if (request.method === "PUT" || request.method === "POST" || request.method === "PATCH") {
      const body = ((await request.json().catch(() => ({}))) || {}) as {
        settings?: Record<string, unknown>;
        [key: string]: unknown;
      };
      const incoming =
        body.settings && typeof body.settings === "object" ? body.settings : { ...body };
      delete incoming.settings;

      const current = (await getUserSettings(db, session.userId)) || {};
      const merged = { ...current, ...incoming };
      const saved = await saveUserSettings(db, session.userId, merged);
      return Response.json(
        { ok: saved, settings: merged },
        { status: saved ? 200 : 500, headers: authHeaders },
      );
    }
  }
  // ── Zarządzanie kontami użytkowników (administrator / planista) ──
  if (url.pathname === "/api/auth/users" || url.pathname.startsWith("/api/auth/users/")) {
    const authHeader = request.headers.get("Authorization") ?? "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : (request.headers.get("x-staff-token") ?? "");
    const session = await verifyStaffSession(db, token);
    if (!session || !isAdministratorStaffRole(session.role)) {
      return Response.json(
        { ok: false, error: "Dostęp tylko dla administratora." },
        { status: 403, headers: authHeaders },
      );
    }

    // GET /api/auth/users — lista kont
    if (request.method === "GET") {
      const users = await listStaffUsers(db);
      return Response.json({ ok: true, users }, { status: 200, headers: authHeaders });
    }

    // POST /api/auth/users — tworzenie nowego konta
    if (request.method === "POST") {
      const body = ((await request.json().catch(() => ({}))) || {}) as {
        username?: string;
        email?: string;
        password?: string;
        role?: StaffRole;
        displayName?: string;
      };
      const result = await createStaffUser(db, {
        username: body.username ?? "",
        email: body.email ?? null,
        password: body.password ?? "",
        role: body.role ?? "dyspozytor",
        displayName: body.displayName ?? null,
      });
      return Response.json(result, {
        status: result.ok ? 201 : 400,
        headers: authHeaders,
      });
    }

    // PATCH /api/auth/users — aktualizacja (rola, aktywność, dane, reset hasła)
    if (request.method === "PATCH") {
      const body = ((await request.json().catch(() => ({}))) || {}) as {
        userId?: string;
        active?: boolean;
        role?: StaffRole;
        displayName?: string;
        email?: string;
        newPassword?: string;
      };
      const targetId = body.userId || url.pathname.split("/").pop() || "";
      if (!targetId || targetId === "users") {
        return Response.json(
          { ok: false, error: "Brak identyfikatora użytkownika." },
          { status: 400, headers: authHeaders },
        );
      }
      const result = await updateStaffUser(db, targetId, {
        active: body.active,
        role: body.role,
        displayName: body.displayName,
        email: body.email,
        newPassword: body.newPassword,
      });
      return Response.json(result, {
        status: result.ok ? 200 : 400,
        headers: authHeaders,
      });
    }

    // DELETE /api/auth/users — usunięcie konta
    if (request.method === "DELETE") {
      const targetId =
        (url.searchParams.get("userId") ?? "").trim() || (url.pathname.split("/").pop() ?? "");
      if (!targetId || targetId === "users") {
        return Response.json(
          { ok: false, error: "Brak identyfikatora użytkownika." },
          { status: 400, headers: authHeaders },
        );
      }
      const result = await deleteStaffUser(db, targetId);
      return Response.json(result, {
        status: result.ok ? 200 : 400,
        headers: authHeaders,
      });
    }
  }

  return Response.json(
    { ok: false, error: "Nieznany endpoint autoryzacji." },
    { status: 404, headers: authHeaders },
  );
}

export const WEEKLY_STAFF_LOGOUT_CRON = "0 3 * * 1";

export default {
  async scheduled(event: { cron?: string; scheduledTime?: number }, env: Env): Promise<void> {
    const authDb = getAuthDb(env);
    if (authDb && event.cron === WEEKLY_STAFF_LOGOUT_CRON) {
      try {
        await ensureStaffTables(authDb);
        // Cutoff chroni nowe logowania przed powtórzeniem tego samego zdarzenia.
        const removed = await logoutStaffSessionsBefore(authDb, event.scheduledTime ?? Date.now());
        console.log(`cron: cotygodniowe wylogowanie, usuniętych sesji ${removed}`);
      } catch (error) {
        // Nie wolno cicho zostawić aktywnych sesji po nieudanym cotygodniowym jobie.
        console.error("cron: cotygodniowe wylogowanie nie powiodło się", error);
      }
    }
    try {
      const { saved, parsed } = await pollAndStore(env);
      if (authDb && saved > 0) {
        await purgeExpiredStaffSessions(authDb);
      }
      // Logi w panelu Cloudflare (Workers & Pages → mapa2 → Logs → Cron).
      console.log(`cron: pozycji ${parsed}, zapisanych kursów ${saved}`);
    } catch (error) {
      // Bez tego cron wywala się cicho i historia po prostu przestaje rosnąć.
      console.error("cron: zbieranie GPS nie powiodło się", error);
    }
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/auth/")) {
      return handleAuthRequest(request, env, url);
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/history/gtfs/"))
      return archiveResponse(url, env).catch(() => jsonError(503, "Archiwum niedostępne"));
    if (request.method === "GET" && url.pathname === "/api/vehicle-corrections") {
      const db = getDb(env);
      if (!db) return Response.json({}, { headers: CORS_HEADERS });
      return vehicleCorrectionsResponse(db).catch(() =>
        Response.json({}, { headers: CORS_HEADERS }),
      );
    }
    if (url.pathname === "/api/vehicle-number-overrides") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            ...CORS_HEADERS,
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, x-staff-token",
            "Cache-Control": "no-store",
          },
        });
      }
      if (request.method === "GET") {
        const db = getDb(env);
        if (!db)
          return Response.json([], {
            headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=60" },
          });
        return vehicleNumberOverridesResponse(db).catch(() =>
          Response.json([], {
            headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=60" },
          }),
        );
      }
      if (request.method === "POST" || request.method === "DELETE") {
        return vehicleNumberOverrideWrite(request, env).catch(() =>
          jsonError(503, "D1 unavailable"),
        );
      }
      return jsonError(405, "Method not allowed");
    }
    if (request.method === "GET" && url.pathname === "/api/mybus-status") {
      const db = getDb(env);
      if (!db) return jsonError(503, "D1 unavailable");
      return mybusStatusResponse(db).catch(() => jsonError(503, "D1 unavailable"));
    }
    if (url.pathname === "/api/brigade-operator-overrides") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            ...CORS_HEADERS,
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, x-staff-token",
            "Cache-Control": "no-store",
          },
        });
      }
      if (request.method === "GET") {
        const db = getDb(env);
        if (!db)
          return Response.json([], {
            headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=60" },
          });
        return brigadeOverridesResponse(db).catch(() =>
          Response.json([], {
            headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=60" },
          }),
        );
      }
      if (request.method === "POST" || request.method === "DELETE") {
        return brigadeOverrideWrite(request, env).catch(() => jsonError(503, "D1 unavailable"));
      }
      return jsonError(405, "Method not allowed");
    }
    if (url.pathname.startsWith("/api/history/release/")) return releaseClaim(request, env, url);

    if (request.method === "OPTIONS" && url.pathname.startsWith("/api/history")) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/api/new-routes/private")
      return privateLines(request, env, url).catch(() => jsonError(503, "D1 unavailable"));
    if (url.pathname === "/api/new-routes") {
      if (request.method === "OPTIONS")
        return new Response(null, {
          status: 204,
          headers: {
            ...CORS_HEADERS,
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, x-planner-key",
          },
        });
      try {
        return await handleNewRoutes(request, env, url);
      } catch (error) {
        console.error("planer tras: żądanie nie powiodło się", error);
        return jsonError(503, "Planer tras: D1 unavailable");
      }
    }
    /*
     * Odtworzenie przejazdów przystanków z pozycji, które **już są w D1**.
     *
     * Powód: zbieracz zapisuje pozycje od początku, ale do 12.12.2026 przejazdy
     * linii 30 nie powstawały (brak kursu i `upcomingStops` w feedzie). Gdy
     * źródło pozycji leży, crona nie ma z czego czytać, a historia jest pusta —
     * mimo że GPS w bazie jest. Ten endpoint przepuszcza zapisane pozycje przez
     * ten sam detektor, co cron, więc wynik jest identyczny z zapisem na żywo.
     *
     * Wymaga klucza (`x-history-rebuild-key`), bo to zapis do D1. Idempotentny:
     * `stop_visits` ma klucz główny, więc powtórzenie nie dubluje wierszy.
     */
    if (url.pathname === "/api/history/rebuild") {
      const db = getDb(env);
      if (!db)
        return Response.json(
          { ok: false, dbConfigured: false },
          { status: 503, headers: CORS_HEADERS },
        );
      const expected =
        typeof env.HISTORY_REBUILD_KEY === "string" ? env.HISTORY_REBUILD_KEY.trim() : "";
      const provided = request.headers.get("x-history-rebuild-key") ?? "";
      if (!expected)
        return jsonError(503, "Odtwarzanie historii nie jest skonfigurowane (HISTORY_REBUILD_KEY)");
      // Porównanie o stałym czasie — klucz nie może wyciekać przez czas odpowiedzi.
      if (!safeEqual(provided, expected)) return jsonError(401, "Brak uprawnień do odtworzenia");
      try {
        const summary = await rebuildStopVisits(db, {
          fromDate: (url.searchParams.get("from") ?? "").trim(),
          toDate: (url.searchParams.get("to") ?? "").trim(),
          line: (url.searchParams.get("line") ?? "").trim(),
          commit: url.searchParams.get("commit") === "1",
        });
        return Response.json({ ok: true, ...summary }, { headers: CORS_HEADERS });
      } catch (error) {
        console.error("historia: odtworzenie przejazdów nie powiodło się", error);
        return jsonError(503, "Odtworzenie historii nie powiodło się");
      }
    }

    if (url.pathname === "/api/history/health") {
      const db = getDb(env);
      if (!db) {
        return Response.json(
          { ok: true, dbConfigured: false, retentionDays: MAX_HISTORY_DAYS },
          { headers: CORS_HEADERS },
        );
      }
      try {
        await ensureSchema(db);
        await ensurePositionSchema(db);
        await ensureStopSchema(db);
        await ensureVisitSchema(db);
        const row = await db
          .prepare(
            `SELECT (SELECT COUNT(*) FROM trip_observations) AS cnt,
              (SELECT MAX(observed_ms) FROM vehicle_position_observations) AS last`,
          )
          .first<{ cnt: number; last: number | null }>();
        const sinceMs = Date.now() - 24 * 60 * 60_000;
        const lineCoverage = await db
          .prepare(
            `SELECT p.line AS line,
              COUNT(*) AS gpsFixes,
              MAX(p.observed_ms) AS lastGpsMs,
              (SELECT COUNT(*) FROM stop_visits v
               WHERE v.line = p.line AND v.observed_ms >= ?) AS stopEvents
             FROM vehicle_position_observations p
             WHERE p.observed_ms >= ?
             GROUP BY p.line ORDER BY p.line`,
          )
          .bind(sinceMs, sinceMs)
          .all<{ line: string; gpsFixes: number; lastGpsMs: number | null; stopEvents: number }>();
        // Wiek najnowszej pozycji to najprostszy alarm: gdy kolektor stanie,
        // `lastWriteAgeMs` rośnie, mimo że `ok: true` i `dbConfigured: true`.
        const lastPositionMs = typeof row?.last === "number" ? row.last : null;
        return Response.json(
          {
            ok: true,
            dbConfigured: true,
            count: row?.cnt ?? 0,
            retentionDays: MAX_HISTORY_DAYS,
            lastPositionMs,
            lastWriteAgeMs: lastPositionMs === null ? null : Date.now() - lastPositionMs,
            coverage24h: (lineCoverage.results ?? []).map((entry) => ({
              line: entry.line,
              gpsFixes: entry.gpsFixes,
              lastGpsMs: entry.lastGpsMs,
              stopEvents: entry.stopEvents,
              missingStopEvents: entry.gpsFixes > 0 && entry.stopEvents === 0,
            })),
          },
          { headers: CORS_HEADERS },
        );
      } catch (error) {
        console.error("health: zapytanie do D1 nie powiodło się", error);
        return jsonError(503, "D1 unavailable");
      }
    }

    if (url.pathname === "/api/history/positions") {
      const db = getDb(env);
      if (!db)
        return Response.json({ records: [], dbConfigured: false }, { headers: CORS_HEADERS });
      const vehicle = (url.searchParams.get("vehicle") ?? "").trim();
      // `line` jest opcjonalne: ten sam wóz jeździ kilkoma liniami w ciągu dnia,
      // a karta kursu potrzebuje tylko jednej. Bez parametru zachowanie jak dotąd.
      const requestedLine = (url.searchParams.get("line") ?? "").trim();
      if (requestedLine.length > 100) return jsonError(400, "Invalid line");
      const date = url.searchParams.get("date") ?? "";
      const parsed = new Date(`${date}T12:00:00Z`);
      const today = formatWarsawDateId(Date.now()).dateId;
      const earliest = shiftDateId(today, -(MAX_HISTORY_DAYS - 1));
      if (
        !vehicle ||
        vehicle.length > 100 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== date ||
        date < earliest ||
        date > today
      )
        return jsonError(400, "Invalid vehicle or date");
      const offsetParam = Number(url.searchParams.get("offset") ?? 0);
      const offset = Number.isFinite(offsetParam) ? Math.max(0, Math.floor(offsetParam)) : 0;
      const limit = 2000;
      const fromParam = Number(url.searchParams.get("fromMs") ?? 0);
      if (!Number.isFinite(fromParam) || fromParam < 0 || fromParam > Date.now() + 30_000)
        return jsonError(400, "Invalid fromMs");
      const compact = url.searchParams.get("compact") === "1";
      try {
        await ensurePositionSchema(db);
        const rows = await db
          .prepare(
            `SELECT vehicle_id AS vehicleId, observed_ms AS observedMs,
          date_id AS dateId, line, latitude, longitude, trip_id AS tripId, brigade, delay_ms AS delayMs${compact ? "" : ", raw_json AS rawJson"}
          FROM vehicle_position_observations WHERE vehicle_id = ? AND date_id = ? AND observed_ms >= ?
            AND (? = '' OR UPPER(TRIM(line)) = ?) AND ${historyRouteSql("line")}
          ORDER BY observed_ms ASC LIMIT ? OFFSET ?`,
          )
          .bind(
            vehicle,
            date,
            fromParam,
            requestedLine.toUpperCase(),
            requestedLine.toUpperCase(),
            limit,
            offset,
          )
          .all();
        return Response.json(
          { records: rows.results ?? [], dbConfigured: true, limit },
          { headers: { ...CORS_HEADERS, "Cache-Control": historyCacheControl(date, today) } },
        );
      } catch (error) {
        console.error("positions: D1 unavailable", error);
        return jsonError(503, "D1 unavailable");
      }
    }

    if (url.pathname === "/api/history/stops") {
      const db = getDb(env);
      if (!db)
        return Response.json({ records: [], dbConfigured: false }, { headers: CORS_HEADERS });
      const line = (url.searchParams.get("line") ?? "").trim();
      const vehicle = (url.searchParams.get("vehicle") ?? "").trim();
      if ((!line && !vehicle) || line.length > 100 || vehicle.length > 100)
        return jsonError(400, "Select line or vehicle");
      const today = formatWarsawDateId(Date.now()).dateId;
      const earliest = shiftDateId(today, -(MAX_HISTORY_DAYS - 1));
      const from = url.searchParams.get("from") ?? earliest;
      const to = url.searchParams.get("to") ?? today;
      const validDate = (value: string) =>
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(`${value}T12:00:00Z`)) &&
        new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
      if (!validDate(from) || !validDate(to) || from > to)
        return jsonError(400, "Invalid date range");
      const offsetParam = Number(url.searchParams.get("offset") ?? 0);
      const offset = Number.isFinite(offsetParam) ? Math.max(0, Math.floor(offsetParam)) : 0;
      try {
        await ensureStopSchema(db);
        const rows = await db
          .prepare(
            `SELECT s.date_id AS dateId, s.hour, s.line, s.vehicle_id AS vehicleId,
          s.destination, s.stop_name AS stopName, s.stop_sequence AS sequence, s.scheduled_ms AS scheduledMs,
          s.observed_ms AS observedMs, s.delay_min AS delayMin, d.trip_id AS tripId,
          d.brigade, d.latitude, d.longitude, d.delay_ms AS delayMs FROM stop_observations s
          LEFT JOIN stop_observation_details d ON s.line=d.line AND s.vehicle_id=d.vehicle_id AND s.stop_name=d.stop_name
            AND s.stop_sequence=d.stop_sequence AND s.scheduled_ms=d.scheduled_ms AND s.observed_ms=d.observed_ms
          WHERE s.date_id >= ? AND s.date_id <= ? AND (? = '' OR s.line = ?) AND (? = '' OR s.vehicle_id = ?) AND ${historyRouteSql("s.line")}
          ORDER BY s.date_id DESC, s.observed_ms DESC, s.line, s.vehicle_id, s.stop_name, s.stop_sequence, s.scheduled_ms LIMIT ? OFFSET ?`,
          )
          .bind(
            from > earliest ? from : earliest,
            to < today ? to : today,
            line,
            line,
            vehicle,
            vehicle,
            MAX_ROWS_PER_RESPONSE,
            offset,
          )
          .all();
        return Response.json(
          { records: rows.results ?? [], dbConfigured: true, limit: MAX_ROWS_PER_RESPONSE },
          { headers: { ...CORS_HEADERS, "Cache-Control": historyCacheControl(to, today) } },
        );
      } catch (error) {
        console.error("stops: D1 unavailable", error);
        return jsonError(503, "D1 unavailable");
      }
    }

    if (url.pathname === "/api/history/visits") {
      const db = getDb(env);
      if (!db)
        return Response.json({ records: [], dbConfigured: false }, { headers: CORS_HEADERS });
      const line = (url.searchParams.get("line") ?? "").trim();
      const vehicle = (url.searchParams.get("vehicle") ?? "").trim();
      if ((!line && !vehicle) || line.length > 100 || vehicle.length > 100)
        return jsonError(400, "Select line or vehicle");
      const today = formatWarsawDateId(Date.now()).dateId;
      const earliest = shiftDateId(today, -(MAX_HISTORY_DAYS - 1));
      const from = url.searchParams.get("from") ?? earliest;
      const to = url.searchParams.get("to") ?? today;
      const validDate = (value: string) =>
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(`${value}T12:00:00Z`)) &&
        new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
      if (!validDate(from) || !validDate(to) || from > to)
        return jsonError(400, "Invalid date range");
      const offsetParam = Number(url.searchParams.get("offset") ?? 0);
      const offset = Number.isFinite(offsetParam) ? Math.max(0, Math.floor(offsetParam)) : 0;
      try {
        await ensureVisitSchema(db);
        const rows = await db
          .prepare(
            `SELECT date_id AS dateId, hour, line, vehicle_id AS vehicleId, trip_id AS tripId,
          stop_sequence AS sequence, stop_name AS stopName, scheduled_ms AS scheduledMs,
          observed_ms AS observedMs, arrived_ms AS arrivedMs, departed_ms AS departedMs,
          window_from_ms AS windowFromMs, window_to_ms AS windowToMs, dwell_s AS dwellS,
          delay_min AS delayMin, method
          FROM stop_visits
          WHERE date_id >= ? AND date_id <= ? AND (? = '' OR line = ?) AND (? = '' OR vehicle_id = ?)
            AND ${historyRouteSql("line")}
          ORDER BY date_id DESC, observed_ms DESC, line, vehicle_id, stop_sequence
          LIMIT ? OFFSET ?`,
          )
          .bind(
            from > earliest ? from : earliest,
            to < today ? to : today,
            line,
            line,
            vehicle,
            vehicle,
            MAX_ROWS_PER_RESPONSE,
            offset,
          )
          .all();
        return Response.json(
          { records: rows.results ?? [], dbConfigured: true, limit: MAX_ROWS_PER_RESPONSE },
          { headers: { ...CORS_HEADERS, "Cache-Control": historyCacheControl(to, today) } },
        );
      } catch (error) {
        console.error("visits: D1 unavailable", error);
        return jsonError(503, "D1 unavailable");
      }
    }

    if (url.pathname === "/api/history/hours") {
      const db = getDb(env);
      if (!db)
        return Response.json({ records: [], dbConfigured: false }, { headers: CORS_HEADERS });
      try {
        await ensureSchema(db);
        const daysParam = Number(url.searchParams.get("days") ?? MAX_HISTORY_DAYS);
        const days = Math.min(
          MAX_HISTORY_DAYS,
          Math.max(1, Number.isFinite(daysParam) ? Math.floor(daysParam) : MAX_HISTORY_DAYS),
        );
        const page = readHistoryPage(url, MAX_ROWS_PER_RESPONSE);
        const date = shiftDateId(formatWarsawDateId(Date.now()).dateId, -(days - 1));
        const limit = page.limit;
        // Jedno wiersze więcej niż `limit` — dzięki temu wiemy, czy jest
        // następna strona, nawet gdy `offset` wyjdzie poza zbiór.
        const result = await db
          .prepare(
            `SELECT date_id as dateId, hour, line, vehicle_id as vehicleId,
          delay_min as delayMin, observed_ms as observedMs FROM hourly_observations
          WHERE date_id >= ? AND ${historyRouteSql("line")} ORDER BY date_id DESC, hour DESC, line, vehicle_id LIMIT ? OFFSET ?`,
          )
          .bind(date, limit + 1, page.offset)
          .all();
        const { records, nextCursor } = historyPage(result.results, page.offset, limit);
        return Response.json(
          { records, nextCursor, dbConfigured: true, limit },
          { headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } },
        );
      } catch (error) {
        console.error("hours: D1 unavailable", error);
        return jsonError(503, "D1 unavailable");
      }
    }

    if (url.pathname === "/api/history/trips") {
      const db = getDb(env);
      if (!db) {
        return Response.json({ records: [], dbConfigured: false }, { headers: CORS_HEADERS });
      }
      try {
        await ensureSchema(db);
        const daysParam = Number(url.searchParams.get("days") ?? MAX_HISTORY_DAYS);
        const days = Math.min(
          MAX_HISTORY_DAYS,
          Math.max(1, Number.isFinite(daysParam) ? daysParam : MAX_HISTORY_DAYS),
        );
        const page = readHistoryPage(url, MAX_ROWS_PER_RESPONSE);
        const { limit, offset } = page;
        const { dateId } = formatWarsawDateId(Date.now());
        const retentionStart = shiftDateId(dateId, -(MAX_HISTORY_DAYS - 1));
        const requestedFrom = url.searchParams.get("from");
        const requestedTo = url.searchParams.get("to");
        const validDate = (value: string | null): value is string => {
          if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const date = new Date(`${value}T12:00:00Z`);
          return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
        };
        if (
          (requestedFrom && !validDate(requestedFrom)) ||
          (requestedTo && !validDate(requestedTo))
        )
          return jsonError(400, "Invalid date");
        const minDateId = requestedFrom
          ? requestedFrom > retentionStart
            ? requestedFrom
            : retentionStart
          : shiftDateId(dateId, -(days - 1));
        const maxDateId = requestedTo && requestedTo < dateId ? requestedTo : dateId;

        const res = await db
          .prepare(
            `SELECT
              id, date_id as dateId, hour, line, brigade, vehicle_id as vehicleId,
              destination, first_stop as firstStop, last_stop as lastStop,
              scheduled_start_ms as scheduledStartMs, actual_start_ms as actualStartMs,
              scheduled_end_ms as scheduledEndMs, actual_end_ms as actualEndMs,
              first_delay_min as firstDelayMin, last_delay_min as lastDelayMin,
              max_delay_min as maxDelayMin, first_seen_ms as firstSeenMs, last_seen_ms as lastSeenMs
            FROM trip_observations
            WHERE date_id >= ? AND date_id <= ? AND ${historyRouteSql("line")}
            ORDER BY first_seen_ms DESC, id DESC
            LIMIT ? OFFSET ?`,
          )
          // Jedno wiersze więcej niż `limit` — z tego wynika kursor następnej strony.
          .bind(minDateId, maxDateId, limit + 1, offset)
          .all();
        const { records, nextCursor } = historyPage(res.results, offset, limit);

        return Response.json(
          { records, nextCursor, dbConfigured: true, days, limit },
          {
            headers: {
              ...CORS_HEADERS,
              "Cache-Control": historyCacheControl(maxDateId, dateId, "public, max-age=30"),
            },
          },
        );
      } catch (error) {
        console.error("trips: zapytanie do D1 nie powiodło się", error);
        return jsonError(503, "D1 unavailable");
      }
    }

    if (env.ASSETS) {
      const response = await env.ASSETS.fetch(request);
      // SPA fallback potrafi zwrócić index.html (200) dla usuniętego chunka.
      // Nie wolno udawać, że HTML jest plikiem skryptu lub stylu.
      if (
        url.pathname.startsWith("/assets/") &&
        response.ok &&
        /text\/html/i.test(response.headers.get("content-type") ?? "")
      ) {
        return new Response("Asset unavailable", {
          status: 404,
          headers: { "Cache-Control": "no-store" },
        });
      }
      return response;
    }
    return new Response("Not Found", { status: 404 });
  },
};
