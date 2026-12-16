// Encje domenowe — pełna lista pól wg specyfikacji 4.1.
export type VehicleId = string;
export type MapStyle = "osm" | "light" | "dark" | "satellite";
export type ThemeMode = "light" | "dark";
export type AppRole = "planner" | "dispatcher" | "traveler";
export type SpeedOverrides = Partial<Record<VehicleId, number>>;
export const MAX_WAYPOINTS = 50;

export interface TrafficSignalIntersection {
  id: string;
  lat: number;
  lon: number;
  routeOffsetMeters: number;
}

export interface ScheduleSettings {
  mode: "now" | "departure" | "arrival";
  date: string;
  time: string;
  trafficEnabled: boolean;
  peakDelayPercent: number;
  liveTrafficEnabled: boolean;
  trafficLightsEnabled: boolean;
  secondsPerSignal: number;
  bufferMinutes: number;
  occurrence: "earlier" | "later";
}

export interface JourneyTiming {
  mode: ScheduleSettings["mode"];
  zone: "Europe/Warsaw";
  departure: number;
  arrival: number;
  targetArrival?: number;
  baseSeconds: number;
  signalCount: number;
  signalSeconds: number;
  travelSeconds: number;
  delaySeconds: number;
  bufferSeconds: number;
  trafficEnabled: boolean;
  liveTrafficEnabled: boolean;
  trafficLightsEnabled: boolean;
  peakDelayPercent: number;
}

export interface BrigadeInfo {
  line: string;
  duty: string;
}

export interface Waypoint {
  id: string;
  label: string;
  short: string;
  lat: number;
  lon: number;
  empty?: boolean;
}

export interface Place {
  id: string;
  label: string;
  short: string;
  lat: number;
  lon: number;
  source: "local" | "osm";
  kind?: string;
}

export interface BusStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
  lines: string[];
  shelter: boolean;
  operator?: string;
  ref?: string;
  direction?: string;
  towards?: string;
  side?: string;
  platformKey?: string;
  kind?: "platform" | "bus_stop" | "stop_position";
  kinds?: Array<"platform" | "bus_stop" | "stop_position">;
  merged?: number;
  gtfsId?: string;
  gtfsIds?: string[];
  snapshotIds?: string[];
  source?: "timetable" | "snapshot" | "osm";
}

export interface RouteStep {
  instruction: string;
  distance: number;
  duration: number;
  maneuver: string;
  modifier?: string;
  leg: number;
  location?: [number, number];
}

export interface RouteLeg {
  distance: number;
  duration: number;
}

export interface RouteData {
  coords: [number, number][];
  distance: number;
  duration: number;
  steps: RouteStep[];
  legs?: RouteLeg[];
  engine: "osrm" | "demo";
  labels: string[];
  warnings?: string[];
}

export interface AvoidOptions {
  tolls: boolean;
  ferries: boolean;
  unpaved: boolean;
}

export interface VehicleProfile {
  id: VehicleId;
  name: string;
  short: string;
  description: string;
  lengthM: number;
  weightT: number;
  heightM?: number;
  widthM?: number;
  averageSpeed: number;
  custom?: boolean;
  timeFactor: number;
  distanceFactor: number;
  icon: string;
  limits: { motorway: number; expressway: number; rural: number; urban: number };
  note: string;
}

export interface ProfileMetrics {
  id: VehicleId;
  name?: string;
  short?: string;
  profile?: VehicleProfile;
  distance: number;
  duration: number;
  restrictions: number;
  toll: number;
  customSpeed?: number;
  automaticDuration: number;
  journey?: JourneyTiming;
}

export type WalbrzychOperatorKey = "mzuk" | "ska" | "other";

export interface RtStopUpdate {
  stopId: string;
  sequence: number;
  delaySeconds: number | null;
  scheduledMs: number | null;
}

export interface LiveBusVehicle {
  vehicleId: string;
  model: string | null;
  operatorKey: WalbrzychOperatorKey;
  operatorName: string;
  operatorSource: "auto" | "manual";
  routeName: string;
  routeColor: string;
  brigade: string;
  rawBrigade?: string;
  dutyCode?: string | null;
  dutyStatus?: "confirmed" | "inferred" | "unresolved" | "invalid";
  dutyLine?: string | null;
  dutySource?: "trip" | "schedule" | "signal" | "memory" | "fallback" | "history" | "none";
  dutyNote?: string;
  gpsDutyEstimate?: {
    code: string;
    tripId: string;
    dayStartMs: number;
    destination: string;
    matchedStops: number;
    latestMs: number;
    proximity?: { stopName: string; observedMs: number; delaySeconds: number } | null;
  } | null;
  dutyTripStartMs?: number | null;
  tripStartMs?: number | null;
  tripServiceDate?: string | null;
  tripRouteShort?: string | null;
  kursowka: string;
  tripId: string | null;
  lat: number;
  lon: number;
  bearing: number | null;
  delaySeconds: number;
  legacyPositionDelay?: { seconds: number | null; defaulted: boolean; verified: boolean };
  delayKnown?: boolean;
  delaySource?: "positions" | "trip-update" | null;
  /** true = pozycja wyliczona z rozkładu (tryb offline), nie z GPS. */
  simulated?: boolean;
  rtStopUpdates?: RtStopUpdate[];
  rtUpdateMs?: number | null;
  liveGpsProximity?: { observedMs: number; delaySeconds: number; stopSequence: number } | null;
  modelForecast?: {
    delaySeconds: number;
    gpsMs: number;
    stopSequence: number;
    estimatedTrip: boolean;
  } | null;
  modelDeparture?: { atMs: number; gpsMs: number; remainingMinutes: number } | null;
  speedKmh: number | null;
  headsign: string | null;
  timestamp: number;
  upcomingStops: Array<{
    sequence: number;
    name: string;
    scheduledArrival: number;
    scheduledDeparture: number;
  }>;
}

export interface LiveTrafficSummary {
  totalVehicles: number;
  trackedOnTripCount: number;
  avgDelaySeconds: number;
  maxDelaySeconds: number;
  delayedCount: number;
  onTimeCount: number;
  congestionLevel: "niski" | "umiarkowany" | "wysoki";
  recommendedPeakPercent: number;
  operatorBreakdown: { mzuk: number; ska: number; other: number };
  fetchedAt: number;
}

export interface StopDepartureItem {
  tripId: string;
  canPreviewCourse?: boolean;
  serviceDateId: string;
  kursowkaId: string;
  kursowka: string;
  brigadeSource: string;
  routeShort: string;
  routeColor: string;
  routeTextColor: string;
  routeLong: string;
  headsign: string;
  finalStop: string;
  legendCode?: string;
  legendText?: string;
  direction: number;
  minutes: number;
  atMs: number;
  clock: string;
  dateLabel: string;
  isRealtime: boolean;
  delaySeconds: number;
  vehicleId: string | null;
  operatorName: string | null;
  operatorKey: WalbrzychOperatorKey | null;
}

// --- GTFS ---
export interface GtfsRouteRecord {
  routeId: string;
  routeShortName: string;
  routeLongName: string;
  routeColor: string;
  routeTextColor: string;
  agencyId: string;
}
export interface GtfsTripRecord {
  tripId: string;
  routeId: string;
  serviceId: string;
  shapeId: string;
  blockId: string;
  directionId: number;
  headsign: string;
}
export interface GtfsStopRecord {
  stopId: string;
  stopName: string;
  stopLat: number;
  stopLon: number;
  stopCode: string;
}
export interface GtfsStopTimeRecord {
  tripId: string;
  stopId: string;
  stopSequence: number;
  arrival: number;
  departure: number;
}
export interface GtfsKursowkaRecord {
  blockId: string;
  serviceId: string;
  trips: string[];
}
export interface GtfsFeedInfo {
  publisherName: string;
  feedStartDate: string;
  feedEndDate: string;
  version: string;
}
export interface GtfsMemoryStore {
  routes: Map<string, GtfsRouteRecord>;
  trips: Map<string, GtfsTripRecord>;
  stops: Map<string, GtfsStopRecord>;
  stopTimes: Map<string, GtfsStopTimeRecord[]>;
  calendar: Map<
    string,
    {
      monday: boolean;
      tuesday: boolean;
      wednesday: boolean;
      thursday: boolean;
      friday: boolean;
      saturday: boolean;
      sunday: boolean;
      startDate: string;
      endDate: string;
    }
  >;
  calendarDates: Map<string, Map<string, number>>;
  shapes: Map<string, Array<{ lat: number; lon: number; seq: number }>>;
  feedInfo: GtfsFeedInfo | null;
  agency: Map<string, string>;
}
export interface DutySummary {
  duty: string;
  line: string;
  operator: WalbrzychOperatorKey;
  trips: number;
  firstMs: number;
  lastMs: number;
  km: number;
}
export interface DutyCatalogCounts {
  total: number;
  confirmed: number;
}
export interface GtfsLineItem {
  line: string;
  color: string;
  variants: number;
  trips: number;
}
export interface DutyDetailPayload {
  duty: string;
  line: string;
  operator: WalbrzychOperatorKey;
  trips: Array<{ tripId: string; headsign: string; startMs: number; endMs: number; stops: number }>;
}
export interface JourneyLeg {
  type: "walk" | "bus";
  from: string;
  to: string;
  durationS: number;
  distanceM: number;
}
export interface JourneyWalkLeg extends JourneyLeg {
  type: "walk";
}
export interface JourneyBusLeg extends JourneyLeg {
  type: "bus";
  line: string;
  tripId: string;
  departMs: number;
  arriveMs: number;
  delaySeconds: number | null;
}
export interface Journey {
  legs: Array<JourneyWalkLeg | JourneyBusLeg>;
  departMs: number;
  arriveMs: number;
  walkM: number;
  transfers: number;
}
export interface JourneyPlan {
  journeys: Journey[];
}
export interface HistoricalTripRecord {
  id: string;
  dateId: string;
  hour: number;
  line: string;
  brigade: string;
  vehicleId: string;
  destination: string;
  firstStop: string;
  lastStop: string;
  scheduledStartMs: number | null;
  actualStartMs: number | null;
  scheduledEndMs: number | null;
  actualEndMs: number | null;
  firstDelayMin: number | null;
  lastDelayMin: number | null;
  maxDelayMin: number | null;
  firstSeenMs: number;
  lastSeenMs: number;
}
export interface HourlyObservation {
  dateId: string;
  hour: number;
  line: string;
  vehicleId: string;
  delayMin: number;
  observedMs: number;
}
export interface StopObservation {
  dateId: string;
  hour: number;
  line: string;
  vehicleId: string;
  destination: string;
  stopName: string;
  stopSequence: number;
  scheduledMs: number;
  observedMs: number;
  delayMin: number;
}
export interface StopVisit {
  dateId: string;
  hour: number;
  line: string;
  vehicleId: string;
  tripId: string;
  stopSequence: number;
  stopName: string;
  scheduledMs: number | null;
  observedMs: number;
  arrivedMs: number | null;
  departedMs: number | null;
  windowFromMs: number;
  windowToMs: number;
  dwellS: number | null;
  delayMin: number | null;
  method: "next_advanced" | "dwell" | "jumped" | "coarse";
}
export interface VehiclePositionObservation {
  vehicleId: string;
  observedMs: number;
  dateId: string;
  line: string;
  latitude: number;
  longitude: number;
  tripId: string | null;
  brigade: string;
  delayMs: number | null;
  rawJson: string;
}
export interface ScheduleTripSnapshot {
  tripId: string;
  line: string;
  startMs: number;
  endMs: number;
}
export interface LineScheduleDiff {
  line: string;
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
}
export interface ScheduleDiffResult {
  lines: LineScheduleDiff[];
  totalAdded: number;
  totalRemoved: number;
  totalChanged: number;
}
export interface LineEntry {
  line: string;
  color: string;
  variants: LineVariant[];
}
export interface LineVariant {
  key: string;
  label: string;
  directionId: number | null;
  shapeId: string;
  approximate: boolean;
}
export interface RouteQualityIssue {
  kind: "missing-shape" | "stop-off-route" | "straight-jump" | "sharp-zigzag" | "length-mismatch";
  message: string;
  lat: number;
  lon: number;
  severity: "error" | "warning";
}
export interface BridgeRestriction {
  id: string;
  lat: number;
  lon: number;
  kind: string;
  relation: "on-route" | "over-route" | "under-route" | "near";
  risk: "krytyczne" | "wysokie" | "niskie";
  heightM: number | null;
}
export interface NewRoutePoint {
  name: string;
  lat: number;
  lon: number;
}
export interface NewRouteRecord {
  slug: string;
  groupName: string;
  line: string;
  label: string;
  note: string;
  status: string;
  points: NewRoutePoint[];
  createdAt: number;
  updatedAt: number;
}
export interface BrigadeItem {
  duty: string;
  line: string;
  operator: WalbrzychOperatorKey;
  trips: number;
  firstMs: number;
  lastMs: number;
  km: number;
}
export interface BrigadeTripView {
  tripId: string;
  line: string;
  headsign: string;
  startMs: number;
  endMs: number;
}
export interface LineRouteOverride {
  lineShort: string;
  variantKey: string;
  directionId?: number;
  path: Array<[number, number]>;
  note?: string;
  updatedAt: string;
  updatedBy?: string;
}
export interface LineRouteOverridesFile {
  version: 1;
  updatedAt: string;
  overrides: Record<string, LineRouteOverride>;
  /** Nadpisania „Poprawy trasy”: tripId → shapeId (udostępniane przez publikację). */
  tripShapeOverrides?: Record<string, string>;
  /** Edytowane przebiegi: syntheticId → współrzędne (przesuwanie na mapie). */
  shapeEdits?: Record<string, Array<[number, number]>>;
}
export interface GitHubPublishConfig {
  owner: string;
  repo: string;
  branch: string;
  path: string;
}
export interface PublishResult {
  ok: boolean;
  commitUrl?: string;
  error?: string;
}

// ── Zamknięta baza nowych tras (5.11) ───────────────────────────────────────
/** Przystanek nowej trasy (z bazy GTFS, w kolejności przejazdu). */
export interface NewRouteStop {
  stopId: string;
  name: string;
  lat: number;
  lon: number;
}
/** Trasa utworzona od zera przez planista (nazwa + przystanki + przebieg). */
export interface NewRoute {
  id: string;
  name: string;
  stops: NewRouteStop[];
  /** Przebieg geometrii (kolejność rysowania / poprowadzenia po przystankach). */
  path: Array<[number, number]>;
  createdAt: string;
  updatedAt: string;
}
