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

export interface StaffUser {
  id: string;
  username: string;
  role: "planner" | "dispatcher";
  displayName: string;
  active: boolean;
  createdAtMs: number;
  lastLoginMs: number | null;
}

export interface StaffSession {
  token: string;
  userId: string;
  role: "planner" | "dispatcher";
  username: string;
  displayName: string;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface AuthLoginSuccess {
  ok: true;
  token: string;
  role: "planner" | "dispatcher";
  username: string;
  displayName: string;
  expiresAtMs: number;
}

export interface AuthError {
  ok: false;
  error: string;
  code?: "INVALID_CREDENTIALS" | "ACCOUNT_DISABLED" | "UNAUTHORIZED" | "SERVER_ERROR";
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
 * Automatyczna inicjalizacja domyślnych kont służbowych, jeśli tabela użytkowników jest pusta.
 * Tworzy bezpiecznie zahashowane konta startowe:
 * - admin / mzk007# (Planista)
 * - dyspo / mzkdysp20 (Dyspozytor)
 */
export async function seedDefaultStaffUsers(db: D1Database): Promise<void> {
  try {
    const existingCount = await db
      .prepare("SELECT COUNT(*) as count FROM staff_users")
      .first<{ count: number }>();
    if (existingCount && existingCount.count > 0) return;

    const now = Date.now();
    const adminSalt = generateSalt();
    const adminHash = await hashPassword("mzk007#", adminSalt);

    const dyspoSalt = generateSalt();
    const dyspoHash = await hashPassword("mzkdysp20", dyspoSalt);

    await db.batch([
      db
        .prepare(
          `INSERT OR IGNORE INTO staff_users (id, username, password_hash, salt, role, display_name, active, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind("usr_admin", "admin", adminHash, adminSalt, "planner", "Główny Planista", 1, now),
      db
        .prepare(
          `INSERT OR IGNORE INTO staff_users (id, username, password_hash, salt, role, display_name, active, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind("usr_dyspo", "dyspo", dyspoHash, dyspoSalt, "dispatcher", "Dyspozytor Ruchu", 1, now),
    ]);
  } catch (error) {
    console.warn("staff_users seeding skipped or failed", error);
  }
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

  // Upewnij się, że tabela ma dane startowe przy pierwszym uruchomieniu
  await seedDefaultStaffUsers(db);

  const user = await db
    .prepare(
      `SELECT id, username, password_hash, salt, role, display_name, active, created_at_ms, last_login_ms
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

  const role = user.role === "dispatcher" ? "dispatcher" : "planner";
  const now = Date.now();
  const token = generateSessionToken();
  const expiresAtMs = now + SESSION_EXPIRY_MS;
  const displayName = user.display_name || user.username;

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
      `SELECT s.token, s.user_id, s.role, s.username, s.display_name, s.created_at_ms, s.expires_at_ms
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
    }>();

  if (!session) return null;

  return {
    token: session.token,
    userId: session.user_id,
    role: session.role === "dispatcher" ? "dispatcher" : "planner",
    username: session.username,
    displayName: session.display_name || session.username,
    createdAtMs: session.created_at_ms,
    expiresAtMs: session.expires_at_ms,
  };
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
  const role = user.role === "dispatcher" ? "dispatcher" : "planner";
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
