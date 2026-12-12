// fetch z retry + timeout (AbortSignal.timeout), backoff wykładniczy.
export interface FetchRetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  opts: FetchRetryOptions = {},
): Promise<Response> {
  const attempts = opts.attempts ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 300;
  const timeoutMs = opts.timeoutMs ?? 7000;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const signals = opts.signal ? [opts.signal, controller.signal] : [controller.signal];
    const combined =
      typeof AbortSignal.any === "function" ? AbortSignal.any(signals) : controller.signal;
    try {
      const res = await fetch(url, { ...init, signal: combined });
      clearTimeout(timer);
      if (!res.ok && (res.status === 429 || res.status >= 500) && attempt < attempts - 1) {
        await sleep(baseDelayMs * 2 ** attempt);
        continue;
      }
      return res;
    } catch (e) {
      clearTimeout(timer);
      lastError = e;
      if (opts.signal?.aborted) throw e;
      if (attempt < attempts - 1) await sleep(baseDelayMs * 2 ** attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Nie udało się pobrać: ${url}`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
