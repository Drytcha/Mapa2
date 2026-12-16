/**
 * `fetchWithRetry` — ponawianie tylko tam, gdzie ma to sens.
 *
 * Na żywym łączu (autobus w tunelu, proxy z limitem 429) pojedyncze żądanie
 * potrafi paść i wystarczy powtórzyć. Testy pilnują dwóch rzeczy naraz:
 * że ponawiamy to, co przejściowe, i **nie** ponawiamy tego, co trwałe —
 * inaczej błąd 404 kosztowałby użytkownika sekundy oczekiwania.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fetchWithRetry, isRetryableStatus } from "../src/lib/core/fetchRetry";

const originalFetch = globalThis.fetch;
const noSleep = async () => {};

interface Call {
  url: string;
  signal: AbortSignal | undefined;
}

/** Podstawia `fetch`, który zwraca kolejne odpowiedzi (lub rzuca). */
function stubFetch(responses: Array<Response | Error | { status: number }>): { calls: Call[] } {
  const calls: Call[] = [];
  let index = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), signal: init?.signal ?? undefined });
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    return new Response(null, { status: next.status });
  }) as typeof fetch;
  return { calls };
}

// ── 1. Klasyfikacja statusów ──────────────────────────────────────────────
{
  for (const status of [408, 425, 429, 500, 502, 503, 504]) {
    assert.equal(isRetryableStatus(status), true, `${status} jest błędem przejściowym`);
  }
  for (const status of [200, 204, 301, 400, 401, 403, 404, 410, 422]) {
    assert.equal(isRetryableStatus(status), false, `${status} nie zmieni się po powtórzeniu`);
  }
}

// ── 2. Sukces za pierwszym razem = jedno żądanie ──────────────────────────
try {
  {
    const { calls } = stubFetch([new Response("ok", { status: 200 })]);
    const res = await fetchWithRetry("https://example.com/a", {}, { sleep: noSleep });
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1, "bez błędu nie ma ponowień");
    assert.ok(calls[0].signal, "każda próba ma limit czasu (AbortSignal.timeout)");
  }

  // ── 3. 503 → 503 → 200: dwa ponowienia i sukces ─────────────────────────
  {
    const { calls } = stubFetch([
      { status: 503 },
      { status: 503 },
      new Response("ok", { status: 200 }),
    ]);
    const res = await fetchWithRetry("https://example.com/b", {}, { attempts: 3, sleep: noSleep });
    assert.equal(res.status, 200);
    assert.equal(calls.length, 3, "ponawiamy do skutku w ramach limitu prób");
  }

  // ── 4. 404 nie jest ponawiane ───────────────────────────────────────────
  {
    const { calls } = stubFetch([{ status: 404 }, new Response("ok", { status: 200 })]);
    const res = await fetchWithRetry("https://example.com/c", {}, { sleep: noSleep });
    assert.equal(res.status, 404, "wywołujący dostaje prawdziwy status");
    assert.equal(calls.length, 1, "trwały błąd nie marnuje czasu użytkownika");
  }

  // ── 5. Wyczerpanie prób oddaje ostatnią odpowiedź, nie wyjątek ──────────
  {
    const { calls } = stubFetch([{ status: 503 }]);
    const res = await fetchWithRetry("https://example.com/d", {}, { attempts: 3, sleep: noSleep });
    assert.equal(res.status, 503, "po wyczerpaniu prób zwracamy ostatni status");
    assert.equal(calls.length, 3, "wykorzystaliśmy cały budżet prób");
  }

  // ── 6. Błąd sieci na ostatniej próbie rzuca wyjątkiem ──────────────────
  {
    stubFetch([new TypeError("Failed to fetch")]);
    await assert.rejects(
      () => fetchWithRetry("https://example.com/e", {}, { attempts: 2, sleep: noSleep }),
      /Failed to fetch/,
      "brak sieci po wyczerpaniu prób to wyjątek, bo nie ma statusu do zwrócenia",
    );
  }

  // ── 7. Błąd sieci, potem sukces — ponawiamy ──────────────────────────────
  {
    const { calls } = stubFetch([
      new TypeError("Failed to fetch"),
      new Response("ok", { status: 200 }),
    ]);
    const res = await fetchWithRetry("https://example.com/f", {}, { attempts: 2, sleep: noSleep });
    assert.equal(res.status, 200);
    assert.equal(calls.length, 2, "chwilowa awaria sieci jest ponawiana");
  }

  // ── 8. Anulowanie użytkownika przerywa natychmiast ─────────────────────
  {
    const { calls } = stubFetch([{ status: 503 }]);
    const controller = new AbortController();
    controller.abort(new Error("użytkownik zamknął panel"));
    await assert.rejects(
      () =>
        fetchWithRetry(
          "https://example.com/g",
          {},
          { attempts: 3, sleep: noSleep, signal: controller.signal },
        ),
      /zamknął panel/,
      "anulowanie ma pierwszeństwo przed ponawianiem",
    );
    assert.equal(calls.length, 0, "po anulowaniu nie wysyłamy nawet jednego żądania");
  }

  // ── 9. Backoff rośnie wykładniczo i ma sufit ────────────────────────────
  {
    const delays: number[] = [];
    stubFetch([{ status: 503 }]);
    await fetchWithRetry(
      "https://example.com/h",
      {},
      {
        attempts: 5,
        baseDelayMs: 100,
        maxDelayMs: 500,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    );
    assert.deepEqual(delays, [100, 200, 400, 500], "100 → 200 → 400 → sufit 500");
    assert.equal(
      delays.every((delay, i) => i === 0 || delay >= delays[i - 1]),
      true,
      "kolejne oczekiwania nie maleją",
    );
  }

  // ── 10. Sygnał przekazany w `init` też anuluje ──────────────────────────
  {
    const { calls } = stubFetch([{ status: 503 }]);
    const controller = new AbortController();
    controller.abort(new Error("init-owe anulowanie"));
    await assert.rejects(
      () =>
        fetchWithRetry("https://example.com/i", { signal: controller.signal }, { sleep: noSleep }),
      /init-owe/,
    );
    assert.equal(calls.length, 0);
  }
} finally {
  globalThis.fetch = originalFetch;
}

// ── 11. Strumienie, które padają w produkcji, używają retry ───────────────
{
  const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
  const gtfsRt = await read("src/lib/engine/gtfsRt.ts");
  const brigades = await read("src/lib/engine/liveBrigades.ts");

  assert.match(
    gtfsRt,
    /fetchWithRetry\(\s*ZBIORKOM_POSITIONS_URL/,
    "pozycje GPS są ponawiane (najważniejszy strumień mapy)",
  );
  assert.match(
    gtfsRt,
    /fetchWithRetry\(\s*ZBIORKOM_GTFS_RT_URL/,
    "feed GTFS-RT jest ponawiany (podpisy kursów)",
  );
  assert.match(brigades, /fetchWithRetry\(/, "dane brygad (publiczne proxye 429/502) są ponawiane");
  assert.doesNotMatch(
    gtfsRt,
    /await fetch\(ZBIORKOM_/,
    "nie ma już bezpośrednich `fetch` bez ponawiania w strumieniach na żywo",
  );
}

console.log(
  "OK: fetchWithRetry — ponawianie przejściowych błędów z backoffem, bez ponawiania trwałych",
);
