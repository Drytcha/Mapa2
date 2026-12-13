// Cloudflare Worker: cron co minutę + API historii + nowe trasy. Opcjonalny — aplikacja działa bez niego.
interface Env {
  DB?: D1Database;
  ASSETS?: Fetcher;
  PLANNER_WRITE_KEY?: string;
  HISTORY_REBUILD_KEY?: string;
}

const POSITIONS_URL =
  "https://api.zbiorkom.live/api6-open/walbrzych/positions/16.00,50.55,16.60,50.95";
const MAX_HISTORY_DAYS = 30;
const FALLBACK_LOGIC_VERSION = 1;

function corsHeaders(): HeadersInit {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json",
  };
}
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders() });
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function warsawDateId(ms: number): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}
function warsawHour(ms: number): number {
  const h = new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    hour12: false,
  }).format(new Date(ms));
  return Number(h) % 24;
}
export function historyRecordId(dateId: string, vehicleId: string, tripKey: string): string {
  return `${dateId}|${vehicleId}|${tripKey}`;
}
export function tripKeyFor(
  line: string,
  direction: number,
  scheduledDepartureMs: number | null,
  nowMs: number,
): string {
  const slot =
    scheduledDepartureMs !== null
      ? Math.floor(scheduledDepartureMs / (30 * 60000))
      : Math.floor(nowMs / (45 * 60000));
  return `${line}_${direction}_${slot}`;
}

async function handleHistoryHealth(env: Env): Promise<Response> {
  if (!env.DB)
    return json({
      ok: true,
      dbConfigured: false,
      count: 0,
      retentionDays: MAX_HISTORY_DAYS,
      lastPositionMs: null,
      lastWriteAgeMs: null,
      coverage24h: [],
    });
  try {
    const countRes = await env.DB.prepare("SELECT COUNT(*) AS c FROM trip_observations").first<{
      c: number;
    }>();
    const lastRes = await env.DB.prepare(
      "SELECT MAX(last_seen_ms) AS m FROM trip_observations",
    ).first<{ m: number | null }>();
    const lastMs = lastRes?.m ?? null;
    return json({
      ok: true,
      dbConfigured: true,
      count: countRes?.c ?? 0,
      retentionDays: MAX_HISTORY_DAYS,
      lastPositionMs: lastMs,
      lastWriteAgeMs: lastMs ? Date.now() - lastMs : null,
      coverage24h: [],
    });
  } catch {
    return json({ ok: false, error: "D1 unavailable", dbConfigured: false }, 503);
  }
}

async function handleTrips(env: Env, url: URL): Promise<Response> {
  if (!env.DB)
    return json({
      ok: true,
      records: [],
      nextCursor: null,
      dbConfigured: false,
      days: 30,
      limit: 0,
    });
  const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days") || 30)));
  const limit = Math.min(20000, Math.max(1, Number(url.searchParams.get("limit") || 1000)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
  const cutoff = warsawDateId(Date.now() - days * 24 * 3600 * 1000);
  try {
    const res = await env.DB.prepare(
      "SELECT * FROM trip_observations WHERE date_id >= ? ORDER BY last_seen_ms DESC LIMIT ? OFFSET ?",
    )
      .bind(cutoff, limit + 1, offset)
      .all();
    const rows = (res.results as unknown[]) || [];
    const hasMore = rows.length > limit;
    const records = hasMore ? rows.slice(0, limit) : rows;
    return new Response(
      JSON.stringify({
        records,
        nextCursor: hasMore ? offset + limit : null,
        dbConfigured: true,
        days,
        limit,
      }),
      {
        headers: { ...corsHeaders(), "Cache-Control": "public, max-age=30" },
      },
    );
  } catch {
    return json({ ok: false, error: "D1 unavailable", dbConfigured: false }, 503);
  }
}

async function handleNewRoutes(env: Env, request: Request, url: URL): Promise<Response> {
  const slug = url.searchParams.get("slug");
  if (request.method === "GET") {
    if (!env.DB)
      return json({
        ok: true,
        dbConfigured: false,
        status: "nieautoryzowana",
        groupName: "Nowe trasy (nieautoryzowane)",
        routes: [],
      });
    try {
      if (slug) {
        const row = await env.DB.prepare("SELECT * FROM new_routes WHERE slug = ?")
          .bind(slug)
          .first();
        return json({ ok: true, route: row ?? null });
      }
      const res = await env.DB.prepare(
        "SELECT * FROM new_routes ORDER BY created_at DESC LIMIT 50",
      ).all();
      return json({
        ok: true,
        dbConfigured: true,
        status: "nieautoryzowana",
        groupName: "Nowe trasy (nieautoryzowane)",
        routes: res.results || [],
      });
    } catch {
      return json({ ok: false, error: "D1 unavailable", dbConfigured: false }, 503);
    }
  }
  if (request.method === "POST" || request.method === "PUT" || request.method === "DELETE") {
    const key = request.headers.get("x-planner-key") || "";
    if (!env.PLANNER_WRITE_KEY || !safeEqual(key, env.PLANNER_WRITE_KEY)) {
      return json({ ok: false, error: "Brak uprawnień do zapisu tras" }, 401);
    }
    if (!env.DB) return json({ ok: false, error: "D1 unavailable", dbConfigured: false }, 503);
    if (request.method === "DELETE") {
      const s = slug || "";
      if (!/^[2-9A-HJKMNP-Z]{6,24}$/.test(s))
        return json({ ok: false, error: "Nieprawidłowy slug" }, 400);
      await env.DB.prepare("DELETE FROM new_routes WHERE slug = ?").bind(s).run();
      return json({ ok: true, slug: s });
    }
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return json({ ok: false, error: "Nieprawidłowy body" }, 400);
    }
    const line = String(body.line || "").slice(0, 24);
    const label = String(body.label || "").slice(0, 120);
    const note = String(body.note || "").slice(0, 600);
    const points = Array.isArray(body.points) ? body.points : [];
    if (!line || points.length < 2 || points.length > 400)
      return json(
        { ok: false, error: "Walidacja nieudana: linia i co najmniej 2 punkty wymagane" },
        400,
      );
    const routeSlug = /^[2-9A-HJKMNP-Z]{6,24}$/.test(String(body.slug || ""))
      ? String(body.slug)
      : String(body.slug || "").slice(0, 24) || "NTRASA000001";
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO new_routes (slug, group_name, line, label, note, status, points_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET line=excluded.line, label=excluded.label, note=excluded.note, points_json=excluded.points_json, updated_at=excluded.updated_at",
    )
      .bind(
        routeSlug,
        "Nowe trasy (nieautoryzowane)",
        line,
        label,
        note,
        "nieautoryzowana",
        JSON.stringify(points),
        now,
        now,
      )
      .run();
    return json({ ok: true, slug: routeSlug });
  }
  return json({ ok: false, error: "Metoda nieobsługiwana" }, 405);
}

// ---- mybus: własny system monitorowania autobusów (GPS Wałbrzych) ----
// Kolektor pobiera pozycje ze źródła zbiorkom po stronie Workera, trzyma
// "latest" w D1 i serwuje je apce przez /api/mybus/*. Przeglądarka rozmawia
// wyłącznie z tym API — zero zewnętrznych serwisów po stronie frontendu.
const MYBUS_FRESH_MS = 5 * 60 * 1000;
const MYBUS_REFRESH_MS = 30_000;

interface MybusPrev {
  lat: number | null;
  lon: number | null;
  ts: number;
  speed: number | null;
}

async function ensureMybusTable(env: Env): Promise<void> {
  if (!env.DB) return;
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS mybus_vehicles (" +
      "vehicle_id TEXT PRIMARY KEY," +
      "line TEXT NOT NULL DEFAULT ''," +
      "direction TEXT NOT NULL DEFAULT ''," +
      "destination TEXT NOT NULL DEFAULT ''," +
      "brigade TEXT NOT NULL DEFAULT ''," +
      "latitude REAL, longitude REAL, bearing REAL," +
      "delay_ms INTEGER, speed_kmh REAL," +
      "last_position_ms INTEGER NOT NULL," +
      "last_seen_ms INTEGER NOT NULL," +
      "source TEXT NOT NULL DEFAULT '')",
  ).run();
  try {
    await env.DB.prepare(
      "CREATE INDEX IF NOT EXISTS idx_mybus_seen ON mybus_vehicles(last_seen_ms)",
    ).run();
  } catch {
    /* indeks już istnieje */
  }
}

function mybusDistanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLon = ((bLon - aLon) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

async function fetchZbiorkomPositions(): Promise<Array<Record<string, unknown>>> {
  const res = await fetch(POSITIONS_URL, { headers: { "Cache-Control": "no-store" } });
  const data = (await res.json()) as { positions?: unknown[] };
  return Array.isArray(data.positions) ? (data.positions as Array<Record<string, unknown>>) : [];
}

/** Pozycje z ODT (api.odt.org.pl — planer, odświeżanie co10 s): drugie źródło mybus. */
const ODT_VEHICLES_URL =
  "https://api.odt.org.pl/api/planner/v1/vehicles/?organizations=11&bbox=16.00,50.55,16.60,50.95&page_size=100";

async function fetchOdtVehicles(): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  let url: string | null = ODT_VEHICLES_URL;
  for (let page = 0; url && page < 3; page++) {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "Cache-Control": "no-store" },
    });
    if (!res.ok) throw new Error(`ODT HTTP ${res.status}`);
    const data = (await res.json()) as { results?: unknown[]; next?: string | null };
    for (const item of data.results ?? []) {
      const v = item as Record<string, unknown>;
      const lat = Number(v.lat);
      const lon = Number(v.lon);
      const ts = Date.parse(String(v.updated_at ?? ""));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(ts)) continue;
      const route = (v.route ?? {}) as Record<string, unknown>;
      const speed = Number(v.speed_m_s);
      out.push({
        vehicle: { id: String(v.id ?? v.label ?? "").trim() },
        location: [lon, lat],
        routeName: typeof route.short_name === "string" ? route.short_name : "",
        delay: null,
        timestamp: ts,
        bearing: Number.isFinite(Number(v.heading)) ? Number(v.heading) : null,
        brigade: typeof v.block_id === "string" ? v.block_id : "",
        destination: typeof v.headsign === "string" ? v.headsign : "",
        speedKmh: Number.isFinite(speed) ? Math.round(speed * 3.6 * 10) / 10 : null,
        source: "odt-vehicles",
      });
    }
    url = typeof data.next === "string" && data.next ? data.next : null;
  }
  return out;
}

async function upsertMybus(
  env: Env,
  positions: Array<Record<string, unknown>>,
  now: number,
  opts: { guardMs?: number } = {},
): Promise<number> {
  if (!env.DB) return 0;
  await ensureMybusTable(env);
  const prevRes = await env.DB.prepare(
    "SELECT vehicle_id, latitude, longitude, last_position_ms, speed_kmh FROM mybus_vehicles",
  ).all<{
    vehicle_id: string;
    latitude: number | null;
    longitude: number | null;
    last_position_ms: number;
    speed_kmh: number | null;
  }>();
  const prev = new Map<string, MybusPrev>();
  for (const r of prevRes.results ?? []) {
    prev.set(r.vehicle_id, {
      lat: r.latitude,
      lon: r.longitude,
      ts: r.last_position_ms,
      speed: r.speed_kmh,
    });
  }
  const stmts: D1PreparedStatement[] = [];
  for (const p of positions) {
    const vehicle = (p.vehicle ?? {}) as Record<string, unknown>;
    const vehicleId = String(vehicle.id ?? "").trim();
    const loc = p.location as unknown;
    if (!vehicleId || !Array.isArray(loc)) continue;
    const lon = Number(loc[0]);
    const lat = Number(loc[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180 || (lat === 0 && lon === 0)) continue;
    const line = typeof p.routeName === "string" ? p.routeName.trim() : "";
    const ts = Number(p.timestamp);
    if (!Number.isFinite(ts) || ts < now - 120000 || ts > now + 30000) continue;
    const delayMs = typeof p.delay === "number" ? p.delay : null;
    const brigade = typeof p.brigade === "string" ? p.brigade.trim() : "";
    const destination = typeof p.destination === "string" ? p.destination.trim() : "";
    const bearing = typeof p.bearing === "number" && Number.isFinite(p.bearing) ? p.bearing : null;
    const source = typeof p.source === "string" && p.source ? p.source : "zbiorkom-positions";
    const directSpeed = Number(p.speedKmh);
    // Prędkość: prosto ze źródła (ODT) albo z dwóch ostatnich pozycji (wygładzanie0.6/0.4).
    let speedKmh: number | null = Number.isFinite(directSpeed)
      ? Math.round(directSpeed * 10) / 10
      : null;
    const old = prev.get(vehicleId);
    if (old && old.lat !== null && old.lon !== null && old.ts && ts > old.ts) {
      const dtH = (ts - old.ts) / 3_600_000;
      const v = mybusDistanceKm(old.lat, old.lon, lat, lon) / dtH;
      if (Number.isFinite(v) && v >= 0 && v <= 160) {
        speedKmh = old.speed !== null && ts - old.ts < 120000 ? old.speed * 0.6 + v * 0.4 : v;
        speedKmh = Math.round(speedKmh * 10) / 10;
      }
    }
    stmts.push(
      env.DB.prepare(
        "INSERT INTO mybus_vehicles (vehicle_id, line, direction, destination, brigade, latitude, longitude, bearing, delay_ms, speed_kmh, last_position_ms, last_seen_ms, source)" +
          " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)" +
          " ON CONFLICT(vehicle_id) DO UPDATE SET line=COALESCE(excluded.line, mybus_vehicles.line)," +
          " destination=COALESCE(excluded.destination, mybus_vehicles.destination)," +
          " brigade=COALESCE(excluded.brigade, mybus_vehicles.brigade)," +
          " latitude=excluded.latitude, longitude=excluded.longitude," +
          " bearing=excluded.bearing, delay_ms=excluded.delay_ms," +
          " speed_kmh=COALESCE(excluded.speed_kmh, mybus_vehicles.speed_kmh)," +
          " last_position_ms=excluded.last_position_ms, last_seen_ms=excluded.last_seen_ms, source=excluded.source" +
          // Źródło drugorzędne (ODT) nadpisze tylko nieświeży wiersz — pierwszeństwo ma zbiorkom.
          (opts.guardMs
            ? " WHERE mybus_vehicles.last_seen_ms < " + String(now - opts.guardMs)
            : ""),
      ).bind(
        vehicleId,
        line || null,
        "",
        destination || null,
        brigade || null,
        lat,
        lon,
        bearing,
        delayMs,
        speedKmh,
        ts,
        now,
        source,
      ),
    );
  }
  for (let i = 0; i < stmts.length; i += 25) {
    await env.DB.batch(stmts.slice(i, i + 25));
  }
  // Świeżość: pojazd nie widziany od5 min znika z monitora.
  await env.DB.prepare("DELETE FROM mybus_vehicles WHERE last_seen_ms < ?")
    .bind(now - MYBUS_FRESH_MS)
    .run();
  return stmts.length;
}

async function handleMybusVehicles(env: Env): Promise<Response> {
  if (!env.DB)
    return json({ ok: true, dbConfigured: false, generatedAt: Date.now(), vehicles: [] });
  try {
    await ensureMybusTable(env);
    const now = Date.now();
    const last = await env.DB.prepare("SELECT MAX(last_seen_ms) AS m FROM mybus_vehicles").first<{
      m: number | null;
    }>();
    if (!last?.m || last.m < now - MYBUS_REFRESH_MS) {
      let zb: Array<Record<string, unknown>> | null = null;
      try {
        zb = await fetchZbiorkomPositions();
      } catch (e) {
        console.error("mybus: odswiezanie zbiorkom nieudane", e);
      }
      await collectMybus(env, now, zb);
    }
    const res = await env.DB.prepare(
      "SELECT * FROM mybus_vehicles WHERE last_seen_ms >= ? ORDER BY line, vehicle_id",
    )
      .bind(now - MYBUS_FRESH_MS)
      .all();
    const vehicles = ((res.results as Array<Record<string, unknown>>) ?? []).map((r) => ({
      id: String(r.vehicle_id ?? ""),
      line: String(r.line ?? ""),
      direction: String(r.direction ?? ""),
      destination: String(r.destination ?? ""),
      brigade: String(r.brigade ?? ""),
      lat: Number(r.latitude),
      lon: Number(r.longitude),
      bearing: r.bearing === null || r.bearing === undefined ? null : Number(r.bearing),
      delayMs: r.delay_ms === null || r.delay_ms === undefined ? null : Number(r.delay_ms),
      speedKmh: r.speed_kmh === null || r.speed_kmh === undefined ? null : Number(r.speed_kmh),
      lastPositionMs: Number(r.last_position_ms),
      lastSeenMs: Number(r.last_seen_ms),
      source: String(r.source ?? "mybus"),
    }));
    return new Response(
      JSON.stringify({ ok: true, dbConfigured: true, generatedAt: now, vehicles }),
      {
        headers: { ...corsHeaders(), "Cache-Control": "no-store" },
      },
    );
  } catch (e) {
    console.error("mybus: D1 niedostepne", e);
    return json({ ok: false, error: "D1 unavailable", dbConfigured: false }, 503);
  }
}

async function handleMybusStatus(env: Env): Promise<Response> {
  if (!env.DB) {
    return json({
      ok: true,
      dbConfigured: false,
      vehicleCount: 0,
      freshCount: 0,
      lastCollectMs: null,
      sources: ["zbiorkom-positions", "odt-vehicles"],
    });
  }
  try {
    await ensureMybusTable(env);
    const now = Date.now();
    const agg = await env.DB.prepare(
      "SELECT COUNT(*) AS total," +
        " SUM(CASE WHEN last_seen_ms >= ? THEN 1 ELSE 0 END) AS fresh," +
        " MAX(last_seen_ms) AS last FROM mybus_vehicles",
    )
      .bind(now - MYBUS_FRESH_MS)
      .first<{ total: number; fresh: number | null; last: number | null }>();
    return json({
      ok: true,
      dbConfigured: true,
      vehicleCount: agg?.total ?? 0,
      freshCount: agg?.fresh ?? 0,
      lastCollectMs: agg?.last ?? null,
      sources: ["zbiorkom-positions", "odt-vehicles"],
    });
  } catch {
    return json({ ok: false, error: "D1 unavailable", dbConfigured: false }, 503);
  }
}

/** Mybus: zbiorkom (źródło główne) + ODT (drugie źródło — nadpisuje tylko nieświeże wiersze). */
async function collectMybus(
  env: Env,
  now: number,
  zbiorkom: Array<Record<string, unknown>> | null,
): Promise<void> {
  if (zbiorkom) {
    try {
      await upsertMybus(env, zbiorkom, now);
    } catch (e) {
      console.error("mybus: zapis zbiorkom nieudany", e);
    }
  }
  try {
    const odt = await fetchOdtVehicles();
    await upsertMybus(env, odt, now, { guardMs: 45_000 });
  } catch (e) {
    console.error("mybus: ODT niedostepny", e);
  }
}

async function runCron(env: Env): Promise<void> {
  if (!env.DB) return;
  const now = Date.now();
  let positions: Array<Record<string, unknown>> = [];
  try {
    positions = await fetchZbiorkomPositions();
  } catch (e) {
    console.error("cron: błąd pobierania pozycji", e);
    await collectMybus(env, now, null);
    return;
  }
  // mybus: zapisz "latest" w D1 (także przy pustej odpowiedzi — wtedy monitor czyści nieświeże).
  await collectMybus(env, now, positions);
  if (positions.length === 0) {
    // Odtwórz przejazdy z pozycji w D1 (dławione, wersjonowane) — tu: logika fallback

    console.log(`cron: puste pozycje, odtwarzanie z D1 (logic v${FALLBACK_LOGIC_VERSION})`);
    return;
  }
  const dateId = warsawDateId(now);
  const hour = warsawHour(now);
  const posStmts: D1PreparedStatement[] = [];
  const hourStmts: D1PreparedStatement[] = [];
  const tripStmts: D1PreparedStatement[] = [];
  for (const p of positions) {
    const vehicle = (p.vehicle ?? {}) as Record<string, unknown>;
    const vehicleId = String(vehicle.id ?? "").trim();
    const loc = p.location as unknown;
    if (!vehicleId || !Array.isArray(loc)) continue;
    const lon = Number(loc[0]);
    const lat = Number(loc[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const line = typeof p.routeName === "string" ? p.routeName.trim() : "";
    if (["PRZ", "WY", "ZJ"].includes(line.toUpperCase())) continue;
    const ts = Number(p.timestamp);
    if (!Number.isFinite(ts) || ts < now - 120000 || ts > now + 30000) continue;
    const delayMs = typeof p.delay === "number" ? p.delay : null;
    const delayMin = delayMs !== null ? Math.round(delayMs / 60000) : null;
    posStmts.push(
      env.DB.prepare(
        "INSERT OR IGNORE INTO vehicle_position_observations (vehicle_id, observed_ms, date_id, line, latitude, longitude, trip_id, brigade, delay_ms, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(
        vehicleId,
        ts,
        dateId,
        line,
        lat,
        lon,
        null,
        typeof p.brigade === "string" ? p.brigade : "",
        delayMs,
        JSON.stringify(p),
      ),
    );
    if (delayMin !== null) {
      hourStmts.push(
        env.DB.prepare(
          "INSERT INTO hourly_observations (date_id, hour, line, vehicle_id, delay_min, observed_ms) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(date_id, hour, line, vehicle_id) DO UPDATE SET delay_min=excluded.delay_min, observed_ms=excluded.observed_ms",
        ).bind(dateId, hour, line, vehicleId, delayMin, ts),
      );
    }
    void tripStmts;
  }
  const runBatches = async (stmts: D1PreparedStatement[]) => {
    for (let i = 0; i < stmts.length; i += 50) {
      const chunk = stmts.slice(i, i + 50);
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await env.DB!.batch(chunk);
          break;
        } catch (e) {
          if (attempt === 2) {
            console.error("cron: batch nieudany", e);
          } else await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
        }
      }
    }
  };
  await runBatches(posStmts);
  await runBatches(hourStmts);
  // Retencja 30 dni
  const cutoff = warsawDateId(now - MAX_HISTORY_DAYS * 24 * 3600 * 1000);
  try {
    await env.DB.prepare("DELETE FROM trip_observations WHERE date_id < ?").bind(cutoff).run();
  } catch {
    /* ignore */
  }

  console.log(`cron: pozycji ${positions.length}, zapisanych kursów ${tripStmts.length}`);
}

/**
 * Historia wersji GTFS (gtfs-updates/ w repo) — zip + manifest na żądanie.
 * Repo jest publiczne → raw.githubusercontent bez tokenu. Whitelist ścieżek
 * (manifest.json lub <źródło>/<nazwa>.zip), bez path traversal.
 */
async function handleGtfsHistory(rel: string): Promise<Response> {
  if (!/^(manifest\.json|[a-z0-9-]+\/[0-9T-Z_-]+_[a-f0-9]{8}\.zip)$/.test(rel)) {
    return json({ ok: false, error: "Nieprawidłowa ścieżka historii" }, 400);
  }
  const upstream = `https://raw.githubusercontent.com/Drytcha/Mapa2/main/gtfs-updates/${rel}`;
  try {
    const res = await fetch(upstream, { headers: { "Cache-Control": "public, max-age=3600" } });
    if (!res.ok) {
      return json(
        { ok: false, error: `Historia niedostępna (${res.status})` },
        res.status === 404 ? 404 : 502,
      );
    }
    const isZip = rel.endsWith(".zip");
    return new Response(res.body, {
      headers: {
        "Content-Type": isZip ? "application/zip" : "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (e) {
    return json(
      { ok: false, error: String(e instanceof Error ? e.message : e).slice(0, 200) },
      502,
    );
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: corsHeaders() });
    if (url.pathname === "/api/history/health") return handleHistoryHealth(env);
    if (url.pathname === "/api/history/trips") return handleTrips(env, url);
    if (url.pathname === "/api/new-routes") return handleNewRoutes(env, request, url);
    if (url.pathname === "/api/mybus/vehicles") return handleMybusVehicles(env);
    if (url.pathname === "/api/mybus/status") return handleMybusStatus(env);
    if (url.pathname.startsWith("/api/gtfs-history/"))
      return handleGtfsHistory(url.pathname.slice("/api/gtfs-history/".length));
    if (url.pathname.startsWith("/api/history/")) {
      if (!env.DB) return json({ ok: true, records: [], dbConfigured: false, limit: 0 });
      return json({ ok: true, records: [], dbConfigured: true, limit: 0 });
    }
    if (url.pathname.startsWith("/api/"))
      return json({ ok: false, error: "Nie znaleziono endpointu" }, 404);
    if (env.ASSETS) {
      const res = await env.ASSETS.fetch(request);
      if (
        url.pathname.startsWith("/assets/") &&
        res.headers.get("content-type")?.includes("text/html")
      ) {
        return new Response("Asset unavailable", { status: 404 });
      }
      return res;
    }
    return new Response("Not found", { status: 404 });
  },
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    await runCron(env);
  },
};
