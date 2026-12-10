import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  ArrowRight,
  ArrowUpDown,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Clock,
  Crosshair,
  Footprints,
  History,
  Loader2,
  LocateFixed,
  MapPin,
  MousePointerClick,
  Radio,
  RefreshCw,
  Route,
  Search,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import type { SavedTravelerPlace } from "@/lib/travelerPlaces";
import { DateTime } from "luxon";
import { subscribeSharedClock, useSharedClock } from "@/lib/core/runtimeHub";
import { formatWarsawClock } from "@/lib/core/time";
import type { LiveBusVehicle } from "@/lib/types";
import { cn } from "@/utils/cn";
import { formatDelay, formatVehicleNumber } from "@/lib/delay";
import { formatDistanceCompact } from "@/lib/geo";
import {
  JOURNEY_ZONE,
  planJourneys,
  type Journey,
  type JourneyBusLeg,
  type JourneyPlan,
  type JourneyPoint,
  type JourneyWalkLeg,
} from "@/lib/journeyPlanner";
import { searchGtfsStops, type GtfsStopRecord } from "@/lib/engine/gtfsStore";

const clock = formatWarsawClock;

/**
 * Stała pusta tablica dla stanu „brak wyniku” — musi mieć tę samą referencję
 * przy każdym renderze, bo jest zależnością `useMemo` sortującego wyniki.
 */
const EMPTY_JOURNEYS: Journey[] = [];

const minutesLabel = (seconds: number) => {
  if (seconds < 60) return "< 1 min";
  return `${Math.ceil(seconds / 60)} min`;
};

const transfersLabel = (count: number) => {
  if (count === 0) return "bez przesiadek";
  if (count === 1) return "1 przesiadka";
  return `${count} przesiadki`;
};

type PlanState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "done"; plan: JourneyPlan };

interface TripPlannerPanelProps {
  /** Widok osadzony bezpośrednio w lewym sidebarze. */
  embedded?: boolean;
  buses: LiveBusVehicle[];
  origin: JourneyPoint | null;
  destination: JourneyPoint | null;
  onOriginChange: (point: JourneyPoint | null) => void;
  onDestinationChange: (point: JourneyPoint | null) => void;
  onSwap?: () => void;
  onClearAll?: () => void;
  savedPlaces?: SavedTravelerPlace[];
  onDeleteSavedPlace?: (id: number) => void;
  lastSavedTrip?: { origin: JourneyPoint | null; destination: JourneyPoint | null } | null;
  onRestoreLastTrip?: () => void;
  pickTarget: "origin" | "destination" | null;
  onPickTargetChange: (target: "origin" | "destination" | null) => void;
  onSelectBus: (bus: LiveBusVehicle) => void;
  onCenter: (lat: number, lon: number, zoom?: number) => void;
  onPreview: (journey: Journey | null) => void;
  onRefresh: () => void;
  onClose: () => void;
  refreshNonce: number;
}

/* -------------------------------------------------------------------------- */
/*  Wiersze osi czasu                                                         */
/* -------------------------------------------------------------------------- */

function WalkRow({ leg }: { leg: JourneyWalkLeg }) {
  const text =
    leg.role === "access"
      ? `do przystanku ${leg.to.name}`
      : leg.role === "egress"
        ? "do celu"
        : `przejdź na przystanek ${leg.to.name}`;
  return (
    <div className="grid grid-cols-[3em_1.4em_1fr] items-start gap-x-1.5">
      <span className="metric pt-px text-right text-tiny font-bold text-mute">
        {clock(leg.departMs)}
      </span>
      <span className="flex h-full justify-center">
        <span className="h-full w-0 border-l-2 border-dotted border-teal-600/70" />
      </span>
      <span className="flex items-center gap-1 pb-1.5 text-tiny font-semibold text-mute">
        <Footprints
          className="h-2.5 w-2.5 shrink-0 text-teal-700 dark:text-teal-300"
          strokeWidth={2.4}
        />
        pieszo {minutesLabel(leg.seconds)} · {formatDistanceCompact(leg.meters)} {text}
      </span>
    </div>
  );
}

function WaitRow({
  seconds,
  stopName,
  transfer,
}: {
  seconds: number;
  stopName: string;
  transfer: boolean;
}) {
  return (
    <div className="grid grid-cols-[3em_1.4em_1fr] items-start gap-x-1.5">
      <span />
      <span className="flex h-full justify-center">
        <span className="h-full w-0 border-l-2 border-dotted border-line-strong" />
      </span>
      <span
        className={cn(
          "mb-1.5 inline-flex w-fit items-center gap-1 rounded-md px-1.5 py-0.5 text-tiny font-extrabold",
          transfer
            ? "bg-warning-soft text-warning ring-1 ring-warning/30"
            : "bg-raised text-ink-soft ring-1 ring-line",
        )}
      >
        <Clock className="h-2.5 w-2.5" strokeWidth={2.6} />
        {transfer ? "Przesiadka" : "Oczekiwanie"} · {minutesLabel(seconds)}
        {transfer ? ` na ${stopName}` : ""}
      </span>
    </div>
  );
}

function BusRow({
  leg,
  onSelectBus,
}: {
  leg: JourneyBusLeg;
  onSelectBus: (bus: LiveBusVehicle) => void;
}) {
  const [open, setOpen] = useState(false);
  const inner = leg.stops.slice(1, -1);
  const rideMinutes = Math.max(1, Math.round((leg.arriveMs - leg.departMs) / 60_000));
  const stopsRidden = leg.stops.length - 1;
  return (
    <div className="grid grid-cols-[3em_1.4em_1fr] gap-x-1.5">
      {/* wsiadanie */}
      <span className="metric text-right text-mini font-extrabold text-ink">
        {clock(leg.departMs)}
      </span>
      <span className="relative flex justify-center">
        <span
          className="absolute top-1 bottom-[-2px] w-[4px] rounded-full"
          style={{ backgroundColor: leg.routeColor }}
        />
        <span
          className="relative z-10 mt-[3px] h-2.5 w-2.5 rounded-full border-2 bg-surface"
          style={{ borderColor: leg.routeColor }}
        />
      </span>
      <div className="min-w-0">
        <div className="flex items-start gap-1.5">
          <span
            className="metric grid ctl-h-5 min-w-[22px] shrink-0 place-items-center rounded-md px-1 py-0.5 text-2sm font-extrabold leading-tight"
            style={{
              backgroundColor: leg.routeColor,
              color: leg.routeTextColor,
            }}
          >
            {leg.routeShort}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-mini font-extrabold text-ink">{leg.board.name}</div>
            <div className="truncate text-tiny font-bold text-mute">kierunek {leg.headsign}</div>
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {leg.live ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onSelectBus(leg.live!);
              }}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-2xs font-extrabold text-emerald-700 ring-1 ring-emerald-500/30 transition-colors hover:bg-emerald-500/25 dark:text-emerald-300"
              title="Wóz jest widoczny na mapie — kliknij, aby go śledzić"
            >
              <Radio className="h-2.5 w-2.5" strokeWidth={2.6} />
              na żywo {formatVehicleNumber(leg.live.vehicleId)}
              {leg.delaySeconds !== null && leg.delaySeconds !== 0 && (
                <span className="font-mono">· {formatDelay(leg.delaySeconds)}</span>
              )}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md bg-raised px-1.5 py-0.5 text-2xs font-bold text-mute ring-1 ring-line">
              wg rozkładu
            </span>
          )}
          {leg.delaySeconds !== null &&
            Math.abs(leg.departMs - leg.scheduledDepartMs) >= 60_000 && (
              <span className="text-2xs font-semibold text-mute">
                plan {clock(leg.scheduledDepartMs)}
              </span>
            )}
        </div>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            setOpen((value) => !value);
          }}
          className="mt-1 inline-flex items-center gap-1 text-tiny font-bold text-ink-soft transition-colors hover:text-ink"
        >
          {stopsRidden}{" "}
          {stopsRidden === 1 ? "przystanek" : stopsRidden < 5 ? "przystanki" : "przystanków"} ·{" "}
          {rideMinutes} min jazdy
          {inner.length > 0 &&
            (open ? (
              <ChevronUp className="h-2.5 w-2.5" strokeWidth={2.6} />
            ) : (
              <ChevronDown className="h-2.5 w-2.5" strokeWidth={2.6} />
            ))}
        </button>
        {open && inner.length > 0 && (
          <ul className="mt-1 space-y-0.5 border-l border-line pl-2">
            {inner.map((stop) => (
              <li key={`${stop.id}-${stop.atMs}`} className="flex items-baseline gap-1.5 text-tiny">
                <span className="metric shrink-0 font-bold text-mute">{clock(stop.atMs)}</span>
                <span className="truncate font-semibold text-ink-soft">{stop.name}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="h-2" />
      </div>

      {/* wysiadanie */}
      <span className="metric text-right text-mini font-extrabold text-ink">
        {clock(leg.arriveMs)}
      </span>
      <span className="relative flex justify-center">
        <span
          className="relative z-10 mt-[3px] h-2.5 w-2.5 rounded-full border-2 bg-surface"
          style={{ borderColor: leg.routeColor }}
        />
      </span>
      <div className="min-w-0 pb-1.5 leading-tight">
        <div className="truncate text-mini font-extrabold text-ink">{leg.alight.name}</div>
        <div className="text-tiny font-bold text-mute">wysiądź</div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Karta połączenia                                                          */
/* -------------------------------------------------------------------------- */

function JourneyCard({
  journey,
  nearest,
  fastest,
  active,
  now,
  onActivate,
  onSelectBus,
  onCenter,
}: {
  journey: Journey;
  nearest: boolean;
  fastest: boolean;
  active: boolean;
  now: number;
  onActivate: () => void;
  onSelectBus: (bus: LiveBusVehicle) => void;
  onCenter: (lat: number, lon: number, zoom?: number) => void;
}) {
  const leaveInMin = Math.round((journey.departMs - now) / 60_000);
  const firstBus = journey.legs.find((leg): leg is JourneyBusLeg => leg.kind === "bus");

  const rows: ReactElement[] = [];
  journey.legs.forEach((leg, index) => {
    const prev = journey.legs[index - 1];
    if (leg.kind === "walk") {
      if (leg.meters < 25) return;
      rows.push(<WalkRow key={`w${index}`} leg={leg} />);
      return;
    }
    if (prev) {
      const waitSeconds = Math.round((leg.departMs - prev.arriveMs) / 1000);
      if (prev.kind === "bus") {
        rows.push(
          <WaitRow key={`t${index}`} seconds={waitSeconds} stopName={leg.board.name} transfer />,
        );
      } else if (waitSeconds >= 60 && (prev.role !== "access" || prev.meters < 25)) {
        rows.push(
          <WaitRow
            key={`t${index}`}
            seconds={waitSeconds}
            stopName={leg.board.name}
            transfer={prev.role === "transfer"}
          />,
        );
      }
    }
    rows.push(<BusRow key={`b${index}`} leg={leg} onSelectBus={onSelectBus} />);
  });

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onActivate}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onActivate();
        }
      }}
      aria-pressed={active}
      className={cn(
        "cursor-pointer rounded-xl border p-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand/40",
        active
          ? "border-brand/60 bg-brand-soft/60 ring-1 ring-brand/25"
          : "border-line bg-raised/60 hover:border-line-strong",
      )}
    >
      <div className="flex flex-wrap items-center gap-1">
        {nearest && (
          <span className="inline-flex items-center gap-1 rounded-full bg-brand px-1.5 py-0.5 text-3xs font-extrabold uppercase tracking-[0.14em] text-on-brand">
            <Footprints className="h-2.5 w-2.5" strokeWidth={2.6} />
            Najbliższy przystanek
          </span>
        )}
        {fastest && (
          <span className="inline-flex items-center gap-1 rounded-full bg-highlight px-1.5 py-0.5 text-3xs font-extrabold uppercase tracking-[0.14em] text-[#102016]">
            <Zap className="h-2.5 w-2.5" strokeWidth={2.6} />
            Najszybciej
          </span>
        )}
        {active && (
          <span className="inline-flex items-center gap-1 rounded-full bg-ink px-1.5 py-0.5 text-3xs font-extrabold uppercase tracking-[0.14em] text-canvas">
            <Route className="h-2.5 w-2.5" strokeWidth={2.6} />
            Na mapie
          </span>
        )}
      </div>

      <div className="mt-1 flex items-end justify-between gap-2">
        <div className="flex items-baseline gap-1">
          <span className="metric text-lg2 font-extrabold text-ink">{clock(journey.departMs)}</span>
          <ArrowRight className="h-3 w-3 text-mute" strokeWidth={2.6} />
          <span className="metric text-lg2 font-extrabold text-ink">{clock(journey.arriveMs)}</span>
        </div>
        <span className="metric rounded-md bg-surface px-1.5 py-0.5 text-mini font-extrabold text-ink ring-1 ring-line">
          {journey.durationMinutes} min
        </span>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-tiny font-bold text-mute">
        <span>{transfersLabel(journey.transfers)}</span>
        <span>·</span>
        <span className="font-extrabold text-ink-soft">
          dojście {formatDistanceCompact(journey.accessMeters)}
        </span>
        <span>·</span>
        <span>pieszo {formatDistanceCompact(journey.walkMeters)}</span>
        <span>·</span>
        <span className={cn("font-extrabold", leaveInMin <= 2 ? "text-danger" : "text-brand-ink")}>
          {leaveInMin <= 0
            ? "wyjdź teraz"
            : leaveInMin === 1
              ? "wyjdź za 1 min"
              : `wyjdź za ${leaveInMin} min`}
        </span>
      </div>

      <div className="mt-2 border-t border-line/60 pt-2">{rows}</div>

      <div className="flex items-center gap-1.5 border-t border-line/60 pt-1.5">
        <span className="text-2xs font-semibold text-mute">
          {journey.legs
            .filter((leg): leg is JourneyBusLeg => leg.kind === "bus")
            .map((leg) => leg.routeShort)
            .join(" → ")}
        </span>
        <div className="ml-auto flex gap-1">
          {firstBus && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onActivate();
                onCenter(firstBus.board.lat, firstBus.board.lon, 16);
              }}
              className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-tiny font-bold text-ink-soft transition-colors hover:text-ink"
            >
              Przystanek
            </button>
          )}
          {firstBus?.live && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onSelectBus(firstBus.live!);
              }}
              className="rounded-md bg-brand px-1.5 py-0.5 text-tiny font-extrabold text-on-brand transition-opacity hover:opacity-90"
            >
              Śledź wóz
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Grupowanie przystanków o tej samej nazwie (wspólne słupki / perony)       */
/* -------------------------------------------------------------------------- */

interface GroupedSearchStop {
  key: string;
  name: string;
  lat: number;
  lon: number;
  stopIds: string[];
}

function groupSearchStopsByName(stops: GtfsStopRecord[], limit = 6): GroupedSearchStop[] {
  const byName = new Map<
    string,
    { name: string; latSum: number; lonSum: number; stopIds: string[] }
  >();
  for (const stop of stops) {
    const key = stop.normalizedName || stop.name.trim().toLowerCase();
    const existing = byName.get(key);
    if (existing) {
      if (!existing.stopIds.includes(stop.id)) {
        existing.stopIds.push(stop.id);
        existing.latSum += stop.lat;
        existing.lonSum += stop.lon;
      }
    } else {
      byName.set(key, {
        name: stop.name,
        latSum: stop.lat,
        lonSum: stop.lon,
        stopIds: [stop.id],
      });
    }
  }
  const grouped: GroupedSearchStop[] = [];
  for (const [key, entry] of byName) {
    const count = entry.stopIds.length;
    grouped.push({
      key,
      name: entry.name,
      lat: entry.latSum / count,
      lon: entry.lonSum / count,
      stopIds: entry.stopIds,
    });
    if (grouped.length >= limit) break;
  }
  return grouped;
}

/* -------------------------------------------------------------------------- */
/*  Panel                                                                     */
/* -------------------------------------------------------------------------- */

export default function TripPlannerPanel({
  buses,
  origin,
  destination,
  onOriginChange,
  onDestinationChange,
  onSwap,
  onClearAll,
  savedPlaces = [],
  onDeleteSavedPlace,
  lastSavedTrip = null,
  onRestoreLastTrip,
  pickTarget,
  onPickTargetChange,
  onSelectBus,
  onCenter,
  onPreview,
  onRefresh,
  onClose,
  refreshNonce,
  embedded = false,
}: TripPlannerPanelProps) {
  const [savedOpen, setSavedOpen] = useState(false);
  const [originQuery, setOriginQuery] = useState("");
  const [originResults, setOriginResults] = useState<GroupedSearchStop[]>([]);
  const [originSearching, setOriginSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GroupedSearchStop[]>([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [departInput, setDepartInput] = useState("");
  /**
   * Dzień jazdy w formacie `yyyy-LL-dd` (pusty = dziś).
   *
   * Wcześniej `departMsFromInput` zawsze liczyło od `DateTime.now()`, więc
   * wybór godziny oznaczał **wyłącznie dziś** — nie dało się sprawdzić
   * połączenia na jutro ani na weekend, mimo że rozkład GTFS ma wzorce
   * na wiele dni. Data jest tu niezależna od godziny: godzina mówi „o której”,
   * data mówi „którego dnia”.
   */
  const [travelDate, setTravelDate] = useState("");
  const [plan, setPlan] = useState<PlanState>({ status: "idle" });
  const [refreshing, setRefreshing] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const now = useSharedClock(15_000, Boolean(origin && destination));
  const [autoTick, setAutoTick] = useState(0);
  const [progress, setProgress] = useState("");
  const [preference, setPreference] = useState<"nearest" | "fastest">("nearest");
  const busyRef = useRef(false);
  const searchKeyRef = useRef("");
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  const busesRef = useRef(buses);
  busesRef.current = buses;
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  const planRef = useRef(plan);
  planRef.current = plan;
  const originRef = useRef(origin);
  originRef.current = origin;
  const destinationRef = useRef(destination);
  destinationRef.current = destination;

  // `now` is driven by the shared visibility-aware 15 s clock only when endpoints are set.

  // Nowy punkt startu lub celu wraca do domyślnego priorytetu: najbliższy przystanek.
  useEffect(() => {
    setPreference("nearest");
  }, [origin?.lat, origin?.lon, destination?.lat, destination?.lon]);

  /* Wyszukiwarka startu po nazwie przystanku GTFS (grupowanie po nazwie). */
  useEffect(() => {
    const q = originQuery.trim();
    if (q.length < 2) {
      setOriginResults([]);
      setOriginSearching(false);
      return;
    }
    let cancelled = false;
    setOriginSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const found = await searchGtfsStops(q, 30);
        if (!cancelled) setOriginResults(groupSearchStopsByName(found, 6));
      } catch {
        if (!cancelled) setOriginResults([]);
      } finally {
        if (!cancelled) setOriginSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [originQuery]);

  /* Wyszukiwarka celu po nazwie przystanku GTFS (grupowanie po nazwie). */
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const found = await searchGtfsStops(q, 30);
        if (!cancelled) setResults(groupSearchStopsByName(found, 6));
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  /**
   * Moment odjazdu z pól formularza.
   *
   * Trzy przypadki:
   * - brak godziny i brak daty → `undefined` (planer liczy od „teraz”),
   * - data bez godziny → odjazd o 00:00 wybranego dnia? Nie: bierzemy bieżącą
   *   godzinę dnia, żeby „sprawdź połączenia na sobotę” nie zaczynało się od
   *   północy i nie pokazywało pierwszego porannego kursu,
   * - data + godzina → konkretny moment w wybranym dniu.
   *
   * Strefa jest zawsze `JOURNEY_ZONE` (Warszawa): GTFS liczy czasy lokalnie,
   * a użytkownik wybiera dzień w kalendarzu, nie w UTC.
   */
  const departMsFromInput = (): number | undefined => {
    const hasTime = /^\d{2}:\d{2}$/.test(departInput);
    const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(travelDate);
    if (!hasTime && !hasDate) return undefined;

    let base = DateTime.now().setZone(JOURNEY_ZONE);
    if (hasDate) {
      const parsed = DateTime.fromISO(travelDate, { zone: JOURNEY_ZONE });
      if (parsed.isValid) {
        base = parsed.startOf("day");
        // Dzień bez godziny = ta sama godzina zegara co teraz, ale w wybranym
        // dniu. Inaczej „sobota” pokazywałaby kursy od 00:00, które już pojechały
        // (albo te, które są dopiero wieczorem, gdy ktoś sprawdza o 8:00).
        const nowParts = DateTime.now().setZone(JOURNEY_ZONE);
        base = base.set({ hour: nowParts.hour, minute: nowParts.minute });
      }
    }
    if (hasTime) {
      const [hour, minute] = departInput.split(":").map(Number);
      base = base.set({ hour, minute, second: 0, millisecond: 0 });
    }
    return base.toMillis();
  };

  /** Czy wybrano dzień inny niż dziś — do etykiety i podpowiedzi. */
  const travelDateLabel = (() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(travelDate)) return null;
    const parsed = DateTime.fromISO(travelDate, { zone: JOURNEY_ZONE });
    if (!parsed.isValid) return null;
    const today = DateTime.now().setZone(JOURNEY_ZONE).startOf("day");
    const dayDiff = Math.round(parsed.startOf("day").diff(today, "days").days);
    if (dayDiff === 0) return "dziś";
    if (dayDiff === 1) return "jutro";
    if (dayDiff === -1) return "wczoraj";
    return parsed.setLocale("pl").toFormat("d MMMM");
  })();

  const originCoordKey = origin
    ? `${origin.lat.toFixed(6)},${origin.lon.toFixed(6)},${origin.stopId ?? ""}`
    : "";
  const destCoordKey = destination
    ? `${destination.lat.toFixed(6)},${destination.lon.toFixed(6)},${destination.stopId ?? ""}`
    : "";

  /* Planowanie po ustaleniu punktów, zmianie godziny, „Odśwież" i co 30 s na żywo. */
  useEffect(() => {
    const currentOrigin = originRef.current;
    const currentDestination = destinationRef.current;
    if (!currentOrigin || !currentDestination) {
      setPlan({ status: "idle" });
      setActiveId(null);
      previewRef.current(null);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const key = `${originCoordKey}|${destCoordKey}|${travelDate}|${departInput}`;
    const silent = planRef.current.status === "done" && searchKeyRef.current === key;
    searchKeyRef.current = key;
    busyRef.current = true;
    setProgress("Analizuję rozkład i dojścia piesze...");
    if (silent) setRefreshing(true);
    else {
      setPlan({ status: "loading" });
      previewRef.current(null);
    }

    planJourneys({
      origin: currentOrigin,
      destination: currentDestination,
      departMs: departMsFromInput(),
      liveBuses: busesRef.current,
      signal: controller.signal,
      onProgress: (message) => {
        if (!cancelled) setProgress(message);
      },
    })
      .then((result) => {
        if (cancelled) return;
        setPlan({ status: "done", plan: result });
        const next =
          result.journeys.find((j) => j.id === activeIdRef.current) ?? result.journeys[0] ?? null;
        setActiveId(next?.id ?? null);
        previewRef.current(next);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        previewRef.current(null);
        setPlan({
          status: "error",
          message:
            error instanceof Error ? error.message : "Nie udało się przeanalizować rozkładu.",
        });
      })
      .finally(() => {
        if (!cancelled) {
          setRefreshing(false);
          busyRef.current = false;
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
      busyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originCoordKey, destCoordKey, travelDate, departInput, refreshNonce, autoTick]);

  useEffect(() => {
    if (!originCoordKey || !destCoordKey) return;
    return subscribeSharedClock(30_000, () => {
      if (!busyRef.current) setAutoTick((value) => value + 1);
    });
  }, [originCoordKey, destCoordKey]);

  const locateMe = () => {
    if (!("geolocation" in navigator)) {
      setLocateError("Przeglądarka nie udostępnia lokalizacji.");
      return;
    }
    setLocating(true);
    setLocateError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        onOriginChange({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          label: "Moja lokalizacja",
        });
      },
      () => {
        setLocating(false);
        setLocateError("Brak dostępu do lokalizacji — użyj kliknięcia na mapie.");
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30_000 },
    );
  };

  const togglePick = (target: "origin" | "destination") => {
    onPickTargetChange(pickTarget === target ? null : target);
  };

  const ready = Boolean(origin && destination);
  // `journeys` musi mieć stabilną referencję: to tablica z wyniku planera i
  // jest zależnością `useMemo` niżej. Wyciągnięta w locie (`plan.status ===
  // "done" ? plan.plan.journeys : []`) dawała **nową** pustą tablicę przy
  // każdym renderze, więc sortowanie przeliczało się zawsze — sortowanie
  // listy wyników to dokładnie ta praca, którą `useMemo` miał oszczędzić.
  const journeys = useMemo(
    () => (plan.status === "done" ? plan.plan.journeys : EMPTY_JOURNEYS),
    [plan],
  );
  const fastestId = journeys.length
    ? journeys.reduce((best, j) => (j.arriveMs < best.arriveMs ? j : best), journeys[0]).id
    : null;
  const nearestId = journeys.length
    ? journeys.reduce((best, j) => (j.accessMeters < best.accessMeters ? j : best), journeys[0]).id
    : null;

  const orderedJourneys = useMemo(() => {
    const list = [...journeys];
    list.sort((a, b) =>
      preference === "nearest"
        ? a.accessMeters - b.accessMeters || a.arriveMs - b.arriveMs || a.departMs - b.departMs
        : a.arriveMs - b.arriveMs || a.accessMeters - b.accessMeters || a.departMs - b.departMs,
    );
    return list;
  }, [journeys, preference]);

  const choosePreference = (mode: "nearest" | "fastest") => {
    setPreference(mode);
    const first = [...journeys].sort((a, b) =>
      mode === "nearest"
        ? a.accessMeters - b.accessMeters || a.arriveMs - b.arriveMs
        : a.arriveMs - b.arriveMs || a.accessMeters - b.accessMeters,
    )[0];
    if (first) {
      setActiveId(first.id);
      onPreview(first);
    }
  };

  const pickButton = (target: "origin" | "destination") => (
    <button
      type="button"
      onClick={() => togglePick(target)}
      className={cn(
        "flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-tiny font-extrabold transition-colors",
        pickTarget === target
          ? "border-sky-500/50 bg-sky-500/15 text-sky-700 dark:text-sky-300"
          : "border-line text-ink-soft hover:bg-raised hover:text-ink",
      )}
    >
      <MapPin className="h-3 w-3" strokeWidth={2.4} />
      Mapa
    </button>
  );

  return (
    <div
      className={cn(
        "pointer-events-auto flex select-none flex-col overflow-hidden bg-surface",
        embedded
          ? "h-full min-h-0 w-full flex-1"
          : "max-h-[min(640px,calc(100dvh-130px))] w-[332px] max-w-[calc(100vw-24px)] rounded-[14px] border border-line/80 bg-surface/96 shadow-[0_16px_44px_rgba(13,42,28,0.19)] animate-rise-in sm:max-h-[min(640px,calc(100dvh-280px))] dark:bg-surface/93",
      )}
    >
      {!embedded && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line/70 bg-brand-soft/80 px-3 py-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand text-on-brand">
            <Route className="h-3.5 w-3.5" strokeWidth={2.4} />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-body font-extrabold leading-tight tracking-[-0.01em] text-ink">
              Planer podróży
            </h3>
            <p className="text-tiny font-bold uppercase tracking-[0.12em] text-brand-ink/75">
              rozkład + GPS · skomunikowania
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij planer podróży"
            className="grid h-6 w-6 place-items-center rounded-md text-mute transition-colors hover:bg-surface hover:text-ink"
          >
            <X className="h-3 w-3" strokeWidth={2.3} />
          </button>
        </div>
      )}

      <div
        className={cn(
          "scroll-area min-h-0 flex-1 overflow-y-auto",
          embedded ? "px-3.5 py-3" : "px-3 py-2.5",
        )}
      >
        {pickTarget && (
          <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2 py-1.5 text-tiny font-bold text-sky-700 dark:text-sky-300">
            <Crosshair className="h-3 w-3 shrink-0" strokeWidth={2.4} />
            <span className="min-w-0 flex-1">
              Kliknij na mapie (lub na przystanku), aby zaznaczyć{" "}
              {pickTarget === "origin" ? "punkt startowy" : "cel"}.
            </span>
            <button
              type="button"
              onClick={() => onPickTargetChange(null)}
              className="shrink-0 rounded border border-current px-1 py-0.5 text-2xs font-extrabold uppercase"
            >
              Anuluj
            </button>
          </div>
        )}

        {/* Skąd */}
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 text-tiny font-extrabold uppercase tracking-[0.14em] text-mute">
            <span className="h-2 w-2 rounded-full bg-[#0891b2]" />
            Skąd
          </span>
          {(origin || destination) && onClearAll && (
            <button
              type="button"
              onClick={() => {
                setOriginQuery("");
                setOriginResults([]);
                setQuery("");
                setResults([]);
                onClearAll();
              }}
              className="flex items-center gap-0.5 rounded px-1 py-0.5 text-tiny font-bold text-mute transition-colors hover:bg-raised hover:text-danger"
              title="Wyczyść miejsce startowe i docelowe"
            >
              <Trash2 className="h-2.5 w-2.5" strokeWidth={2.4} />
              Wyczyść
            </button>
          )}
        </div>
        {origin ? (
          <div className="mt-1 flex items-center gap-1.5">
            <span
              data-testid="trip-origin-value"
              title={`${origin.label} (${origin.lat.toFixed(5)}, ${origin.lon.toFixed(5)})`}
              className="min-w-0 flex-1 truncate rounded-lg border border-line bg-raised px-2 py-1.5 text-2sm font-bold text-ink"
            >
              {origin.label}
            </span>
            <button
              type="button"
              onClick={locateMe}
              disabled={locating}
              className="flex shrink-0 items-center gap-1 rounded-lg border border-line px-2 py-1.5 text-tiny font-extrabold text-ink-soft transition-colors hover:bg-raised hover:text-ink disabled:opacity-60"
            >
              {locating ? (
                <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2.4} />
              ) : (
                <LocateFixed className="h-3 w-3" strokeWidth={2.4} />
              )}
              Lokalizacja
            </button>
            {pickButton("origin")}
            <button
              type="button"
              onClick={() => {
                setOriginQuery("");
                setOriginResults([]);
                onOriginChange(null);
              }}
              aria-label="Wyczyść punkt startowy"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-lg text-mute transition-colors hover:bg-raised hover:text-ink"
            >
              <X className="h-3 w-3" strokeWidth={2.4} />
            </button>
          </div>
        ) : (
          <div className="relative mt-1">
            <div className="flex items-center gap-1.5">
              <span className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1.5 focus-within:border-brand/60">
                {originSearching ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-mute" strokeWidth={2.4} />
                ) : (
                  <Search className="h-3 w-3 shrink-0 text-mute" strokeWidth={2.4} />
                )}
                <input
                  data-search-field
                  data-testid="trip-origin-input"
                  value={originQuery}
                  onChange={(event) => setOriginQuery(event.target.value)}
                  placeholder="Szukaj przystanku startowego…"
                  className="w-full min-w-0 bg-transparent text-2sm font-bold text-ink outline-none placeholder:font-semibold placeholder:text-mute"
                />
                {originQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setOriginQuery("");
                      setOriginResults([]);
                    }}
                    aria-label="Wyczyść wyszukiwanie startu"
                    className="grid h-4 w-4 shrink-0 place-items-center rounded text-mute hover:text-ink"
                  >
                    <X className="h-2.5 w-2.5" strokeWidth={2.6} />
                  </button>
                )}
              </span>
              <button
                type="button"
                onClick={locateMe}
                disabled={locating}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-line px-2 py-1.5 text-tiny font-extrabold text-ink-soft transition-colors hover:bg-raised hover:text-ink disabled:opacity-60"
              >
                {locating ? (
                  <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2.4} />
                ) : (
                  <LocateFixed className="h-3 w-3" strokeWidth={2.4} />
                )}
                Lokalizacja
              </button>
              {pickButton("origin")}
            </div>
            {originResults.length > 0 && (
              <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-line bg-surface shadow-[0_12px_32px_rgba(9,35,23,0.2)]">
                {originResults.map((stop) => (
                  <button
                    key={stop.key}
                    type="button"
                    onClick={() => {
                      onOriginChange({
                        lat: stop.lat,
                        lon: stop.lon,
                        label: stop.name,
                        stopId: stop.stopIds.length === 1 ? stop.stopIds[0] : undefined,
                        stopIds: stop.stopIds,
                      });
                      onPickTargetChange(null);
                      setOriginQuery("");
                      setOriginResults([]);
                    }}
                    className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left transition-colors hover:bg-brand-soft/70"
                  >
                    <MapPin className="h-2.5 w-2.5 shrink-0 text-brand-ink" strokeWidth={2.4} />
                    <span className="min-w-0 flex-1 truncate text-mini font-bold text-ink">
                      {stop.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {locateError && <p className="mt-1 text-tiny font-semibold text-warning">{locateError}</p>}

        {/* Dokąd */}
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 text-tiny font-extrabold uppercase tracking-[0.14em] text-mute">
            <span className="h-2 w-2 rounded-full bg-[#e11d48]" />
            Dokąd
          </span>
          {origin && destination && onSwap && (
            <button
              type="button"
              onClick={onSwap}
              className="flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-tiny font-extrabold text-ink-soft transition-colors hover:bg-raised hover:text-ink"
              title="Zamień miejsce startowe z docelowym"
            >
              <ArrowUpDown className="h-2.5 w-2.5" strokeWidth={2.4} />
              Zamień
            </button>
          )}
        </div>
        {destination ? (
          <div className="mt-1 flex items-center gap-1.5">
            <span
              data-testid="trip-destination-value"
              title={`${destination.label} (${destination.lat.toFixed(5)}, ${destination.lon.toFixed(5)})`}
              className="min-w-0 flex-1 truncate rounded-lg border border-line bg-raised px-2 py-1.5 text-2sm font-bold text-ink"
            >
              {destination.label}
            </span>
            {pickButton("destination")}
            <button
              type="button"
              onClick={() => {
                setQuery("");
                onDestinationChange(null);
              }}
              aria-label="Wyczyść cel"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-lg text-mute transition-colors hover:bg-raised hover:text-ink"
            >
              <X className="h-3 w-3" strokeWidth={2.4} />
            </button>
          </div>
        ) : (
          <div className="relative mt-1">
            <div className="flex items-center gap-1.5">
              <span className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1.5 focus-within:border-brand/60">
                {searching ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-mute" strokeWidth={2.4} />
                ) : (
                  <Search className="h-3 w-3 shrink-0 text-mute" strokeWidth={2.4} />
                )}
                <input
                  data-search-field
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Szukaj przystanku docelowego…"
                  className="w-full min-w-0 bg-transparent text-2sm font-bold text-ink outline-none placeholder:font-semibold placeholder:text-mute"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Wyczyść wyszukiwanie"
                    className="grid h-4 w-4 shrink-0 place-items-center rounded text-mute hover:text-ink"
                  >
                    <X className="h-2.5 w-2.5" strokeWidth={2.6} />
                  </button>
                )}
              </span>
              {pickButton("destination")}
            </div>
            {results.length > 0 && (
              <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-line bg-surface shadow-[0_12px_32px_rgba(9,35,23,0.2)]">
                {results.map((stop) => (
                  <button
                    key={stop.key}
                    type="button"
                    onClick={() => {
                      onDestinationChange({
                        lat: stop.lat,
                        lon: stop.lon,
                        label: stop.name,
                        stopId: stop.stopIds.length === 1 ? stop.stopIds[0] : undefined,
                        stopIds: stop.stopIds,
                      });
                      onPickTargetChange(null);
                      setQuery("");
                      setResults([]);
                    }}
                    className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left transition-colors hover:bg-brand-soft/70"
                  >
                    <MapPin className="h-2.5 w-2.5 shrink-0 text-brand-ink" strokeWidth={2.4} />
                    <span className="min-w-0 flex-1 truncate text-mini font-bold text-ink">
                      {stop.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Zapisane miejsca i ostatnia trasa */}
        {(savedPlaces.length > 0 ||
          (!origin &&
            !destination &&
            lastSavedTrip &&
            (lastSavedTrip.origin || lastSavedTrip.destination))) && (
          <div className="mt-2.5 flex flex-col gap-1.5">
            {!origin &&
              !destination &&
              lastSavedTrip &&
              (lastSavedTrip.origin || lastSavedTrip.destination) &&
              onRestoreLastTrip && (
                <button
                  type="button"
                  data-testid="restore-last-trip"
                  onClick={onRestoreLastTrip}
                  className="flex w-full items-center gap-1.5 rounded-lg border border-line bg-raised/70 px-2 py-1.5 text-left text-tiny font-bold text-ink-soft transition-colors hover:border-line-strong hover:text-ink"
                >
                  <History className="h-3 w-3 shrink-0 text-brand-ink" strokeWidth={2.4} />
                  <span className="min-w-0 flex-1 truncate">
                    Ostatnio: {lastSavedTrip.origin?.label ?? "—"} →{" "}
                    {lastSavedTrip.destination?.label ?? "—"}
                  </span>
                </button>
              )}
            {savedPlaces.length > 0 && (
              <div className="rounded-lg border border-line/80 bg-raised/50">
                <button
                  type="button"
                  onClick={() => setSavedOpen((v) => !v)}
                  aria-expanded={savedOpen}
                  className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-tiny font-extrabold text-ink-soft transition-colors hover:text-ink"
                >
                  <Bookmark className="h-2.5 w-2.5 shrink-0 text-brand-ink" strokeWidth={2.5} />
                  <span className="flex-1">Moje miejsca ({savedPlaces.length})</span>
                  {savedOpen ? (
                    <ChevronUp className="h-2.5 w-2.5 text-mute" />
                  ) : (
                    <ChevronDown className="h-2.5 w-2.5 text-mute" />
                  )}
                </button>
                {savedOpen && (
                  <ul className="divide-y divide-line/60 border-t border-line/60">
                    {savedPlaces.map((place) => (
                      <li key={place.id} className="flex items-center gap-1 px-2 py-1 text-tiny">
                        <span
                          className="min-w-0 flex-1 truncate font-bold text-ink"
                          title={place.label}
                        >
                          {place.label}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onOriginChange({
                              lat: place.lat,
                              lon: place.lon,
                              label: place.label,
                              stopId: place.stopId,
                              stopIds: place.stopIds,
                            })
                          }
                          className="shrink-0 rounded bg-cyan-600/14 px-1.5 py-0.5 text-tiny font-extrabold text-cyan-700 transition-colors hover:bg-cyan-600/25 dark:text-cyan-300"
                        >
                          Start
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onDestinationChange({
                              lat: place.lat,
                              lon: place.lon,
                              label: place.label,
                              stopId: place.stopId,
                              stopIds: place.stopIds,
                            })
                          }
                          className="shrink-0 rounded bg-rose-600/14 px-1.5 py-0.5 text-tiny font-extrabold text-rose-700 transition-colors hover:bg-rose-600/25 dark:text-rose-300"
                        >
                          Cel
                        </button>
                        {onDeleteSavedPlace && (
                          <button
                            type="button"
                            onClick={() => onDeleteSavedPlace(place.id)}
                            aria-label={`Usuń ${place.label}`}
                            className="grid h-5 w-5 shrink-0 place-items-center rounded text-mute transition-colors hover:bg-surface hover:text-danger"
                          >
                            <X className="h-2.5 w-2.5" strokeWidth={2.4} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {/* Odjazd: dzień + godzina.
            Data i godzina są rozdzielone, bo to dwie niezależne decyzje:
            „w który dzień” i „o której”. Wcześniej istniała tylko godzina,
            więc planer zawsze liczył od dziś i nie dało się sprawdzić soboty. */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-tiny font-extrabold uppercase tracking-[0.14em] text-mute">
            Odjazd
          </span>
          <button
            type="button"
            onClick={() => {
              setDepartInput("");
              setTravelDate("");
            }}
            aria-pressed={departInput === "" && travelDate === ""}
            className={cn(
              "rounded-md border px-1.5 py-1 text-tiny font-extrabold transition-colors",
              departInput === "" && travelDate === ""
                ? "border-brand/50 bg-brand-soft text-brand-ink"
                : "border-line text-ink-soft hover:bg-raised hover:text-ink",
            )}
          >
            Teraz
          </button>
          <input
            type="date"
            value={travelDate}
            onChange={(event) => setTravelDate(event.target.value)}
            aria-label="Dzień odjazdu"
            // `min` blokuje daty wstecz: rozkład na przeszłe dni mógłby
            // istnieć w GTFS, ale planowanie „wczoraj” jest mylące (trasa
            // i tak by się nie odbyła). Zostawiamy dzisiejszy dzień jako granicę.
            min={DateTime.now().setZone(JOURNEY_ZONE).toFormat("yyyy-LL-dd")}
            max={DateTime.now().setZone(JOURNEY_ZONE).plus({ days: 60 }).toFormat("yyyy-LL-dd")}
            className="ctl-h-6 rounded-md border border-line bg-surface px-1.5 font-mono text-tiny font-bold text-ink outline-none focus:border-brand/60"
          />
          <input
            type="time"
            value={departInput}
            onChange={(event) => setDepartInput(event.target.value)}
            aria-label="Godzina odjazdu"
            className="ctl-h-6 rounded-md border border-line bg-surface px-1.5 font-mono text-tiny font-bold text-ink outline-none focus:border-brand/60"
          />
          {travelDateLabel && (
            <span className="text-2xs font-semibold text-mute">{travelDateLabel}</span>
          )}
          {travelDate && (
            <button
              type="button"
              onClick={() => setTravelDate("")}
              aria-label="Wyczyść dzień (wróć do dziś)"
              title="Wyczyść dzień — wróć do dziś"
              className="grid h-5 w-5 place-items-center rounded text-mute transition-colors hover:bg-raised hover:text-ink"
            >
              <X className="h-2.5 w-2.5" strokeWidth={2.6} />
            </button>
          )}
        </div>

        {/* Wyniki */}
        <div className="mt-3 border-t border-line/70 pt-2">
          <div className="flex items-center justify-between">
            <span className="text-tiny font-extrabold uppercase tracking-[0.14em] text-mute">
              {ready
                ? plan.status === "done"
                  ? // Dzień jest częścią nagłówka: bez niego „od 08:00” wygląda
                    // jak dzisiejsze, nawet gdy użytkownik wybrał sobotę.
                    travelDateLabel && travelDateLabel !== "dziś"
                    ? `Połączenia ${travelDateLabel}, od ${clock(plan.plan.searchedFromMs)}`
                    : `Połączenia od ${clock(plan.plan.searchedFromMs)}`
                  : "Połączenia"
                : "Jak to działa"}
            </span>
            {ready && plan.status !== "loading" && (
              <button
                type="button"
                onClick={onRefresh}
                className="flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-tiny font-extrabold text-ink-soft transition-colors hover:bg-raised hover:text-ink"
              >
                <RefreshCw
                  className={cn("h-2.5 w-2.5", refreshing && "animate-spin")}
                  strokeWidth={2.6}
                />
                Odśwież
              </button>
            )}
          </div>

          {!ready && (
            <div className="mt-1.5 space-y-1.5">
              <div className="flex items-start gap-1.5 rounded-lg border border-line bg-raised/70 px-2 py-1.5 text-tiny font-bold leading-snug text-ink-soft">
                <MousePointerClick
                  className="mt-0.5 h-3 w-3 shrink-0 text-brand-ink"
                  strokeWidth={2.3}
                />
                <span>
                  Kliknij <strong>prawym przyciskiem na mapie</strong>, aby od razu ustawić miejsce
                  startowe lub docelowe.
                </span>
              </div>
              <p className="text-tiny leading-snug text-mute">
                Możesz też użyć GPS, przycisku Mapa lub wyszukiwarki przystanków. Planer liczy
                połączenia z przesiadkami, dojścia piesze i koryguje czasy o opóźnienia wozów z GPS.
              </p>
            </div>
          )}

          {ready && plan.status === "loading" && (
            <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-raised/70 px-2.5 py-2 text-tiny font-bold text-ink-soft">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-ink" strokeWidth={2.4} />
              {progress}
            </div>
          )}

          {ready && plan.status === "error" && (
            <p className="mt-2 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 text-tiny font-semibold leading-snug text-danger">
              {plan.message}
            </p>
          )}

          {ready && plan.status === "done" && (
            <div className="mt-2 flex flex-col gap-1.5">
              {plan.plan.note && (
                <p className="rounded-lg border border-line bg-raised/70 px-2.5 py-1.5 text-tiny font-semibold leading-snug text-ink-soft">
                  {plan.plan.note}
                </p>
              )}
              {plan.plan.nearestAccess && (
                <p className="flex items-center gap-1 px-0.5 text-tiny font-bold text-ink-soft">
                  <Footprints className="h-2.5 w-2.5 shrink-0 text-brand-ink" strokeWidth={2.6} />
                  Najbliższy przystanek: {plan.plan.nearestAccess.name} ·{" "}
                  {formatDistanceCompact(plan.plan.nearestAccess.meters)} pieszo
                </p>
              )}
              {journeys.length > 1 && (
                <div className="flex items-center gap-1 text-tiny font-bold text-mute">
                  <span>Priorytet:</span>
                  <button
                    type="button"
                    aria-pressed={preference === "nearest"}
                    onClick={() => choosePreference("nearest")}
                    className={cn(
                      "rounded-md border px-1.5 py-0.5 transition-colors",
                      preference === "nearest"
                        ? "border-brand/50 bg-brand-soft text-brand-ink"
                        : "border-line text-ink-soft hover:bg-raised",
                    )}
                  >
                    Najbliższy przystanek
                  </button>
                  <button
                    type="button"
                    aria-pressed={preference === "fastest"}
                    onClick={() => choosePreference("fastest")}
                    className={cn(
                      "rounded-md border px-1.5 py-0.5 transition-colors",
                      preference === "fastest"
                        ? "border-brand/50 bg-brand-soft text-brand-ink"
                        : "border-line text-ink-soft hover:bg-raised",
                    )}
                  >
                    Najszybciej
                  </button>
                </div>
              )}
              {orderedJourneys.map((journey) => (
                <JourneyCard
                  key={journey.id}
                  journey={journey}
                  nearest={journey.id === nearestId}
                  fastest={journey.id === fastestId && journeys.length > 1}
                  active={activeId === journey.id}
                  now={now}
                  onActivate={() => {
                    setActiveId(journey.id);
                    onPreview(journey);
                  }}
                  onSelectBus={onSelectBus}
                  onCenter={onCenter}
                />
              ))}
              {journeys.length > 0 && (
                <>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-line/70 bg-raised/50 px-2 py-1.5 text-2xs font-bold text-mute">
                    <span className="flex items-center gap-1">
                      <span className="h-[3px] w-4 rounded-full bg-brand" /> jazda autobusem
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-0 w-4 border-t-2 border-dotted border-teal-600" /> pieszo
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-[#0891b2]" /> start
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-[#e11d48]" /> cel
                    </span>
                  </div>
                  <p className="px-0.5 text-2xs font-semibold leading-snug text-mute">
                    Domyślnie pierwszy jest potwierdzony najbliższy przystanek; dalsze dojścia mają
                    podaną własną odległość. Możesz przełączyć priorytet na najszybsze połączenie.
                    Czasy z rozkładu GTFS, dojścia po drogach i ścieżkach OpenStreetMap są
                    szacunkowe; dla kursów z wozem na mapie uwzględniamy opóźnienie GPS. Lista
                    odświeża się co 30 s.
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
