/**
 * Cross-check numeracji taborowej: SIP/myBus (R&G PLUS, rozklad.walbrzych.eu)
 * jako niezależne źródło prawdy wobec feedu zbiorkom.
 *
 * Po co: nadajniki GPS potrafią być fizycznie zamienione między wozami
 * (para 26/414 i 27/352 w `VEHICLE_ID_CORRECTIONS`). Feed (i GTFS-RT zbiorkom)
 * raportuje wtedy fizyczny wóz numerem drugiego wozu z pary, a aplikacja
 * pokazuje złego przewoźnika/model na brygadzie. SIP pokazuje natomiast
 * numer fizyczny zgodny z przydziałem dyspozytora (potwierdzone dla
 * brygady 20-01: SIP = 352, feed = „27").
 *
 * Ten moduł to czysta logika — parsowanie odpowiedzi SIP, dopasowanie
 * przydziałów SIP↔feed oraz progi promocji pary do aktywnej korekty.
 * Pobieranie HTTP i zapis do D1 są w `worker/index.ts` (pollAndStore).
 *
 * Promocja pary do auto-korekty wymaga trwałej niezgodności: co najmniej
 * `PROMOTION_MIN_MISMATCHES` obserwacji w oknie co najmniej
 * `PROMOTION_MIN_SPAN_MS` i zgodności co najwyżej 1/4 liczby niezgodności.
 * Jednorazowe rozjazdy (opóźnienie danych SIP względem feedu, podmiana wozu
 * na brygadzie w trakcie dnia) nie wystarczą, żeby cokolwiek przepisać.
 */

export interface SipVehicle {
  /** Numer fizyczny z SIP (po normalizacji, np. „352"). */
  fleetId: string;
  line: string;
  /** Brygada/zadanie po normalizacji (np. „20-1"), jeśli SIP ją podaje. */
  brigade?: string;
  lat?: number;
  lon?: number;
}

export interface FeedVehicleForMatch {
  /** Numer z feedu (surowy, przed jakąkolwiek korektą). */
  vehicleId: string;
  line: string;
  brigade?: string;
  lat?: number;
  lon?: number;
}

export interface AssignmentMismatch {
  /** Numer raportowany przez feed (nadajnik). */
  feedId: string;
  /** Numer fizyczny z SIP. */
  physicalId: string;
  via: "brigade" | "position";
}

export interface SwapCandidateStats {
  mismatchCount: number;
  agreeCount: number;
  firstSeenMs: number;
  lastSeenMs: number;
}

/** Minimalna liczba obserwacji niezgodności, żeby rozważyć promocję pary. */
export const PROMOTION_MIN_MISMATCHES = 10;
/** Minimalny rozstęp w czasie pierwszej i ostatniej niezgodności (90 min). */
export const PROMOTION_MIN_SPAN_MS = 90 * 60_000;
/** Maks. cap aktywnych par z auto-korekty (bezpiecznik przed szaleństwem). */
export const MAX_ACTIVE_DYNAMIC_PAIRS = 12;
/** Para bez obserwacji niezgodności dłużej niż 48 h wraca do nieaktywnej. */
export const DYNAMIC_PAIR_STALE_MS = 48 * 3_600_000;
/** Dopasowanie po pozycji: ta sama linia i dystans do feedu poniżej progu. */
export const MATCH_MAX_DISTANCE_M = 250;

/**
 * Normalizacja numeru taborowego: liczby i ciągi liczbowe bez wiodących zer
 * („027" → „27", „#352" → „352"), inne krótkie identyfikatory w uppercase.
 * Zwraca `null`, gdy wartość nie nadaje się na numer wozu.
 */
export function normalizeFleetId(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && Number.isInteger(value) && value >= 0 ? String(value) : null;
  }
  if (typeof value !== "string") return null;
  const s = value.trim().replace(/^#/, "").trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return s.replace(/^0+(?=\d)/, "");
  if (s.length <= 20 && /^[\p{L}\p{N}_-]+$/u.test(s)) return s.toUpperCase();
  return null;
}

/**
 * Normalizacja brygady/zadania do postaci „20-1" / „C-3": separatory
 * (-, /, spacje) ujednolicone, części liczbowe bez wiodących zer.
 * Po obu stronach (SIP i feed) ta sama normalizacja, więc „20-01" z feedu
 * i „20/1" z SIP dopasowują się do siebie.
 */
export function normalizeBrigade(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const s = String(value).trim().toUpperCase();
  if (!s) return null;
  const parts = s.split(/[^A-Z0-9]+/).filter(Boolean);
  if (!parts.length) return null;
  return parts.map((p) => (/^\d+$/.test(p) ? p.replace(/^0+(?=\d)/, "") : p)).join("-");
}

/** Linia po normalizacji: uppercase, pojedyncze spacje. */
export function normalizeLine(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Klucz pary niezależny od kierunku (np. „27|352"). */
export function pairKeyFor(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/* -------------------------------------------------------------------------- */
/* Parsowanie odpowiedzi SIP (defensywne — kształt API nie jest udokumentowany) */
/* -------------------------------------------------------------------------- */

function normalizedKeyMap(obj: Record<string, unknown>): Map<string, unknown> {
  const map = new Map<string, unknown>();
  for (const [key, value] of Object.entries(obj)) {
    const nk = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!map.has(nk)) map.set(nk, value);
  }
  return map;
}

const FLEET_KEYS = [
  "fleetnumber",
  "vehiclenumber",
  "fleetid",
  "vehicleid",
  "nrboczny",
  "numerboczny",
  "boczny",
  "numer",
  "taborowy",
  "vehicle",
] as const;
const LINE_KEYS = ["linia", "line", "nazwalinii", "routename", "route", "nrlinii"] as const;
const BRIGADE_KEYS = ["brygada", "zadanie", "brigade", "task", "duty", "kursowka"] as const;
const LAT_KEYS = ["lat", "latitude", "szerokosc"] as const;
const LON_KEYS = ["lon", "lng", "longitude", "dlugosc"] as const;
const POSITION_KEYS = ["position", "location", "coords", "coordinates", "pozycja", "gps"] as const;

function firstPresent(map: Map<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (map.has(key)) return map.get(key);
  }
  return undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.replace(",", "."));
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/**
 * Para współrzędnych z tablicy. Konwencja geo (Polska): szerokość ~49–55,
 * długość ~14–24 — obie wartości są < 90, więc sam zakres nie rozróżnia
 * kolejności; rozróżnia ją przynależność do przedziałów PL.
 */
function coordsFromPair(a: number, b: number): { lat: number; lon: number } | undefined {
  const aIsLat = a >= 42 && a <= 56;
  const bIsLat = b >= 42 && b <= 56;
  if (aIsLat && !bIsLat) return { lat: a, lon: b };
  if (bIsLat && !aIsLat) return { lat: b, lon: a };
  return undefined;
}

function extractCoords(map: Map<string, unknown>): { lat?: number; lon?: number } {
  const lat = asFiniteNumber(firstPresent(map, LAT_KEYS));
  const lon = asFiniteNumber(firstPresent(map, LON_KEYS));
  if (lat !== undefined && lon !== undefined) return { lat, lon };
  for (const key of POSITION_KEYS) {
    const raw = map.get(key);
    if (Array.isArray(raw) && raw.length >= 2) {
      const pair = coordsFromPair(Number(raw[0]), Number(raw[1]));
      if (pair) return pair;
    }
    if (raw && typeof raw === "object") {
      const inner = normalizedKeyMap(raw as Record<string, unknown>);
      const ilat = asFiniteNumber(firstPresent(inner, LAT_KEYS));
      const ilon = asFiniteNumber(firstPresent(inner, LON_KEYS));
      if (ilat !== undefined && ilon !== undefined) return { lat: ilat, lon: ilon };
    }
  }
  return {};
}

function extractVehicle(
  obj: Record<string, unknown>,
  inheritedFleetId?: string,
): SipVehicle | null {
  const map = normalizedKeyMap(obj);
  let fleetId = normalizeFleetId(firstPresent(map, FLEET_KEYS));
  const lineRaw = firstPresent(map, LINE_KEYS);
  const line = lineRaw === undefined ? "" : normalizeLine(lineRaw);
  // `id` bierzemy tylko, gdy obiekt wygląda na pojazd (ma linię albo pozycję) —
  // inaczej każdy węzeł JSON z losowym id byłby kandydatem.
  if (!fleetId && (line || map.has("lat") || map.has("latitude") || map.has("position"))) {
    fleetId = normalizeFleetId(map.get("id"));
  }
  // Sam pod-obiekt pozycji ({"latitude":...}) pod odziedziczonym numerem
  // nadrzędnego pojazdu nie jest osobnym wozem — odziedziczony numer liczy
  // się tylko dla obiektów z linią albo brygadą.
  if (!fleetId && inheritedFleetId && !line && !BRIGADE_KEYS.some((k) => map.has(k))) return null;
  if (!fleetId) fleetId = inheritedFleetId ?? null;
  if (!fleetId) return null;
  const coords = extractCoords(map);
  if (!line && coords.lat === undefined) return null;
  const brigade = normalizeBrigade(firstPresent(map, BRIGADE_KEYS)) ?? undefined;
  return { fleetId, line, ...(brigade ? { brigade } : {}), ...coords };
}

/**
 * Wyciąga listę pojazdów z odpowiedzi SIP niezależnie od dokładnego kształtu:
 * tablica obiektów, `{ vehicles: [...] }`, GeoJSON FeatureCollection,
 * mapa `{ "352": { linia... } }` itd. Obiekty bez numeru wozu albo bez linii
 * i pozycji są pomijane. Głębokość i liczba odwiedzonych węzłów ograniczone.
 */
export function parseSipVehicles(payload: unknown): SipVehicle[] {
  const out: SipVehicle[] = [];
  const seen = new Set<string>();
  let visited = 0;

  const push = (vehicle: SipVehicle | null): void => {
    if (!vehicle) return;
    const key = `${vehicle.fleetId}|${vehicle.line}|${vehicle.brigade ?? ""}|${vehicle.lat ?? ""},${vehicle.lon ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(vehicle);
  };

  const walk = (node: unknown, inheritedFleetId?: string): void => {
    if (++visited > 20_000) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, inheritedFleetId);
      return;
    }
    if (!node || typeof node !== "object") return;
    const obj = node as Record<string, unknown>;

    // GeoJSON Feature: właściwości niosą numer/linię, geometria współrzędne.
    if (obj.type === "Feature" && obj.properties && typeof obj.properties === "object") {
      const vehicle = extractVehicle(obj.properties as Record<string, unknown>, inheritedFleetId);
      const geometry = obj.geometry as { coordinates?: unknown } | undefined;
      if (vehicle && Array.isArray(geometry?.coordinates) && geometry.coordinates.length >= 2) {
        const pair = coordsFromPair(
          Number(geometry.coordinates[0]),
          Number(geometry.coordinates[1]),
        );
        if (pair) {
          vehicle.lat = pair.lat;
          vehicle.lon = pair.lon;
        }
      }
      push(vehicle);
      return;
    }

    const vehicle = extractVehicle(obj, inheritedFleetId);
    push(vehicle);
    for (const [key, child] of Object.entries(obj)) {
      if (!child || typeof child !== "object") continue;
      // Mapa wg numeru wozu: `{ "352": { linia: "10", ... } }`.
      const keyFleet = /^\d+$/.test(key) ? (normalizeFleetId(key) ?? undefined) : undefined;
      walk(child, vehicle?.fleetId ?? keyFleet ?? inheritedFleetId);
    }
  };

  walk(payload);
  return out;
}

/* -------------------------------------------------------------------------- */
/* Odkrywanie endpointów SIP z aplikacji webowej                              */
/* -------------------------------------------------------------------------- */

const DISCOVERY_KEYWORDS = [
  "vehicle",
  "pojazd",
  "position",
  "pozycj",
  "live",
  "api",
  "gps",
  "flota",
  "mapa",
] as const;
const ASSET_EXTENSIONS = /\.(js|css|png|jpe?g|svg|ico|woff2?|ttf|map|json\.map)(\?|$)/i;

/**
 * Wyciąga kandydatów na endpointy pojazdów z tekstów strony SIP i jej
 * skryptów: cytowane ścieżki/urle z słowami kluczowymi, posortowane po
 * trafności. Tylko odnośniki na ten sam host strony głównej SIP.
 */
export function discoverCandidateUrls(texts: readonly string[], baseUrl: string): string[] {
  const scored = new Map<string, number>();
  const pattern = /["'`](https?:\/\/[^"'`\s]{4,220}|(\/[A-Za-z0-9_\-./~%+=&?]{2,180}))["'`]/g;
  for (const text of texts) {
    const haystack = text.length > 1_500_000 ? text.slice(0, 1_500_000) : text;
    for (const match of haystack.matchAll(pattern)) {
      const raw = match[1];
      if (!raw || ASSET_EXTENSIONS.test(raw) || raw.includes("/assets/")) continue;
      const lower = raw.toLowerCase();
      let score = 0;
      for (const keyword of DISCOVERY_KEYWORDS) {
        if (lower.includes(keyword)) score += keyword === "api" ? 1 : 2;
      }
      if (score === 0) continue;
      let absolute: string;
      try {
        absolute = new URL(raw, baseUrl).toString();
      } catch {
        continue;
      }
      if (new URL(absolute).origin !== new URL(baseUrl).origin) continue;
      scored.set(absolute, Math.max(scored.get(absolute) ?? 0, score));
    }
  }
  return [...scored.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)
    .slice(0, 10)
    .map(([url]) => url);
}

/* -------------------------------------------------------------------------- */
/* Dopasowanie przydziałów SIP ↔ feed                                          */
/* -------------------------------------------------------------------------- */

/**
 * Porównuje przydziały SIP (numer fizyczny) z feedem (numer nadajnika):
 * najpierw po brygadzie (dokładne dopasowanie po znormalizowanej nazwie),
 * potem po linii i pozycji (najbliższy wóz feedu w promieniu 250 m).
 * Zwraca niezgodności (ta sama brygada/pozycja, inny numer) i uzgodnienia
 * (numery zgodne) — te drugie gaszą liczniki kandydatów.
 */
export function matchAssignments(
  sipVehicles: readonly SipVehicle[],
  feedVehicles: readonly FeedVehicleForMatch[],
): { mismatches: AssignmentMismatch[]; agreements: string[] } {
  const feedByBrigade = new Map<string, FeedVehicleForMatch>();
  const duplicatedBrigades = new Set<string>();
  for (const feed of feedVehicles) {
    if (!feed.brigade) continue;
    if (feedByBrigade.has(feed.brigade)) duplicatedBrigades.add(feed.brigade);
    else feedByBrigade.set(feed.brigade, feed);
  }
  for (const brigade of duplicatedBrigades) feedByBrigade.delete(brigade);

  const mismatches = new Map<string, AssignmentMismatch>();
  const agreements = new Set<string>();

  for (const sip of sipVehicles) {
    let matched: FeedVehicleForMatch | undefined;
    let via: AssignmentMismatch["via"] = "position";
    if (sip.brigade) {
      matched = feedByBrigade.get(sip.brigade);
      if (matched) via = "brigade";
    }
    if (!matched && sip.lat !== undefined && sip.lon !== undefined) {
      let bestDistance = MATCH_MAX_DISTANCE_M;
      for (const feed of feedVehicles) {
        if (feed.lat === undefined || feed.lon === undefined) continue;
        if (normalizeLine(feed.line) !== normalizeLine(sip.line)) continue;
        const distance = haversineMeters(sip.lat, sip.lon, feed.lat, feed.lon);
        if (distance < bestDistance) {
          bestDistance = distance;
          matched = feed;
        }
      }
    }
    if (!matched) continue;
    const feedId = normalizeFleetId(matched.vehicleId) ?? matched.vehicleId;
    if (feedId === sip.fleetId) {
      agreements.add(sip.fleetId);
    } else {
      const key = `${feedId}|${sip.fleetId}`;
      if (!mismatches.has(key)) mismatches.set(key, { feedId, physicalId: sip.fleetId, via });
    }
  }

  return { mismatches: [...mismatches.values()], agreements: [...agreements] };
}

/**
 * Czy para osiągnęła próg promocji do aktywnej auto-korekty: trwała
 * niezgodność (liczba i rozstęp w czasie), przytłumiona zgodnościami,
 * bez kolizji z już aktywnymi mapowaniami i poniżej globalnego capa par.
 */
export function shouldPromote(
  stats: SwapCandidateStats,
  feedId: string,
  physicalId: string,
  activeFeedIds: ReadonlySet<string>,
  activePhysicalIds: ReadonlySet<string>,
  activePairCount: number,
): boolean {
  if (stats.mismatchCount < PROMOTION_MIN_MISMATCHES) return false;
  if (stats.lastSeenMs - stats.firstSeenMs < PROMOTION_MIN_SPAN_MS) return false;
  if (stats.agreeCount * 4 > stats.mismatchCount) return false;
  if (activeFeedIds.has(feedId) || activePhysicalIds.has(physicalId)) return false;
  if (activePairCount >= MAX_ACTIVE_DYNAMIC_PAIRS) return false;
  return true;
}
