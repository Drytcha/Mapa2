/**
 * Publikacja na GitHub nie może wisieć bez końca.
 *
 * `fetch` bez `signal` czeka domyślnie nieskończenie długo: na słabym łączu
 * przycisk „Publikuj” zostałby w stanie „wysyłanie…” do przeładowania karty.
 * Każde żądanie ma limit czasu (`AbortSignal.timeout`), a każdy wariant błędu
 * dostaje komunikat po polsku mówiący, co się stało i co zrobić.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const config = { owner: "o", repo: "r", branch: "main", path: "routes.json", token: "t" };

const { publishLineRouteOverridesToGitHub } = await import(
  "../src/lib/engine/lineRouteOverrides"
);

type FetchStub = (url: string, init?: RequestInit) => Promise<Response>;
const originalFetch = globalThis.fetch;

async function publishWith(stub: FetchStub): Promise<Error> {
  globalThis.fetch = stub as unknown as typeof fetch;
  try {
    await publishLineRouteOverridesToGitHub(config);
  } catch (error) {
    assert.ok(error instanceof Error, "publikacja rzuca Error, nie string");
    return error;
  } finally {
    globalThis.fetch = originalFetch;
  }
  throw new Error("oczekiwano błędu publikacji");
}

// 1. Timeout odczytu pliku z GitHub.
{
  const error = await publishWith(async () => {
    throw Object.assign(new Error("signal timed out"), { name: "TimeoutError" });
  });
  assert.match(error.message, /Odczyt pliku z GitHub przekroczył limit czasu/);
  assert.match(error.message, /Sprawdź połączenie/, "komunikat mówi, co zrobić");
}

// 2. Timeout zapisu.
{
  let call = 0;
  const error = await publishWith(async () => {
    call += 1;
    if (call === 1) return new Response(null, { status: 404 });
    throw Object.assign(new Error("signal timed out"), { name: "TimeoutError" });
  });
  assert.match(error.message, /Publikacja na GitHub przekroczyła limit czasu/);
  assert.match(
    error.message,
    /Zmiany lokalne są zapisane/,
    "przy timeoucie zapisu użytkownik wie, że nie stracił pracy",
  );
}

// 3. Brak sieci.
{
  const error = await publishWith(async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.match(error.message, /Nie udało się połączyć z GitHub/);
}

// 4. Anulowanie przez użytkownika ma własny komunikat.
{
  const error = await publishWith(async () => {
    throw Object.assign(new Error("aborted"), { name: "AbortError" });
  });
  assert.match(error.message, /została anulowana/);
}

// 5. Kod: żadne żądanie do api.github.com nie idzie bez `signal`.
const source = await readFile(
  new URL("../src/lib/engine/lineRouteOverrides.ts", import.meta.url),
  "utf8",
);
assert.match(
  source,
  /AbortSignal\.timeout\(GITHUB_TIMEOUT_MS\)/,
  "limit czasu pochodzi z AbortSignal.timeout, nie z ręcznego setTimeout",
);
assert.match(
  source,
  /const GITHUB_TIMEOUT_MS = [\d_]+;/,
  "limit czasu jest nazwaną stałą, nie liczbą w środku funkcji",
);
// Żądania do GitHub API (odczyt + zapis pliku) idą przez wrapper z sygnałem.
const wrapperCalls = source.match(/await fetchWithGithubTimeout\(/g) ?? [];
assert.equal(
  wrapperCalls.length,
  2,
  "odczyt i zapis pliku z GitHub używają `fetchWithGithubTimeout` (limit czasu + komunikat)",
);
assert.match(
  source,
  /const getRes = await fetchWithGithubTimeout\(/,
  "odczyt pliku z GitHub jest objęty limitem czasu",
);
assert.match(
  source,
  /const putRes = await fetchWithGithubTimeout\(/,
  "zapis pliku na GitHub jest objęty limitem czasu",
);

console.log("OK: publikacja na GitHub ma limit czasu i czytelne błędy");
