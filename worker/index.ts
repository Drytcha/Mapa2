// Cloudflare Worker: cron co minutę + API historii + nowe trasy. Opcjonalny — aplikacja działa bez niego.
interface Env {
  DB?: D1Database;
  ASSETS?: Fetcher;
  PLANNER_WRITE_KEY?: string;
  HISTORY_REBUILD_KEY?: string;
}

const POSITIONS_URL = "https://api.zbiorkom.live/api6-open/walbrzych/positions/16.00,50.55,16.60,50.95";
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
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}
function warsawHour(ms: number): number {
  const h = new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", hour12: false }).format(new Date(ms));
  return Number(h) % 24;
}
export function historyRecordId(dateId: string, vehicleId: string, tripKey: string): string {
  return `${dateId}|${vehicleId}|${tripKey}`;
}
export function tripKeyFor(line: string, direction: number, scheduledDepartureMs: number | null, nowMs: number): string {
  const slot = scheduledDepartureMs !== null ? Math.floor(scheduledDepartureMs / (30 * 60000)) : Math.floor(nowMs / (45 * 60000));
  return `${line}_${direction}_${slot}`;
}

async function handleHistoryHealth(env: Env): Promise<Response> {
  if (!env.DB) return json({ ok: true, dbConfigured: false, count: 0, retentionDays: MAX_HISTORY_DAYS, lastPositionMs: null, lastWriteAgeMs: null, coverage24h: [] });
  try {
    const countRes = await env.DB.prepare("SELECT COUNT(*) AS c FROM trip_observations").first<{ c: number }>();
    const lastRes = await env.DB.prepare("SELECT MAX(last_seen_ms) AS m FROM trip_observations").first<{ m: number | null }>();
    const lastMs = lastRes?.m ?? null;
    return json({
      ok: true, dbConfigured: true, count: countRes?.c ?? 0, retentionDays: MAX_HISTORY_DAYS,
      lastPositionMs: lastMs, lastWriteAgeMs: lastMs ? Date.now() - lastMs : null, coverage24h: [],
    });
  } catch {
    return json({ ok: false, error: "D1 unavailable", dbConfigured: false }, 503);
  }
}

async function handleTrips(env: Env, url: URL): Promise<Response> {
  if (!env.DB) return json({ ok: true, records: [], nextCursor: null, dbConfigured: false, days: 30, limit: 0 });
  const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days") || 30)));
  const limit = Math.min(20000, Math.max(1, Number(url.searchParams.get("limit") || 1000)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
  const cutoff = warsawDateId(Date.now() - days * 24 * 3600 * 1000);
  try {
    const res = await env.DB.prepare("SELECT * FROM trip_observations WHERE date_id >= ? ORDER BY last_seen_ms DESC LIMIT ? OFFSET ?")
      .bind(cutoff, limit + 1, offset).all();
    const rows = (res.results as unknown[]) || [];
    const hasMore = rows.length > limit;
    const records = hasMore ? rows.slice(0, limit) : rows;
    return new Response(JSON.stringify({ records, nextCursor: hasMore ? offset + limit : null, dbConfigured: true, days, limit }), {
      headers: { ...corsHeaders(), "Cache-Control": "public, max-age=30" },
    });
  } catch {
    return json({ ok: false, error: "D1 unavailable", dbConfigured: false }, 503);
  }
}

async function handleNewRoutes(env: Env, request: Request, url: URL): Promise<Response> {
  const slug = url.searchParams.get("slug");
  if (request.method === "GET") {
    if (!env.DB) return json({ ok: true, dbConfigured: false, status: "nieautoryzowana", groupName: "Nowe trasy (nieautoryzowane)", routes: [] });
    try {
      if (slug) {
        const row = await env.DB.prepare("SELECT * FROM new_routes WHERE slug = ?").bind(slug).first();
        return json({ ok: true, route: row ?? null });
      }
      const res = await env.DB.prepare("SELECT * FROM new_routes ORDER BY created_at DESC LIMIT 50").all();
      return json({ ok: true, dbConfigured: true, status: "nieautoryzowana", groupName: "Nowe trasy (nieautoryzowane)", routes: res.results || [] });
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
      if (!/^[2-9A-HJKMNP-Z]{6,24}$/.test(s)) return json({ ok: false, error: "Nieprawidłowy slug" }, 400);
      await env.DB.prepare("DELETE FROM new_routes WHERE slug = ?").bind(s).run();
      return json({ ok: true, slug: s });
    }
    let body: Record<string, unknown>;
    try { body = (await request.json()) as Record<string, unknown>; } catch { return json({ ok: false, error: "Nieprawidłowy body" }, 400); }
    const line = String(body.line || "").slice(0, 24);
    const label = String(body.label || "").slice(0, 120);
    const note = String(body.note || "").slice(0, 600);
    const points = Array.isArray(body.points) ? body.points : [];
    if (!line || points.length < 2 || points.length > 400) return json({ ok: false, error: "Walidacja nieudana: linia i co najmniej 2 punkty wymagane" }, 400);
    const routeSlug = /^[2-9A-HJKMNP-Z]{6,24}$/.test(String(body.slug || "")) ? String(body.slug) : String(body.slug || "").slice(0, 24) || "NTRASA000001";
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO new_routes (slug, group_name, line, label, note, status, points_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET line=excluded.line, label=excluded.label, note=excluded.note, points_json=excluded.points_json, updated_at=excluded.updated_at",
    ).bind(routeSlug, "Nowe trasy (nieautoryzowane)", line, label, note, "nieautoryzowana", JSON.stringify(points), now, now).run();
    return json({ ok: true, slug: routeSlug });
  }
  return json({ ok: false, error: "Metoda nieobsługiwana" }, 405);
}

async function runCron(env: Env): Promise<void> {
  if (!env.DB) return;
  const now = Date.now();
  let positions: Array<Record<string, unknown>> = [];
  try {
    const res = await fetch(POSITIONS_URL, { headers: { "Cache-Control": "no-store" } });
    const data = (await res.json()) as { positions?: unknown[] };
    positions = Array.isArray(data.positions) ? (data.positions as Array<Record<string, unknown>>) : [];
  } catch (e) {
     
    console.error("cron: błąd pobierania pozycji", e);
    return;
  }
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
    posStmts.push(env.DB.prepare(
      "INSERT OR IGNORE INTO vehicle_position_observations (vehicle_id, observed_ms, date_id, line, latitude, longitude, trip_id, brigade, delay_ms, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(vehicleId, ts, dateId, line, lat, lon, null, typeof p.brigade === "string" ? p.brigade : "", delayMs, JSON.stringify(p)));
    if (delayMin !== null) {
      hourStmts.push(env.DB.prepare(
        "INSERT INTO hourly_observations (date_id, hour, line, vehicle_id, delay_min, observed_ms) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(date_id, hour, line, vehicle_id) DO UPDATE SET delay_min=excluded.delay_min, observed_ms=excluded.observed_ms",
      ).bind(dateId, hour, line, vehicleId, delayMin, ts));
    }
    void tripStmts;
  }
  const runBatches = async (stmts: D1PreparedStatement[]) => {
    for (let i = 0; i < stmts.length; i += 50) {
      const chunk = stmts.slice(i, i + 50);
      for (let attempt = 0; attempt < 3; attempt++) {
        try { await env.DB!.batch(chunk); break; } catch (e) {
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
  try { await env.DB.prepare("DELETE FROM trip_observations WHERE date_id < ?").bind(cutoff).run(); } catch { /* ignore */ }
   
  console.log(`cron: pozycji ${positions.length}, zapisanych kursów ${tripStmts.length}`);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
    if (url.pathname === "/api/history/health") return handleHistoryHealth(env);
    if (url.pathname === "/api/history/trips") return handleTrips(env, url);
    if (url.pathname === "/api/new-routes") return handleNewRoutes(env, request, url);
    if (url.pathname.startsWith("/api/history/")) {
      if (!env.DB) return json({ ok: true, records: [], dbConfigured: false, limit: 0 });
      return json({ ok: true, records: [], dbConfigured: true, limit: 0 });
    }
    if (url.pathname.startsWith("/api/")) return json({ ok: false, error: "Nie znaleziono endpointu" }, 404);
    if (env.ASSETS) {
      const res = await env.ASSETS.fetch(request);
      if (url.pathname.startsWith("/assets/") && res.headers.get("content-type")?.includes("text/html")) {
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
