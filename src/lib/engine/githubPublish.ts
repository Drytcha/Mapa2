// Publikacja nadpisań tras przez GitHub Contents API (6.7).
// Token wyłącznie w sessionStorage; konfiguracja w localStorage; czytelne błędy po polsku.
import type { GitHubPublishConfig, PublishResult } from "../types";

const CONFIG_KEY = "mapplaner.githubPublish.v1";
const TOKEN_KEY = "mapplaner.githubPublish.token.v1";
const TIMEOUT_MS = 15000;

export function loadPublishConfig(): GitHubPublishConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as GitHubPublishConfig;
    if (c.owner && c.repo && c.branch && c.path) return c;
  } catch {
    /* ignore */
  }
  return null;
}

export function savePublishConfig(c: GitHubPublishConfig): void {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
}

export function clearPublishConfig(): void {
  localStorage.removeItem(CONFIG_KEY);
}

/** Token PAT — tylko sessionStorage (nigdy localStorage/repo). */
export function loadPublishToken(): string {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function savePublishToken(token: string): void {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

function apiFetch(url: string, init: RequestInit, token: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  return fetch(url, {
    ...init,
    signal: controller.signal,
    headers: {
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  }).finally(() => clearTimeout(timer));
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToUtf8(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export async function readRemoteFile(
  cfg: GitHubPublishConfig,
  token: string,
): Promise<{ content: string; sha: string } | null> {
  const url = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/${cfg.path}?ref=${encodeURIComponent(cfg.branch)}`;
  const res = await apiFetch(url, { method: "GET" }, token);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(githubErrorText(res.status));
  const json = (await res.json()) as { content?: string; sha?: string };
  if (typeof json.content !== "string" || typeof json.sha !== "string") return null;
  return { content: base64ToUtf8(json.content), sha: json.sha };
}

export async function publishRemoteFile(
  cfg: GitHubPublishConfig,
  opts: { message: string; content: string; token?: string },
): Promise<PublishResult> {
  const token = opts.token ?? loadPublishToken();
  if (!token)
    return { ok: false, error: "Brak tokena GitHub — ustaw go w ustawieniach publikacji." };
  try {
    const existing = await readRemoteFile(cfg, token);
    const body: Record<string, unknown> = {
      message: opts.message,
      content: utf8ToBase64(opts.content),
      branch: cfg.branch,
    };
    if (existing?.sha) body.sha = existing.sha;
    const url = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/${cfg.path}`;
    const res = await apiFetch(url, { method: "PUT", body: JSON.stringify(body) }, token);
    if (!res.ok) return { ok: false, error: githubErrorText(res.status) };
    const json = (await res.json()) as { commit?: { html_url?: string } };
    return { ok: true, commitUrl: json.commit?.html_url };
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      return { ok: false, error: "Przekroczono limit czasu (15 s) — spróbuj ponownie." };
    }
    return { ok: false, error: "Nie udało się połączyć z GitHub — sprawdź sieć." };
  }
}

export function githubErrorText(status: number): string {
  if (status === 401) return "Token GitHub jest nieprawidłowy lub wygasł.";
  if (status === 403) return "Brak uprawnień do zapisu w tym repozytorium.";
  if (status === 404) return "Repozytorium lub ścieżka nie istnieje (albo brak widoku).";
  if (status === 409) return "Plik zmienił się na gałęzi — odśwież i spróbuj ponownie.";
  if (status === 422) return "GitHub odrzucił treść — sprawdź konfigurację publikacji.";
  return `GitHub odpowiedział HTTP ${status}.`;
}
