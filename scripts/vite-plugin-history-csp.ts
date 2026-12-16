/**
 * Wtyczka CSP dla adresu API wspólnej historii kursów (Cloudflare Worker).
 *
 * Aplikacja domyślnie nie ma backendu, więc `connect-src` w `index.html`
 * wymienia tylko źródła danych (zbiorkom.live, OSRM, Overpass, …). Gdy build
 * dostanie `VITE_HISTORY_API_URL` (np. domenę Workera dla wdrożenia na GitHub
 * Pages), przeglądarka zablokowałaby każde zapytanie do tego API — cicho, bo
 * `fetchRemoteHistoryRecords()` połyka błędy i zostawia użytkownika przy
 * lokalnym IndexedDB. Dlatego host z konfiguracji jest dopisywany do
 * `connect-src` w momencie builda.
 *
 * Zasady (pilnowane przez `scripts/test-csp.ts` i `test-cloudflare-worker.ts`):
 * - tylko `https:` — CSP w tym projekcie nie dopuszcza innych protokołów,
 * - brak adresu = brak zmian w polityce (domyślnie nic się nie luzuje),
 * - host już obecny w `connect-src` nie jest dublowany.
 */
import { loadEnv, type Plugin } from "vite";

/**
 * Origin z `VITE_HISTORY_API_URL`, albo `null`, gdy adres nie jest ustawiony,
 * nie jest absolutnym URL-em lub nie używa https.
 */
export function historyApiOrigin(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = (env.VITE_HISTORY_API_URL ?? "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Dopisuje `origin` do `connect-src` w `<meta http-equiv="Content-Security-Policy">`. */
export function allowHistoryOrigin(html: string, origin: string): string {
  if (!origin) return html;
  const policy = /content="([^"]*connect-src[^"]*)"/.exec(html)?.[1];
  if (!policy) return html;
  const sources = /(?:^|;)\s*connect-src\s+([^;]+)/.exec(policy)?.[1]?.trim();
  if (!sources) return html;
  if (sources.split(/\s+/).includes(origin)) return html;
  const updated = policy.replace(
    /((?:^|;)\s*connect-src\s+[^;]+)/,
    (match) => `${match.replace(/\s+$/, "")} ${origin}`,
  );
  return html.replace(policy, updated);
}

export function historyCspPlugin(): Plugin {
  let origin: string | null = null;
  return {
    name: "history-api-csp",
    config(_config, { mode }) {
      // `loadEnv` łączy `process.env` z plikami `.env` — inaczej adres podany
      // w `.env.local` nie trafiłby do polityki (Vite wstrzykuje tylko VITE_*).
      origin = historyApiOrigin(loadEnv(mode, process.cwd(), "VITE_"));
    },
    transformIndexHtml(html) {
      return origin ? allowHistoryOrigin(html, origin) : html;
    },
  };
}
