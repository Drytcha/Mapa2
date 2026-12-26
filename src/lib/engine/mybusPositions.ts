/**
 * Pozycje autobusów z MYBUS (aplikacja „myBus online”, PZI TARAN) — klient
 * nieoficjalnego serwisu `SchedulesService.svc` operatora Wałbrzycha.
 *
 * Protokół (odwrócony z `com.taran.mybus` 2.8.11; niezależnie zgodny
 * z otwartym `stirante/mybusapi`):
 * 1. `GET /PingService` z nagłówkiem `Age: 436` (początkowy token 60
 *    + suma kodów znaków kodu miasta `WALBR` = 376) zwraca `<int>` —
 *    token sesji.
 * 2. `GET /GetVehicles` z nagłówkiem `Age: <token + 376>` i pustymi
 *    filtrami (`cNbLst`, `cIdLst`, `cRouteLst`, `cTrackLst`, `cDirLst`,
 *    `cKrsLst`) zwraca XML `<VL><V …/></VL>` ze wszystkimi wozami miasta.
 *    Atrybuty: `nb` numer boczny, `nr` linia, `x`/`y` długość/szerokość
 *    (przecinek dziesiętny), `op` kierunek, `o` odchylenie w sekundach
 *    (tylko przy statusie `s` 1/2; dodatnie = przyspieszenie),
 *    `px`/`py` pozycja przewidywana, `p` zegar raportu.
 *
 * Serwis jest wyłącznie HTTP i nie ma CORS, więc aplikacji (HTTPS) nie wolno
 * mu pytać wprost z przeglądarki — robią to Worker (`/api/mybus/vehicles`)
 * i kolektor historii, a ten moduł jest współdzielony przez obie strony
 * tak samo jak `odtPositions.ts`. Zapytania są rzadkie: tylko gdy główne
 * źródła (zbiorkom, ODT) nie zwrócą żadnej pozycji.
 *
 * Uwaga: to nieoficjalne API aplikacji myBus; używamy go jako źródła
 * zapasowego pozycji przejazdów komunikacji miejskiej.
 */
export const MYBUS_BASE_URL = "http://rozklad.walbrzych.eu/myBusServices/SchedulesService.svc";
/** Kod miasta w protokole MYBUS — suma kodów znaków dokłada się do tokenu. */
export const MYBUS_CITY_CODE = "WALBR";
const AGE_OFFSET = [...MYBUS_CITY_CODE].reduce((sum, ch) => sum + ch.codePointAt(0)!, 0);
const INITIAL_TOKEN = 60;

/**
 * Surowy wpis zgodny strukturalnie z `RawZbiorkomPosition` z `gtfsRt.ts`
 * i kopią w `worker/index.ts`, żeby ta sama pętla parsująca obsługiwała
 * wszystkie źródła pozycji.
 */
export interface MybusRawPosition {
  vehicle: { id: string };
  routeName?: string;
  location: [number, number];
  timestamp: number;
  /** Opóźnienie w MILISEKUNDACH, jak w zbiorkom (ujemne `o` MYBUS = spóźnienie). */
  delay?: number;
  headsign?: string | null;
}

/** Szerszy od zapytania zbiorkom obszar działania floty Wałbrzycha (SKA/MZUK). */
const FLEET_BBOX = { lonMin: 15.6, lonMax: 16.95, latMin: 50.45, latMax: 51.05 };

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (match, code: string) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
    })
    .replace(/&amp;/g, "&");
}

function parseAttributes(source: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const attrRe = /([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(source)) !== null) {
    attrs.set(match[1], decodeXmlEntities(match[2] ?? match[3] ?? ""));
  }
  return attrs;
}

function parseCoordinate(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const value = Number(raw.trim().replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

/**
 * Parsuje odpowiedź `GetVehicles` do wpisów w kształcie zbiorkom.
 * Odrzucane są wpisy bez numeru bocznego, bez poprawnych współrzędnych
 * albo spoza obszaru działania floty (śmieciowe 0,0 itp.).
 * `timestamp` to moment pobrania odpowiedzi: atrybut `p` niesie tylko
 * zegar minutowy o niepotwierdzonej semantyce, więc świeżość liczymy
 * od zapytania — tak jak aplikacja MYBUS, która pokazuje te pozycje
 * jako bieżące.
 */
export function parseMybusVehiclesXml(xml: string, nowMs: number): MybusRawPosition[] {
  const positions: MybusRawPosition[] = [];
  const vehicleRe = /<V\b([^>]*)>/g;
  let tag: RegExpExecArray | null;
  while ((tag = vehicleRe.exec(xml)) !== null) {
    const attrs = parseAttributes(tag[1]);
    const sideNumberRaw = attrs.get("nb")?.trim() ?? "";
    if (!sideNumberRaw) continue;
    const vehicleId = /^\d+$/.test(sideNumberRaw) ? String(Number(sideNumberRaw)) : sideNumberRaw;

    const lon = parseCoordinate(attrs.get("x"));
    const lat = parseCoordinate(attrs.get("y"));
    if (lon === null || lat === null) continue;
    if (
      lon < FLEET_BBOX.lonMin ||
      lon > FLEET_BBOX.lonMax ||
      lat < FLEET_BBOX.latMin ||
      lat > FLEET_BBOX.latMax
    ) {
      continue;
    }

    const routeName = attrs.get("nr")?.trim() ?? "";
    // `op` bywa kierunkiem z dopiskiem „… przez …” — jak w myBus zostaje
    // sama nazwa celu, bez przystanków pośrednich.
    const destination = (attrs.get("op") ?? "").split(/\s+przez\s+/i)[0].trim();

    // Odchylenie ma znaczenie tylko przy aktywnym kursie (status 1/2);
    // w innych stanach to samo pole bywa czasem postoju albo do następnego kursu.
    const status = attrs.get("s")?.trim() ?? "";
    const deviationSeconds =
      status === "1" || status === "2" ? Number.parseInt(attrs.get("o") ?? "", 10) : Number.NaN;

    positions.push({
      vehicle: { id: vehicleId },
      ...(routeName ? { routeName } : {}),
      location: [lon, lat],
      timestamp: nowMs,
      ...(Number.isFinite(deviationSeconds) ? { delay: -deviationSeconds * 1000 } : {}),
      headsign: destination || null,
    });
  }
  return positions;
}

/** Token sesji MYBUS w bieżącej izolacji Workera (albo procesie Node). */
let cachedSessionToken: number | null = null;

/** Tylko do testów: zapomnij token sesji, żeby następne pobranie pingowało od zera. */
export function resetMybusSessionToken(): void {
  cachedSessionToken = null;
}

interface MybusHttpResult {
  status: number;
  text: string;
}

async function getText(
  url: string,
  token: number,
  fetchFn: typeof fetch,
): Promise<MybusHttpResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetchFn(url, {
      headers: {
        "User-Agent": "myBusOnline",
        Age: String(token + AGE_OFFSET),
      },
      cache: "no-store",
      signal: controller.signal,
    });
    return { status: res.status, text: res.ok ? await res.text() : "" };
  } finally {
    clearTimeout(timer);
  }
}

async function ping(fetchFn: typeof fetch): Promise<number> {
  const res = await getText(`${MYBUS_BASE_URL}/PingService`, INITIAL_TOKEN, fetchFn);
  if (res.status !== 200) {
    throw new Error(`MYBUS PingService: HTTP ${res.status}`);
  }
  const match = /<int>\s*(\d+)\s*<\/int>/.exec(res.text);
  const token = match ? Number(match[1]) : Number.NaN;
  if (!Number.isFinite(token) || token <= 0) {
    throw new Error("MYBUS PingService: nieprawidłowy token sesji");
  }
  cachedSessionToken = token;
  return token;
}

/**
 * Pobiera wszystkie pozycje pojazdów z MYBUS dla Wałbrzycha.
 * Token sesji jest cache'owany w izolacji; przy odrzuceniu sesji
 * (400/401/403) jest odświeżany raz, a przy błędzie 5xx zapytanie
 * o wozy jest powtarzane raz — jak w kliencie aplikacji myBus.
 * Rzuca przy niedostępności serwisu; wywołujący decyduje o fallbacku.
 */
export async function fetchMybusPositions(
  fetchFn: typeof fetch = fetch,
  nowMs: () => number = () => Date.now(),
): Promise<MybusRawPosition[]> {
  const vehiclesUrl = `${MYBUS_BASE_URL}/GetVehicles?cNbLst=&cIdLst=&cRouteLst=&cTrackLst=&cDirLst=&cKrsLst=`;
  const getVehicles = (token: number) => getText(vehiclesUrl, token, fetchFn);

  let token = cachedSessionToken ?? (await ping(fetchFn));
  let res = await getVehicles(token);
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    cachedSessionToken = null;
    token = await ping(fetchFn);
    res = await getVehicles(token);
  }
  if (res.status >= 500 && res.status <= 599) {
    res = await getVehicles(token);
  }
  if (res.status !== 200) {
    throw new Error(`MYBUS GetVehicles: HTTP ${res.status}`);
  }
  return parseMybusVehiclesXml(res.text, nowMs());
}
