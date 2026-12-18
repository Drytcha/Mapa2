/**
 * CSP dla zewnętrznych API używanych przez aplikację.
 *
 * `connect-src` w `index.html` wymienia domyślne źródła danych (zbiorkom.live,
 * OSRM, Overpass, …). Gdy build dostanie niestandardowy adres API historii albo
 * OSRM, przeglądarka zablokowałaby zapytania — cicho, bo kod często połyka
 * błędy sieciowe. Origin z konfiguracji jest dopisywany do `connect-src` w
 * momencie builda.
 *
 * Zasady (pilnowane przez `scripts/test-csp.ts` i `test-cloudflare-worker.ts`):
 * - tylko `https:` — CSP w tym projekcie nie dopuszcza innych protokołów,
 * - brak adresu = brak zmian w polityce (domyślnie nic się nie luzuje),
 * - host już obecny w `connect-src` nie jest dublowany.
 *
 * Nazwa `historyCspPlugin` została zachowana dla zgodności z konfiguracją i
 * istniejącymi testami; wtyczka obsługuje teraz również routingu OSRM.
 */
import { loadEnv, type Plugin } from "vite";

type Env = Record<string, string | undefined>;

/** Origin z `VITE_HISTORY_API_URL`, albo `null` dla nieprawidłowego adresu. */
export function historyApiOrigin(env: Env = process.env): string | null {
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

/** HTTPS origins z obu zmiennych wskazujących serwer OSRM. */
export function routingApiOrigins(env: Env = process.env): string[] {
  const origins = new Set<string>();
  for (const key of ["VITE_OSRM_URL", "VITE_OSRM_BUS_URL"] as const) {
    const raw = (env[key] ?? "").trim();
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol === "https:") origins.add(url.origin);
    } catch {
      // Relative/self endpoints are already covered by connect-src 'self'.
    }
  }
  return [...origins];
}

function allowOrigin(html: string, origin: string): string {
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

/** Dopisuje origins do `connect-src`, bez zmiany pozostałych dyrektyw. */
export function allowConnectOrigins(html: string, origins: readonly string[]): string {
  return origins.reduce((current, origin) => allowOrigin(current, origin), html);
}

/** Dopisuje `origin` do `connect-src` w `<meta http-equiv="Content-Security-Policy">` . */
export function allowHistoryOrigin(html: string, origin: string): string {
  return allowConnectOrigins(html, [origin]);
}

export function historyCspPlugin(): Plugin {
  let origins: string[] = [];
  return {
    name: "history-api-csp",
    config(_config, { mode }) {
      // `loadEnv` łączy `process.env` z plikami `.env` — inaczej adres podany
      // w `.env.local` nie trafiłby do polityki (Vite wstrzykuje tylko VITE_*).
      const env = loadEnv(mode, process.cwd(), "VITE_");
      const historyOrigin = historyApiOrigin(env);
      origins = [...routingApiOrigins(env), ...(historyOrigin ? [historyOrigin] : [])];
    },
    transformIndexHtml(html) {
      return allowConnectOrigins(html, origins);
    },
  };
}
