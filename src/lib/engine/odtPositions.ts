/**
 * Drugie źródło pozycji GPS: API Otwartych Danych Transportowych (ODT).
 *
 * `api.zbiorkom.live` dla Wałbrzycha bywa puste — od 11.12.2026 łańcuch
 * źródłowy zasilający agregator milczy, mimo że autobusy MZUK i ŚKA jeżdżą
 * (endpoint `vehicles/coverage` ODT pokazywał nawet 32 kursy w trasie przy
 * zerowej liczbie pozycji). ODT żyje własnym życiem: `/planner/v1/vehicles/`
 * dla organizacji 11 (Urząd Miejski w Wałbrzychu: feedy `walbrzych` i
 * `walbrzych-ska`) zwraca świeże pozycje z `updated_at` co kilkanaście sekund.
 *
 * Kontrakt (odt.org.pl/pl/developers): CORS otwarty z dowolnej domeny,
 * bez klucza, 120 zapytań/min na adres IP, paginacja przez `next`.
 *
 * Pojazd jest mapowany do surowego wpisu w kształcie zbiorkom
 * (`{ vehicle: { id }, location: [lon, lat], timestamp, ... }`), żeby mapa
 * i kolektor historii w Workerze mogły używać tej samej pętli parsującej.
 */
import { fetchWithRetry } from "../core/fetchRetry";

/** Organizacja 11 = Urząd Miejski w Wałbrzychu (MZUK + Śląskie Konsorcjum Autobusowe). */
export const ODT_VEHICLES_URL =
  "https://api.odt.org.pl/api/planner/v1/vehicles/?organizations=11&page_size=100";

/** Pojazd w kształcie zwracanym przez `/planner/v1/vehicles/`. */
export interface RawOdtVehicle {
  id?: string;
  label?: string | null;
  lat?: number;
  lon?: number;
  heading?: number | null;
  updated_at?: string | null;
  headsign?: string | null;
  route?: { short_name?: string | null; color?: string | null; mode?: string | null } | null;
}

/** Odpowiedź paginowana ODT. */
interface OdtVehiclesPage {
  results?: RawOdtVehicle[];
  next?: string | null;
}

/**
 * Surowy wpis zgodny strukturalnie z `RawZbiorkomPosition` z `gtfsRt.ts`
 * i z kopią w `worker/index.ts` — pola nieobecne w ODT (brigade, delay,
 * upcomingStops) po prostu odpadają, a pętla parsująca czyta je z `??`.
 */
export interface OdtRawPosition {
  vehicle: { id: string };
  routeName?: string;
  routeColor?: string;
  location: [number, number];
  timestamp: number;
  bearing?: number;
  headsign?: string | null;
}

/**
 * Mapowanie jednego pojazdu ODT do surowego wpisu w stylu zbiorkom.
 *
 * Numer taborowy bierzemy z `label` (u operatora to tabliczka wozu, taka sama
 * jak w feedzie zbiorkom); bez niego zostaje sufiks `id` po ostatnim `:`.
 * `null` tylko przy uszkodzonym wpisie (brak współrzędnych lub czasu) —
 * taki pojazd nie może trafić na mapę z zerowymi koordynatami.
 */
export function mapOdtVehicle(vehicle: RawOdtVehicle): OdtRawPosition | null {
  const lat = Number(vehicle.lat);
  const lon = Number(vehicle.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const timestamp = Date.parse(String(vehicle.updated_at ?? ""));
  if (!Number.isFinite(timestamp)) return null;

  const label = String(vehicle.label ?? "").trim();
  const idSuffix =
    String(vehicle.id ?? "")
      .trim()
      .split(":")
      .pop() ?? "";
  const vehicleId = label || idSuffix.trim();
  if (!vehicleId) return null;

  const routeName = String(vehicle.route?.short_name ?? "").trim();
  const routeColor = String(vehicle.route?.color ?? "").trim();
  const heading = typeof vehicle.heading === "number" ? vehicle.heading : null;

  return {
    vehicle: { id: vehicleId },
    ...(routeName ? { routeName } : {}),
    ...(routeColor ? { routeColor } : {}),
    location: [lon, lat],
    timestamp,
    ...(heading !== null ? { bearing: heading } : {}),
    headsign: vehicle.headsign ?? null,
  };
}

/**
 * Pobiera pozycje pojazdów ODT dla Wałbrzycha (organizacja 11).
 *
 * Strona może być paginowana (`next`) — flota miasta mieści się w jednej
 * stronie `page_size=100`, ale pobieramy do trzech stron, żeby przy
 * rozrośniętej odpowiedzi nie uciąć nikogo w połowie.
 *
 * Rzuca przy HTTP innym niż 200 — wywołujący (mapa, kolektor) decyduje,
 * co zrobić z awarią drugiego źródła.
 */
export async function fetchOdtPositions(): Promise<OdtRawPosition[]> {
  const collected: OdtRawPosition[] = [];
  let nextUrl: string | null = ODT_VEHICLES_URL;
  for (let page = 0; nextUrl && page < 3; page += 1) {
    const res = await fetchWithRetry(
      nextUrl,
      { cache: "no-store" },
      { attempts: 2, baseDelayMs: 300, timeoutMs: 7_000 },
    );
    if (!res.ok) throw new Error(`Błąd pobierania pozycji ODT: HTTP ${res.status}`);
    const payload = (await res.json()) as OdtVehiclesPage;
    for (const vehicle of payload.results ?? []) {
      const mapped = mapOdtVehicle(vehicle);
      if (mapped) collected.push(mapped);
    }
    nextUrl = payload.next ?? null;
  }
  return collected;
}
