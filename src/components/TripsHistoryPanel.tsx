import { hasHistoryTripDetails, hasHistoryTripText } from "@/lib/historyTripQuality";
import { delayTone } from "@/lib/delayTone";
import { fullDutyCode } from "@/lib/core/dutyCode";
import HistoricalTripDetail from "./HistoricalTripDetail";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BusFront,
  Calendar,
  ChevronLeft,
  ChevronRight,
  History,
  Search,
  X,
} from "lucide-react";
import {
  MAX_HISTORY_DAYS,
  formatLocalDateId,
  loadHistoryWithStatus,
  shiftDateIdDays,
  type HistoricalTripRecord,
} from "@/lib/analyticsHistoryStore";
import { isPlannerOnlyLine } from "@/lib/core/text";
import { cn } from "@/utils/cn";

export interface TripsHistoryPanelProps {
  /** Liczba aktywnych pojazdów — odświeża widok historii przy nowym zapisie GPS. */
  liveCount?: number;
  isPlanner?: boolean;
  onOpenAnalytics?: (line?: string) => void;
  initialLine?: string;
}

type HistoryMode = "line" | "vehicle";

function formatClock(ms: number | null): string {
  if (!ms || !Number.isFinite(ms)) return "--:--";
  return new Date(ms).toLocaleTimeString("pl-PL", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDayChip(dateId: string, todayId: string): { title: string; sub: string } {
  const [y, m, d] = dateId.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const sub = dt.toLocaleDateString("pl-PL", { day: "numeric", month: "short" });
  if (dateId === todayId) return { title: "Dziś", sub };
  if (dateId === shiftDateIdDays(todayId, -1)) return { title: "Wczoraj", sub };
  const title = dt.toLocaleDateString("pl-PL", { weekday: "short" });
  return { title: title.charAt(0).toUpperCase() + title.slice(1), sub };
}

function formatDateGroupTitle(dateId: string, todayId: string): string {
  const [y, m, d] = dateId.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const formatted = dt.toLocaleDateString("pl-PL", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const capitalized = formatted.charAt(0).toUpperCase() + formatted.slice(1);
  if (dateId === todayId) return `Dziś · ${capitalized}`;
  if (dateId === shiftDateIdDays(todayId, -1)) return `Wczoraj · ${capitalized}`;
  return capitalized;
}

export default function TripsHistoryPanel({
  liveCount = 0,
  isPlanner = false,
  onOpenAnalytics,
  initialLine,
}: TripsHistoryPanelProps) {
  const todayId = useMemo(() => formatLocalDateId(Date.now()), []);
  const minDateId = useMemo(() => shiftDateIdDays(todayId, -(MAX_HISTORY_DAYS - 1)), [todayId]);

  const [initialHistory] = useState(() => {
    const params =
      typeof window === "undefined"
        ? new URLSearchParams()
        : new URL(window.location.href).searchParams;
    const mode: HistoryMode = params.get("historyMode") === "vehicle" ? "vehicle" : "line";
    const date = params.get("historyDate") || "";
    return {
      mode,
      key: initialLine ?? (params.get("historyKey") || null),
      date:
        /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= minDateId && date <= todayId ? date : todayId,
      brigade: params.get("historyBrigade") || "all",
      tripId: params.get("historyTrip") || null,
    };
  });
  const [records, setRecords] = useState<HistoricalTripRecord[]>([]);
  const [loading, setLoading] = useState(true);
  /**
   * `false` = wspólna historia z serwera nie odpowiedziała. Wtedy panel pokazuje
   * TYLKO to, co ta przeglądarka zapisała lokalnie (IndexedDB) — czyli np. nic,
   * jeśli strona nie była otwarta podczas przejazdów. Wcześniej wyglądało to
   * identycznie jak „ten kurs nie istnieje”, bez żadnej wskazówki.
   */
  const [remoteAvailable, setRemoteAvailable] = useState<boolean | null>(null);
  /** „Spróbuj ponownie” — wymusza ponowne pobranie historii bez przeładowania strony. */
  const [historyReload, setHistoryReload] = useState(0);
  const [mode, setMode] = useState<HistoryMode>(initialHistory.mode);
  const [selectedKey, setSelectedKey] = useState<string | null>(initialHistory.key);
  const [selectedDate, setSelectedDate] = useState<string>(initialHistory.date);
  const [selectedBrigade, setSelectedBrigade] = useState<string>(initialHistory.brigade);
  const [vehicleSearch, setVehicleSearch] = useState<string>("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [selectedTrip, setSelectedTrip] = useState<HistoricalTripRecord | null>(null);
  const pendingTripId = useRef(initialHistory.tripId);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadHistoryWithStatus()
      .then((history) => {
        if (cancelled) return;
        setRecords(history.records);
        setRemoteAvailable(history.remoteAvailable);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [liveCount, historyReload]);

  useEffect(() => {
    if (selectedTrip && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [selectedTrip]);

  /**
   * Kurs z konkretnym pojazdem i linią to udokumentowany przejazd, nawet gdy
   * źródło nie podało kierunku ani przystanków (tak jeździ linia 30: rozkładu
   * w paczce GTFS nie ma, `upcomingStops` są puste, a zapisany rekord ma
   * `destination`/`firstStop`/`lastStop` = „—”). Wcześniej taki kurs był
   * odrzucany przez `hasHistoryTripDetails()`, więc historia linii 30 bywała
   * pusta mimo zapisanych przejazdów. Odsiewamy tylko rekordy bez pojazdu —
   * czyli puste próbki GPS, których nie da się przypisać do kursu.
   */
  const visibleRecords = useMemo(
    () =>
      records.filter(
        (r) =>
          (isPlanner || !isPlannerOnlyLine(r.line)) &&
          (hasHistoryTripDetails(r) || hasHistoryTripText(r.vehicleId)),
      ),
    [records, isPlanner],
  );

  const lines = useMemo(() => {
    const set = new Set<string>();
    for (const r of visibleRecords) if (r.line) set.add(r.line);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
  }, [visibleRecords]);

  const vehicles = useMemo(() => {
    const set = new Set<string>();
    for (const r of visibleRecords) if (r.vehicleId) set.add(r.vehicleId);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
  }, [visibleRecords]);

  const filteredVehicles = useMemo(() => {
    const query = vehicleSearch.trim().toLowerCase();
    if (!query) return vehicles;
    return vehicles.filter((v) => v.toLowerCase().includes(query));
  }, [vehicles, vehicleSearch]);

  const quickDays = useMemo(
    () => [0, -1, -2, -3].map((delta) => shiftDateIdDays(todayId, delta)),
    [todayId],
  );

  // Kursy dla trybu liniowego (filtrowane po linii i wybranej dacie)
  const lineTrips = useMemo(() => {
    if (!selectedKey || mode !== "line") return [];
    return visibleRecords
      .filter((r) => r.line === selectedKey && r.dateId === selectedDate)
      .sort((a, b) => a.firstSeenMs - b.firstSeenMs);
  }, [visibleRecords, selectedKey, selectedDate, mode]);

  const lineBrigades = useMemo(() => {
    const set = new Set<string>();
    for (const t of lineTrips) {
      if (t.brigade && t.brigade !== "—") set.add(t.brigade);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
  }, [lineTrips]);

  const visibleLineTrips = useMemo(() => {
    if (selectedBrigade === "all") return lineTrips;
    return lineTrips.filter((t) => t.brigade === selectedBrigade);
  }, [lineTrips, selectedBrigade]);

  // Kursy dla trybu pojazdu: pełna historia z 30 dni od najnowszych
  const allVehicleTrips = useMemo(() => {
    if (!selectedKey || mode !== "vehicle") return [];
    return visibleRecords
      .filter((r) => r.vehicleId === selectedKey)
      .sort((a, b) => {
        if (a.dateId !== b.dateId) return b.dateId.localeCompare(a.dateId);
        return a.firstSeenMs - b.firstSeenMs;
      });
  }, [visibleRecords, selectedKey, mode]);

  const vehicleLines = useMemo(() => {
    const set = new Set<string>();
    for (const t of allVehicleTrips) if (t.line) set.add(t.line);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
  }, [allVehicleTrips]);

  const visibleVehicleTrips = useMemo(() => {
    if (selectedBrigade === "all") return allVehicleTrips;
    return allVehicleTrips.filter((t) => t.line === selectedBrigade);
  }, [allVehicleTrips, selectedBrigade]);

  const vehicleTripsByDate = useMemo(() => {
    if (mode !== "vehicle" || !selectedKey) return [];
    const map = new Map<string, HistoricalTripRecord[]>();
    for (const trip of visibleVehicleTrips) {
      if (!map.has(trip.dateId)) map.set(trip.dateId, []);
      map.get(trip.dateId)!.push(trip);
    }
    const sortedDates = [...map.keys()].sort((a, b) => b.localeCompare(a));
    return sortedDates.map((dateId) => ({
      dateId,
      trips: map.get(dateId)!.sort((a, b) => a.firstSeenMs - b.firstSeenMs),
    }));
  }, [mode, selectedKey, visibleVehicleTrips]);

  const visibleTrips = useMemo(() => {
    if (mode === "line") return visibleLineTrips;
    return visibleVehicleTrips;
  }, [mode, visibleLineTrips, visibleVehicleTrips]);

  const brigadeVehicles = useMemo(() => {
    if (mode !== "line") return [];
    const groups = new Map<string, Set<string>>();
    for (const trip of visibleTrips) {
      const duty = fullDutyCode(trip.brigade);
      const vehicle = trip.vehicleId.trim();
      if (!duty || !hasHistoryTripText(vehicle)) continue;
      if (!groups.has(duty)) groups.set(duty, new Set());
      groups.get(duty)!.add(vehicle);
    }
    const compare = (a: string, b: string) => a.localeCompare(b, "pl", { numeric: true });
    return [...groups]
      .sort(([a], [b]) => compare(a, b))
      .map(([duty, vehiclesList]) => ({
        duty,
        vehicles: [...vehiclesList].sort(compare),
      }));
  }, [mode, visibleTrips]);

  // Resolve a saved detail only after records have loaded. Missing or filtered
  // records fall back to the list without inventing a trip.
  useEffect(() => {
    const id = pendingTripId.current;
    if (!id || loading) return;
    const match = visibleRecords.find((trip) => trip.id === id);
    if (match && selectedTrip?.id !== id) {
      setSelectedTrip(match);
      return;
    }
    pendingTripId.current = null;
  }, [loading, visibleRecords, selectedTrip]);

  useEffect(() => {
    if (pendingTripId.current) return;
    const url = new URL(window.location.href);
    if (selectedKey) {
      url.searchParams.set("historyMode", mode);
      url.searchParams.set("historyKey", selectedKey);
      if (mode === "line") url.searchParams.set("historyDate", selectedDate);
      else url.searchParams.delete("historyDate");
      if (selectedBrigade !== "all") url.searchParams.set("historyBrigade", selectedBrigade);
      else url.searchParams.delete("historyBrigade");
      if (selectedTrip) url.searchParams.set("historyTrip", selectedTrip.id);
      else url.searchParams.delete("historyTrip");
    } else {
      for (const key of [
        "historyMode",
        "historyKey",
        "historyDate",
        "historyBrigade",
        "historyTrip",
      ])
        url.searchParams.delete(key);
    }
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [mode, selectedKey, selectedDate, selectedBrigade, selectedTrip, loading, visibleTrips]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-canvas p-6 text-2sm text-mute">
        Ładowanie historii…
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      data-testid="trips-history-panel"
      className="scroll-area flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-canvas p-3"
    >
      {selectedTrip ? (
        <>
          <div
            className="sticky -top-3 z-10 -mx-3 -mt-3 shrink-0 bg-canvas px-3 pb-3 pt-3"
            data-testid="history-trip-header"
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSelectedTrip(null)}
                aria-label="Lista kursów"
                className="flex ctl-h-9 items-center gap-1 text-2sm font-bold text-brand-ink"
              >
                <ArrowLeft className="h-4 w-4" /> Historia
              </button>
              <div className="flex gap-1">
                <button
                  type="button"
                  aria-label="Poprzedni kurs"
                  disabled={visibleTrips.findIndex((trip) => trip.id === selectedTrip.id) <= 0}
                  onClick={() => {
                    const index = visibleTrips.findIndex((trip) => trip.id === selectedTrip.id);
                    if (index > 0) setSelectedTrip(visibleTrips[index - 1]);
                  }}
                  className="rounded-lg bg-raised p-2 text-ink disabled:opacity-30"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Następny kurs"
                  disabled={
                    visibleTrips.findIndex((trip) => trip.id === selectedTrip.id) < 0 ||
                    visibleTrips.findIndex((trip) => trip.id === selectedTrip.id) >=
                      visibleTrips.length - 1
                  }
                  onClick={() => {
                    const index = visibleTrips.findIndex((trip) => trip.id === selectedTrip.id);
                    if (index >= 0 && index + 1 < visibleTrips.length)
                      setSelectedTrip(visibleTrips[index + 1]);
                  }}
                  className="rounded-lg bg-raised p-2 text-ink disabled:opacity-30"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2 text-2sm text-ink">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand">
                <BusFront className="h-4 w-4" />
              </span>
              <span className="metric shrink-0 rounded-md bg-brand px-2 py-1 font-extrabold text-on-brand">
                {selectedTrip.line}
                {selectedTrip.brigade && selectedTrip.brigade !== "—"
                  ? ` / ${selectedTrip.brigade}`
                  : ""}
              </span>
              <strong className="min-w-0">{selectedTrip.destination || "—"}</strong>
            </div>
            <p className="mt-2 text-body text-mute">
              Pojazd #{selectedTrip.vehicleId} · {selectedTrip.dateId}
            </p>
          </div>
          <HistoricalTripDetail record={selectedTrip} />
        </>
      ) : !selectedKey ? (
        <>
          {/* Przełącznik Wg linii / Wg pojazdu */}
          <div className="flex shrink-0 items-center justify-center gap-1 rounded-xl border border-line bg-surface p-1">
            <button
              type="button"
              onClick={() => {
                setMode("line");
                setSelectedBrigade("all");
              }}
              aria-pressed={mode === "line"}
              className={cn(
                "ctl-h-8 items-center flex-1 rounded-lg px-3 py-1 text-2sm font-extrabold leading-tight transition-colors",
                mode === "line"
                  ? "bg-brand text-on-brand shadow-xs"
                  : "text-mute hover:bg-soft hover:text-ink",
              )}
            >
              Wg linii
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("vehicle");
                setSelectedBrigade("all");
              }}
              aria-pressed={mode === "vehicle"}
              className={cn(
                "ctl-h-8 items-center flex-1 rounded-lg px-3 py-1 text-2sm font-extrabold leading-tight transition-colors",
                mode === "vehicle"
                  ? "bg-brand text-on-brand shadow-xs"
                  : "text-mute hover:bg-soft hover:text-ink",
              )}
            >
              Wg pojazdu
            </button>
          </div>

          {/*
            Brak wspólnej historii to NIE to samo, co brak kursów. Gdy serwer nie
            odpowiada, panel widzi wyłącznie lokalne IndexedDB tej przeglądarki —
            czyli zwykle nic, jeśli strona nie była otwarta podczas przejazdów
            (dla linii 30 wyglądało to jak „zapisu nie ma”, mimo że w D1 są).
          */}
          {remoteAvailable === false && (
            <div
              role="alert"
              data-testid="history-remote-unavailable"
              className="rounded-xl border border-amber-500/70 bg-amber-50 p-3 text-tiny text-ink dark:bg-amber-950/40"
            >
              <p className="font-bold">Nie udało się pobrać wspólnej historii z serwera.</p>
              <p className="mt-1">
                Widzisz tylko zapisy z tej przeglądarki, więc kursy mogą brakować nawet wtedy, gdy
                zostały zapisane na serwerze.
              </p>
              <button
                type="button"
                onClick={() => setHistoryReload((value) => value + 1)}
                className="mt-2 underline"
              >
                Spróbuj ponownie
              </button>
            </div>
          )}
          {visibleRecords.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-5 text-center">
              <History className="mx-auto h-7 w-7 text-mute/60" />
              <p className="mt-2 text-2sm font-bold text-ink">Brak kursów z danymi o trasie</p>
              <p className="mt-1 text-tiny text-mute">
                {remoteAvailable === false
                  ? "Serwer historii nie odpowiedział, a ta przeglądarka nie ma własnych zapisów z tego dnia."
                  : "Nie pokazujemy pustych obserwacji GPS bez kierunku i nazw przystanków."}
              </p>
            </div>
          ) : mode === "line" ? (
            <div className="shrink-0 rounded-xl border border-line bg-surface p-3">
              <div className="flex items-center justify-center gap-1.5 text-2sm font-extrabold text-ink">
                <BusFront className="h-4 w-4 text-brand-ink" />
                Autobusy ({lines.length} linii)
              </div>
              <div className="mt-3 grid grid-cols-4 gap-1.5 sm:grid-cols-5">
                {lines.map((line) => (
                  <button
                    key={line}
                    type="button"
                    onClick={() => {
                      setSelectedKey(line);
                      setSelectedBrigade("all");
                    }}
                    className="metric ctl-h-9 items-center rounded-lg bg-brand px-2 py-1.5 text-body font-extrabold leading-tight text-on-brand transition-opacity hover:opacity-90"
                  >
                    {line}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="shrink-0 rounded-xl border border-line bg-surface p-3">
              <div className="flex items-center justify-between gap-1.5 text-2sm font-extrabold text-ink">
                <span className="flex items-center gap-1.5">
                  <BusFront className="h-4 w-4 text-brand-ink" />
                  Pojazdy ({filteredVehicles.length}
                  {filteredVehicles.length !== vehicles.length ? ` z ${vehicles.length}` : ""})
                </span>
              </div>

              {/* Wyszukiwarka pojazdu */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = vehicleSearch.trim();
                  if (filteredVehicles.length === 1) {
                    setSelectedKey(filteredVehicles[0]);
                    setSelectedBrigade("all");
                  } else if (vehicles.includes(trimmed)) {
                    setSelectedKey(trimmed);
                    setSelectedBrigade("all");
                  }
                }}
                className="mt-2.5"
              >
                <div className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-3 h-4 w-4 text-mute" />
                  <input
                    type="search"
                    data-testid="history-vehicle-search"
                    inputMode="numeric"
                    placeholder="Wyszukaj numer pojazdu (np. 10, 24)…"
                    value={vehicleSearch}
                    onChange={(e) => setVehicleSearch(e.target.value)}
                    className="ctl-h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-2sm font-bold text-ink placeholder:text-mute focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                    aria-label="Wyszukaj numer pojazdu"
                  />
                  {vehicleSearch && (
                    <button
                      type="button"
                      onClick={() => setVehicleSearch("")}
                      aria-label="Wyczyść wyszukiwanie"
                      className="absolute right-2.5 grid h-6 w-6 place-items-center rounded-md text-mute hover:bg-soft hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </form>

              {filteredVehicles.length === 0 ? (
                <div className="mt-3 rounded-lg bg-soft p-4 text-center text-tiny text-mute">
                  Brak pojazdów pasujących do „{vehicleSearch}”.
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => setVehicleSearch("")}
                      className="rounded-md border border-line bg-surface px-2.5 py-1 font-bold text-brand-ink hover:bg-soft"
                    >
                      Pokaż wszystkie pojazdy
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className="mt-3 grid grid-cols-3 gap-1.5 sm:grid-cols-4"
                  data-testid="history-vehicles-grid"
                >
                  {filteredVehicles.map((veh) => (
                    <button
                      key={veh}
                      type="button"
                      onClick={() => {
                        setSelectedKey(veh);
                        setSelectedBrigade("all");
                      }}
                      className="metric ctl-h-9 items-center rounded-lg border border-line bg-raised px-2 py-1.5 text-2sm font-extrabold leading-tight text-ink transition-colors hover:border-brand hover:bg-brand-soft/60 hover:text-brand-ink"
                    >
                      #{veh}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      ) : mode === "line" ? (
        <>
          {/* Nagłówek wybranej linii */}
          <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-line bg-surface p-2.5">
            <button
              type="button"
              onClick={() => {
                setSelectedKey(null);
                setSelectedBrigade("all");
              }}
              className="inline-flex ctl-h-8 items-center gap-1 rounded-lg bg-raised px-2.5 py-1 text-2sm font-bold text-ink hover:bg-soft"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Lista
            </button>
            <div className="min-w-0 flex-1 text-center">
              <span className="metric inline-flex ctl-h-6 items-center rounded-md bg-brand px-2 py-0.5 text-2sm font-extrabold text-on-brand">
                Linia {selectedKey}
              </span>
            </div>
            {onOpenAnalytics && (
              <button
                type="button"
                onClick={() => onOpenAnalytics(selectedKey)}
                className="ctl-h-8 items-center rounded-lg border border-line px-2.5 py-1 text-tiny font-extrabold text-brand-ink hover:bg-brand-soft/50"
              >
                Analityka
              </button>
            )}
          </div>

          {/* Wybór dnia (do 30 dni wstecz) */}
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {quickDays.map((dayId) => {
              const chip = formatDayChip(dayId, todayId);
              const active = selectedDate === dayId;
              return (
                <button
                  key={dayId}
                  type="button"
                  onClick={() => {
                    setSelectedDate(dayId);
                    setSelectedBrigade("all");
                  }}
                  aria-pressed={active}
                  className={cn(
                    "flex ctl-h-10 flex-1 flex-col items-center justify-center rounded-xl border px-2 py-1 text-center leading-tight transition-colors",
                    active
                      ? "border-brand bg-brand text-on-brand"
                      : "border-line bg-surface text-ink hover:bg-raised",
                  )}
                >
                  <span className="text-tiny font-extrabold">{chip.title}</span>
                  <span className={cn("text-2xs", active ? "opacity-90" : "text-mute")}>
                    {chip.sub}
                  </span>
                </button>
              );
            })}
            <label className="flex ctl-h-10 items-center gap-1 rounded-xl border border-line bg-surface px-2 py-1 text-tiny font-bold text-ink">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-mute" />
              <input
                type="date"
                value={selectedDate}
                min={minDateId}
                max={todayId}
                onChange={(e) => {
                  if (e.target.value) {
                    setSelectedDate(e.target.value);
                    setSelectedBrigade("all");
                  }
                }}
                aria-label="Wybierz datę (do 30 dni wstecz)"
                className="bg-transparent text-tiny font-bold text-ink outline-none"
              />
            </label>
          </div>

          {/* Filtr brygad */}
          {lineBrigades.length > 0 && (
            <div className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto">
              <button
                type="button"
                onClick={() => setSelectedBrigade("all")}
                aria-pressed={selectedBrigade === "all"}
                className={cn(
                  "ctl-h-7 items-center shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
                  selectedBrigade === "all"
                    ? "bg-brand text-on-brand"
                    : "border border-line bg-surface text-ink-soft hover:bg-raised",
                )}
              >
                Wszystkie brygady
              </button>
              {lineBrigades.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setSelectedBrigade(b)}
                  aria-pressed={selectedBrigade === b}
                  className={cn(
                    "metric ctl-h-7 items-center shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
                    selectedBrigade === b
                      ? "bg-brand text-on-brand"
                      : "border border-line bg-surface text-ink-soft hover:bg-raised",
                  )}
                >
                  {b}
                </button>
              ))}
            </div>
          )}

          {lineTrips.length > 0 && (
            <div
              className="rounded-xl border border-line bg-surface p-3 text-2sm text-mute"
              data-testid="history-selection-summary"
            >
              {visibleLineTrips.length} zapisów ·{" "}
              {new Set(visibleLineTrips.map((trip) => trip.vehicleId).filter(Boolean)).size}{" "}
              pojazdów ·{" "}
              {
                new Set(
                  visibleLineTrips
                    .map((trip) => trip.brigade)
                    .filter((duty) => duty && duty !== "—"),
                ).size
              }{" "}
              zgłoszonych brygad
              {brigadeVehicles.length > 0 && (
                <div
                  className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2"
                  data-testid="history-brigade-vehicles"
                >
                  {brigadeVehicles.map(({ duty, vehicles: vehList }) => (
                    <div
                      key={duty}
                      className="flex min-w-0 flex-wrap items-center gap-1.5"
                      data-testid="history-brigade-vehicle-group"
                    >
                      <span className="metric text-body font-bold text-ink-soft">{duty}</span>
                      {vehList.map((vehicle) => (
                        <span
                          key={vehicle}
                          className="metric inline-flex items-center gap-1 rounded-full bg-raised px-2 py-1 text-sm2 font-bold text-ink"
                        >
                          <BusFront aria-hidden="true" className="h-3.5 w-3.5" />
                          {vehicle}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-2 text-tiny">Godziny to odczyty GPS, nie potwierdzenie odjazdów.</p>
            </div>
          )}

          {/* Lista kursów dla linii */}
          {visibleLineTrips.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-5 text-center text-2sm text-mute">
              Brak kursów z danymi o trasie dla wybranego dnia ({selectedDate}).
            </div>
          ) : (
            <div className="flex shrink-0 flex-col gap-2">
              {visibleLineTrips.map((trip) => (
                <button
                  type="button"
                  key={trip.id}
                  onClick={() => setSelectedTrip(trip)}
                  className="w-full rounded-xl border border-line bg-surface p-3 text-left hover:bg-soft"
                  data-testid="history-trip-card"
                >
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand">
                      <BusFront className="h-4 w-4" />
                    </span>
                    <span className="metric shrink-0 rounded-md bg-brand px-2 py-1 text-tiny font-extrabold text-on-brand">
                      {trip.line}
                      {trip.brigade && trip.brigade !== "—" ? ` · ${trip.brigade}` : ""}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-2sm font-extrabold text-ink">
                      {hasHistoryTripText(trip.destination) ? trip.destination : ""}
                    </span>
                    <span className="metric shrink-0 rounded-full bg-raised px-2 py-1 text-tiny font-bold text-ink-soft">
                      #{trip.vehicleId}
                    </span>
                  </div>
                  {(hasHistoryTripText(trip.firstStop) || hasHistoryTripText(trip.lastStop)) && (
                    <div
                      className="relative ml-2 mt-2 text-sm2 text-ink-soft"
                      data-testid="history-trip-route"
                    >
                      {[
                        { name: trip.firstStop, time: trip.firstSeenMs, key: "first" },
                        { name: trip.lastStop, time: trip.lastSeenMs, key: "last" },
                      ]
                        .filter((stop) => hasHistoryTripText(stop.name))
                        .map((stop) => (
                          <div key={stop.key} className="relative flex ctl-h-6 items-center gap-2">
                            {hasHistoryTripText(trip.firstStop) &&
                              hasHistoryTripText(trip.lastStop) && (
                                <span
                                  aria-hidden="true"
                                  data-testid="history-trip-connector"
                                  className={cn(
                                    "absolute left-[5px] w-0.5 bg-brand",
                                    stop.key === "first" ? "top-1/2 bottom-0" : "top-0 bottom-1/2",
                                  )}
                                />
                              )}
                            <span
                              aria-hidden="true"
                              className="relative z-10 h-3 w-3 shrink-0 rounded-full border-2 border-brand bg-surface"
                            />
                            <span className="metric shrink-0 font-bold">
                              {formatClock(stop.time)}
                            </span>
                            <span className="min-w-0">{stop.name}</span>
                          </div>
                        ))}
                    </div>
                  )}
                  <p className="mt-2 text-tiny text-mute">
                    Ostatni odczyt:{" "}
                    {trip.lastDelayMin == null ? (
                      <span className="font-bold text-mute">brak danych o opóźnieniu</span>
                    ) : (
                      <span className={cn("font-bold", delayTone(trip.lastDelayMin))}>
                        {trip.lastDelayMin > 0 ? "+" : ""}
                        {trip.lastDelayMin} min
                      </span>
                    )}
                  </p>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          {/* Nagłówek wybranego pojazdu */}
          <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-line bg-surface p-2.5">
            <button
              type="button"
              onClick={() => {
                setSelectedKey(null);
                setSelectedBrigade("all");
              }}
              className="inline-flex ctl-h-8 items-center gap-1 rounded-lg bg-raised px-2.5 py-1 text-2sm font-bold text-ink hover:bg-soft"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Lista
            </button>
            <div className="min-w-0 flex-1 text-center">
              <span className="metric inline-flex ctl-h-6 items-center gap-1 rounded-md bg-brand px-2 py-0.5 text-2sm font-extrabold text-on-brand">
                <BusFront className="h-3.5 w-3.5" /> Pojazd #{selectedKey}
              </span>
            </div>
            {onOpenAnalytics && (
              <button
                type="button"
                onClick={() => onOpenAnalytics(undefined)}
                className="ctl-h-8 items-center rounded-lg border border-line px-2.5 py-1 text-tiny font-extrabold text-brand-ink hover:bg-brand-soft/50"
              >
                Analityka
              </button>
            )}
          </div>

          {/* Podsumowanie historii pojazdu */}
          <div
            className="rounded-xl border border-line bg-surface p-3 text-2sm text-mute"
            data-testid="history-selection-summary"
          >
            <div className="flex flex-wrap items-center justify-between gap-1 text-ink">
              <span className="text-body font-extrabold">
                {allVehicleTrips.length}{" "}
                {allVehicleTrips.length === 1
                  ? "kurs"
                  : allVehicleTrips.length < 5
                    ? "kursy"
                    : "kursów"}{" "}
                w historii (do 30 dni)
              </span>
              <span className="text-tiny font-bold text-mute">
                {vehicleTripsByDate.length}{" "}
                {vehicleTripsByDate.length === 1 ? "dzień aktywności" : "dni aktywności"}
              </span>
            </div>
            {vehicleLines.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-tiny">
                <span className="font-semibold text-ink-soft">Obsłużone linie:</span>
                {vehicleLines.map((line) => (
                  <span
                    key={line}
                    className="metric rounded-md bg-brand px-1.5 py-0.5 text-2xs font-extrabold text-on-brand"
                  >
                    {line}
                  </span>
                ))}
              </div>
            )}
            <p className="mt-2 text-tiny">Godziny to odczyty GPS, nie potwierdzenie odjazdów.</p>
          </div>

          {/* Filtr linii dla wybranego pojazdu */}
          {vehicleLines.length > 1 && (
            <div className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto">
              <button
                type="button"
                onClick={() => setSelectedBrigade("all")}
                aria-pressed={selectedBrigade === "all"}
                className={cn(
                  "ctl-h-7 items-center shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
                  selectedBrigade === "all"
                    ? "bg-brand text-on-brand"
                    : "border border-line bg-surface text-ink-soft hover:bg-raised",
                )}
              >
                Wszystkie linie ({allVehicleTrips.length})
              </button>
              {vehicleLines.map((line) => {
                const count = allVehicleTrips.filter((t) => t.line === line).length;
                return (
                  <button
                    key={line}
                    type="button"
                    onClick={() => setSelectedBrigade(line)}
                    aria-pressed={selectedBrigade === line}
                    className={cn(
                      "metric ctl-h-7 items-center shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
                      selectedBrigade === line
                        ? "bg-brand text-on-brand"
                        : "border border-line bg-surface text-ink-soft hover:bg-raised",
                    )}
                  >
                    Linia {line} ({count})
                  </button>
                );
              })}
            </div>
          )}

          {/* Wszystkie kursy pojazdu pogrupowane dniami */}
          {vehicleTripsByDate.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-5 text-center text-2sm text-mute">
              Brak zapisanych kursów dla pojazdu #{selectedKey}.
            </div>
          ) : (
            <div className="flex shrink-0 flex-col gap-4" data-testid="history-vehicle-date-groups">
              {vehicleTripsByDate.map(({ dateId, trips }) => (
                <section key={dateId} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between border-b border-line/45 pb-1 text-2sm font-extrabold text-ink">
                    <span className="flex items-center gap-1.5">
                      <Calendar className="h-4 w-4 text-brand-ink" />
                      {formatDateGroupTitle(dateId, todayId)}
                    </span>
                    <span className="metric text-tiny font-bold text-mute">
                      {trips.length}{" "}
                      {trips.length === 1 ? "kurs" : trips.length < 5 ? "kursy" : "kursów"}
                    </span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {trips.map((trip) => (
                      <button
                        type="button"
                        key={trip.id}
                        onClick={() => setSelectedTrip(trip)}
                        className="w-full rounded-xl border border-line bg-surface p-3 text-left hover:bg-soft"
                        data-testid="history-trip-card"
                      >
                        <div className="flex items-center gap-2">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand">
                            <BusFront className="h-4 w-4" />
                          </span>
                          <span className="metric shrink-0 rounded-md bg-brand px-2 py-1 text-tiny font-extrabold text-on-brand">
                            {trip.line}
                            {trip.brigade && trip.brigade !== "—" ? ` · ${trip.brigade}` : ""}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-2sm font-extrabold text-ink">
                            {hasHistoryTripText(trip.destination) ? trip.destination : "—"}
                          </span>
                          <span className="metric shrink-0 rounded-full bg-raised px-2 py-1 text-tiny font-bold text-ink-soft">
                            #{trip.vehicleId}
                          </span>
                        </div>
                        {(hasHistoryTripText(trip.firstStop) ||
                          hasHistoryTripText(trip.lastStop)) && (
                          <div
                            className="relative ml-2 mt-2 text-sm2 text-ink-soft"
                            data-testid="history-trip-route"
                          >
                            {[
                              { name: trip.firstStop, time: trip.firstSeenMs, key: "first" },
                              { name: trip.lastStop, time: trip.lastSeenMs, key: "last" },
                            ]
                              .filter((stop) => hasHistoryTripText(stop.name))
                              .map((stop) => (
                                <div
                                  key={stop.key}
                                  className="relative flex ctl-h-6 items-center gap-2"
                                >
                                  {hasHistoryTripText(trip.firstStop) &&
                                    hasHistoryTripText(trip.lastStop) && (
                                      <span
                                        aria-hidden="true"
                                        data-testid="history-trip-connector"
                                        className={cn(
                                          "absolute left-[5px] w-0.5 bg-brand",
                                          stop.key === "first"
                                            ? "top-1/2 bottom-0"
                                            : "top-0 bottom-1/2",
                                        )}
                                      />
                                    )}
                                  <span
                                    aria-hidden="true"
                                    className="relative z-10 h-3 w-3 shrink-0 rounded-full border-2 border-brand bg-surface"
                                  />
                                  <span className="metric shrink-0 font-bold">
                                    {formatClock(stop.time)}
                                  </span>
                                  <span className="min-w-0">{stop.name}</span>
                                </div>
                              ))}
                          </div>
                        )}
                        <p className="mt-2 text-tiny text-mute">
                          Ostatni odczyt:{" "}
                          {trip.lastDelayMin == null ? (
                            <span className="font-bold text-mute">brak danych o opóźnieniu</span>
                          ) : (
                            <span className={cn("font-bold", delayTone(trip.lastDelayMin))}>
                              {trip.lastDelayMin > 0 ? "+" : ""}
                              {trip.lastDelayMin} min
                            </span>
                          )}
                        </p>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
