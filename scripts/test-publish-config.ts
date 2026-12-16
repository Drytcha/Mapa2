/**
 * Regresja bezpieczeństwa: token publikacji na GitHubie nie może trafić do
 * `localStorage` (żyje do zamknięcia karty w `sessionStorage`), a stary zapis
 * z poprzednich wersji aplikacji musi dać się odczytać i wyczyścić.
 */
import assert from "node:assert/strict";

const local = new Map<string, string>();
const session = new Map<string, string>();
const storage = (rows: Map<string, string>) => ({
  getItem: (key: string) => rows.get(key) ?? null,
  setItem: (key: string, value: string) => void rows.set(key, value),
  removeItem: (key: string) => void rows.delete(key),
  clear: () => rows.clear(),
  key: (index: number) => [...rows.keys()][index] ?? null,
  get length() {
    return rows.size;
  },
});
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: storage(local),
});
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: storage(session),
});

const { loadGitHubPublishConfig, saveGitHubPublishConfig, clearGitHubPublishToken } =
  await import("../src/lib/engine/lineRouteOverrides");

const CONFIG_KEY = "mapplaner.githubPublish.v1";
const TOKEN_KEY = "mapplaner.githubPublish.token.v1";

// Stara wersja trzymała token razem z konfiguracją w localStorage.
local.set(
  CONFIG_KEY,
  JSON.stringify({
    owner: "Drytcha",
    repo: "Mapa2",
    branch: "main",
    path: "src/data/line-route-overrides.json",
    token: "ghp_legacy",
  }),
);
let cfg = loadGitHubPublishConfig();
assert.equal(cfg.token, "ghp_legacy", "token ze starego zapisu jest nadal honorowany");
assert.equal(cfg.owner, "Drytcha", "konfiguracja repozytorium jest zachowana");

saveGitHubPublishConfig({ ...cfg, token: "ghp_new" });
assert.equal(session.get(TOKEN_KEY), "ghp_new", "nowy token trafia do sessionStorage");
assert.ok(
  !JSON.stringify(local.get(CONFIG_KEY)).includes("ghp_new"),
  "nowy token nie trafia do localStorage",
);
assert.ok(
  !("token" in (JSON.parse(local.get(CONFIG_KEY) ?? "{}") as object)),
  "stary token jest usuwany z localStorage",
);
assert.equal(loadGitHubPublishConfig().token, "ghp_new", "token jest odczytywany z sesji");

clearGitHubPublishToken();
assert.equal(loadGitHubPublishConfig().token, "", "wylogowanie usuwa token");

session.clear();
cfg = loadGitHubPublishConfig();
assert.equal(cfg.token, "", "nowa karta nie dziedziczy tokenu");
assert.equal(cfg.repo, "Mapa2", "adres repozytorium zostaje po zamknięciu karty");

console.log("OK: token publikacji żyje tylko w sessionStorage i migruje ze starego zapisu");
