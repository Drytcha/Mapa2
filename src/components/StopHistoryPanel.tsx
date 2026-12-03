import { useEffect, useMemo, useState } from "react";
import { loadStopObservations, type StopObservation } from "@/lib/analyticsHistoryStore";
import { matchesHistoryRange, type HistoryRange } from "@/lib/historyRange";
import { isPlannerOnlyLine } from "@/lib/core/text";
import StopDelayList from "./StopDelayList";
import {
  buildStopRouteRows,
  buildStopRouteVariants,
  type StopRouteBase,
} from "@/lib/historyStopRoutes";

export default function StopHistoryPanel({
  line,
  vehicle,
  range,
  enabled,
  isPlanner,
}: {
  line: string;
  vehicle: string;
  range: HistoryRange;
  enabled: boolean;
  isPlanner: boolean;
}) {
  const [records, setRecords] = useState<StopObservation[]>([]);
  const [status, setStatus] = useState<"loading" | "ok" | "error">("loading");
  const [direction, setDirection] = useState("");
  const [gtfs, setGtfs] = useState<StopRouteBase | null>(null);
  const [gtfsStatus, setGtfsStatus] = useState<"loading" | "ok" | "error">("loading");
  const [chosenLine, setChosenLine] = useState("");
  const [active, setActive] = useState("");
  const { fromDate, toDate, fromHour, toHour } = range;
  useEffect(() => {
    setDirection("");
    setActive("");
    setRecords([]);
    if (!enabled || (line === "all" && !vehicle)) return;
    let cancelled = false;
    setStatus("loading");
    const refresh = () =>
      void loadStopObservations({
        fromDate,
        toDate,
        line: line === "all" ? "" : line,
        vehicle,
      }).then((data) => {
        if (cancelled) return;
        if (data === null) setStatus("error");
        else {
          setRecords(data);
          setStatus("ok");
        }
      });
    refresh();
    const interval = window.setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [enabled, line, vehicle, fromDate, toDate]);
  useEffect(() => {
    if (!enabled || (line === "all" && !vehicle)) return;
    let cancelled = false;
    setGtfsStatus("loading");
    void import("@/lib/engine/gtfsStore")
      .then(({ ensureGtfsSeeded }) => ensureGtfsSeeded())
      .then((store) => {
        if (!cancelled) {
          setGtfs(store.base);
          setGtfsStatus("ok");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGtfs(null);
          setGtfsStatus("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, line, vehicle]);
  const filtered = useMemo(
    () =>
      records.filter(
        (r) =>
          (isPlanner || !isPlannerOnlyLine(r.line)) &&
          matchesHistoryRange(r, { fromDate, toDate, fromHour, toHour }),
      ),
    [records, fromDate, toDate, fromHour, toHour, isPlanner],
  );
  const lines = useMemo(
    () =>
      line === "all"
        ? [...new Set(filtered.map((r) => r.line))].sort((a, b) =>
            a.localeCompare(b, "pl", { numeric: true }),
          )
        : [line],
    [line, filtered],
  );
  const selectedLine = lines.includes(chosenLine) ? chosenLine : (lines[0] ?? "");
  const variants = useMemo(
    () => (gtfs && selectedLine ? buildStopRouteVariants(gtfs, selectedLine) : []),
    [gtfs, selectedLine],
  );
  const variant = variants.find((item) => item.key === direction) ?? variants[0];
  const { rows, unassigned } = useMemo(
    () => (variant ? buildStopRouteRows(variant, variants, filtered) : { rows: [], unassigned: 0 }),
    [variant, variants, filtered],
  );
  return (
    <section
      className="shrink-0 rounded-xl border border-line bg-surface p-3"
      data-testid="history-stop-observations"
    >
      <h3 className="text-2sm font-extrabold text-ink">Obserwacje przed przystankami</h3>
      <p className="mt-1 text-tiny text-mute">
        Opóźnienie GPS, gdy źródło wskazało ten przystanek jako następny. To nie jest potwierdzony
        przyjazd. Przystanki i ich numery pochodzą z aktualnego GTFS, obserwacje zbierane są od
        włączenia tej funkcji.
      </p>
      {!enabled ? (
        <p className="mt-2 text-tiny text-mute">Wybierz poprawny zakres dat.</p>
      ) : line === "all" && !vehicle ? (
        <p className="mt-2 text-tiny text-mute">
          Wybierz linię lub autobus, aby zobaczyć obserwacje.
        </p>
      ) : status === "loading" ? (
        <p className="mt-2 text-tiny text-mute">Pobieranie obserwacji przystanków…</p>
      ) : status === "error" ? (
        <p role="alert" className="mt-2 text-tiny text-danger">
          Nie udało się pobrać obserwacji przystanków. Spróbuj ponownie później.
        </p>
      ) : gtfsStatus === "loading" ? (
        <p className="mt-2 text-tiny text-mute">Pobieranie listy przystanków GTFS…</p>
      ) : gtfsStatus === "error" ? (
        <p role="alert" className="mt-2 text-tiny text-danger">
          Nie udało się pobrać listy przystanków GTFS.
        </p>
      ) : !selectedLine ? (
        <p className="mt-2 text-tiny text-mute">
          Brak obserwacji linii dla tego autobusu w wybranym okresie.
        </p>
      ) : !rows.length ? (
        <p className="mt-2 text-tiny text-mute">Brak wariantów linii w dostępnym GTFS.</p>
      ) : (
        <>
          {line === "all" && (
            <label className="mt-2 flex flex-col gap-1 text-tiny font-bold text-mute">
              Linia
              <select
                aria-label="Linia obserwacji przystanków"
                value={selectedLine}
                onChange={(e) => {
                  setChosenLine(e.target.value);
                  setDirection("");
                  setActive("");
                }}
                className="rounded-lg border border-line bg-raised p-2 text-ink"
              >
                {lines.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="mt-2 flex flex-col gap-1 text-tiny font-bold text-mute">
            Wariant trasy z GTFS
            <select
              aria-label="Kierunek obserwacji przystanków"
              value={variant?.key}
              onChange={(e) => {
                setDirection(e.target.value);
                setActive("");
              }}
              className="rounded-lg border border-line bg-raised p-2 text-ink"
            >
              {variants.map((item, index) => (
                <option key={item.key} value={item.key}>
                  {item.first} → {item.headsign || "Nieznany kierunek"} · wariant {index + 1} (
                  {item.stops.length} przystanków)
                </option>
              ))}
            </select>
          </label>
          <p className="mt-1 text-tiny text-mute">
            Lista pochodzi z aktualnego rozkładu, który może różnić się od historycznego. Przystanki
            bez jednoznacznego dopasowania pozostają puste.
            {unassigned > 0 ? ` Nie przypisano ${unassigned} obserwacji.` : ""}
          </p>
          <div className="mt-2 max-h-96 overflow-auto">
            <table className="w-full min-w-[720px] border-separate border-spacing-1 text-center text-tiny">
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 bg-surface text-left">
                    Następny przystanek
                  </th>
                  {Array.from({ length: 24 }, (_, h) => (
                    <th scope="col" key={h}>
                      {String(h).padStart(2, "0")}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.sequence}|${row.id}`}>
                    <th
                      scope="row"
                      className="sticky left-0 max-w-40 bg-surface text-left font-semibold"
                    >
                      {row.name} ({row.id})
                    </th>
                    {Array.from({ length: 24 }, (_, h) => {
                      const cell = row.hours.get(h);
                      const avg = cell ? cell.sum / cell.count : 0;
                      const color =
                        avg < -1
                          ? "bg-green-800"
                          : avg <= 0
                            ? "bg-emerald-500"
                            : avg <= 3
                              ? "bg-amber-400"
                              : avg <= 9
                                ? "bg-orange-500"
                                : "bg-red-600";
                      const label = `${row.name} (${row.id}), ${String(h).padStart(2, "0")}:00: ${cell ? `średnio ${avg.toFixed(1)} min, ${cell.count} obserwacji` : "brak danych"}`;
                      return (
                        <td key={h} className="p-0">
                          {cell ? (
                            <button
                              type="button"
                              className={`block h-5 w-full rounded-sm ${color} focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand`}
                              aria-label={label}
                              title={label}
                              onClick={() => setActive(label)}
                            />
                          ) : (
                            <div className="h-5 rounded-sm bg-raised" title={label} />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p role="status" className="mt-2 text-tiny text-ink">
            {active || "Dotknij pola, aby zobaczyć liczbę obserwacji i średnie opóźnienie."}
          </p>
          <p className="mt-1 text-tiny text-mute">
            Zieleń: przed czasem / punktualnie · żółty: 1–3 min · pomarańczowy: 4–9 min · czerwony:
            10+ min. Puste pole: brak danych.
          </p>
          <StopDelayList rows={rows} />
        </>
      )}
    </section>
  );
}
