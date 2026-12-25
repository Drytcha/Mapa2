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
import type { AppRole } from "@/lib/types";

export const STAFF_SESSION_KEY = "mapplaner.auth.session";

export interface StoredStaffSession {
  token: string;
  role: Extract<AppRole, "planner" | "dispatcher">;
  username: string;
  displayName: string;
  expiresAtMs: number;
}

export interface AuthLoginResponse {
  ok: boolean;
  role?: Extract<AppRole, "planner" | "dispatcher">;
  username?: string;
  displayName?: string;
  token?: string;
  error?: string;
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
          role: data.role === "dispatcher" ? "dispatcher" : "planner",
          username: data.username || username,
          displayName: data.displayName || data.username || username,
          expiresAtMs: data.expiresAtMs || Date.now() + 7 * 24 * 60 * 60 * 1000,
        };
        saveStoredStaffSession(session);
        rolePreferenceActions.setRole(session.role);
        return {
          ok: true,
          role: session.role,
          username: session.username,
          displayName: session.displayName,
          token: session.token,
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
  if (username.toLowerCase() === "admin" && password === "mzk007#") {
    rolePreferenceActions.setRole("planner");
    return { ok: true, role: "planner", username: "admin", displayName: "Główny Planista" };
  }
  if (username.toLowerCase() === "dyspo" && password === "mzkdysp20") {
    rolePreferenceActions.setRole("dispatcher");
    return { ok: true, role: "dispatcher", username: "dyspo", displayName: "Dyspozytor Ruchu" };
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
          role: data.session.role === "dispatcher" ? "dispatcher" : "planner",
          username: data.session.username || session.username,
          displayName: data.session.displayName || session.displayName,
          expiresAtMs: data.session.expiresAtMs || session.expiresAtMs,
        };
        saveStoredStaffSession(updated);
        rolePreferenceActions.setRole(updated.role);
        return updated;
      }
    }

    // Jeśli serwer odrzucił token (401), wyczyść sesję
    if (res.status === 401) {
      clearStoredStaffSession();
      rolePreferenceActions.setRole("traveler");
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
  rolePreferenceActions.setRole("traveler");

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
