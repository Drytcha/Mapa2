import { useEffect, useMemo, useState } from "react";
import { loadStopObservations, type StopObservation } from "@/lib/analyticsHistoryStore";
import { matchesHistoryRange, type HistoryRange } from "@/lib/historyRange";
import { isPlannerOnlyLine } from "@/lib/core/text";
import StopDelayList from "./StopDelayList";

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
  const filtered = useMemo(
    () =>
      records.filter(
        (r) =>
          (isPlanner || !isPlannerOnlyLine(r.line)) &&
          matchesHistoryRange(r, { fromDate, toDate, fromHour, toHour }),
      ),
    [records, fromDate, toDate, fromHour, toHour, isPlanner],
  );
  const directions = useMemo(
    () => [...new Set(filtered.map((r) => JSON.stringify([r.line, r.destination])))].sort(),
    [filtered],
  );
  const selected = directions.includes(direction) ? direction : directions[0];
  const rows = useMemo(() => {
    const groups = new Map<
      string,
      { name: string; sequence: number; hours: Map<number, { count: number; sum: number }> }
    >();
    for (const r of filtered) {
      if (JSON.stringify([r.line, r.destination]) !== selected || !Number.isFinite(r.delayMin))
        continue;
      const key = JSON.stringify([r.sequence, r.stopName]);
      const group = groups.get(key) ?? { name: r.stopName, sequence: r.sequence, hours: new Map() };
      const item = group.hours.get(r.hour) ?? { count: 0, sum: 0 };
      item.count++;
      item.sum += r.delayMin;
      group.hours.set(r.hour, item);
      groups.set(key, group);
    }
    return [...groups.values()].sort(
      (a, b) => a.sequence - b.sequence || a.name.localeCompare(b.name, "pl"),
    );
  }, [filtered, selected]);
  return (
    <section
      className="shrink-0 rounded-xl border border-line bg-surface p-3"
      data-testid="history-stop-observations"
    >
      <h3 className="text-2sm font-extrabold text-ink">Obserwacje przed przystankami</h3>
      <p className="mt-1 text-tiny text-mute">
        Opóźnienie GPS, gdy źródło wskazało ten przystanek jako następny. To nie jest potwierdzony
        przyjazd; nazwy nie zawierają numerów przystanków. Dane zbierane są od włączenia tej
        funkcji.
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
      ) : !rows.length ? (
        <p className="mt-2 text-tiny text-mute">
          Brak zapisanych obserwacji dla wybranych filtrów. Nowe dane pojawią się po ich zebraniu.
        </p>
      ) : (
        <>
          <label className="mt-2 flex flex-col gap-1 text-tiny font-bold text-mute">
            Linia i kierunek
            <select
              aria-label="Kierunek obserwacji przystanków"
              value={selected}
              onChange={(e) => {
                setDirection(e.target.value);
                setActive("");
              }}
              className="rounded-lg border border-line bg-raised p-2 text-ink"
            >
              {directions.map((key) => {
                const [route, dest] = JSON.parse(key) as string[];
                return (
                  <option key={key} value={key}>
                    Linia {route} · {dest || "Nieznany kierunek"}
                  </option>
                );
              })}
            </select>
          </label>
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
                  <tr key={`${row.sequence}|${row.name}`}>
                    <th
                      scope="row"
                      className="sticky left-0 max-w-40 bg-surface text-left font-semibold"
                    >
                      {row.name}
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
                      const label = `${row.name}, ${String(h).padStart(2, "0")}:00: ${cell ? `średnio ${avg.toFixed(1)} min, ${cell.count} obserwacji` : "brak danych"}`;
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
