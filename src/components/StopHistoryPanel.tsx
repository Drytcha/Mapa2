import { useEffect, useMemo, useState } from "react";
import { loadStopObservations, type StopObservation } from "@/lib/analyticsHistoryStore";
import { matchesHistoryRange, type HistoryRange } from "@/lib/historyRange";
import { isPlannerOnlyLine } from "@/lib/core/text";
import StopDelayList from "./StopDelayList";
import { matchStopSchedules } from "@/lib/stopScheduleMatch";
import {
  buildAllStopRouteRows,
  buildStopRouteChoices,
  buildStopRouteVariants,
  filterStopRouteVariants,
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
  const [gtfs, setGtfs] = useState<
    import("@/lib/engine/gtfsArchiveParser").ParsedArchiveBase | null
  >(null);
  const [gtfsStatus, setGtfsStatus] = useState<"loading" | "ok" | "error">("loading");
  const [chosenLine, setChosenLine] = useState("");
  const [chosenRoute, setChosenRoute] = useState("all");
  const [active, setActive] = useState("");
  const { fromDate, toDate, fromHour, toHour } = range;
  useEffect(() => {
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
  // Trasa = wariant/kierunek linii. Bez wyboru liczymy wszystkie, ale użytkownik
  // może zawęzić listę przystanków do jednego kierunku (np. „7 → Podzamcze”).
  const routes = useMemo(
    () => (selectedLine ? buildStopRouteChoices(variants, selectedLine) : []),
    [variants, selectedLine],
  );
  const selectedRoute = routes.some((route) => route.key === chosenRoute) ? chosenRoute : "all";
  const routeVariants = useMemo(
    () => filterStopRouteVariants(variants, routes, selectedRoute),
    [variants, routes, selectedRoute],
  );
  const selectedRouteInfo = routes.find((route) => route.key === selectedRoute) ?? null;
  const selectedSamples = useMemo(
    () => filtered.filter((sample) => sample.line === selectedLine),
    [filtered, selectedLine],
  );
  const matches = useMemo(
    () => (gtfs ? matchStopSchedules(gtfs, selectedSamples) : []),
    [gtfs, selectedSamples],
  );
  const { rows, unassigned } = useMemo(
    () =>
      buildAllStopRouteRows(
        routeVariants,
        selectedSamples,
        matches.map((match) => match?.stopId ?? null),
      ),
    [routeVariants, selectedSamples, matches],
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
                  setChosenRoute("all");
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
          {routes.length > 0 && (
            <div className="mt-2" data-testid="history-route-picker">
              <span className="text-tiny font-bold text-mute">Wybierz trasę:</span>
              <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Wybór trasy">
                <button
                  type="button"
                  aria-pressed={selectedRoute === "all"}
                  onClick={() => {
                    setChosenRoute("all");
                    setActive("");
                  }}
                  className={`ctl-h-8 items-center rounded-full border px-2.5 text-tiny font-bold ${
                    selectedRoute === "all"
                      ? "border-brand bg-brand text-white"
                      : "border-line bg-raised text-ink hover:bg-soft"
                  }`}
                >
                  Wszystkie trasy
                </button>
                {routes.map((route) => (
                  <button
                    key={route.key}
                    type="button"
                    aria-pressed={selectedRoute === route.key}
                    title={`${route.origin} → ${route.terminus} · ${route.trips} kursów w rozkładzie`}
                    onClick={() => {
                      setChosenRoute(route.key);
                      setActive("");
                    }}
                    className={`ctl-h-8 items-center rounded-full border px-2.5 text-tiny font-bold ${
                      selectedRoute === route.key
                        ? "border-brand bg-brand text-white"
                        : "border-line bg-raised text-ink hover:bg-soft"
                    }`}
                  >
                    {route.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="mt-1 text-tiny text-mute">
            {selectedRouteInfo
              ? `Trasa ${selectedRouteInfo.origin} → ${selectedRouteInfo.terminus}, ${selectedRouteInfo.trips} kursów w rozkładzie. Lista zawiera przystanki tylko tej trasy.`
              : "Wszystkie przystanki linii z aktualnego GTFS, ze wszystkich kierunków i wariantów. Kolejność jest orientacyjna, a rozkład może różnić się od historycznego."}{" "}
            Przystanki bez jednoznacznego dopasowania pozostają puste.
            {unassigned > 0
              ? ` Nie przypisano ${unassigned} obserwacji${
                  selectedRouteInfo ? " tej linii (mogą należeć do drugiego kierunku)" : ""
                }.`
              : ""}
          </p>
          <div className="mt-2 overflow-x-auto" data-testid="stop-observations-table-scroll">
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
          <StopDelayList
            rows={rows}
            subtitle={
              selectedRouteInfo
                ? `Trasa ${selectedRouteInfo.origin} → ${selectedRouteInfo.terminus}.`
                : undefined
            }
          />
          <details className="mt-4 border-t border-line pt-3" data-testid="stop-trip-observations">
            <summary className="cursor-pointer text-2sm font-extrabold text-ink">
              Poszczególne obserwacje kursów ({selectedSamples.length})
            </summary>
            <p className="mt-1 text-tiny text-mute">
              Identyfikator z GTFS-RT jest podawany przez źródło, nie potwierdza odjazdu.
              Dopasowanie rozkładowe bywa niejednoznaczne; gdy pasuje kilka kursów, nie wybieramy
              jednego. Czas to moment obserwacji GPS, nie odjazdu. Pokazano 200 najnowszych.
            </p>
            <div className="mt-2 max-h-96 overflow-auto divide-y divide-line">
              {selectedSamples.slice(0, 200).map((sample, index) => {
                const match = matches[index];
                const exact =
                  typeof sample.delayMs === "number"
                    ? `${Math.round(sample.delayMs / 1000)} s`
                    : `${sample.delayMin} min`;
                return (
                  <div
                    key={`${sample.vehicleId}|${sample.scheduledMs}|${sample.stopName}|${sample.sequence}`}
                    className="py-2 text-tiny text-ink"
                  >
                    <strong>
                      Linia {sample.line} · #{sample.vehicleId} · {sample.stopName}
                      {match ? ` (${match.stopId})` : " (numer nieustalony)"}
                    </strong>
                    <p>
                      {new Date(sample.observedMs).toLocaleString("pl-PL", {
                        timeZone: "Europe/Warsaw",
                      })}{" "}
                      · opóźnienie GPS {exact}
                    </p>
                    <p className="text-mute">
                      {sample.tripId
                        ? `GTFS-RT: ${sample.tripId}`
                        : match?.tripIds.length === 1
                          ? `Kandydat z rozkładu: ${match.tripIds[0]}`
                          : match
                            ? `${match.tripIds.length} pasujących kursów`
                            : "Kurs nieustalony"}
                      {sample.brigade ? ` · brygada ${sample.brigade}` : ""}
                    </p>
                  </div>
                );
              })}
            </div>
          </details>
        </>
      )}
    </section>
  );
}
