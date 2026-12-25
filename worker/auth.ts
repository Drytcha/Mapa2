/**
 * Uwierzytelnianie kont służbowych (Planista / Dyspozytor) w Cloudflare Worker + D1.
 *
 * Bezpieczeństwo:
 * - Hasła nie są przechowywane w postaci otwartej.
 * - Używamy PBKDF2 z SHA-256, 100 000 iteracji i 16-bajtowej losowej soli (Web Crypto API).
 * - Tokeny sesji to 256-bitowe losowe ciągi hex (kryptograficznie bezpieczne).
 * - Porównanie hashy i tokenów odbywa się w stałym czasie (ochrona przed timing attacks).
 */

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

export type StaffRole =
  "administrator" | "planista" | "dyspozytor" | "kierowca" | "planner" | "dispatcher";

export function normalizeStaffRole(role: string): StaffRole | null {
  const r = (role || "").toLowerCase().trim();
  if (r === "administrator" || r === "admin") return "administrator";
  if (r === "planista" || r === "planner") return "planista";
  if (r === "dyspozytor" || r === "dispatcher") return "dyspozytor";
  if (r === "kierowca" || r === "driver") return "kierowca";
  // Nie zastępujemy nieznanej roli dyspozytorem: fail-closed jest ważniejsze
  // niż wygodne domyślne uprawnienie dla uszkodzonego rekordu.
  return null;
}

export function isAdministratorStaffRole(role: string): boolean {
  const normalized = normalizeStaffRole(role);
  // Planista ma dostęp do zarządzania kontami, więc musi być chroniony tak jak
  // administrator przy blokowaniu/usuwaniu ostatniego konta uprzywilejowanego.
  return normalized === "administrator" || normalized === "planista";
}

export interface StaffUser {
  id: string;
  username: string;
  email?: string | null;
  role: StaffRole;
  displayName: string;
  active: boolean;
  createdAtMs: number;
  lastLoginMs: number | null;
}

export interface StaffUserSummary {
  id: string;
  username: string;
  email: string | null;
  role: StaffRole;
  displayName: string;
  active: boolean;
  createdAtMs: number;
  lastLoginMs: number | null;
}

export interface CreateStaffUserInput {
  username: string;
  email?: string | null;
  password: string;
  role: StaffRole;
  displayName?: string | null;
}

export interface UpdateStaffUserInput {
  displayName?: string | null;
  email?: string | null;
  role?: StaffRole;
  active?: boolean;
  newPassword?: string;
}

export interface StaffSession {
  token: string;
  userId: string;
  role: StaffRole;
  username: string;
  displayName: string;
  createdAtMs: number;
  expiresAtMs: number;
  settings?: Record<string, unknown> | null;
}

export interface AuthLoginSuccess {
  ok: true;
  token: string;
  role: StaffRole;
  username: string;
  displayName: string;
  expiresAtMs: number;
  settings?: Record<string, unknown> | null;
}

export interface AuthError {
  ok: false;
  error: string;
  code?: "INVALID_CREDENTIALS" | "ACCOUNT_DISABLED" | "INVALID_ROLE" | "UNAUTHORIZED" | "SERVER_ERROR";
}

export type AuthLoginResult = AuthLoginSuccess | AuthError;

const PBKDF2_ITERATIONS = 100_000;
const SESSION_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 dni

/** Konwertuje ArrayBuffer na hex string. */
function bufferToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/** Konwertuje hex string na Uint8Array. */
function hexToBytes(hex: string): Uint8Array {
  const len = hex.length;
  const bytes = new Uint8Array(len / 2);
  for (let i = 0; i < len; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes;
}

/** Porównanie dwóch ciągów w stałym czasie (ochrona przed atakami czasowymi). */
export function safeCompare(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let result = 0;
  for (let i = 0; i < aBytes.length; i++) {
    result |= aBytes[i] ^ bBytes[i];
  }
  return result === 0;
}

/** Generuje kryptograficznie bezpieczną losową sól w formacie hex (16 bajtów). */
export function generateSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bufferToHex(bytes.buffer);
}

/** Generuje 256-bitowy losowy token sesji (64 znaki hex). */
export function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bufferToHex(bytes.buffer);
}

/** Generuje hash hasła za pomocą PBKDF2-SHA-256 z podaną solą. */
export async function hashPassword(password: string, saltHex: string): Promise<string> {
  const encoder = new TextEncoder();
  const passwordKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const saltBytes = hexToBytes(saltHex);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: new Uint8Array(saltBytes) as unknown as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    passwordKey,
    256,
  );
  return bufferToHex(derivedBits);
}

/** Weryfikuje hasło względem zapisanego hasha i soli. */
export async function verifyPassword(
  password: string,
  saltHex: string,
  expectedHashHex: string,
): Promise<boolean> {
  const computedHashHex = await hashPassword(password, saltHex);
  return safeCompare(computedHashHex, expectedHashHex);
}

/**
 * Logowanie użytkownika w bazie D1.
 */
export async function authenticateStaffUser(
  db: D1Database,
  usernameInput: string,
  passwordInput: string,
): Promise<AuthLoginResult> {
  const normalizedUsername = usernameInput.trim().toLowerCase();
  if (!normalizedUsername || !passwordInput) {
    return { ok: false, error: "Wpisz login i hasło.", code: "INVALID_CREDENTIALS" };
  }

  const user = await db
    .prepare(
      `SELECT id, username, password_hash, salt, role, display_name, active, created_at_ms, last_login_ms, settings_json
       FROM staff_users
       WHERE lower(username) = ?`,
    )
    .bind(normalizedUsername)
    .first<{
      id: string;
      username: string;
      password_hash: string;
      salt: string;
      role: string;
      display_name: string | null;
      active: number;
      created_at_ms: number;
      last_login_ms: number | null;
      settings_json: string | null;
    }>();

  if (!user) {
    return {
      ok: false,
      error: "Nieprawidłowy login lub hasło.",
      code: "INVALID_CREDENTIALS",
    };
  }

  if (user.active !== 1) {
    return {
      ok: false,
      error: "Konto zostało zablokowane. Skontaktuj się z administratorem.",
      code: "ACCOUNT_DISABLED",
    };
  }

  const isValidPassword = await verifyPassword(passwordInput, user.salt, user.password_hash);
  if (!isValidPassword) {
    return {
      ok: false,
      error: "Nieprawidłowy login lub hasło.",
      code: "INVALID_CREDENTIALS",
    };
  }

  const role = normalizeStaffRole(user.role);
  if (!role) {
    return { ok: false, error: "Konto ma nieprawidłową rolę.", code: "INVALID_ROLE" };
  }
  const now = Date.now();
  const token = generateSessionToken();
  const expiresAtMs = now + SESSION_EXPIRY_MS;
  const displayName = user.display_name || user.username;

  let settings: Record<string, unknown> | null = null;
  if (user.settings_json) {
    try {
      settings = JSON.parse(user.settings_json);
    } catch {
      settings = null;
    }
  }

  await db.batch([
    db
      .prepare(
        `INSERT INTO staff_sessions (token, user_id, role, username, display_name, created_at_ms, expires_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(token, user.id, role, user.username, displayName, now, expiresAtMs),
    db.prepare(`UPDATE staff_users SET last_login_ms = ? WHERE id = ?`).bind(now, user.id),
  ]);

  return {
    ok: true,
    token,
    role,
    username: user.username,
    displayName,
    expiresAtMs,
    settings,
  };
}

/**
 * Weryfikacja aktywnej sesji na podstawie tokenu.
 */
export async function verifyStaffSession(
  db: D1Database,
  token: string,
): Promise<StaffSession | null> {
  const cleanToken = token.trim();
  if (!cleanToken) return null;

  const session = await db
    .prepare(
      `SELECT s.token, s.user_id, u.role, u.username, u.display_name, s.created_at_ms, s.expires_at_ms, u.settings_json
       FROM staff_sessions s
       JOIN staff_users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at_ms > ? AND u.active = 1`,
    )
    .bind(cleanToken, Date.now())
    .first<{
      token: string;
      user_id: string;
      role: string;
      username: string;
      display_name: string | null;
      created_at_ms: number;
      expires_at_ms: number;
      settings_json: string | null;
    }>();

  if (!session) return null;
  const role = normalizeStaffRole(session.role);
  if (!role) return null;

  let settings: Record<string, unknown> | null = null;
  if (session.settings_json) {
    try {
      settings = JSON.parse(session.settings_json);
    } catch {
      settings = null;
    }
  }

  return {
    token: session.token,
    userId: session.user_id,
    role,
    username: session.username,
    displayName: session.display_name || session.username,
    createdAtMs: session.created_at_ms,
    expiresAtMs: session.expires_at_ms,
    settings,
  };
}

/**
 * Pobiera zapisane ustawienia użytkownika (ulubione autobusy, linie, przystanki, motyw itp.).
 */
export async function getUserSettings(
  db: D1Database,
  userId: string,
): Promise<Record<string, unknown> | null> {
  try {
    const row = await db
      .prepare(`SELECT settings_json FROM staff_users WHERE id = ?`)
      .bind(userId)
      .first<{ settings_json: string | null }>();
    if (!row || !row.settings_json) return null;
    return JSON.parse(row.settings_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Zapisuje ustawienia użytkownika w bazie D1.
 */
export async function saveUserSettings(
  db: D1Database,
  userId: string,
  settings: Record<string, unknown>,
): Promise<boolean> {
  try {
    const jsonStr = JSON.stringify(settings);
    await db
      .prepare(`UPDATE staff_users SET settings_json = ? WHERE id = ?`)
      .bind(jsonStr, userId)
      .run();
    return true;
  } catch (error) {
    console.warn("Failed to save user settings in D1", error);
    return false;
  }
}

/**
 * Wylogowanie użytkownika (usunięcie tokenu sesji).
 */
export async function logoutStaffSession(db: D1Database, token: string): Promise<boolean> {
  const cleanToken = token.trim();
  if (!cleanToken) return false;
  try {
    const res = (await db
      .prepare(`DELETE FROM staff_sessions WHERE token = ?`)
      .bind(cleanToken)
      .run()) as { meta?: { changes?: number } } | undefined;
    return (res?.meta?.changes ?? 0) > 0;
  } catch {
    return false;
  }
}

/**
 * Zmiana hasła użytkownika.
 */
export async function changeStaffPassword(
  db: D1Database,
  userId: string,
  oldPassword: string,
  newPassword: string,
): Promise<AuthLoginResult> {
  if (!newPassword || newPassword.length < 6) {
    return { ok: false, error: "Nowe hasło musi mieć co najmniej 6 znaków." };
  }

  const user = await db
    .prepare(
      `SELECT id, username, password_hash, salt, role, display_name, active FROM staff_users WHERE id = ?`,
    )
    .bind(userId)
    .first<{
      id: string;
      username: string;
      password_hash: string;
      salt: string;
      role: string;
      display_name: string | null;
      active: number;
    }>();

  if (!user) return { ok: false, error: "Użytkownik nie istnieje." };

  const validOld = await verifyPassword(oldPassword, user.salt, user.password_hash);
  if (!validOld) return { ok: false, error: "Dotychczasowe hasło jest nieprawidłowe." };

  const newSalt = generateSalt();
  const newHash = await hashPassword(newPassword, newSalt);
  const now = Date.now();
  const token = generateSessionToken();
  const expiresAtMs = now + SESSION_EXPIRY_MS;
  const role = normalizeStaffRole(user.role);
  if (!role) return { ok: false, error: "Konto ma nieprawidłową rolę." };
  const displayName = user.display_name || user.username;

  // Usuń stare sesje i utwórz nową
  await db.batch([
    db
      .prepare(`UPDATE staff_users SET password_hash = ?, salt = ? WHERE id = ?`)
      .bind(newHash, newSalt, userId),
    db.prepare(`DELETE FROM staff_sessions WHERE user_id = ?`).bind(userId),
    db
      .prepare(
        `INSERT INTO staff_sessions (token, user_id, role, username, display_name, created_at_ms, expires_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(token, userId, role, user.username, displayName, now, expiresAtMs),
  ]);

  return {
    ok: true,
    token,
    role,
    username: user.username,
    displayName,
    expiresAtMs,
  };
}

/**
 * Czyści wygasłe sesje (można uruchamiać okresowo w cronie).
 */
export async function purgeExpiredStaffSessions(db: D1Database): Promise<number> {
  try {
    const res = (await db
      .prepare(`DELETE FROM staff_sessions WHERE expires_at_ms <= ?`)
      .bind(Date.now())
      .run()) as { meta?: { changes?: number } } | undefined;
    return res?.meta?.changes ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Cotygodniowe, globalne wylogowanie: usuwa sesje istniejące na wskazany
 * moment. Sesje utworzone później nie znikają przy powtórzeniu tego samego
 * zdarzenia crona. Konta w staff_users pozostają nietknięte.
 */
export async function logoutStaffSessionsBefore(
  db: D1Database,
  beforeMs: number,
): Promise<number> {
  const res = (await db
    .prepare(`DELETE FROM staff_sessions WHERE created_at_ms <= ?`)
    .bind(beforeMs)
    .run()) as { meta?: { changes?: number } } | undefined;
  return res?.meta?.changes ?? 0;
}

/**
 * Pobiera listę wszystkich kont służbowych (dla administratora / planisty).
 */
export async function listStaffUsers(db: D1Database): Promise<StaffUserSummary[]> {
  try {
    const rows = await db
      .prepare(
        `SELECT id, username, email, role, display_name, active, created_at_ms, last_login_ms
         FROM staff_users
         ORDER BY created_at_ms ASC`,
      )
      .all<{
        id: string;
        username: string;
        email: string | null;
        role: string;
        display_name: string | null;
        active: number;
        created_at_ms: number;
        last_login_ms: number | null;
      }>();

    return (rows.results ?? []).flatMap((u) => {
      const role = normalizeStaffRole(u.role);
      // Nie pokazujemy uszkodzonego rekordu jako konta z uprawnieniami.
      if (!role) return [];
      return [
        {
          id: u.id,
          username: u.username,
          email: u.email ?? null,
          role,
          displayName: u.display_name || u.username,
          active: u.active === 1,
          createdAtMs: u.created_at_ms,
          lastLoginMs: u.last_login_ms,
        },
      ];
    });
  } catch {
    return [];
  }
}

/**
 * Tworzy nowe konto służbowe (dostępne tylko dla administratora).
 */
export async function createStaffUser(
  db: D1Database,
  input: CreateStaffUserInput,
): Promise<{ ok: true; user: StaffUserSummary } | { ok: false; error: string }> {
  const username = input.username.trim().toLowerCase();
  const password = input.password;
  const email = (input.email ?? "").trim().toLowerCase() || null;
  const role = normalizeStaffRole(input.role || "dyspozytor");
  if (!role) return { ok: false, error: "Nieprawidłowa rola konta." };
  const displayName = (input.displayName ?? "").trim() || username;

  if (!username || username.length < 3) {
    return { ok: false, error: "Login musi mieć co najmniej 3 znaki." };
  }
  if (!password || password.length < 6) {
    return { ok: false, error: "Hasło musi mieć co najmniej 6 znaków." };
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Nieprawidłowy adres e-mail." };
  }

  // Sprawdź czy login już istnieje
  const existing = await db
    .prepare(`SELECT id FROM staff_users WHERE lower(username) = ?`)
    .bind(username)
    .first<{ id: string }>();
  if (existing) {
    return { ok: false, error: "Użytkownik o podanym loginie już istnieje." };
  }

  // Sprawdź czy e-mail już istnieje
  if (email) {
    const existingEmail = await db
      .prepare(`SELECT id FROM staff_users WHERE lower(email) = ?`)
      .bind(email)
      .first<{ id: string }>();
    if (existingEmail) {
      return { ok: false, error: "Użytkownik o podanym adresie e-mail już istnieje." };
    }
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(password, salt);
  const userId = `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();

  await db
    .prepare(
      `INSERT INTO staff_users (id, username, email, password_hash, salt, role, display_name, active, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    )
    .bind(userId, username, email, passwordHash, salt, role, displayName, now)
    .run();

  return {
    ok: true,
    user: {
      id: userId,
      username,
      email,
      role,
      displayName,
      active: true,
      createdAtMs: now,
      lastLoginMs: null,
    },
  };
}

/**
 * Aktualizuje konto użytkownika (aktywność, rola, dane, zmiana hasła).
 */
export async function updateStaffUser(
  db: D1Database,
  userId: string,
  input: UpdateStaffUserInput,
): Promise<{ ok: boolean; error?: string }> {
  const user = await db
    .prepare(`SELECT id, username, email, role, display_name, active FROM staff_users WHERE id = ?`)
    .bind(userId)
    .first<{
      id: string;
      username: string;
      email: string | null;
      role: string;
      display_name: string | null;
      active: number;
    }>();

  if (!user) return { ok: false, error: "Użytkownik nie istnieje." };

  const stmts: D1PreparedStatement[] = [];

  if (typeof input.active === "boolean") {
    // Nie pozwól zablokować ostatniego aktywnego administratora
    if (!input.active && isAdministratorStaffRole(user.role)) {
      const activeAdmins = await db
        .prepare(
          `SELECT COUNT(*) as count FROM staff_users WHERE (LOWER(role) IN ('administrator', 'admin', 'planner', 'planista')) AND active = 1 AND id != ?`,
        )
        .bind(userId)
        .first<{ count: number }>();
      if (!activeAdmins || activeAdmins.count === 0) {
        return {
          ok: false,
          error: "Nie można zablokować jedynego aktywnego administratora systemu.",
        };
      }
    }
    stmts.push(
      db
        .prepare(`UPDATE staff_users SET active = ? WHERE id = ?`)
        .bind(input.active ? 1 : 0, userId),
    );
    if (!input.active) {
      stmts.push(db.prepare(`DELETE FROM staff_sessions WHERE user_id = ?`).bind(userId));
    }
  }

  if (input.role) {
    const nextRole = normalizeStaffRole(input.role);
    if (!nextRole) return { ok: false, error: "Nieprawidłowa rola konta." };
    stmts.push(db.prepare(`UPDATE staff_users SET role = ? WHERE id = ?`).bind(nextRole, userId));
    stmts.push(
      db.prepare(`UPDATE staff_sessions SET role = ? WHERE user_id = ?`).bind(nextRole, userId),
    );
  }

  if (typeof input.displayName === "string") {
    const nextName = input.displayName.trim() || user.username;
    stmts.push(
      db.prepare(`UPDATE staff_users SET display_name = ? WHERE id = ?`).bind(nextName, userId),
    );
    stmts.push(
      db
        .prepare(`UPDATE staff_sessions SET display_name = ? WHERE user_id = ?`)
        .bind(nextName, userId),
    );
  }

  if (input.email !== undefined) {
    const nextEmail = (input.email ?? "").trim().toLowerCase() || null;
    if (nextEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      return { ok: false, error: "Nieprawidłowy adres e-mail." };
    }
    if (nextEmail && nextEmail !== user.email) {
      const existing = await db
        .prepare(`SELECT id FROM staff_users WHERE lower(email) = ? AND id != ?`)
        .bind(nextEmail, userId)
        .first<{ id: string }>();
      if (existing) {
        return { ok: false, error: "Użytkownik o podanym adresie e-mail już istnieje." };
      }
    }
    stmts.push(db.prepare(`UPDATE staff_users SET email = ? WHERE id = ?`).bind(nextEmail, userId));
  }

  if (input.newPassword) {
    if (input.newPassword.length < 6) {
      return { ok: false, error: "Nowe hasło musi mieć co najmniej 6 znaków." };
    }
    const salt = generateSalt();
    const hash = await hashPassword(input.newPassword, salt);
    stmts.push(
      db
        .prepare(`UPDATE staff_users SET password_hash = ?, salt = ? WHERE id = ?`)
        .bind(hash, salt, userId),
    );
    // Unieważnij istniejące sesje
    stmts.push(db.prepare(`DELETE FROM staff_sessions WHERE user_id = ?`).bind(userId));
  }

  if (stmts.length > 0) {
    await db.batch(stmts);
  }

  return { ok: true };
}

/**
 * Usuwa konto użytkownika.
 */
export async function deleteStaffUser(
  db: D1Database,
  userId: string,
): Promise<{ ok: boolean; error?: string }> {
  const user = await db
    .prepare(`SELECT id, role FROM staff_users WHERE id = ?`)
    .bind(userId)
    .first<{ id: string; role: string }>();

  if (!user) return { ok: false, error: "Użytkownik nie istnieje." };

  if (isAdministratorStaffRole(user.role)) {
    const activeAdmins = await db
      .prepare(
        `SELECT COUNT(*) as count FROM staff_users WHERE (LOWER(role) IN ('administrator', 'admin', 'planner', 'planista')) AND active = 1 AND id != ?`,
      )
      .bind(userId)
      .first<{ count: number }>();
    if (!activeAdmins || activeAdmins.count === 0) {
      return { ok: false, error: "Nie można usunąć jedynego aktywnego administratora." };
    }
  }

  await db.batch([
    db.prepare(`DELETE FROM staff_sessions WHERE user_id = ?`).bind(userId),
    db.prepare(`DELETE FROM staff_users WHERE id = ?`).bind(userId),
  ]);

  return { ok: true };
}
