import { useEffect, useMemo, useState } from "react";
import { ensureGtfsSeeded, getGtfsStore, tripDistanceMeters } from "../../lib/engine/gtfsStore";
import { getDutyCatalog } from "../../lib/engine/dutyRoster";
import {
  buildDutyExecutionSplits,
  fetchExecutedTrips,
  type ExecutedDayTrips,
} from "../../lib/engine/tripHistory";
import { serviceDateId, formatClock } from "../../lib/core/time";
import type { BrigadeItem, GtfsMemoryStore } from "../../lib/types";
import { EmptyState } from "../UI";

const DATE_FMT = new Intl.DateTimeFormat("pl-PL", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

const hourOf = (ms: number) => new Date(ms).getHours();

export function MileagePanel() {
  const [store, setStore] = useState<GtfsMemoryStore | null>(null);
  const [items, setItems] = useState<BrigadeItem[]>([]);
  const [executed, setExecuted] = useState<ExecutedDayTrips | null>(null);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [fromHour, setFromHour] = useState(0);
  const [toHour, setToHour] = useState(24);
  // Rozwinięcie pojedynczej kursówki + jej własny wymiar czasu „od – do".
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dutyFrom, setDutyFrom] = useState(0);
  const [dutyTo, setDutyTo] = useState(24);

  useEffect(() => {
    void (async () => {
      const seeded = await ensureGtfsSeeded();
      const s = seeded ?? getGtfsStore();
      if (!s) return;
      setStore(s);
      // Historia wykonanych kursów (Worker /api/history/trips). Katalog brygad
      // ładujemy dla ostatniego dnia z danymi — dzięki temu porównanie
      // „wykonane vs brakujące" dotyczy tego samego dnia co rozkład.
      let day: ExecutedDayTrips | null = null;
      try {
        day = await fetchExecutedTrips();
      } catch {
        day = null;
      }
      setExecuted(day);
      setHistoryLoaded(true);
      setItems(getDutyCatalog(s, day?.dateId ?? serviceDateId(Date.now())));
    })();
  }, []);

  const splits = useMemo(() => {
    if (!store || !executed) return null;
    return buildDutyExecutionSplits(
      store,
      executed.dateId,
      items.map((i) => i.duty),
      executed.records,
    );
  }, [store, executed, items]);

  const inRange = items.filter((i) => {
    const h = hourOf(i.firstMs);
    return h >= fromHour && h < toHour;
  });
  const totalKm = inRange.reduce((a, i) => a + i.km, 0);

  const toggle = (duty: string) => {
    if (expanded === duty) {
      setExpanded(null);
      return;
    }
    setExpanded(duty);
    setDutyFrom(0);
    setDutyTo(24);
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Kalkulator km kursówki</p>
      <div className="flex gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-tiny uppercase text-slate-400">Od godziny</span>
          <input
            type="number"
            min={0}
            max={24}
            value={fromHour}
            onChange={(e) => setFromHour(Number(e.target.value))}
            className="ctl-h-9 w-20 rounded-[10px] border border-white/15 bg-white/5 px-2"
            aria-label="Od godziny"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-tiny uppercase text-slate-400">Do godziny</span>
          <input
            type="number"
            min={0}
            max={24}
            value={toHour}
            onChange={(e) => setToHour(Number(e.target.value))}
            className="ctl-h-9 w-20 rounded-[10px] border border-white/15 bg-white/5 px-2"
            aria-label="Do godziny"
          />
        </label>
      </div>
      <p className="text-body">
        Razem: <strong>{totalKm.toFixed(1)} km</strong> w {inRange.length} brygadach
        {executed && (
          <span className="ml-1 text-mini text-slate-400">
            (kursy wykonane za: {DATE_FMT.format(new Date(`${executed.dateId}T12:00:00`))})
          </span>
        )}
      </p>
      {historyLoaded && !executed && (
        <p className="text-mini text-amber-300" role="alert">
          Brak danych o wykonanych kursach — rozwinięcie pokaże tylko rozkład.
        </p>
      )}
      {inRange.length === 0 ? (
        <EmptyState title="Brak brygad w przedziale" hint="Zmień zakres godzin." />
      ) : (
        <ul className="flex flex-col gap-1">
          {inRange.slice(0, 50).map((i) => {
            const split = splits?.get(i.duty) ?? null;
            const dutyTrips = split
              ? [...split.executed.map((e) => e.trip), ...split.missing.map((m) => m.trip)].filter(
                  (t) => {
                    const h = hourOf(t.startMs);
                    return h >= dutyFrom && h < dutyTo;
                  },
                )
              : [];
            const execInRange = (split?.executed ?? []).filter((e) => {
              const h = hourOf(e.trip.startMs);
              return h >= dutyFrom && h < dutyTo;
            });
            const missInRange = (split?.missing ?? []).filter((m) => {
              const h = hourOf(m.trip.startMs);
              return h >= dutyFrom && h < dutyTo;
            });
            const execKm = store
              ? execInRange.reduce((a, e) => a + tripDistanceMeters(store, e.trip.tripId) / 1000, 0)
              : 0;
            const missKm = store
              ? missInRange.reduce((a, m) => a + tripDistanceMeters(store, m.trip.tripId) / 1000, 0)
              : 0;
            return (
              <li key={i.duty}>
                <button
                  type="button"
                  onClick={() => toggle(i.duty)}
                  aria-expanded={expanded === i.duty}
                  className="flex w-full items-center justify-between rounded-[8px] border border-white/10 bg-white/5 px-2 py-2 text-left text-mini hover:bg-white/10"
                >
                  <span>
                    {i.duty} · linia {i.line}
                  </span>
                  <span>
                    {formatClock(i.firstMs)}–{formatClock(i.lastMs)} · {i.km} km
                  </span>
                </button>
                {expanded === i.duty && (
                  <div
                    className="mt-1 rounded-[10px] border border-emerald-500/30 bg-emerald-500/5 p-3"
                    data-testid="mileage-duty-detail"
                  >
                    {!historyLoaded ? (
                      <p className="text-mini text-slate-400">Ładowanie historii kursów…</p>
                    ) : !executed ? (
                      <p className="text-mini text-slate-400">
                        Brak danych o wykonanych kursach (API historii).
                      </p>
                    ) : !split ? (
                      <p className="text-mini text-slate-400">
                        Brak rozkładu brygady dla {executed.dateId}.
                      </p>
                    ) : (
                      <>
                        <div className="flex gap-2">
                          <label className="flex flex-col gap-1">
                            <span className="text-tiny uppercase text-slate-400">Od</span>
                            <input
                              type="number"
                              min={0}
                              max={24}
                              value={dutyFrom}
                              onChange={(e) => setDutyFrom(Number(e.target.value))}
                              className="ctl-h-9 w-16 rounded-[10px] border border-white/15 bg-white/5 px-2"
                              aria-label="Kursy od godziny"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-tiny uppercase text-slate-400">Do</span>
                            <input
                              type="number"
                              min={0}
                              max={24}
                              value={dutyTo}
                              onChange={(e) => setDutyTo(Number(e.target.value))}
                              className="ctl-h-9 w-16 rounded-[10px] border border-white/15 bg-white/5 px-2"
                              aria-label="Kursy do godziny"
                            />
                          </label>
                        </div>
                        <p
                          className="mt-2 text-mini font-semibold text-emerald-400"
                          data-testid="mileage-exec-summary"
                        >
                          Wykonane: {execInRange.length} z {dutyTrips.length} kursów ·{" "}
                          {execKm.toFixed(1)} km
                        </p>
                        {execInRange.length > 0 && (
                          <ul className="mt-1 flex flex-col gap-0.5">
                            {execInRange.map((e) => (
                              <li
                                key={e.trip.tripId}
                                className="flex justify-between gap-2 text-2xs text-slate-300"
                              >
                                <span className="min-w-0 truncate">
                                  {formatClock(e.trip.startMs)} {e.record.firstStop || "—"} →{" "}
                                  {e.record.lastStop || "—"}
                                </span>
                                <span className="shrink-0 text-slate-500">
                                  {formatClock(e.trip.endMs)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <p className="mt-2 text-mini font-semibold text-amber-300">
                          Niewykonane: {missInRange.length} kursów · {missKm.toFixed(1)} km
                        </p>
                        {missInRange.length > 0 && (
                          <ul className="mt-1 flex flex-col gap-0.5">
                            {missInRange.map((m) => (
                              <li
                                key={m.trip.tripId}
                                className="flex justify-between gap-2 text-2xs text-slate-400"
                              >
                                <span className="min-w-0 truncate">
                                  {formatClock(m.trip.startMs)} {m.firstStop || "—"} →{" "}
                                  {m.lastStop || "—"}
                                </span>
                                <span className="shrink-0 text-slate-500">
                                  {formatClock(m.trip.endMs)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
