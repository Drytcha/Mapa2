/**
 * Zajezdnie przewoźników i szacowanie dojazdu (WY) oraz zjazdu (ZJ)
 * dla kursówki — wyłącznie dla planisty (patrz `BrigadesPanel`:
 * blok renderuje się tylko przy `showTechnicalNotes && showDepotLegs`,
 * a zwykły użytkownik w ogóle tych danych nie widzi).
 *
 * Współrzędne punktów zajezdni pochodzą z oficjalnej bazy przystanków
 * (`src/data/walbrzych-official-stops.json`):
 *  - MZUK: przystanek „Beethovena - MZUK” (symbol 1595) przy zajezdni MZUK,
 *  - ŚKA: przystanek „Zajezdnia” (symbol 9990) przy zajezdni ŚKA przy Ludowej.
 *
 * Szacunek jest zgodny z modelem przyjętym dla przejazdów krańcowych
 * w `brigadeMetrics.ts` / `dutyWindowMileage.ts`: kilometry to odległość
 * prosta × `DEPOT_ROAD_DETOUR_FACTOR`, a czas liczony jest przy stałej
 * prędkości przejazdu technicznego (`DEPOT_LEG_SPEED_KMH`). Gdy GTFS
 * zawiera jawne kursy WY/ZJ na krańcach brygady, ich długość i czas
 * bierzemy z rozkładu — bez podwójnego liczenia.
 */
import { distanceCoords } from "./core/spatial";
import { isDepotRoute } from "./core/text";
import type { BrigadeTripView } from "./engine/brigades";
import type { WalbrzychOperatorKey } from "./types";

/** Mnożnik „droga vs linia prosta” — ten sam co przy przejazdach krańcowych. */
export const DEPOT_ROAD_DETOUR_FACTOR = 1.28;
/** Prędkość przejazdu technicznego bez postojów pasażerskich (km/h). */
export const DEPOT_LEG_SPEED_KMH = 25;

export interface DepotPoint {
  id: "mzuk" | "ska";
  /** Nazwa do wyboru w UI, np. „MZUK — ul. Beethovena”. */
  label: string;
  operatorKey: WalbrzychOperatorKey;
  /** Nazwa przystanku z bazy oficjalnej, używana w opisie nogi. */
  stopName: string;
  lat: number;
  lon: number;
}

export type DepotId = DepotPoint["id"];

export const DEPOTS: readonly DepotPoint[] = [
  {
    id: "mzuk",
    label: "MZUK — ul. Beethovena",
    operatorKey: "mzuk",
    stopName: "Beethovena - MZUK",
    lat: 50.75674,
    lon: 16.26026,
  },
  {
    id: "ska",
    label: "ŚKA — ul. Ludowa",
    operatorKey: "ska",
    stopName: "Zajezdnia",
    lat: 50.78475,
    lon: 16.26085,
  },
];

export function depotById(id: string | null | undefined): DepotPoint | null {
  if (!id) return null;
  return DEPOTS.find((depot) => depot.id === id) ?? null;
}

/** Zajezdnia domyślna dla przewoźnika brygady (`other` nie ma swojej bazy). */
export function depotForOperator(
  operatorKey: WalbrzychOperatorKey | null | undefined,
): DepotPoint | null {
  if (operatorKey !== "mzuk" && operatorKey !== "ska") return null;
  return DEPOTS.find((depot) => depot.operatorKey === operatorKey) ?? null;
}

export interface DepotLeg {
  kind: "WY" | "ZJ";
  /**
   * `estimate` = policzone z odległości do wybranej zajezdni,
   * `scheduled` = jawny kurs WY/ZJ z GTFS na krawędzi brygady,
   * `missing-coordinates` = nie dało się policzyć (brak współrzędnych krańca).
   */
  source: "estimate" | "scheduled" | "missing-coordinates";
  fromName: string;
  toName: string;
  meters: number | null;
  minutes: number | null;
  /**
   * WY: godzina wyjazdu spod zajezdni (start pierwszego kursu − czas dojazdu).
   * ZJ: godzina przyjazdu do zajezdni (koniec ostatniego kursu + czas zjazdu).
   */
  depotMs: number | null;
}

export interface DepotLegsResult {
  depot: DepotPoint;
  pullOut: DepotLeg;
  pullIn: DepotLeg;
  /** Sumy wyłącznie z nóg, które dało się policzyć. */
  totalMeters: number;
  totalMinutes: number;
  /** Czy obie nogi (dojazd i zjazd) są policzone. */
  complete: boolean;
}

interface LegEndpoint {
  name: string;
  lat?: number;
  lon?: number;
}

const hasCoords = (point: LegEndpoint): point is LegEndpoint & { lat: number; lon: number } =>
  typeof point.lat === "number" &&
  typeof point.lon === "number" &&
  Number.isFinite(point.lat) &&
  Number.isFinite(point.lon);

function estimateEndpointLeg(params: {
  kind: "WY" | "ZJ";
  from: LegEndpoint;
  to: LegEndpoint;
  /** Start pierwszego kursu (WY) albo koniec ostatniego kursu (ZJ). */
  anchorMs: number;
  /** WY cofa od startu kursu do wyjazdu z zajezdni; ZJ dokłada do końca. */
  sign: -1 | 1;
}): DepotLeg {
  const { kind, from, to, anchorMs, sign } = params;
  if (!hasCoords(from) || !hasCoords(to)) {
    return {
      kind,
      source: "missing-coordinates",
      fromName: from.name,
      toName: to.name,
      meters: null,
      minutes: null,
      depotMs: null,
    };
  }
  const meters = Math.round(
    distanceCoords(from.lat, from.lon, to.lat, to.lon) * DEPOT_ROAD_DETOUR_FACTOR,
  );
  const minutes =
    meters > 0 ? Math.max(1, Math.round((meters / 1000 / DEPOT_LEG_SPEED_KMH) * 60)) : 0;
  return {
    kind,
    source: "estimate",
    fromName: from.name,
    toName: to.name,
    meters,
    minutes,
    depotMs: anchorMs + sign * minutes * 60_000,
  };
}

function scheduledDepotLeg(trip: BrigadeTripView, kind: "WY" | "ZJ"): DepotLeg {
  const durationMs = trip.endMs - trip.startMs;
  return {
    kind,
    source: "scheduled",
    fromName: trip.firstStop.name,
    toName: trip.lastStop.name,
    meters: trip.length > 0 ? Math.round(trip.length) : null,
    minutes: durationMs >= 0 ? Math.round(durationMs / 60_000) : null,
    depotMs: kind === "WY" ? trip.startMs : trip.endMs,
  };
}

/**
 * Dojazd z zajezdni na pierwszy kraniec brygady oraz zjazd z ostatniego
 * krańca do zajezdni. Zwraca `null` tylko dla brygady bez kursów.
 */
export function estimateDepotLegs(
  depot: DepotPoint,
  trips: readonly BrigadeTripView[],
): DepotLegsResult | null {
  if (!trips.length) return null;
  const ordered = [...trips].sort(
    (a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id),
  );
  const first = ordered[0];
  const last = ordered[ordered.length - 1];

  const pullOut: DepotLeg = isDepotRoute(first.lineId)
    ? scheduledDepotLeg(first, "WY")
    : estimateEndpointLeg({
        kind: "WY",
        from: { name: depot.stopName, lat: depot.lat, lon: depot.lon },
        to: first.firstStop,
        anchorMs: first.startMs,
        sign: -1,
      });

  const pullIn: DepotLeg = isDepotRoute(last.lineId)
    ? scheduledDepotLeg(last, "ZJ")
    : estimateEndpointLeg({
        kind: "ZJ",
        from: last.lastStop,
        to: { name: depot.stopName, lat: depot.lat, lon: depot.lon },
        anchorMs: last.endMs,
        sign: 1,
      });

  const legs = [pullOut, pullIn];
  return {
    depot,
    pullOut,
    pullIn,
    totalMeters: legs.reduce((sum, leg) => sum + (leg.meters ?? 0), 0),
    totalMinutes: legs.reduce((sum, leg) => sum + (leg.minutes ?? 0), 0),
    complete: legs.every((leg) => leg.meters !== null && leg.minutes !== null),
  };
}
