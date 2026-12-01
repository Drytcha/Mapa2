/**
 * Lekki, zero-zależnościowy rejestr błędów runtime.
 *
 * Aplikacja ma kilkadziesiąt miejsc, gdzie błąd sieci/parse jest celowo
 * połykany (fallback na dane wbudowane). Do tej pory znikał bez śladu: gdy
 * użytkownik zgłaszał „nie działa rozkład”, nie było jak odtworzyć, który
 * fetch zawiódł. Tutaj każde takie miejsce może zostawić krótki wpis.
 *
 * Zasady:
 *  - brak konsoli w produkcji (`console.*` w `src` nadal zero),
 *  - pierścieniowy bufor ostatnich zdarzeń (max 40) w pamięci + `sessionStorage`
 *    po `flush()` — nie rośnie w nieskończoność i nie zawiera danych osobowych,
 *  - ekspozycja `window.__mappaperf.diagnostics()` dla diagnostyki i testów.
 */

export type DiagnosticLevel = "warn" | "error";

export interface DiagnosticEntry {
  at: number;
  level: DiagnosticLevel;
  scope: string;
  message: string;
  /** Krótki, nieidentyfikujący kontekst (np. nazwa pliku, kod HTTP). */
  detail?: string;
}

const MAX_ENTRIES = 40;
const STORAGE_KEY = "mappaperf.diagnostics.v1";

const entries: DiagnosticEntry[] = [];

export function reportDiagnostic(
  level: DiagnosticLevel,
  scope: string,
  error: unknown,
  detail?: string,
): void {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Nieznany błąd";
  entries.push({
    at: Date.now(),
    level,
    scope,
    message: message.slice(0, 240),
    detail: detail?.slice(0, 240),
  });
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  if (level === "error") exposeToWindow();
}

function exposeToWindow(): void {
  if (typeof window === "undefined") return;
  const target = window as unknown as { __mappaperf?: Record<string, unknown> };
  const api = target.__mappaperf ?? {};
  api.diagnostics = () => entries.slice();
  api.exportDiagnostics = () => JSON.stringify(entries, null, 2);
  target.__mappaperf = api;
}

/** Kopiuje bufor do `sessionStorage`, żeby przetrwał odświeżenie strony. */
export function flushDiagnostics(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch {
    /* tryb prywatny / brak miejsca — bufor w pamięci wystarczy */
  }
}

export function readPersistedDiagnostics(): DiagnosticEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DiagnosticEntry[]) : [];
  } catch {
    return [];
  }
}

export function clearDiagnostics(): void {
  entries.length = 0;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

exposeToWindow();
