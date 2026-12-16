/**
 * Ponawianie żądań sieciowych z wykładniczym backoffem.
 *
 * Awarie, które warto ponowić, są przejściowe: 429 (limit zapytań), 5xx
 * (serwer chwilowo nie działa) i błędy sieci (`TypeError: Failed to fetch`).
 * Błędy 4xx poza 429 (np. 404) nie zmienią się po sekundzie, więc nie marnujemy
 * na nie czasu użytkownika.
 *
 * Wywołania są celowo sekwencyjne: aplikacja pobiera kilkanaście feedów
 * (GPS, GTFS-RT, brygady) i równoległe ponawianie wszystkich naraz pogorszyłoby
 * sytuację na słabym łączu.
 */

/** Statusy HTTP, które warto ponowić — reszta 4xx to trwałe błędy zapytania. */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export interface FetchWithRetryOptions {
  /** Liczba prób łącznie, w tym pierwsza (domyślnie 3). */
  attempts?: number;
  /** Opóźnienie bazowe w ms; kolejne próby czekają 2×, 4×… (domyślnie 400). */
  baseDelayMs?: number;
  /** Górny limit pojedynczego oczekiwania (domyślnie 4000 ms). */
  maxDelayMs?: number;
  /** Limit czasu pojedynczej próby; domyślnie 8 s. */
  timeoutMs?: number;
  /** Zewnętrzne anulowanie (np. zamknięcie panelu) — przerywa też oczekiwanie. */
  signal?: AbortSignal;
  /** Wstrzykiwane w testach: zamiast `setTimeout`. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** `setTimeout` z możliwością przerwania przez `AbortSignal`. */
function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * `fetch` z limitem czasu i ponowieniem.
 *
 * Zwraca **ostatnią** odpowiedź — także błędną. Dzięki temu wywołujący widzi
 * prawdziwy status (np. 503) i sam decyduje, czy to błąd krytyczny. Rzuca
 * wyjątkiem tylko wtedy, gdy wszystkie próby padły na poziomie sieci albo
 * żądanie zostało anulowane.
 *
 * `AbortSignal.timeout` jest łączony z sygnałem wywołującego przez
 * `AbortSignal.any`, więc anulowanie panelu działa natychmiast, a limit czasu
 * dotyczy każdej próby osobno (dłuższe łącze dostaje więcej czasu niż krótkie
 * oczekiwanie między próbami).
 */
export async function fetchWithRetry(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: FetchWithRetryOptions = {},
): Promise<Response> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 400);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 4_000);
  const timeoutMs = options.timeoutMs ?? 8_000;
  const sleep = options.sleep ?? defaultSleep;
  const callerSignal = options.signal ?? init.signal ?? undefined;

  let lastError: unknown = null;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    callerSignal?.throwIfAborted();

    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;

    try {
      const response = await fetch(input, { ...init, signal });
      if (!isRetryableStatus(response.status)) return response;
      // Ostatnia próba: oddaj odpowiedź, żeby wywołujący zobaczył prawdziwy kod.
      if (attempt === attempts - 1) return response;
      lastError = new Error(`HTTP ${response.status}`);
      // Zużywamy ciało, żeby nie trzymać połączenia otwartego do końca puli.
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      // Anulowanie użytkownika nie jest awarią — nie ponawiamy, tylko przerywamy.
      callerSignal?.throwIfAborted();
      if (error instanceof Error && error.name === "AbortError") throw error;
      lastError = error;
      if (attempt === attempts - 1) throw error;
    }

    const delay = Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);
    if (delay > 0) await sleep(delay, callerSignal);
  }

  // Pętla zawsze kończy się zwrotem lub wyjątkiem; to zabezpieczenie dla TS.
  throw lastError instanceof Error ? lastError : new Error("Nie udało się pobrać danych.");
}
