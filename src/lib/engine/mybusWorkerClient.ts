/**
 * Klient pozycji MYBUS po stronie przeglądarki.
 *
 * Sam serwis MYBUS (`rozklad.walbrzych.eu`) jest HTTP i bez CORS, więc
 * przeglądarka nie może go pytać wprost — pozycje pobiera Worker
 * (`GET /api/mybus/vehicles`, protokół w `mybusPositions.ts`), a tu tylko
 * je odbieramy. Adres Workera rozwiązujemy tak samo jak adres API
 * logowania (`authApiBase`), żeby jeden `VITE_HISTORY_API_URL` obsługiwał
 * oba endpointy; bez skonfigurowanego Workera źródło jest po prostu
 * wyłączone (`null`) zamiast kończyć się błędami 404 na GitHub Pages.
 */
import { authApiBase } from "../auth";
import { fetchWithRetry } from "../core/fetchRetry";
import type { MybusRawPosition } from "./mybusPositions";

/** Czysta funkcja adresu endpointu MYBUS na podstawie bazowego adresu API. */
export function resolveMybusWorkerUrl(apiBase: string): string | null {
  const base = apiBase.trim().replace(/\/+$/, "");
  if (!base) return null;
  return `${base.replace(/\/api\/auth$/, "")}/api/mybus/vehicles`;
}

/** Adres endpointu pozycji MYBUS w bieżącym buildzie; `null` = źródło wyłączone. */
export function mybusWorkerUrl(): string | null {
  return resolveMybusWorkerUrl(authApiBase());
}

interface MybusWorkerResponse {
  ok?: boolean;
  vehicles?: unknown;
}

function isUsablePosition(value: unknown): value is MybusRawPosition {
  if (!value || typeof value !== "object") return false;
  const candidate = value as MybusRawPosition;
  const location = candidate.location;
  return (
    typeof candidate.vehicle?.id === "string" &&
    candidate.vehicle.id.trim().length > 0 &&
    Array.isArray(location) &&
    location.length === 2 &&
    Number.isFinite(location[0]) &&
    Number.isFinite(location[1]) &&
    typeof candidate.timestamp === "number" &&
    Number.isFinite(candidate.timestamp)
  );
}

/**
 * Pobiera pozycje MYBUS przez Worker. Rzuca przy błędzie HTTP/protokole —
 * wywołujący (`gtfsRt.ts`) traktuje MYBUS jako źródło zapasowe, więc
 * awaria nie może wysypać całej floty. Bez Workera zwraca pustą listę.
 */
export async function fetchMybusPositionsViaWorker(): Promise<MybusRawPosition[]> {
  const url = mybusWorkerUrl();
  if (!url) return [];
  const res = await fetchWithRetry(
    url,
    { cache: "no-store" },
    { attempts: 2, baseDelayMs: 300, timeoutMs: 7_000 },
  );
  if (!res.ok) throw new Error(`MYBUS (Worker): HTTP ${res.status}`);
  const payload = (await res.json()) as MybusWorkerResponse;
  if (!Array.isArray(payload.vehicles)) return [];
  return payload.vehicles.filter(isUsablePosition);
}
