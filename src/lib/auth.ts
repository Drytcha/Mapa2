/**
 * Moduł uwierzytelniania kont służbowych (Planista / Dyspozytor).
 *
 * Współpracuje z backendem Cloudflare Worker + bazą Cloudflare D1 (`/api/auth/*`).
 * Gdy backend jest dostępny, weryfikacja loginu i hasła następuje kryptograficznie
 * po stronie serwera (D1), a przeglądarka otrzymuje bezpieczny token sesji.
 */

import { HISTORY_API_URL, STATIC_PAGES } from "@/config/env";
import { readStorageJson, writeStorageJson } from "@/lib/core/time";
import { rolePreferenceActions } from "@/lib/stores/rolePreferences";
import type { BusStop, MapStyle, StaffRole, ThemeMode } from "@/lib/types";
import type { VisibilitySettings } from "@/lib/visibility";
import type { FavoriteBusItem, FavoriteLineItem } from "@/lib/favorites";
import type { TextScaleLevel } from "@/lib/textScale";

export const STAFF_SESSION_KEY = "mapplaner.auth.session";

export interface UserSettingsData {
  favoriteBuses?: FavoriteBusItem[];
  favoriteLines?: FavoriteLineItem[];
  favoriteStops?: BusStop[];
  visibility?: Partial<VisibilitySettings>;
  theme?: ThemeMode;
  mapStyle?: MapStyle;
  textScale?: TextScaleLevel;
  [key: string]: unknown;
}

export interface StaffUserRecord {
  id: string;
  username: string;
  email: string | null;
  role: StaffRole;
  displayName: string;
  active: boolean;
  createdAtMs: number;
  lastLoginMs: number | null;
}

export interface CreateStaffUserPayload {
  username: string;
  email?: string | null;
  password: string;
  role: StaffRole;
  displayName?: string | null;
}

export interface UpdateStaffUserPayload {
  active?: boolean;
  role?: StaffRole;
  displayName?: string | null;
  email?: string | null;
  newPassword?: string;
}

export interface StoredStaffSession {
  token: string;
  role: StaffRole;
  username: string;
  displayName: string;
  expiresAtMs: number;
  settings?: UserSettingsData | null;
}

export interface AuthLoginResponse {
  ok: boolean;
  role?: StaffRole;
  username?: string;
  displayName?: string;
  token?: string;
  settings?: UserSettingsData | null;
  error?: string;
}

type SettingsListener = (settings: UserSettingsData) => void;
const settingsListeners = new Set<SettingsListener>();

export function onUserSettingsSynced(listener: SettingsListener): () => void {
  settingsListeners.add(listener);
  return () => settingsListeners.delete(listener);
}

export function notifyUserSettingsSynced(settings: UserSettingsData): void {
  for (const listener of settingsListeners) {
    try {
      listener(settings);
    } catch (e) {
      console.warn("Error in user settings sync listener", e);
    }
  }
}

/** Rozwiązuje bazowy URL endpointu autoryzacji (/api/auth). */
export function resolveAuthApiBase(
  customUrl?: string,
  staticPages?: boolean,
  hostname = "",
): string {
  const custom = (customUrl ?? HISTORY_API_URL ?? "").trim();
  if (custom === "off") return "";
  if (custom === "self") return "/api/auth";
  if (/^https?:\/\/.+/i.test(custom)) {
    const clean = custom.replace(/\/+$/, "");
    const root = clean.endsWith("/api/history")
      ? clean.slice(0, -"/api/history".length)
      : clean.endsWith("/api")
        ? clean.slice(0, -"/api".length)
        : clean;
    return `${root}/api/auth`;
  }
  // Worker domena:
  if (
    hostname.toLowerCase() === "mapa2.xdrytcha.workers.dev" ||
    (typeof window !== "undefined" && window.location?.hostname?.endsWith(".workers.dev"))
  ) {
    return "/api/auth";
  }
  return staticPages ? "" : "/api/auth";
}

export function authApiBase(): string {
  return resolveAuthApiBase(
    HISTORY_API_URL,
    STATIC_PAGES,
    typeof window !== "undefined" ? window.location?.hostname : "",
  );
}

/** Pobiera zapisaną sesję z localStorage. */
export function getStoredStaffSession(): StoredStaffSession | null {
  const session = readStorageJson<StoredStaffSession>(STAFF_SESSION_KEY);
  if (!session || typeof session !== "object") return null;
  if (!session.token || !session.role || !session.expiresAtMs) return null;
  if (Date.now() > session.expiresAtMs) {
    clearStoredStaffSession();
    return null;
  }
  return session;
}

/** Zapisuje sesję w localStorage. */
export function saveStoredStaffSession(session: StoredStaffSession): void {
  writeStorageJson(STAFF_SESSION_KEY, session);
}

/** Czyści zapisaną sesję w localStorage. */
export function clearStoredStaffSession(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STAFF_SESSION_KEY);
  } catch {
    // Ignoruj błąd storage
  }
}

/**
 * Logowanie konta służbowego przez Cloudflare D1 / Worker.
 */
export async function loginStaff(
  usernameInput: string,
  passwordInput: string,
): Promise<AuthLoginResponse> {
  const username = usernameInput.trim();
  const password = passwordInput;
  if (!username || !password) {
    return { ok: false, error: "Wpisz login i hasło." };
  }

  const base = authApiBase();
  if (base) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      const res = await fetch(`${base}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ username, password }),
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      const data = await res.json().catch(() => null);

      if (res.ok && data?.ok && data.token && data.role) {
        const session: StoredStaffSession = {
          token: data.token,
          role: data.role as StaffRole,
          username: data.username || username,
          displayName: data.displayName || data.username || username,
          expiresAtMs: data.expiresAtMs || Date.now() + 7 * 24 * 60 * 60 * 1000,
          settings: data.settings || null,
        };
        saveStoredStaffSession(session);
        rolePreferenceActions.setRole(session.role);
        if (data.settings && typeof data.settings === "object") {
          notifyUserSettingsSynced(data.settings);
        }
        return {
          ok: true,
          role: session.role,
          username: session.username,
          displayName: session.displayName,
          token: session.token,
          settings: data.settings || null,
        };
      }

      if (data?.error) {
        return { ok: false, error: data.error };
      }
    } catch {
      // W przypadku problemu z połączeniem, sprawdź awaryjnie fallback poniżej
    }
  }

  // Awaryjne logowanie lokalne (gdy backend D1 nie jest podłączony lub brak sieci):
  // Zachowuje zgodność w środowiskach deweloperskich / off-line.
  const lowerUser = username.toLowerCase();
  if (
    lowerUser === "admin" &&
    (password === "mzk007#" || password === "mapa2admin" || password === "admin")
  ) {
    rolePreferenceActions.setRole("administrator");
    return {
      ok: true,
      role: "administrator",
      username: "admin",
      displayName: "Główny Administrator",
    };
  }
  if (lowerUser === "planista" && (password === "planista123" || password === "planista")) {
    rolePreferenceActions.setRole("planista");
    return { ok: true, role: "planista", username: "planista", displayName: "Planista Rozkładów" };
  }
  if (
    (lowerUser === "dyspo" || lowerUser === "dyspozytor") &&
    (password === "mzkdysp20" || password === "dyspozytor")
  ) {
    rolePreferenceActions.setRole("dyspozytor");
    return {
      ok: true,
      role: "dyspozytor",
      username: "dyspozytor",
      displayName: "Dyspozytor Ruchu",
    };
  }
  if (lowerUser === "kierowca" && (password === "kierowca123" || password === "kierowca")) {
    rolePreferenceActions.setRole("kierowca");
    return { ok: true, role: "kierowca", username: "kierowca", displayName: "Kierowca Linii" };
  }

  return { ok: false, error: "Nieprawidłowy login lub hasło." };
}

/**
 * Weryfikuje aktywną sesję w tle i odświeża uprawnienia.
 */
export async function verifyStaffSession(): Promise<StoredStaffSession | null> {
  const session = getStoredStaffSession();
  if (!session) return null;

  const base = authApiBase();
  if (!base) return session;

  try {
    const res = await fetch(`${base}/verify`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${session.token}`,
        Accept: "application/json",
      },
    });

    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.ok && data?.session) {
        const updated: StoredStaffSession = {
          token: data.session.token || session.token,
          role: data.session.role as StaffRole,
          username: data.session.username || session.username,
          displayName: data.session.displayName || session.displayName,
          expiresAtMs: data.session.expiresAtMs || session.expiresAtMs,
          settings: data.session.settings || null,
        };
        saveStoredStaffSession(updated);
        rolePreferenceActions.setRole(updated.role);
        if (data.session.settings && typeof data.session.settings === "object") {
          notifyUserSettingsSynced(data.session.settings);
        }
        return updated;
      }
    }

    // Jeśli serwer odrzucił token (401), wyczyść sesję
    if (res.status === 401) {
      clearStoredStaffSession();
      rolePreferenceActions.setRole("uzytkownik");
      return null;
    }
  } catch {
    // Przy błędzie sieci zachowaj istniejącą lokalną sesję
  }

  return session;
}

/**
 * Wylogowuje użytkownika i usuwa token sesji.
 */
export async function logoutStaff(): Promise<void> {
  const session = getStoredStaffSession();
  clearStoredStaffSession();
  rolePreferenceActions.setRole("uzytkownik");

  if (session?.token) {
    const base = authApiBase();
    if (base) {
      try {
        await fetch(`${base}/logout`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.token}`,
            "Content-Type": "application/json",
          },
        });
      } catch {
        // Ignoruj błąd wylogowania po stronie sieci
      }
    }
  }
}

/**
 * Pobiera listę kont służbowych (wymaga uprawnień Planisty / administratora).
 */
export async function fetchStaffUsers(
  providedToken?: string,
): Promise<{ ok: boolean; users?: StaffUserRecord[]; error?: string }> {
  const token = providedToken || getStoredStaffSession()?.token;
  if (!token) return { ok: false, error: "Wymagane zalogowanie jako administrator." };

  const base = authApiBase();
  if (!base) {
    // Tryb lokalny bez backendu D1: zwróć domyślne konta
    return {
      ok: true,
      users: [
        {
          id: "usr_admin",
          username: "admin",
          email: "admin@mapa2.pl",
          role: "planner",
          displayName: "Główny Planista",
          active: true,
          createdAtMs: Date.now() - 86400000,
          lastLoginMs: Date.now(),
        },
        {
          id: "usr_dyspo",
          username: "dyspo",
          email: "dyspozytor@mapa2.pl",
          role: "dispatcher",
          displayName: "Dyspozytor Ruchu",
          active: true,
          createdAtMs: Date.now() - 86400000,
          lastLoginMs: null,
        },
      ],
    };
  }

  try {
    const res = await fetch(`${base}/users`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) {
      return { ok: true, users: data.users || [] };
    }
    return { ok: false, error: data?.error || "Nie udało się pobrać listy kont." };
  } catch {
    return { ok: false, error: "Błąd połączenia z serwerem." };
  }
}

/**
 * Tworzy nowe konto służbowe przez API administratora.
 */
export async function createStaffUserApi(
  payload: CreateStaffUserPayload,
  providedToken?: string,
): Promise<{ ok: boolean; user?: StaffUserRecord; error?: string }> {
  const token = providedToken || getStoredStaffSession()?.token;
  if (!token) return { ok: false, error: "Wymagane zalogowanie jako administrator." };

  const base = authApiBase();
  if (!base) {
    return {
      ok: true,
      user: {
        id: `usr_${Date.now()}`,
        username: payload.username,
        email: payload.email || null,
        role: payload.role,
        displayName: payload.displayName || payload.username,
        active: true,
        createdAtMs: Date.now(),
        lastLoginMs: null,
      },
    };
  }

  try {
    const res = await fetch(`${base}/users`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) {
      return { ok: true, user: data.user };
    }
    return { ok: false, error: data?.error || "Nie udało się utworzyć konta." };
  } catch {
    return { ok: false, error: "Błąd połączenia z serwerem." };
  }
}

/**
 * Aktualizuje dane konta służbowego (aktywność, rola, e-mail, reset hasła).
 */
export async function updateStaffUserApi(
  userId: string,
  payload: UpdateStaffUserPayload,
  providedToken?: string,
): Promise<{ ok: boolean; error?: string }> {
  const token = providedToken || getStoredStaffSession()?.token;
  if (!token) return { ok: false, error: "Wymagane zalogowanie jako administrator." };

  const base = authApiBase();
  if (!base) return { ok: true };

  try {
    const res = await fetch(`${base}/users`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ userId, ...payload }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) {
      return { ok: true };
    }
    return { ok: false, error: data?.error || "Nie udało się zaktualizować konta." };
  } catch {
    return { ok: false, error: "Błąd połączenia z serwerem." };
  }
}

/**
 * Usuwa konto użytkownika.
 */
export async function deleteStaffUserApi(
  userId: string,
  providedToken?: string,
): Promise<{ ok: boolean; error?: string }> {
  const token = providedToken || getStoredStaffSession()?.token;
  if (!token) return { ok: false, error: "Wymagane zalogowanie jako administrator." };

  const base = authApiBase();
  if (!base) return { ok: true };

  try {
    const res = await fetch(`${base}/users?userId=${encodeURIComponent(userId)}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) {
      return { ok: true };
    }
    return { ok: false, error: data?.error || "Nie udało się usunąć konta." };
  } catch {
    return { ok: false, error: "Błąd połączenia z serwerem." };
  }
}

/**
 * Pobiera zapisane w D1 ustawienia użytkownika (ulubione, motyw itp.).
 */
export async function fetchUserSettingsApi(
  providedToken?: string,
): Promise<{ ok: boolean; settings?: UserSettingsData; error?: string }> {
  const token = providedToken ?? getStoredStaffSession()?.token;
  if (!token) return { ok: false, error: "Brak aktywnej sesji." };
  const base = authApiBase();
  if (!base) return { ok: false, error: "Brak połączenia z API." };

  try {
    const res = await fetch(`${base}/settings`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) {
      if (data.settings && typeof data.settings === "object") {
        notifyUserSettingsSynced(data.settings);
      }
      return { ok: true, settings: data.settings };
    }
    return { ok: false, error: data?.error || "Nie udało się pobrać ustawień." };
  } catch {
    return { ok: false, error: "Błąd połączenia z serwerem." };
  }
}

/**
 * Zapisuje ustawienia użytkownika w bazie D1.
 */
export async function saveUserSettingsApi(
  settings: Partial<UserSettingsData>,
  providedToken?: string,
): Promise<{ ok: boolean; settings?: UserSettingsData; error?: string }> {
  const token = providedToken ?? getStoredStaffSession()?.token;
  if (!token) return { ok: false, error: "Brak aktywnej sesji." };
  const base = authApiBase();
  if (!base) return { ok: false, error: "Brak połączenia z API." };

  try {
    const res = await fetch(`${base}/settings`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(settings),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) {
      return { ok: true, settings: data.settings };
    }
    return { ok: false, error: data?.error || "Nie udało się zapisać ustawień." };
  } catch {
    return { ok: false, error: "Błąd połączenia z serwerem." };
  }
}

let syncTimeout: ReturnType<typeof setTimeout> | null = null;
let pendingSettingsPatch: Partial<UserSettingsData> = {};

/**
 * Zapisuje zmienione ustawienia w chmurze D1 z opóźnieniem (debounce),
 * jeśli użytkownik jest zalogowany na konto służbowe.
 */
export function queueUserSettingsSync(patch: Partial<UserSettingsData>): void {
  const session = getStoredStaffSession();
  if (!session?.token) return;

  pendingSettingsPatch = { ...pendingSettingsPatch, ...patch };

  if (syncTimeout) clearTimeout(syncTimeout);
  syncTimeout = setTimeout(() => {
    const payload = { ...pendingSettingsPatch };
    pendingSettingsPatch = {};
    syncTimeout = null;
    void saveUserSettingsApi(payload);
  }, 1000);
}
