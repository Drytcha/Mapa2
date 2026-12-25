/**
 * Testy modułu uwierzytelniania w Cloudflare Worker + D1 i frontendu.
 */
import assert from "node:assert/strict";
import worker from "../worker/index";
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
  seedDefaultStaffUsers,
} from "../worker/auth";
import {
  loginStaff,
  getStoredStaffSession,
  saveStoredStaffSession,
  clearStoredStaffSession,
  resolveAuthApiBase,
} from "../src/lib/auth";

console.log("Rozpoczynam testy modułu uwierzytelniania...");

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
            return { ...s, settings_json: u.settings_json ?? null } as T;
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

const { mockDb, users, sessions } = createMockD1();

// Inicjalizacja domyślnych kont
await seedDefaultStaffUsers(mockDb);
assert.equal(users.length, 4, "Utworzono domyślne konta");
assert.equal(users[0].username, "admin");
assert.equal(users[0].role, "administrator");
assert.equal(users[1].username, "planista");
assert.equal(users[1].role, "planista");
assert.equal(users[2].username, "dyspo");
assert.equal(users[2].role, "dyspozytor");
assert.equal(users[3].username, "kierowca");
assert.equal(users[3].role, "kierowca");

// Logowanie poprawne (admin)
const loginAdminRes = await authenticateStaffUser(mockDb, "admin", "mapa2admin");
assert.equal(loginAdminRes.ok, true);
if (loginAdminRes.ok) {
  assert.equal(loginAdminRes.role, "administrator");
  assert.equal(loginAdminRes.username, "admin");
  assert.ok(loginAdminRes.token.length > 20);
}

// Logowanie poprawne (dyspo z różną wielkością liter)
const loginDyspoRes = await authenticateStaffUser(mockDb, "DySpO", "mzkdysp20");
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

// Zmiana hasła
if (loginDyspoRes.ok) {
  const changeRes = await changeStaffPassword(
    mockDb,
    "usr_dyspo",
    "mzkdysp20",
    "NoweBezpieczneHaslo2026!",
  );
  assert.equal(changeRes.ok, true);

  // Stare hasło już nie działa
  const oldLogin = await authenticateStaffUser(mockDb, "dyspo", "mzkdysp20");
  assert.equal(oldLogin.ok, false);

  // Nowe hasło działa
  const newLogin = await authenticateStaffUser(mockDb, "dyspo", "NoweBezpieczneHaslo2026!");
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
    body: JSON.stringify({ username: "admin", password: "mapa2admin" }),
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
const separateEnv = { DB: mockDb, AUTH_DB: separateAuthDb };
const separateLoginRes = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "mapa2admin" }),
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

// Test fallbacku logowania w trybie offline / mock
const offlineLogin = await loginStaff("admin", "mapa2admin");
assert.equal(offlineLogin.ok, true);
assert.equal(offlineLogin.role, "administrator");

// ── 5. Testy synchronizacji ulubionych i ustawień użytkownika w chmurze ───────

const loginForSet = await worker.fetch(
  new Request("https://mapa2.xdrytcha.workers.dev/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "mapa2admin" }),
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

console.log("Wszystkie testy modułu uwierzytelniania i synchronizacji przeszły pomyślnie!");
