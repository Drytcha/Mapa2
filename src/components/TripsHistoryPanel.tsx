import HistoricalTripDetail from "./HistoricalTripDetail";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, BusFront, Calendar, History } from "lucide-react";
import {
  MAX_HISTORY_DAYS,
  formatLocalDateId,
  loadAllHistoryRecords,
  shiftDateIdDays,
  type HistoricalTripRecord,
} from "@/lib/analyticsHistoryStore";
import { isPlannerOnlyLine } from "@/lib/core/text";
import { cn } from "@/utils/cn";

export interface TripsHistoryPanelProps {
  /** Liczba aktywnych pojazdów — odświeża widok historii przy nowym zapisie GPS. */
  liveCount?: number;
  isPlanner?: boolean;
  onOpenAnalytics?: () => void;
}

type HistoryMode = "line" | "vehicle";

function formatClock(ms: number | null): string {
  if (!ms || !Number.isFinite(ms)) return "--:--";
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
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

export default function TripsHistoryPanel({
  liveCount = 0,
  isPlanner = false,
  onOpenAnalytics,
}: TripsHistoryPanelProps) {
  const todayId = useMemo(() => formatLocalDateId(Date.now()), []);
  const minDateId = useMemo(() => shiftDateIdDays(todayId, -(MAX_HISTORY_DAYS - 1)), [todayId]);

  const [records, setRecords] = useState<HistoricalTripRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<HistoryMode>("line");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(todayId);
  const [selectedBrigade, setSelectedBrigade] = useState<string>("all");
  const [selectedTrip, setSelectedTrip] = useState<HistoricalTripRecord | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadAllHistoryRecords()
      .then((all) => {
        if (!cancelled) setRecords(all);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [liveCount]);

  const visibleRecords = useMemo(
    () => (isPlanner ? records : records.filter((r) => !isPlannerOnlyLine(r.line))),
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

  const quickDays = useMemo(
    () => [0, -1, -2, -3].map((delta) => shiftDateIdDays(todayId, delta)),
    [todayId],
  );

  const tripsForSelection = useMemo(() => {
    if (!selectedKey) return [];
    return visibleRecords
      .filter((r) => {
        if (r.dateId !== selectedDate) return false;
        if (mode === "line" && r.line !== selectedKey) return false;
        if (mode === "vehicle" && r.vehicleId !== selectedKey) return false;
        return true;
      })
      .sort((a, b) => a.firstSeenMs - b.firstSeenMs);
  }, [visibleRecords, selectedKey, selectedDate, mode]);

  const brigades = useMemo(() => {
    const set = new Set<string>();
    for (const t of tripsForSelection) {
      if (t.brigade && t.brigade !== "—") set.add(t.brigade);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pl", { numeric: true }));
  }, [tripsForSelection]);

  const visibleTrips = useMemo(() => {
    if (selectedBrigade === "all") return tripsForSelection;
    return tripsForSelection.filter((t) => t.brigade === selectedBrigade);
  }, [tripsForSelection, selectedBrigade]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-canvas p-6 text-2sm text-mute">
        Ładowanie historii kursów…
      </div>
    );
  }

  return (
    <div
      data-testid="trips-history-panel"
      className="scroll-area flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-canvas p-3"
    >
      {selectedTrip ? (
        <>
          <button
            type="button"
            onClick={() => setSelectedTrip(null)}
            className="flex min-h-9 items-center gap-1 text-2sm font-bold text-brand-ink"
          >
            <ArrowLeft className="h-4 w-4" /> Wróć do listy kursów
          </button>
          <div className="rounded-xl border border-line bg-surface p-3 text-2sm">
            <strong>
              Linia {selectedTrip.line} · {selectedTrip.destination}
            </strong>
            <p className="mt-1 text-tiny text-mute">
              Pojazd #{selectedTrip.vehicleId} · brygada {selectedTrip.brigade || "—"} ·{" "}
              {selectedTrip.dateId}
            </p>
            <p className="mt-1 text-tiny text-mute">
              Obserwacje GPS: {formatClock(selectedTrip.firstSeenMs)}–
              {formatClock(selectedTrip.lastSeenMs)} · ostatnie opóźnienie{" "}
              {selectedTrip.lastDelayMin > 0 ? "+" : ""}
              {selectedTrip.lastDelayMin} min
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
              onClick={() => setMode("line")}
              aria-pressed={mode === "line"}
              className={cn(
                "min-h-8 flex-1 rounded-lg px-3 py-1 text-2sm font-extrabold leading-tight transition-colors",
                mode === "line"
                  ? "bg-brand text-on-brand shadow-xs"
                  : "text-mute hover:bg-soft hover:text-ink",
              )}
            >
              Wg linii
            </button>
            <button
              type="button"
              onClick={() => setMode("vehicle")}
              aria-pressed={mode === "vehicle"}
              className={cn(
                "min-h-8 flex-1 rounded-lg px-3 py-1 text-2sm font-extrabold leading-tight transition-colors",
                mode === "vehicle"
                  ? "bg-brand text-on-brand shadow-xs"
                  : "text-mute hover:bg-soft hover:text-ink",
              )}
            >
              Wg pojazdu
            </button>
          </div>

          {visibleRecords.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-5 text-center">
              <History className="mx-auto h-7 w-7 text-mute/60" />
              <p className="mt-2 text-2sm font-bold text-ink">Brak zapisanej historii kursów</p>
              <p className="mt-1 text-tiny text-mute">
                Dane o zrealizowanych kursach zapisują się automatycznie z GPS (do{" "}
                {MAX_HISTORY_DAYS} dni / 3 miesięcy wstecz).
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
                    className="metric min-h-9 rounded-lg bg-brand px-2 py-1.5 text-body font-extrabold leading-tight text-on-brand transition-opacity hover:opacity-90"
                  >
                    {line}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="shrink-0 rounded-xl border border-line bg-surface p-3">
              <div className="flex items-center justify-center gap-1.5 text-2sm font-extrabold text-ink">
                <BusFront className="h-4 w-4 text-brand-ink" />
                Pojazdy ({vehicles.length})
              </div>
              <div className="mt-3 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                {vehicles.map((veh) => (
                  <button
                    key={veh}
                    type="button"
                    onClick={() => {
                      setSelectedKey(veh);
                      setSelectedBrigade("all");
                    }}
                    className="metric min-h-9 rounded-lg border border-line bg-raised px-2 py-1.5 text-2sm font-extrabold leading-tight text-ink transition-colors hover:border-brand hover:bg-brand-soft/60 hover:text-brand-ink"
                  >
                    #{veh}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Nagłówek wybranej linii / pojazdu */}
          <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-line bg-surface p-2.5">
            <button
              type="button"
              onClick={() => {
                setSelectedKey(null);
                setSelectedBrigade("all");
              }}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-raised px-2.5 py-1 text-2sm font-bold text-ink hover:bg-soft"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Lista
            </button>
            <div className="min-w-0 flex-1 text-center">
              <span className="metric inline-flex min-h-6 items-center rounded-md bg-brand px-2 py-0.5 text-2sm font-extrabold text-on-brand">
                {mode === "line" ? `Linia ${selectedKey}` : `Pojazd #${selectedKey}`}
              </span>
            </div>
            {onOpenAnalytics && (
              <button
                type="button"
                onClick={onOpenAnalytics}
                className="min-h-8 rounded-lg border border-line px-2.5 py-1 text-tiny font-extrabold text-brand-ink hover:bg-brand-soft/50"
              >
                Analityka
              </button>
            )}
          </div>

          {/* Wybór dnia (do 90 dni wstecz) */}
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
                    "flex min-h-10 flex-1 flex-col items-center justify-center rounded-xl border px-2 py-1 text-center leading-tight transition-colors",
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
            <label className="flex min-h-10 items-center gap-1 rounded-xl border border-line bg-surface px-2 py-1 text-tiny font-bold text-ink">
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
                aria-label="Wybierz datę (do 90 dni wstecz)"
                className="bg-transparent text-tiny font-bold text-ink outline-none"
              />
            </label>
          </div>

          {/* Filtr brygad */}
          {brigades.length > 0 && (
            <div className="flex shrink-0 flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setSelectedBrigade("all")}
                aria-pressed={selectedBrigade === "all"}
                className={cn(
                  "min-h-7 rounded-full px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
                  selectedBrigade === "all"
                    ? "bg-brand text-on-brand"
                    : "border border-line bg-surface text-ink-soft hover:bg-raised",
                )}
              >
                Wszystkie brygady
              </button>
              {brigades.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setSelectedBrigade(b)}
                  aria-pressed={selectedBrigade === b}
                  className={cn(
                    "metric min-h-7 rounded-full px-2.5 py-1 text-tiny font-extrabold leading-tight transition-colors",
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

          {/* Lista kursów */}
          {visibleTrips.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-5 text-center text-2sm text-mute">
              Brak zarejestrowanych kursów dla wybranego dnia ({selectedDate}).
            </div>
          ) : (
            <div className="flex shrink-0 flex-col gap-2">
              {visibleTrips.map((trip) => {
                const delayTone =
                  trip.lastDelayMin <= -2
                    ? "text-rose-500"
                    : trip.lastDelayMin <= 3
                      ? "text-brand-ink"
                      : "text-warning";
                return (
                  <div
                    key={trip.id}
                    className="rounded-xl border border-line bg-surface p-2.5 shadow-2xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="metric inline-flex min-h-6 shrink-0 items-center rounded-md bg-brand px-1.5 py-0.5 text-tiny font-extrabold text-on-brand">
                          {trip.line}
                          {trip.brigade !== "—" ? `/${trip.brigade}` : ""}
                        </span>
                        <span className="truncate text-2sm font-extrabold text-ink">
                          {trip.destination}
                        </span>
                      </div>
                      <span className="metric shrink-0 rounded-full border border-line bg-raised px-2 py-0.5 text-tiny font-extrabold text-ink-soft">
                        #{trip.vehicleId}
                      </span>
                    </div>

                    <div className="mt-2 text-tiny text-mute">
                      Obserwacje GPS: {formatClock(trip.firstSeenMs)}–{formatClock(trip.lastSeenMs)}{" "}
                      · ostatnie opóźnienie{" "}
                      <span className={cn("font-bold", delayTone)}>
                        {trip.lastDelayMin > 0 ? "+" : ""}
                        {trip.lastDelayMin} min
                      </span>
                    </div>
                    <div className="mt-1 text-tiny text-mute">
                      Zapisane nazwy: {trip.firstStop} → {trip.lastStop}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedTrip(trip)}
                      className="mt-2 min-h-8 rounded-lg border border-line bg-raised px-2.5 text-tiny font-bold text-brand-ink hover:bg-brand-soft"
                    >
                      Szczegóły i przystanki
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
