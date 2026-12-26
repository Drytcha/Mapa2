/**
 * Testy modułu uwierzytelniania w Cloudflare Worker + D1 i frontendu.
 */
import assert from "node:assert/strict";
import worker, { WEEKLY_STAFF_LOGOUT_CRON } from "../worker/index";
import {
  generateSalt,
  generateSessionToken,
  hashPassword,
  verifyPassword,
  safeCompare,
  authenticateStaffUser,
  verifyStaffSession,
  logoutStaffSession,
  changeStaffPassword,
  purgeExpiredStaffSessions,
} from "../worker/auth";
import {
  loginStaff,
  fetchStaffUsers,
  getVerifiedStaffSession,
  verifyStaffSession as verifyClientStaffSession,
  getStoredStaffSession,
  saveStoredStaffSession,
  clearStoredStaffSession,
  resolveAuthApiBase,
} from "../src/lib/auth";

console.log("Rozpoczynam testy modułu uwierzytelniania...");

const TEST_ADMIN_PASSWORD = "test-only-admin-password";
const TEST_DISPATCHER_PASSWORD = "test-only-dispatcher-password";
const TEST_NEW_DISPATCHER_PASSWORD = "test-only-new-dispatcher-password";

// ── 1. Bezpieczeństwo kryptograficzne (PBKDF2, sól, stały czas) ──────────────

const salt1 = generateSalt();
const salt2 = generateSalt();
assert.equal(salt1.length, 32, "Sól hex ma 16 bajtów (32 znaki hex)");
assert.notEqual(salt1, salt2, "Kolejne sole są unikalne");

const token1 = generateSessionToken();
const token2 = generateSessionToken();
assert.equal(token1.length, 64, "Token sesji ma 32 bajty (64 znaki hex)");
assert.notEqual(token1, token2, "Kolejne tokeny sesji są unikalne");

const hash1 = await hashPassword("superHaslo123#", salt1);
const hash2 = await hashPassword("superHaslo123#", salt1);
const hashDiffSalt = await hashPassword("superHaslo123#", salt2);
const hashDiffPass = await hashPassword("inneHaslo", salt1);

assert.equal(hash1, hash2, "Ten sam hash dla tego samego hasła i soli");
assert.notEqual(hash1, hashDiffSalt, "Różne hashe dla różnych soli");
assert.notEqual(hash1, hashDiffPass, "Różne hashe dla różnych haseł");

assert.equal(
  await verifyPassword("superHaslo123#", salt1, hash1),
  true,
  "verifyPassword akceptuje poprawne hasło",
);
assert.equal(
  await verifyPassword("zleHaslo", salt1, hash1),
  false,
  "verifyPassword odrzuca błędne hasło",
);

assert.equal(safeCompare("tajne123", "tajne123"), true, "safeCompare akceptuje równe ciągi");
assert.equal(safeCompare("tajne123", "tajne124"), false, "safeCompare odrzuca różne ciągi");
assert.equal(
  safeCompare("krotkie", "dlugieCoz"),
  false,
  "safeCompare odrzuca ciągi o różnej długości",
);

// ── 2. Mock bazy D1 w pamięci ────────────────────────────────────────────────

interface UserRow {
  id: string;
  username: string;
  email?: string | null;
  password_hash: string;
  salt: string;
  role: string;
  display_name: string | null;
  active: number;
  created_at_ms: number;
  last_login_ms: number | null;
  settings_json?: string | null;
}

interface SessionRow {
  token: string;
  user_id: string;
  role: string;
  username: string;
  display_name: string | null;
  created_at_ms: number;
  expires_at_ms: number;
}

function createMockD1() {
  const users: UserRow[] = [];
  const sessions: SessionRow[] = [];

  const mockDb = {
    prepare(query: string) {
      let boundParams: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) {
          boundParams = args;
          return statement;
        },
        async first<T>(): Promise<T | null> {
          if (/SELECT COUNT\(\*\)/i.test(query)) {
            return { count: users.length } as T;
          }
          if (/SELECT settings_json FROM staff_users WHERE id = \?/i.test(query)) {
            const id = String(boundParams[0]);
            const u = users.find((x) => x.id === id);
            return (u ? { settings_json: u.settings_json ?? null } : null) as T;
          }
          if (/SELECT id, username, password_hash, salt, role/i.test(query)) {
            if (/WHERE lower\(username\) = \?/i.test(query)) {
              const u = String(boundParams[0]).toLowerCase();
              const found = users.find((x) => x.username.toLowerCase() === u);
              return (found ? { ...found } : null) as T;
            }
            if (/WHERE id = \?/i.test(query)) {
              const id = String(boundParams[0]);
              const found = users.find((x) => x.id === id);
              return (found ? { ...found } : null) as T;
            }
          }
          if (/FROM staff_sessions s/i.test(query)) {
            const token = String(boundParams[0]);
            const now = Number(boundParams[1]);
            const s = sessions.find((x) => x.token === token && x.expires_at_ms > now);
            if (!s) return null;
            const u = users.find((x) => x.id === s.user_id && x.active === 1);
            if (!u) return null;
            // Real query selects role/username/display_name from staff_users,
            // not the stale copies stored on staff_sessions.
            return {
              ...s,
              role: u.role,
              username: u.username,
              display_name: u.display_name,
              settings_json: u.settings_json ?? null,
            } as T;
          }
          return null;
        },
        async all<T>(): Promise<{ results: T[] }> {
          if (/FROM staff_users/i.test(query)) {
            return { results: users.map((u) => ({ ...u })) as unknown as T[] };
          }
          return { results: [] };
        },
        async run() {
          if (/ALTER TABLE staff_users/i.test(query)) {
            return { meta: { changes: 0 } };
          }
          if (/UPDATE staff_users SET settings_json = \? WHERE id = \?/i.test(query)) {
            const [jsonStr, id] = boundParams as [string, string];
            const u = users.find((x) => x.id === id);
            if (u) u.settings_json = jsonStr;
            return { meta: { changes: 1 } };
          }
          if (
            /INSERT OR IGNORE INTO staff_users/i.test(query) ||
            /INSERT INTO staff_users/i.test(query)
          ) {
            const [id, username, password_hash, salt, role, display_name, active, created_at_ms] =
              boundParams as [string, string, string, string, string, string, number, number];
            if (!users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
              users.push({
                id,
                username,
                password_hash,
                salt,
                role,
                display_name,
                active: active ?? 1,
                created_at_ms,
                last_login_ms: null,
                settings_json: null,
              });
            }
            return { meta: { changes: 1 } };
          }
          if (/INSERT INTO staff_sessions/i.test(query)) {
            const [token, user_id, role, username, display_name, created_at_ms, expires_at_ms] =
              boundParams as [string, string, string, string, string, number, number];
            sessions.push({
              token,
              user_id,
              role,
              username,
              display_name,
              created_at_ms,
              expires_at_ms,
            });
            return { meta: { changes: 1 } };
          }
          if (/UPDATE staff_users SET last_login_ms = \? WHERE id = \?/i.test(query)) {
            const [time, id] = boundParams as [number, string];
            const u = users.find((x) => x.id === id);
            if (u) u.last_login_ms = time;
            return { meta: { changes: 1 } };
          }
          if (/UPDATE staff_users SET password_hash = \?, salt = \? WHERE id = \?/i.test(query)) {
            const [hash, salt, id] = boundParams as [string, string, string];
            const u = users.find((x) => x.id === id);
            if (u) {
              u.password_hash = hash;
              u.salt = salt;
            }
            return { meta: { changes: 1 } };
          }
          if (/DELETE FROM staff_sessions WHERE created_at_ms <= \?/i.test(query)) {
            const beforeMs = Number(boundParams[0]);
            const initLen = sessions.length;
            for (let i = sessions.length - 1; i >= 0; i--) {
              if (sessions[i].created_at_ms <= beforeMs) sessions.splice(i, 1);
            }
            return { meta: { changes: initLen - sessions.length } };
          }
          if (/DELETE FROM staff_sessions WHERE token = \?/i.test(query)) {
            const token = String(boundParams[0]);
            const initLen = sessions.length;
            const idx = sessions.findIndex((s) => s.token === token);
            if (idx >= 0) sessions.splice(idx, 1);
            return { meta: { changes: initLen - sessions.length } };
          }
          if (/DELETE FROM staff_sessions WHERE user_id = \?/i.test(query)) {
            const uid = String(boundParams[0]);
            const initLen = sessions.length;
            for (let i = sessions.length - 1; i >= 0; i--) {
              if (sessions[i].user_id === uid) sessions.splice(i, 1);
            }
            return { meta: { changes: initLen - sessions.length } };
          }
          if (/DELETE FROM staff_sessions WHERE expires_at_ms <= \?/i.test(query)) {
            const now = Number(boundParams[0]);
            const initLen = sessions.length;
            for (let i = sessions.length - 1; i >= 0; i--) {
              if (sessions[i].expires_at_ms <= now) sessions.splice(i, 1);
            }
            return { meta: { changes: initLen - sessions.length } };
          }
          return { meta: { changes: 0 } };
        },
      };
      return statement;
    },
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      const results = [];
      for (const s of stmts) {
        results.push(await s.run());
      }
      return results;
    },
  } as unknown as D1Database;

  return { mockDb, users, sessions };
}

async function insertTestUser(
  db: D1Database,
  id: string,
  username: string,
  password: string,
  role: string,
): Promise<void> {
  const salt = generateSalt();
  const passwordHash = await hashPassword(password, salt);
  await db
    .prepare(
      `INSERT INTO staff_users (id, username, password_hash, salt, role, display_name, active, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, username, passwordHash, salt, role, username, 1, Date.now())
    .run();
}

const { mockDb, users, sessions } = createMockD1();

// Konta testowe istnieją wyłącznie jako rekordy mocka D1.
await insertTestUser(mockDb, "usr_admin", "admin", TEST_ADMIN_PASSWORD, "administrator");
await insertTestUser(mockDb, "usr_planista", "planista", TEST_ADMIN_PASSWORD, "planista");
await insertTestUser(mockDb, "usr_dyspo", "dyspo", TEST_DISPATCHER_PASSWORD, "dyspozytor");
await insertTestUser(mockDb, "usr_kierowca", "kierowca", TEST_ADMIN_PASSWORD, "kierowca");
assert.equal(users.length, 4, "Utworzono testowe konta w D1");
assert.equal(users[0].username, "admin");
assert.equal(users[0].role, "administrator");
assert.equal(users[1].username, "planista");
assert.equal(users[1].role, "planista");
assert.equal(users[2].username, "dyspo");
assert.equal(users[2].role, "dyspozytor");
assert.equal(users[3].username, "kierowca");
assert.equal(users[3].role, "kierowca");

// Logowanie poprawne (admin)
const loginAdminRes = await authenticateStaffUser(mockDb, "admin", TEST_ADMIN_PASSWORD);
assert.equal(loginAdminRes.ok, true);
if (loginAdminRes.ok) {
  assert.equal(loginAdminRes.role, "administrator");
  assert.equal(loginAdminRes.username, "admin");
  assert.ok(loginAdminRes.token.length > 20);
}

// Logowanie poprawne (dyspo z różną wielkością liter)
const loginDyspoRes = await authenticateStaffUser(mockDb, "DySpO", TEST_DISPATCHER_PASSWORD);
assert.equal(loginDyspoRes.ok, true);
if (loginDyspoRes.ok) {
  assert.equal(loginDyspoRes.role, "dyspozytor");
  assert.equal(loginDyspoRes.username, "dyspo");
}

// Błędne hasło
const wrongPassRes = await authenticateStaffUser(mockDb, "admin", "złeHasło");
assert.equal(wrongPassRes.ok, false);
if (!wrongPassRes.ok) {
  assert.equal(wrongPassRes.code, "INVALID_CREDENTIALS");
}

// Nieistniejący użytkownik
const noUserRes = await authenticateStaffUser(mockDb, "nieznany", "haslo123");
assert.equal(noUserRes.ok, false);

// Weryfikacja aktywnej sesji
if (loginAdminRes.ok) {
  const verified = await verifyStaffSession(mockDb, loginAdminRes.token);
  assert.ok(verified !== null);
  assert.equal(verified?.role, "administrator");
  assert.equal(verified?.username, "admin");

  // Wylogowanie sesji
  const loggedOut = await logoutStaffSession(mockDb, loginAdminRes.token);
  assert.equal(loggedOut, true);
  const afterLogout = await verifyStaffSession(mockDb, loginAdminRes.token);
  assert.equal(afterLogout, null, "Po wylogowaniu sesja jest nieważna");
}

// Rola i aktywność konta są czytane z aktualnego staff_users przy każdej
// weryfikacji, a nie z kopii roli w staff_sessions.
const loginPlanistaRes = await authenticateStaffUser(mockDb, "planista", TEST_ADMIN_PASSWORD);
assert.equal(loginPlanistaRes.ok, true);
if (loginPlanistaRes.ok) {
  const beforeRoleChange = await verifyStaffSession(mockDb, loginPlanistaRes.token);
  assert.equal(beforeRoleChange?.role, "planista");
  const planista = users.find((user) => user.id === "usr_planista");
  assert.ok(planista);
  planista.role = "dyspozytor";
  const afterRoleChange = await verifyStaffSession(mockDb, loginPlanistaRes.token);
  assert.equal(afterRoleChange?.role, "dyspozytor", "nowa rola D1 zastępuje starą sesję");
  planista.active = 0;
  assert.equal(
    await verifyStaffSession(mockDb, loginPlanistaRes.token),
    null,
    "zablokowane konto traci dostęp mimo ważnego tokenu",
  );
  planista.active = 1;
  planista.role = "planista";
}

// Zmiana hasła
if (loginDyspoRes.ok) {
  const changeRes = await changeStaffPassword(
    mockDb,
    "usr_dyspo",
    TEST_DISPATCHER_PASSWORD,
    TEST_NEW_DISPATCHER_PASSWORD,
  );
  assert.equal(changeRes.ok, true);

  // Stare hasło już nie działa
  const oldLogin = await authenticateStaffUser(mockDb, "dyspo", TEST_DISPATCHER_PASSWORD);
  assert.equal(oldLogin.ok, false);

  // Nowe hasło działa
  const newLogin = await authenticateStaffUser(mockDb, "dyspo", TEST_NEW_DISPATCHER_PASSWORD);
  assert.equal(newLogin.ok, true);
}

// Czyszczenie wygasłych sesji
sessions.push({
  token: "wygasly_token",
  user_id: "usr_admin",
  role: "administrator",
  username: "admin",
  display_name: "Główny Administrator",
  created_at_ms: Date.now() - 100000,
  expires_at_ms: Date.now() - 1000,
});
const purged = await purgeExpiredStaffSessions(mockDb);
assert.equal(purged, 1, "Wygasła sesja została usunięta");

// ── 3. Testy HTTP Endpointów w Cloudflare Worker (`/api/auth/*`) ─────────────

const env = { DB: mockDb };

// OPTIONS /api/auth/login
const optionsRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/login", { method: "OPTIONS" }),
  env,
);
assert.equal(optionsRes.status, 204);
assert.equal(optionsRes.headers.get("Access-Control-Allow-Origin"), "*");

// POST /api/auth/login (sukces)
const postLoginRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: TEST_ADMIN_PASSWORD }),
  }),
  env,
);
assert.equal(postLoginRes.status, 200);
const loginJson = (await postLoginRes.json()) as { ok: boolean; token: string; role: string };
assert.equal(loginJson.ok, true);
assert.equal(loginJson.role, "administrator");
assert.ok(loginJson.token);

// GET /api/auth/verify (sukces)
const verifyHttpRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/verify", {
    method: "GET",
    headers: { Authorization: `Bearer ${loginJson.token}` },
  }),
  env,
);
assert.equal(verifyHttpRes.status, 200);
const verifyJson = (await verifyHttpRes.json()) as { ok: boolean; session: { role: string } };
assert.equal(verifyJson.ok, true);
assert.equal(verifyJson.session.role, "administrator");

// POST /api/auth/logout
const logoutHttpRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${loginJson.token}` },
  }),
  env,
);
assert.equal(logoutHttpRes.status, 200);

// Test dedykowanej bazy AUTH_DB
const { mockDb: separateAuthDb } = createMockD1();
await insertTestUser(separateAuthDb, "usr_admin", "admin", TEST_ADMIN_PASSWORD, "administrator");
const separateEnv = { DB: mockDb, AUTH_DB: separateAuthDb };
const separateLoginRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: TEST_ADMIN_PASSWORD }),
  }),
  separateEnv,
);
assert.equal(separateLoginRes.status, 200, "AUTH_DB poprawnie przejmuje logowanie");

// Ponowna weryfikacja (powinna zwrócić 401)
const verifyAfterLogoutRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/verify", {
    method: "GET",
    headers: { Authorization: `Bearer ${loginJson.token}` },
  }),
  env,
);
assert.equal(verifyAfterLogoutRes.status, 401);

// ── 4. Testy modułu klienta `src/lib/auth.ts` ────────────────────────────────

assert.equal(
  resolveAuthApiBase("https://moj-worker.workers.dev/api/history"),
  "https://moj-worker.workers.dev/api/auth",
);
assert.equal(resolveAuthApiBase("self"), "/api/auth");
assert.equal(resolveAuthApiBase("", false, "mapa2.xdrytcha.workers.dev"), "/api/auth");

// Mock localStorage
const storage = new Map<string, string>();
const mockStorage = {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
  clear: () => storage.clear(),
  key: () => null,
  length: 0,
};
(globalThis as unknown as { localStorage: Storage }).localStorage =
  mockStorage as unknown as Storage;
(globalThis as unknown as { window: { localStorage: Storage } }).window = {
  localStorage: mockStorage as unknown as Storage,
} as unknown as { localStorage: Storage };

saveStoredStaffSession({
  token: "abc123token",
  role: "administrator",
  username: "admin",
  displayName: "Główny Administrator",
  expiresAtMs: Date.now() + 100000,
});
const loadedSession = getStoredStaffSession();
assert.equal(loadedSession?.username, "admin");
assert.equal(loadedSession?.role, "administrator");

clearStoredStaffSession();
assert.equal(getStoredStaffSession(), null);

// Brak fallbacku: awaria sieci nie loguje nawet poprawnymi danymi.
const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  const offlineLogin = await loginStaff("admin", TEST_ADMIN_PASSWORD);
  assert.equal(offlineLogin.ok, false, "offline nie może logować lokalnie");
  assert.equal(getVerifiedStaffSession(), null);

  let unverifiedApiCalls = 0;
  globalThis.fetch = (async () => {
    unverifiedApiCalls += 1;
    return new Response(JSON.stringify({ ok: true, users: [] }), { status: 200 });
  }) as typeof fetch;
  const deniedUsers = await fetchStaffUsers("forged-local-token");
  assert.equal(deniedUsers.ok, false, "token z localStorage nie wystarcza do API kont");
  assert.equal(unverifiedApiCalls, 0, "nie wysyłamy nawet żądania z niezweryfikowanym tokenem");

  // Logowanie przez mock D1 nadal działa i nadaje rolę dopiero po odpowiedzi.
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.match(String(input), /\/login$/);
    return new Response(
      JSON.stringify({
        ok: true,
        token: "d1-client-token",
        role: "administrator",
        username: "admin",
        displayName: "Test administratora",
        expiresAtMs: Date.now() + 100000,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
  const d1Login = await loginStaff("admin", TEST_ADMIN_PASSWORD);
  assert.equal(d1Login.ok, true);
  assert.equal(getVerifiedStaffSession()?.token, "d1-client-token");
  clearStoredStaffSession();

  // Polskie nazwy z istniejących kont D1 są kanonizowane do aliasów UI.
  saveStoredStaffSession({
    token: "d1-planner-token",
    role: "administrator",
    username: "planista",
    displayName: "Planista D1",
    expiresAtMs: Date.now() + 100000,
  });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.match(String(input), /\/verify$/);
    return new Response(
      JSON.stringify({
        ok: true,
        session: {
          token: "d1-planner-token",
          role: "planista",
          username: "planista",
          displayName: "Planista D1",
          expiresAtMs: Date.now() + 100000,
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
  const verifiedPlanner = await verifyClientStaffSession();
  assert.equal(verifiedPlanner?.role, "planner");
  assert.equal(getVerifiedStaffSession()?.role, "planner");
  clearStoredStaffSession();

  // Nieznana rola w odpowiedzi serwera nie tworzy uprawnień.
  saveStoredStaffSession({
    token: "invalid-role-token",
    role: "administrator",
    username: "invalid",
    displayName: "Invalid role",
    expiresAtMs: Date.now() + 100000,
  });
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ ok: true, session: { role: "superuser", token: "invalid-role-token" } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;
  assert.equal(await verifyClientStaffSession(), null);
  assert.equal(getVerifiedStaffSession(), null);
  assert.equal(getStoredStaffSession(), null);

  // Stara lokalna rola/token nie przywraca uprawnień po odrzuceniu przez D1.
  saveStoredStaffSession({
    token: "stale-local-token",
    role: "administrator",
    username: "admin",
    displayName: "Stara lokalna sesja",
    expiresAtMs: Date.now() + 100000,
  });
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: false }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;
  assert.equal(await verifyClientStaffSession(), null);
  assert.equal(getVerifiedStaffSession(), null);
  assert.equal(getStoredStaffSession(), null);

  // Chwilowa awaria (5xx albo błąd sieci/timeout) NIE kasuje sesji: token był
  // już potwierdzony przy logowaniu, więc jedno opóźnienie sieci nie może
  // wyrzucać użytkownika z powrotem do okna logowania (pętla na telefonie).
  saveStoredStaffSession({
    token: "transient-token",
    role: "administrator",
    username: "admin",
    displayName: "Chwilowa awaria",
    expiresAtMs: Date.now() + 100000,
  });
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: false, error: "Błąd serwera" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;
  assert.equal((await verifyClientStaffSession())?.token, "transient-token");
  assert.equal(getVerifiedStaffSession()?.token, "transient-token");
  assert.equal(getStoredStaffSession()?.token, "transient-token");

  globalThis.fetch = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  assert.equal((await verifyClientStaffSession())?.token, "transient-token");
  assert.equal(getVerifiedStaffSession()?.token, "transient-token");
  assert.equal(getStoredStaffSession()?.token, "transient-token");
  clearStoredStaffSession();
} finally {
  globalThis.fetch = originalFetch;
  clearStoredStaffSession();
}

// ── 5. Testy synchronizacji ulubionych i ustawień użytkownika w chmurze ───────

const loginForSet = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: TEST_ADMIN_PASSWORD }),
  }),
  env,
);
const adminTokenForSet = ((await loginForSet.json()) as { token: string }).token;

// PUT /api/auth/settings — zapisz ulubione autobusy, linie i motyw
const putSettingsRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/settings", {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${adminTokenForSet}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      favoriteBuses: [
        {
          vehicleId: "123",
          routeName: "C",
          operatorName: "MZUK",
          lat: 50.7,
          lon: 16.2,
          lastSeen: Date.now(),
        },
      ],
      favoriteLines: [{ shortName: "C", longName: "Podzamcze - Sobięcin", color: "#e11d48" }],
      favoriteStops: [
        {
          id: "stop-1",
          name: "Plac Grunwaldzki",
          lat: 50.76,
          lon: 16.28,
          lines: ["C", "2"],
        },
      ],
      theme: "dark",
    }),
  }),
  env,
);
assert.equal(putSettingsRes.status, 200);
const putSettingsJson = (await putSettingsRes.json()) as {
  ok: boolean;
  settings: {
    favoriteBuses: unknown[];
    favoriteLines: { shortName: string }[];
    favoriteStops: { id: string }[];
    theme: string;
  };
};
assert.equal(putSettingsJson.ok, true);
assert.equal(putSettingsJson.settings.theme, "dark");
assert.equal(putSettingsJson.settings.favoriteBuses.length, 1);
assert.equal(putSettingsJson.settings.favoriteLines[0].shortName, "C");
assert.equal(putSettingsJson.settings.favoriteStops[0].id, "stop-1");

// GET /api/auth/settings — pobierz zapisane ustawienia
const getSettingsRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/settings", {
    method: "GET",
    headers: { Authorization: `Bearer ${adminTokenForSet}` },
  }),
  env,
);
assert.equal(getSettingsRes.status, 200);
const getSettingsJson = (await getSettingsRes.json()) as {
  ok: boolean;
  settings: {
    theme: string;
    favoriteLines: { shortName: string }[];
    favoriteStops: { id: string }[];
  };
};
assert.equal(getSettingsJson.ok, true);
assert.equal(getSettingsJson.settings.theme, "dark");
assert.equal(getSettingsJson.settings.favoriteLines[0].shortName, "C");
assert.equal(getSettingsJson.settings.favoriteStops[0].id, "stop-1");

// Weryfikacja sesji również zawiera zaktualizowane ustawienia
const verifyWithSettingsRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/verify", {
    method: "GET",
    headers: { Authorization: `Bearer ${adminTokenForSet}` },
  }),
  env,
);
assert.equal(verifyWithSettingsRes.status, 200);
const verifyWithSettingsJson = (await verifyWithSettingsRes.json()) as {
  ok: boolean;
  session?: { settings?: { theme: string; favoriteLines: { shortName: string }[] } };
};
assert.equal(verifyWithSettingsJson.ok, true);
assert.equal(verifyWithSettingsJson.session?.settings?.theme, "dark");
assert.equal(verifyWithSettingsJson.session?.settings?.favoriteLines[0].shortName, "C");

// ── 6. Nieznana rola w D1 jest odrzucana, nie domyślnie awansowana ─────────
const { mockDb: invalidRoleDb, sessions: invalidRoleSessions } = createMockD1();
await insertTestUser(
  invalidRoleDb,
  "invalid-role-user",
  "invalid-role-user",
  TEST_ADMIN_PASSWORD,
  "superuser",
);
const invalidRoleLogin = await authenticateStaffUser(
  invalidRoleDb,
  "invalid-role-user",
  TEST_ADMIN_PASSWORD,
);
assert.equal(invalidRoleLogin.ok, false);
if (!invalidRoleLogin.ok) assert.equal(invalidRoleLogin.code, "INVALID_ROLE");
invalidRoleSessions.push({
  token: "invalid-role-session",
  user_id: "invalid-role-user",
  role: "superuser",
  username: "invalid-role-user",
  display_name: null,
  created_at_ms: Date.now(),
  expires_at_ms: Date.now() + 100000,
});
assert.equal(
  await verifyStaffSession(invalidRoleDb, "invalid-role-session"),
  null,
  "nieznana rola nie może uzyskać sesji",
);

// ── 7. Cotygodniowe globalne wylogowanie ───────────────────────────────────
const { mockDb: weeklyDb, users: weeklyUsers, sessions: weeklySessions } = createMockD1();
await insertTestUser(weeklyDb, "weekly-active", "weekly-active", TEST_ADMIN_PASSWORD, "planista");
await insertTestUser(
  weeklyDb,
  "weekly-blocked",
  "weekly-blocked",
  TEST_ADMIN_PASSWORD,
  "dyspozytor",
);
const weeklyActiveLogin = await authenticateStaffUser(
  weeklyDb,
  "weekly-active",
  TEST_ADMIN_PASSWORD,
);
const weeklyBlockedLogin = await authenticateStaffUser(
  weeklyDb,
  "weekly-blocked",
  TEST_ADMIN_PASSWORD,
);
assert.equal(weeklyActiveLogin.ok, true);
assert.equal(weeklyBlockedLogin.ok, true);
if (weeklyActiveLogin.ok && weeklyBlockedLogin.ok) {
  for (const session of weeklySessions) session.created_at_ms = 1000;
  const blockedUser = weeklyUsers.find((user) => user.id === "weekly-blocked");
  assert.ok(blockedUser);
  blockedUser.active = 0;
  const usersBeforeWeeklyLogout = JSON.stringify(weeklyUsers);
  const scheduledAt = Date.now();

  // Brak DB w env celowo pomija kolektor GPS; cron autoryzacji musi działać niezależnie.
  await worker.scheduled(
    { cron: WEEKLY_STAFF_LOGOUT_CRON, scheduledTime: scheduledAt } as never,
    { AUTH_DB: weeklyDb } as never,
  );
  assert.equal(weeklySessions.length, 0, "cotygodniowy cron usuwa wszystkie stare sesje");
  assert.equal(
    JSON.stringify(weeklyUsers),
    usersBeforeWeeklyLogout,
    "konta i active nie zmieniają się",
  );
  assert.equal(
    await verifyStaffSession(weeklyDb, weeklyActiveLogin.token),
    null,
    "stary token aktywnego konta jest nieważny",
  );
  assert.equal(
    await verifyStaffSession(weeklyDb, weeklyBlockedLogin.token),
    null,
    "zablokowane konto nie odzyskuje dostępu",
  );
  assert.equal(
    (await authenticateStaffUser(weeklyDb, "weekly-blocked", TEST_ADMIN_PASSWORD)).ok,
    false,
    "active = 0 nadal blokuje logowanie",
  );

  // Nowe logowanie po cutoffie przeżywa powtórne zdarzenie tego samego crona.
  const newLogin = await authenticateStaffUser(weeklyDb, "weekly-active", TEST_ADMIN_PASSWORD);
  assert.equal(newLogin.ok, true);
  if (newLogin.ok) {
    const newSession = weeklySessions.find((session) => session.token === newLogin.token);
    assert.ok(newSession);
    newSession.created_at_ms = scheduledAt + 1;
    await worker.scheduled(
      { cron: WEEKLY_STAFF_LOGOUT_CRON, scheduledTime: scheduledAt } as never,
      { AUTH_DB: weeklyDb } as never,
    );
    assert.equal(weeklySessions.length, 1, "powtórny cron nie wylogowuje nowej sesji");
    assert.notEqual(await verifyStaffSession(weeklyDb, newLogin.token), null);
  }
}

console.log("Wszystkie testy modułu uwierzytelniania i synchronizacji przeszły pomyślnie!");
