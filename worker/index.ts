/**
 * Cloudflare Worker:
 * 1. Cron (co 2 min): pobiera GPS z zbiorkom.live i zapisuje obserwacje kursów w D1 (retencja 90 dni).
 * 2. API (/api/history/trips, /api/history/health): udostępnia wspólną historię dla wszystkich użytkowników.
 * 3. Assets: serwuje zbudowaną aplikację z ./dist.
 */

const MAX_HISTORY_DAYS = 90;
const VEHICLES_URL =
  "https://api.zbiorkom.live/api6-open/walbrzych/positions/16.00,50.55,16.60,50.95";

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
  ASSETS?: { fetch(request: Request): Promise<Response> };
}

interface RawZbiorkomVehicle {
  vehicle?: { id?: string | number };
  vehicleId?: string | number;
  id?: string | number;
  routeName?: string;
  line?: string;
  brigade?: string;
  tripId?: string;
  headsign?: string;
  delay?: number;
  delaySeconds?: number;
  upcomingStops?: Array<{
    name?: string;
    scheduledDeparture?: number;
  }>;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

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

async function ensureSchema(db: D1Database): Promise<void> {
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
        first_delay_min INTEGER NOT NULL,
        last_delay_min INTEGER NOT NULL,
        max_delay_min INTEGER NOT NULL,
        first_seen_ms INTEGER NOT NULL,
        last_seen_ms INTEGER NOT NULL
      )`,
    )
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_trip_obs_date ON trip_observations (date_id)")
    .run();
}

async function pollAndStore(env: Env): Promise<{ saved: number }> {
  const db = env.DB;
  if (!db) throw new Error("Brak bindingu D1 DB — zbieracz historii nie działa");
  await ensureSchema(db);

  const res = await fetch(VEHICLES_URL, {
    headers: { Accept: "application/json", "User-Agent": "Mapa2-Walbrzych-Collector/1.0" },
  });
  if (!res.ok) throw new Error(`Błąd źródła GPS: HTTP ${res.status}`);

  const payload = (await res.json()) as unknown;
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as { positions?: unknown }).positions)
  ) {
    throw new Error("Nieprawidłowa odpowiedź źródła GPS: brak positions");
  }
  const list = (payload as { positions: RawZbiorkomVehicle[] }).positions;

  const nowMs = Date.now();
  const { dateId, hour } = formatWarsawDateId(nowMs);
  const cutoffDateId = shiftDateId(dateId, -(MAX_HISTORY_DAYS - 1));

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
      max_delay_min = MAX(trip_observations.max_delay_min, excluded.max_delay_min),
      last_seen_ms = excluded.last_seen_ms`,
  );

  const batch: D1PreparedStatement[] = [];
  for (const v of list) {
    const vehicleId = String(v.vehicle?.id ?? v.vehicleId ?? v.id ?? "").trim();
    const line = String(v.routeName ?? v.line ?? "").trim();
    if (!vehicleId || !line) continue;

    const brigade = String(v.brigade ?? "—").trim() || "—";
    const destination = String(v.headsign ?? "—").trim() || "—";
    const delaySec =
      typeof v.delaySeconds === "number"
        ? v.delaySeconds
        : typeof v.delay === "number"
          ? v.delay / 1000
          : 0;
    const delayMin = Math.round(delaySec / 60);
    const firstStop = v.upcomingStops?.[0]?.name || "—";
    const lastStop = v.upcomingStops?.[v.upcomingStops.length - 1]?.name || destination || "—";
    const schedStart = v.upcomingStops?.[0]?.scheduledDeparture ?? null;
    const schedEnd = v.upcomingStops?.[v.upcomingStops.length - 1]?.scheduledDeparture ?? null;
    const slot = schedEnd ?? Math.floor(nowMs / (45 * 60_000));
    const tripKey = v.tripId || `${line}_${destination}_${slot}`;
    const id = `${dateId}|${vehicleId}|${tripKey}`;

    batch.push(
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
        delayMin,
        nowMs,
        nowMs,
      ),
    );
  }

  // Usuń rekordy starsze niż 90 dni (3 miesiące)
  batch.push(db.prepare("DELETE FROM trip_observations WHERE date_id < ?").bind(cutoffDateId));

  if (batch.length > 0) {
    await db.batch(batch);
  }
  return { saved: Math.max(0, batch.length - 1) };
}

export default {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await pollAndStore(env);
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS" && url.pathname.startsWith("/api/history")) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/api/history/health") {
      const db = env.DB;
      if (!db) {
        return Response.json(
          { ok: false, dbConfigured: false, retentionDays: MAX_HISTORY_DAYS },
          { headers: CORS_HEADERS },
        );
      }
      await ensureSchema(db);
      const row = await db.prepare("SELECT COUNT(*) as cnt FROM trip_observations").first<{
        cnt: number;
      }>();
      return Response.json(
        { ok: true, dbConfigured: true, count: row?.cnt ?? 0, retentionDays: MAX_HISTORY_DAYS },
        { headers: CORS_HEADERS },
      );
    }

    if (url.pathname === "/api/history/trips") {
      const db = env.DB;
      if (!db) {
        return Response.json({ records: [], dbConfigured: false }, { headers: CORS_HEADERS });
      }
      await ensureSchema(db);
      const daysParam = Number(url.searchParams.get("days") ?? MAX_HISTORY_DAYS);
      const days = Math.min(
        MAX_HISTORY_DAYS,
        Math.max(1, Number.isFinite(daysParam) ? daysParam : 90),
      );
      const { dateId } = formatWarsawDateId(Date.now());
      const minDateId = shiftDateId(dateId, -(days - 1));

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
        WHERE date_id >= ?
        ORDER BY first_seen_ms DESC
        LIMIT 20000`,
        )
        .bind(minDateId)
        .all();

      return Response.json(
        { records: res.results ?? [], dbConfigured: true },
        { headers: { ...CORS_HEADERS, "Cache-Control": "public, max-age=30" } },
      );
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
};
