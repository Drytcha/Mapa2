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
    error instanceof Error ? error.message : typeof error === "string" ? error : "Nieznany błąd";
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

/**
 * Ogon działań („co użytkownik zrobił przed błędem”).
 *
 * Sam `Error #185` mówi, że komponent wpadł w pętlę, ale nie mówi **po czym**
 * — a pętle w tym projekcie startują z konkretnej interakcji (klik w autobus,
 * wybór brygady, wejście w kursówkę). Bufor jest celowo tani: 24 ostatnie
 * akcje, wyłącznie nazwy zdarzeń, bez argumentów i bez danych osobowych.
 * Trafia do raportu błędu razem z diagnostyką.
 */
const MAX_TRACES = 24;
const traceBuffer: Array<{ at: number; action: string }> = [];

export function traceAction(action: string): void {
  traceBuffer.push({ at: Date.now(), action: action.slice(0, 80) });
  if (traceBuffer.length > MAX_TRACES) traceBuffer.splice(0, traceBuffer.length - MAX_TRACES);
}

export function readActionTrace(): Array<{ at: number; action: string }> {
  return traceBuffer.slice();
}

/**
 * Strażnik przed pętlą aktualizacji (React #185).
 *
 * React przerywa pętlę i rzuca anonimowy „Maximum update depth exceeded”,
 * a `componentStack` pokazuje tylko komponent, w którym pętla wybuchła — nie
 * mówi **który efekt** ją napędza. Tutaj każdy podejrzany efekt melduje się
 * pod nazwą; gdy ten sam efekt odpali się zbyt często w krótkim czasie,
 * zostawiamy nazwę w diagnostyce, więc raport błędu mówi wprost: „pętla
 * w efekcie: <nazwa>”.
 *
 * Strażnik nic nie blokuje (nie zmieniamy zachowania aplikacji) — tylko
 * zbiera dowód dla kolejnego zgłoszenia.
 */
const GUARD_WINDOW_MS = 1000;
const GUARD_LIMIT = 30;
const guardHits = new Map<string, number[]>();
/** Ostatni raport per efekt — dwie różne pętle nie mogą się wzajemnie wyciszyć. */
const lastGuardReportAt = new Map<string, number>();

export function guardEffect(name: string): void {
  const now = Date.now();
  const hits = guardHits.get(name) ?? [];
  hits.push(now);
  while (hits.length && now - hits[0] > GUARD_WINDOW_MS) hits.shift();
  guardHits.set(name, hits);
  if (hits.length < GUARD_LIMIT) return;
  // Jeden wpis na sekundę **na efekt** — w pętli ta funkcja leci setki razy
  // i zalałaby bufor, ale inna pętla musi zostać zauważona osobno.
  const lastAt = lastGuardReportAt.get(name) ?? 0;
  if (now - lastAt < GUARD_WINDOW_MS) return;
  lastGuardReportAt.set(name, now);
  reportDiagnostic(
    "warn",
    "render-loop",
    `Pętla aktualizacji w efekcie: ${name}`,
    `${hits.length}/s`,
  );
  flushDiagnostics();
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

/** Bieżący bufor w pamięci (bez `sessionStorage` — przydaje się w testach). */
export function readDiagnostics(): DiagnosticEntry[] {
  return entries.slice();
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
