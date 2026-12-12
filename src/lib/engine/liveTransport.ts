import { gunzipSync } from "fflate";

/**
 * Żywe pozycje GPS z api.livetransport.eu (to samo źródło, z którego korzysta
 * livetransport.eu — serwis pokazujący autobusy Wałbrzycha na żywo).
 *
 * WebSocket `wss://api.livetransport.eu/{city}` wysyła binarne klatki
 * (gzip + JSON). Payload jest kolumnowy:12 kolumn × po jednej wartości na
 * pojazd — spakowane z powrotem do wierszy:
 *   [id, type, label, route, brigade, destination, direction, delay,
 *    location, bearing, speed, lastUpdated]
 * (układ zgodny z `/vehicles/offline`; `delay` w milisekundach, `speed` w km/h,
 * `lastUpdated` w ms). Szczegóły: Vandarna/UBTAD → providers/livetransport.
 *
 * Zachowanie jak na stronie źródłowej: przy ukrytej karcie gniazdo jest
 * zamykane, przy powrocie łączy się od nowa; ponowne próby2 s →20 s (max10).
 */

export type LiveTransportStatus = "idle" | "connecting" | "connected" | "reconnecting";

export interface LiveTransportVehicle {
  vehicleId: string;
  /** Numer linii (kolumna route ma format „5-3” — bierzemy część przed „-”). */
  routeName: string;
  brigade: string;
  destination: string;
  /** Opóźnienie w milisekundach (jak zbiorkom). */
  delayMs: number | null;
  lat: number;
  lon: number;
  bearing: number | null;
  speedKmh: number | null;
  /** lastUpdated z serwera (ms). */
  timestamp: number;
}

export interface LiveTransportSnapshot {
  status: LiveTransportStatus;
  vehicles: LiveTransportVehicle[];
  lastMessageAt: number | null;
  error: string | null;
}

/** Stare wpisy (np. awarie serwera) nie wolą trafić na mapę. */
const STALE_MS = 180_000;
const WS_URL = "wss://api.livetransport.eu/walbrzych";

const snapshot: LiveTransportSnapshot = {
  status: "idle",
  vehicles: [],
  lastMessageAt: null,
  error: null,
};
const listeners = new Set<(s: LiveTransportSnapshot) => void>();
let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let attempts = 0;
let started = false;

function emit(): void {
  listeners.forEach((cb) => cb({ ...snapshot }));
}

function setStatus(status: LiveTransportStatus, error: string | null = null): void {
  if (snapshot.status === status && snapshot.error === error) return;
  snapshot.status = status;
  snapshot.error = error;
  emit();
}

/** Dekoduje polilinię Google'a (precision5 domyślnie,6 w razie potrzeby). */
export function decodePolyline(str: string, precision = 5): Array<[number, number]> {
  const factor = 10 ** precision;
  const coords: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  try {
    while (index < str.length) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        const code = str.charCodeAt(index++);
        // Zaszyfrowane znaki mieszczą się w63..126 ('?'.. '~');
        // cokolwiek poza zakresem = śmieci, kończymy dekodowanie.
        if (!Number.isFinite(code) || code < 63 || code > 126) return coords;
        byte = code - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      lat += result & 1 ? ~(result >> 1) : result >> 1;

      result = 0;
      shift = 0;
      do {
        byte = str.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      lng += result & 1 ? ~(result >> 1) : result >> 1;

      coords.push([lat / factor, lng / factor]);
    }
  } catch {
    /* uszkodzony ciąg — zwracamy, co udało się odczytać */
  }
  return coords.filter(([la, lo]) => la >= -90 && la <= 90 && lo >= -180 && lo <= 180);
}

function parseLocation(value: unknown): { lat: number; lon: number } | null {
  if (Array.isArray(value) && value.length >= 2) {
    const lat = Number(value[0]);
    const lon = Number(value[1]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lon) <= 180
    ) {
      return { lat, lon };
    }
    return null;
  }
  if (typeof value === "string" && value) {
    let points = decodePolyline(value, 5);
    if (!points.length) points = decodePolyline(value, 6);
    if (points.length) {
      // Pojedynczy pojazd = jeden punkt; przy wielu bierzemy najnowszy (ostatni).
      const [lat, lon] = points[points.length - 1];
      return { lat, lon };
    }
  }
  return null;
}

/** Zamienia payload `vehicles` (kolumny LUB wiersze) na wiersze12-polowe. */
export function toVehicleRows(vehicles: unknown[]): unknown[][] | null {
  if (!Array.isArray(vehicles) || !vehicles.length) return null;
  if (!vehicles.every((c) => Array.isArray(c))) return null;
  const cols = vehicles as unknown[][];
  // Kolumny: zawsze ≥12 tablic, a druga kolumna (type) to liczby.
  // Wiersze: drugi element to wiersz zaczynający się od id (string).
  const looksLikeColumns =
    cols.length >= 12 && typeof (cols[1] as unknown[] | undefined)?.[0] === "number";
  if (looksLikeColumns) {
    const n = cols[0].length;
    const rows: unknown[][] = [];
    for (let i = 0; i < n; i++) rows.push(cols.map((c) => c[i]));
    return rows;
  }
  return cols.filter((r) => r.length >= 12 && typeof r[0] === "string");
}

function parseRow(row: unknown[], now: number): LiveTransportVehicle | null {
  const id = String(row[0] ?? "").trim();
  if (!id) return null;
  const route = row[3] == null ? "" : String(row[3]);
  const delayRaw = row[7];
  const delayNum = Number(delayRaw);
  const delayMs =
    delayRaw != null && delayRaw !== "" && Number.isFinite(delayNum) ? delayNum : null;
  const pos = parseLocation(row[8]);
  if (!pos) return null;
  const bearingNum = Number(row[9]);
  const bearing =
    row[9] != null && Number.isFinite(bearingNum) ? ((bearingNum % 360) + 360) % 360 : null;
  const speedNum = Number(row[10]);
  const speedKmh =
    row[10] != null && Number.isFinite(speedNum) && speedNum >= 0 && speedNum <= 200
      ? speedNum
      : null;
  const ts = Number(row[11]);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  if (now - ts > STALE_MS || ts > now + 60_000) return null;
  return {
    vehicleId: id,
    routeName: route ? route.split("-")[0] : "",
    brigade: row[4] == null ? "" : String(row[4]),
    destination: row[5] == null ? "" : String(row[5]),
    delayMs,
    lat: pos.lat,
    lon: pos.lon,
    bearing,
    speedKmh,
    timestamp: ts,
  };
}

/** Parse jednej klatki WS (gzip+JSON lub surowy JSON) → świeże pojazdy. */
export function parseLiveTransportFrame(
  data: Uint8Array,
  now = Date.now(),
): LiveTransportVehicle[] {
  let text: string;
  try {
    text = new TextDecoder().decode(gunzipSync(data));
  } catch {
    try {
      text = new TextDecoder().decode(data);
    } catch {
      return [];
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const msg = parsed as { vehicles?: unknown };
  if (!msg || !Array.isArray(msg.vehicles)) return [];
  const rows = toVehicleRows(msg.vehicles);
  if (!rows) return [];
  const out: LiveTransportVehicle[] = [];
  for (const row of rows) {
    const v = parseRow(row, now);
    if (v) out.push(v);
  }
  return out;
}

function clearReconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect(): void {
  clearReconnect();
  if (attempts >= 10) {
    setStatus("reconnecting", "Przekroczono limit prób połączenia z LiveTransport.");
    return;
  }
  const delay = Math.min(2000 * 2 ** attempts, 20_000);
  attempts += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

function connect(): void {
  if (typeof WebSocket === "undefined" || document.hidden) return;
  if (
    socket &&
    (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }
  setStatus(attempts === 0 ? "connecting" : "reconnecting");
  try {
    socket = new WebSocket(WS_URL);
  } catch {
    scheduleReconnect();
    return;
  }
  socket.binaryType = "arraybuffer";
  socket.onopen = () => {
    attempts = 0;
    setStatus("connected");
  };
  socket.onmessage = (event: MessageEvent) => {
    if (!(event.data instanceof ArrayBuffer)) return;
    const vehicles = parseLiveTransportFrame(new Uint8Array(event.data));
    snapshot.vehicles = vehicles;
    snapshot.lastMessageAt = Date.now();
    setStatus("connected");
  };
  socket.onerror = () => {
    /* obsłużone w onclose */
  };
  socket.onclose = () => {
    socket = null;
    if (document.hidden) {
      setStatus("idle");
      return;
    }
    setStatus("reconnecting", "Utracono połączenie z LiveTransport.");
    scheduleReconnect();
  };
}

/** Start (idempotentny) — wywoływany raz przy montażu floty. */
export function startLiveTransport(): void {
  if (started) return;
  started = true;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearReconnect();
      attempts = 0;
      socket?.close();
      socket = null;
      setStatus("idle");
    } else {
      attempts = 0;
      connect();
    }
  });
  window.addEventListener("online", () => {
    attempts = 0;
    if (document.hidden) return;
    clearReconnect();
    connect();
  });
  connect();
}

export function getLiveTransportSnapshot(): LiveTransportSnapshot {
  return { ...snapshot };
}

export function subscribeLiveTransport(cb: (s: LiveTransportSnapshot) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
