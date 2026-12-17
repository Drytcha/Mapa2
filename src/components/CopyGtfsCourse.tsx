import { useState } from "react";
import {
  ensureGtfsSeeded,
  ensureShapesReady,
  resolveTripShape,
  getTripOrderedStops,
  normalizeStopName,
} from "@/lib/engine/gtfsStore";
import type { LineStop } from "@/lib/privateLine";
const clock = (n: number) =>
  [Math.floor(n / 60) % 24, Math.floor(n % 60)].map((v) => String(v).padStart(2, "0")).join(":");
type Course = {
  path?: [number, number][];
  id: string;
  line: string;
  stops: (LineStop & { lat: number; lon: number })[];
};
export default function CopyGtfsCourse({ onCopy }: { onCopy: (course: Course) => void }) {
  const [line, setLine] = useState("5"),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [rows, setRows] = useState<{ id: string; label: string }[]>([]);
  async function load(id?: string) {
    setBusy(true);
    setError("");
    try {
      const store = await ensureGtfsSeeded();
      const { base } = store;
      if (!id) {
        const results = [...base.rawTripsById.values()]
          .filter((t) => t.routeShort.trim().toUpperCase() === line.trim().toUpperCase())
          .sort((a, b) => a.startMinutes - b.startMinutes)
          .map((t) => ({
            id: t.rawTripId,
            label: `${clock(t.startMinutes)} ${t.firstStopName} → ${t.lastStopName} · ${t.stopCount} prz. · ${t.serviceId} · ${t.kursowkaCode}`,
          }));
        setRows(results);
        if (!results.length) setError("Brak kursów tej linii w załadowanym GTFS.");
        return;
      }
      const times = base.rawStopTimesByTrip.get(id) ?? [];
      const stops = (await getTripOrderedStops(id)).map((s, i) => ({
        ...s,
        time: clock(times[i].departureMinutes),
        sometimes: false,
      }));
      if (stops.length !== times.length || stops.length < 2)
        throw Error("Niepełny przebieg kursu.");
      const trip = base.rawTripsById.get(id);
      let path: [number, number][] | undefined;
      if (trip?.shapeId) {
        await ensureShapesReady(store).catch(() => undefined);
        const shape = resolveTripShape(base, trip, stops[0], stops[stops.length - 1]);
        if (!shape.approximate && shape.path.length >= 2) path = shape.path;
      }
      onCopy({ id, line: line.trim(), stops, path });
      setRows([]);
      setQuery("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Błąd odczytu GTFS.");
    } finally {
      setBusy(false);
    }
  }
  const filtered = rows.filter((r) =>
    normalizeStopName(query)
      .split(/\s+/)
      .every((word) => normalizeStopName(r.label).includes(word)),
  );
  return (
    <fieldset
      disabled={busy}
      className="grid min-w-0 gap-2 rounded-xl border border-line p-2 text-2sm"
    >
      <legend className="font-bold">Skopiuj cały kurs z GTFS</legend>
      <div className="flex gap-2">
        <input
          className="min-w-0 flex-1 rounded-lg border bg-surface p-2"
          aria-label="Linia źródłowa"
          value={line}
          onChange={(e) => {
            setLine(e.target.value);
            setRows([]);
            setQuery("");
          }}
        />
        <button type="button" className="rounded-lg bg-raised p-2" onClick={() => load()}>
          Pokaż kursy
        </button>
      </div>
      {rows.length > 0 && (
        <>
          <input
            className="min-w-0 rounded-lg border bg-surface p-2"
            placeholder="Kierunek, godzina lub brygada"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="grid max-h-64 overflow-y-auto">
            {filtered.length === 0 && "Brak pasujących kursów."}
            {filtered.map((t) => (
              <button
                type="button"
                className="border-b border-line py-2 text-left"
                key={t.id}
                onClick={() => load(t.id)}
              >
                {t.label} · <b>Skopiuj</b>
              </button>
            ))}
          </div>
        </>
      )}
      {(busy || error) && <p role="status">{busy ? "Wczytywanie kursu…" : error}</p>}
    </fieldset>
  );
}
