import { legacyPositionDelay } from "../busDisplayDelay";
import { onFleetForecastReady, updateFleetForecasts } from "./fleetForecast";
import { onGpsDutyEstimateReady, updateGpsDutyEstimates } from "./gpsDutyEstimates";
import {
  decodeGtfsRtEvidence,
  isCurrentRtEvidence,
  usableRtDelay,
  type RtEvidence,
} from "../core/rtEvidence";
import { hasUsableDelay } from "../core/delayQuality";
import { fetchWithRetry } from "@/lib/core/fetchRetry";
import { fetchOdtPositions } from "./odtPositions";
import { getLiveTransportSnapshot } from "./liveTransport";
import {
  emitRuntimeEvent,
  onRuntimeEvent,
  recordFleetSnapshot,
  registerFleetFetcher,
} from "@/lib/core/runtimeHub";
import type { LiveBusVehicle, LiveTrafficSummary } from "@/lib/types";
import { DateTime } from "luxon";
import { reportDiagnostic } from "../core/diagnostics";
import {
  DUTY_VERIFICATION_ZONE,
  assignTripFallbackDuties,
  ensureDutyRosters,
  getDutyRosterRevision,
  resolveFleetDuties,
} from "./brigadeVerification";
import {
  inferVehicleModel,
  loadOperatorOverrides,
  resolveWalbrzychOperator,
} from "./fleetOperators";
import { upsertLiveObservations, type LiveTripObservation } from "./storage";
import { pruneSpeedHistory, trackSpeed } from "./vehicleSpeed";

const ZBIORKOM_POSITIONS_URL =
  "https://api.zbiorkom.live/api6-open/walbrzych/positions/16.00,50.55,16.60,50.95";
const ZBIORKOM_GTFS_RT_URL =
  "https://api.zbiorkom.live/api6-open/walbrzych/gtfsRealtime/default/vehiclePositions,tripUpdates";

const ZBIORKOM_SOURCE = "api.zbiorkom.live (MZUK / ŚKA Wałbrzych)";
const ODT_SOURCE = "api.odt.org.pl (MZUK / ŚKA Wałbrzych)";
const WS_SOURCE = "wss://api.livetransport.eu (MZUK / ŚKA Wałbrzych)";

export type { LiveBusVehicle, LiveTrafficSummary };
export { resolveWalbrzychOperator };

export interface LiveFleetPayload {
  vehicles: LiveBusVehicle[];
  traffic: LiveTrafficSummary;
  source: string;
}

type ObservationListener = () => void;
const observationListeners = new Set<ObservationListener>();

export function subscribeObservationUpdates(listener: ObservationListener): () => void {
  observationListeners.add(listener);
  return () => observationListeners.delete(listener);
}

/**
 * Dawniej ta funkcja sklejała linię z sygnałem brygady, tworząc fałszywe kody
 * typu „19/01” lub „8/WY/04”. Sygnał operatora jest teraz tylko surowym
 * numerem pomocniczym — pełny kod może powstać wyłącznie w resolverze
 * rozkładu brygad (brigadeVerification.ts).
 */
export function rawBrigadeSignal(brigade?: string | null): string {
  return (brigade ?? "").trim();
}

/* ---------------- GTFS-RT decoder (schema-aware, zero-dep) ---------------- */

type WireValue = number | Uint8Array;
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0;
  let factor = 1;
  while (pos < buf.length) {
    const byte = buf[pos++];
    result += (byte & 0x7f) * factor;
    if (!(byte & 0x80)) break;
    factor *= 128;
  }
  return [result, pos];
}

/** Flat wire-format reader; length-delimited fields stay raw bytes. */
function wireFields(buf: Uint8Array): Array<[number, WireValue]> {
  const fields: Array<[number, WireValue]> = [];
  let pos = 0;
  while (pos < buf.length) {
    const [tag, afterTag] = readVarint(buf, pos);
    pos = afterTag;
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (field === 0) throw new Error("GTFS-RT: invalid field");
    if (wire === 0) {
      const [value, next] = readVarint(buf, pos);
      pos = next;
      fields.push([field, value]);
    } else if (wire === 1 || wire === 5) {
      const size = wire === 1 ? 8 : 4;
      if (pos + size > buf.length) throw new Error("GTFS-RT: truncated");
      fields.push([field, buf.subarray(pos, pos + size)]);
      pos += size;
    } else if (wire === 2) {
      const [length, next] = readVarint(buf, pos);
      pos = next;
      if (pos + length > buf.length) throw new Error("GTFS-RT: truncated");
      fields.push([field, buf.subarray(pos, pos + length)]);
      pos += length;
    } else {
      throw new Error("GTFS-RT: unsupported wire type");
    }
  }
  return fields;
}

const asText = (value: WireValue): string =>
  value instanceof Uint8Array ? utf8Decoder.decode(value) : "";

export interface RtVehicleTrip {
  tripId: string;
  routeId: string;
  /** TripDescriptor.start_time, e.g. "08:44:00" (may exceed 24:00). */
  startTime: string;
  /** TripDescriptor.start_date = service day, e.g. "20261112". */
  startDate: string;
  label: string;
  evidence?: RtEvidence;
}

function decodeTripDescriptor(bytes: Uint8Array): Omit<RtVehicleTrip, "label" | "evidence"> {
  const trip = { tripId: "", routeId: "", startTime: "", startDate: "" };
  for (const [field, value] of wireFields(bytes)) {
    if (field === 1) trip.tripId = asText(value);
    else if (field === 2) trip.startTime = asText(value);
    else if (field === 3) trip.startDate = asText(value);
    else if (field === 5) trip.routeId = asText(value);
  }
  return trip;
}

function decodeVehicleLabel(bytes: Uint8Array): string {
  let id = "";
  let label = "";
  for (const [field, value] of wireFields(bytes)) {
    if (field === 1) id = asText(value);
    else if (field === 2) label = asText(value);
  }
  return (label || id.split(":").pop() || "").trim();
}

/** Vehicle label → its current trip (id, route, service day, start time). */
async function fetchGtfsRtTrips(): Promise<Map<string, RtVehicleTrip>> {
  const map = new Map<string, RtVehicleTrip>();
  try {
    const res = await fetchWithRetry(
      ZBIORKOM_GTFS_RT_URL,
      { cache: "no-store" },
      // Feed GTFS-RT bywa odrzucany przy burstach (429/503) — dwie dodatkowe
      // próby ratują podpisy kursów, zanim UI pokaże „brak danych”.
      { attempts: 3, baseDelayMs: 350, timeoutMs: 6_000 },
    );
    if (!res.ok) return map;
    const buf = new Uint8Array(await res.arrayBuffer());
    const evidence = decodeGtfsRtEvidence(buf);
    for (const [field, entity] of wireFields(buf)) {
      if (field !== 2 || !(entity instanceof Uint8Array)) continue;
      try {
        const entityFields = wireFields(entity);
        const entityId = asText(entityFields.find(([field]) => field === 1)?.[1] ?? 0);
        if (/\/propagation\d*$/i.test(entityId)) continue;
        for (const [kind, body] of entityFields) {
          // FeedEntity: 3 = trip_update, 4 = vehicle position.
          if ((kind !== 3 && kind !== 4) || !(body instanceof Uint8Array)) continue;
          let trip: Omit<RtVehicleTrip, "label" | "evidence"> | null = null;
          let label = "";
          for (const [inner, value] of wireFields(body)) {
            if (!(value instanceof Uint8Array)) continue;
            if (inner === 1) trip = decodeTripDescriptor(value);
            else if ((kind === 4 && inner === 8) || (kind === 3 && inner === 3)) {
              label = decodeVehicleLabel(value);
            }
          }
          if (!label || !trip?.tripId) continue;
          if (kind === 4 || !map.has(label)) map.set(label, { ...trip, label });
        }
      } catch {
        /* One malformed entity must not hide the remaining vehicles. */
      }
    }
    for (const [label, trip] of map) {
      const matched = evidence.get(label);
      if (matched?.tripId === trip.tripId) trip.evidence = matched;
      else map.delete(label);
    }
  } catch (error) {
    // Non-fatal: positions JSON still works without GTFS-RT trip data.
    reportDiagnostic("warn", "gtfs-rt", error, "GTFS-RT trips");
  }
  return map;
}

function rtTripStartMs(trip: RtVehicleTrip | undefined): number | null {
  if (!trip || !/^\d{8}$/.test(trip.startDate)) return null;
  const match = trip.startTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const day = DateTime.fromFormat(trip.startDate, "yyyyLLdd", { zone: DUTY_VERIFICATION_ZONE });
  if (!day.isValid) return null;
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0);
  return day.startOf("day").toMillis() + seconds * 1000;
}

interface RawZbiorkomPosition {
  vehicle?: { id?: string; type?: string; agency?: string; model?: string | null };
  routeName?: string;
  routeColor?: string;
  brigade?: string;
  location?: [number, number];
  timestamp?: number;
  bearing?: number;
  delay?: number;
  /** Prędkość z drugiego źródła (livetransport WS), km/h — zapas dla `trackSpeed`. */
  speedKmh?: number;
  headsign?: string | null;
  upcomingStops?: Array<{
    sequence: number;
    name: string;
    scheduledArrival: number;
    scheduledDeparture: number;
  }>;
}

let liveCache: { at: number; data: LiveFleetPayload } | null = null;
const LIVE_CACHE_TTL_MS = 3_000;

// Publish completed calculations immediately and fill freed lookup slots, without fetching GPS again.
onFleetForecastReady(() => {
  if (!liveCache || Date.now() - liveCache.at > 12_000) return;
  const data = { ...liveCache.data, vehicles: updateFleetForecasts(liveCache.data.vehicles) };
  liveCache = { ...liveCache, data };
  recordFleetSnapshot(data);
});
// History evidence can invalidate a shape-only hypothesis as soon as it arrives.
onGpsDutyEstimateReady(() => {
  if (!liveCache || Date.now() - liveCache.at > 12_000) return;
  const vehicles = updateFleetForecasts(updateGpsDutyEstimates(liveCache.data.vehicles));
  const data = { ...liveCache.data, vehicles };
  liveCache = { ...liveCache, data };
  recordFleetSnapshot(data);
});
/**
 * Trip updates (GTFS-RT) zmieniają się rzadziej niż pozycje, więc dekodowany
 * protobuf jest cache'owany osobno — jedno zapytanie HTTP mniej przy każdym
 * odświeżeniu pozycji.
 */
const RT_CACHE_TTL_MS = 8_000;
/** Deduplikacja równoległych wywołań — interval nigdy nie gromadzi zapytań. */
let liveInFlight: Promise<LiveFleetPayload> | null = null;

export function invalidateLiveBusCache(): void {
  liveCache = null;
}

onRuntimeEvent("operators:updated", () => {
  liveCache = null;
});

let rtCache: { at: number; data: Map<string, RtVehicleTrip> } | null = null;

async function getGtfsRtTripsCached(): Promise<Map<string, RtVehicleTrip>> {
  if (rtCache && Date.now() - rtCache.at < RT_CACHE_TTL_MS) return rtCache.data;
  const data = await fetchGtfsRtTrips();
  rtCache = { at: Date.now(), data };
  return data;
}

export async function getLiveWalbrzychBuses(forceRefresh = false): Promise<LiveFleetPayload> {
  if (!forceRefresh && liveCache && Date.now() - liveCache.at < LIVE_CACHE_TTL_MS) {
    return liveCache.data;
  }
  if (liveInFlight) return liveInFlight;

  const job = (async (): Promise<LiveFleetPayload> => {
    const [posRes, tripMap] = await Promise.all([
      fetchWithRetry(
        ZBIORKOM_POSITIONS_URL,
        { cache: "no-store" },
        // Pozycje GPS to najważniejszy strumień w aplikacji — jedna nieudana
        // próba nie może oznaczać pustej mapy na cały cykl odświeżania.
        { attempts: 3, baseDelayMs: 300, timeoutMs: 7_000 },
      ),
      getGtfsRtTripsCached(),
    ]);

    let rawPositions: RawZbiorkomPosition[] = [];
    if (posRes.ok) {
      const json = (await posRes.json()) as { positions?: RawZbiorkomPosition[] };
      rawPositions = Array.isArray(json.positions) ? json.positions : [];
    }

    /*
     * Pusta odpowiedź to nie „nic się nie dzieje”, tylko brak danych ze źródła
     * (awaria łańcucha zbiorkom od 11.12.2026 — autobusy jeżdżą, pozycji nie ma).
     * Zanim mapa zgaśnie na cały cykl odświeżania, sięgamy po drugie źródło:
     * API ODT dla organizacji 11 (Wałbrzych). Priorytet zostaje przy zbiorkom —
     * ODT odpowiada tylko wtedy, gdy ten nie dostarczył żadnej pozycji.
     */
    let source = ZBIORKOM_SOURCE;
    let httpCount = rawPositions.length;
    if (!rawPositions.length) {
      try {
        const odtPositions = await fetchOdtPositions();
        if (odtPositions.length) {
          rawPositions = odtPositions;
          source = ODT_SOURCE;
          httpCount = odtPositions.length;
        }
      } catch {
        /* Drugie źródło też martwe — zostajemy przy pustej flocie. */
      }
    }

    /*
     * Trzecie źródło: WebSocket livetransport — ten sam serwis, z którego
     * korzysta livetransport.eu (ich strona deklaruje źródło „odt.org.pl”
     * i pokazuje ~35 pojazdów Wałbrzycha na żywo). Klient WS żyje w tle
     * (start przy popycie na flotę w `useLiveFleetState`), a tutaj czytamy
     * jego świeży snapshot „przy okazji" cyklu HTTP: WS uzupełnia wozów,
     * których nie ma w zbiorkom/ODT, i przejmuje całość, gdy oba feedy
     * milczą — wtedy mapa nie gaśnie, tylko źródło zmienia się na WS.
     */
    const wsVehicles = getLiveTransportSnapshot().vehicles;
    let wsCount = 0;
    if (wsVehicles.length) {
      const seen = new Set(
        rawPositions.map((p) => String(p.vehicle?.id ?? "").trim()).filter(Boolean),
      );
      for (const v of wsVehicles) {
        const wsId = String(v.vehicleId ?? "").trim();
        if (!wsId || seen.has(wsId)) continue;
        seen.add(wsId);
        rawPositions.push({
          vehicle: { id: wsId },
          ...(v.routeName ? { routeName: v.routeName } : {}),
          ...(v.brigade ? { brigade: v.brigade } : {}),
          location: [v.lon, v.lat],
          timestamp: v.timestamp,
          ...(typeof v.bearing === "number" ? { bearing: v.bearing } : {}),
          ...(v.delayMs !== null ? { delay: v.delayMs } : {}),
          ...(typeof v.speedKmh === "number" ? { speedKmh: v.speedKmh } : {}),
          headsign: v.destination || null,
        });
        wsCount += 1;
      }
    }
    if (httpCount && wsCount) source = `${source} + livetransport WS`;
    else if (!httpCount && wsCount) source = WS_SOURCE;

    if (!posRes.ok && !rawPositions.length) {
      throw new Error(`Błąd pobierania pozycji GPS: HTTP ${posRes.status}`);
    }

    const overrides = loadOperatorOverrides();
    const vehicles: LiveBusVehicle[] = [];
    const operatorBreakdown = { mzuk: 0, ska: 0, other: 0 };
    const delays: number[] = [];
    let onTimeCount = 0;
    let delayedCount = 0;
    let trackedOnTripCount = 0;

    for (const pos of rawPositions) {
      const vehicleId = String(pos.vehicle?.id ?? "").trim();
      const loc = pos.location;
      if (!vehicleId || !Array.isArray(loc) || loc.length < 2) continue;
      const [lon, lat] = loc;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

      const model = inferVehicleModel(vehicleId, pos.vehicle?.model);
      const op = resolveWalbrzychOperator(vehicleId, model, overrides);
      operatorBreakdown[op.key] += 1;

      const routeName = String(pos.routeName ?? "").trim();
      const brigade = rawBrigadeSignal(pos.brigade === undefined ? "" : String(pos.brigade));
      const candidateRt = tripMap.get(vehicleId);
      const rtMatch = isCurrentRtEvidence(candidateRt?.evidence, pos, Date.now())
        ? candidateRt
        : undefined;
      const tripId = rtMatch?.tripId ?? null;
      const tripStartMs = rtTripStartMs(rtMatch);
      if (tripId) trackedOnTripCount += 1;

      const now = Date.now();
      const fresh =
        typeof pos.timestamp === "number" &&
        pos.timestamp >= now - 120_000 &&
        pos.timestamp <= now + 30_000;
      const positionDelayKnown = fresh && hasUsableDelay(pos);
      const rtDelay = positionDelayKnown ? null : usableRtDelay(rtMatch?.evidence, pos, now);
      const delaySeconds = positionDelayKnown
        ? Math.round(Number(pos.delay) / 1000)
        : (rtDelay ?? 0);
      const delayKnown = positionDelayKnown || rtDelay !== null;
      if (positionDelayKnown) {
        delays.push(delaySeconds);
        if (delaySeconds > 120) delayedCount += 1;
        else onTimeCount += 1;
      }

      const rawColor = String(pos.routeColor ?? "").trim();
      const routeColor = rawColor
        ? rawColor.startsWith("#")
          ? rawColor
          : `#${rawColor}`
        : "#0d4f3b";

      vehicles.push({
        vehicleId,
        model,
        operatorKey: op.key,
        operatorName: op.name,
        operatorSource: op.source,
        routeName,
        routeColor,
        brigade,
        rawBrigade: brigade,
        // Pełny kod zostanie nadany wyłącznie po potwierdzeniu w rozkładzie.
        kursowka: "",
        dutyCode: null,
        dutyStatus: "unresolved",
        dutyLine: null,
        dutySource: "none",
        dutyNote: "Numer brygady czeka na weryfikację w rozkładzie operatora.",
        tripId,
        tripStartMs,
        tripServiceDate: rtMatch?.startDate || null,
        tripRouteShort: rtMatch?.routeId ? rtMatch.routeId.trim().toUpperCase() : null,
        lat,
        lon,
        bearing: typeof pos.bearing === "number" ? pos.bearing : null,
        delaySeconds,
        legacyPositionDelay: legacyPositionDelay(pos.delay, positionDelayKnown),
        delayKnown,
        delaySource: rtDelay !== null ? "trip-update" : positionDelayKnown ? "positions" : null,
        rtStopUpdates: rtMatch?.evidence?.stopUpdates ?? [],
        rtUpdateMs: rtMatch?.evidence?.updateMs ?? null,
        speedKmh:
          trackSpeed(
            vehicleId,
            lat,
            lon,
            typeof pos.timestamp === "number" ? pos.timestamp : Date.now(),
          ) ?? (typeof pos.speedKmh === "number" ? pos.speedKmh : null),
        headsign: pos.headsign ?? null,
        timestamp: typeof pos.timestamp === "number" ? pos.timestamp : Date.now(),
        upcomingStops: Array.isArray(pos.upcomingStops) ? pos.upcomingStops : [],
      });
    }

    pruneSpeedHistory();

    // Brygady: każdy wóz jest dopasowywany do rozkładu brygad po swoim kursie
    // (GTFS-RT: linia + godzina startu), a numer z wozu tylko to potwierdza.
    // Kod nigdy nie powstaje ze sklejenia aktualnej linii z numerem (np. 19/01).
    // Dopasowanie zależy od kursu (nie od pozycji), więc wynik jest memoizowany —
    // przy odświeżaniu co 3 s liczy się tylko przy realnej zmianie kursów.
    const fleet = await resolveFleetDutiesMemo(vehicles);
    if (fleet.missingDates.length) ensureDutyRosters(fleet.missingDates);
    const dutiesResolved = updateFleetForecasts(updateGpsDutyEstimates(fleet.vehicles));

    void persistLiveBrigades(dutiesResolved);

    const positiveDelays = delays.map((d) => Math.max(0, d));
    const avgDelaySeconds = positiveDelays.length
      ? Math.round(positiveDelays.reduce((a, b) => a + b, 0) / positiveDelays.length)
      : 0;
    const maxDelaySeconds = positiveDelays.length ? Math.max(...positiveDelays) : 0;
    const delayedShare = delays.length ? delayedCount / delays.length : 0;
    const congestionLevel: LiveTrafficSummary["congestionLevel"] =
      avgDelaySeconds >= 150 || delayedShare >= 0.35
        ? "wysoki"
        : avgDelaySeconds >= 45 || delayedShare >= 0.15
          ? "umiarkowany"
          : "niski";

    const recommendedPeakPercent = Math.min(
      80,
      Math.max(10, Math.round((avgDelaySeconds / 300) * 45 + delayedShare * 35)),
    );

    const payload: LiveFleetPayload = {
      vehicles: dutiesResolved,
      traffic: {
        totalVehicles: dutiesResolved.length,
        trackedOnTripCount,
        avgDelaySeconds,
        maxDelaySeconds,
        delayedCount,
        onTimeCount,
        congestionLevel,
        recommendedPeakPercent,
        operatorBreakdown,
        fetchedAt: Date.now(),
      },
      source,
    };

    liveCache = { at: Date.now(), data: payload };
    recordFleetSnapshot(payload);
    return payload;
  })();

  liveInFlight = job.finally(() => {
    liveInFlight = null;
  });
  return liveInFlight;
}

registerFleetFetcher((force = false) => getLiveWalbrzychBuses(force));

/**
 * Memoizacja dopasowania brygad. Wejście to wyłącznie cechy wpływające na
 * przydział (linia, kurs, sygnał z wozu, rozkładowy czas najbliższego
 * przystanku) — pozycja GPS i prędkość są celowo pominięte.
 */
let dutyMemo: {
  signature: string;
  fleet: { vehicles: LiveBusVehicle[]; missingDates: string[] };
} | null = null;

function dutySignature(vehicles: LiveBusVehicle[]): string {
  const parts: string[] = [];
  for (const bus of vehicles) {
    parts.push(
      `${bus.vehicleId}~${bus.routeName}~${bus.tripId ?? "-"}~${bus.tripStartMs ?? "-"}~${
        bus.rawBrigade ?? bus.brigade ?? ""
      }~${bus.upcomingStops[0]?.scheduledDeparture ?? 0}~${bus.tripServiceDate ?? "-"}`,
    );
  }
  return `${getDutyRosterRevision()}|${Math.floor(Date.now() / 60_000)}|${parts.sort().join("|")}`;
}

async function resolveFleetDutiesMemo(
  vehicles: LiveBusVehicle[],
): Promise<{ vehicles: LiveBusVehicle[]; missingDates: string[] }> {
  const signature = dutySignature(vehicles);
  if (dutyMemo && dutyMemo.signature === signature) {
    // Cache zawiera wyłącznie wynik przypisania, nigdy starą pozycję GPS,
    // opóźnienie ani listę przystanków z poprzedniego odczytu.
    const assignments = new Map(dutyMemo.fleet.vehicles.map((bus) => [bus.vehicleId, bus]));
    return {
      missingDates: dutyMemo.fleet.missingDates,
      vehicles: vehicles.map((bus) => {
        const assigned = assignments.get(bus.vehicleId);
        if (!assigned) return bus;
        return {
          ...bus,
          dutyCode: assigned.dutyCode,
          dutyStatus: assigned.dutyStatus,
          dutyLine: assigned.dutyLine,
          dutySource: assigned.dutySource,
          dutyNote: assigned.dutyNote,
          dutyTripStartMs: assigned.dutyTripStartMs,
          kursowka: assigned.kursowka,
        };
      }),
    };
  }
  const fleet = await resolveFleetDuties(vehicles);
  // Kursówka dopasowanego kursu rozstrzyga brygadę, gdy rozkład jej nie
  // rozstrzyga — także dopóki brakuje rozkładu na dany dzień.
  const withTripFallback = await assignTripFallbackDuties(fleet.vehicles);
  // Gdy rozkład brygad na dany dzień jeszcze się wczytuje, wyniku nie
  // zapamiętujemy — następne odświeżenie ma go policzyć na kompletnym rozkładzie.
  if (fleet.missingDates.length === 0) {
    dutyMemo = { signature, fleet: { ...fleet, vehicles: withTripFallback } };
  }
  return { ...fleet, vehicles: withTripFallback };
}

let lastPersistAt = 0;

async function persistLiveBrigades(vehicles: LiveBusVehicle[]): Promise<void> {
  if (Date.now() - lastPersistAt < 25_000) return;
  lastPersistAt = Date.now();
  const candidates: LiveTripObservation[] = vehicles
    .filter((v) => v.tripId && v.routeName && v.dutyStatus === "confirmed" && Boolean(v.dutyCode))
    .map((v) => ({
      tripId: v.tripId!,
      routeShort: v.routeName.toUpperCase(),
      brigadeNum: v.dutyCode!.split("/")[1] ?? v.brigade,
      kursowkaCode: v.dutyCode!,
      dutyLine: v.dutyLine ?? null,
      verified: true as const,
      vehicleId: v.vehicleId,
      operatorName: v.operatorName,
      observedAt: Date.now(),
    }));
  if (!candidates.length) return;
  try {
    const changed = await upsertLiveObservations(candidates);
    if (changed) {
      emitRuntimeEvent("observations:updated", undefined);
      for (const listener of observationListeners) listener();
    }
  } catch (error) {
    reportDiagnostic("warn", "gtfs-rt", error, "observation persist");
  }
}
