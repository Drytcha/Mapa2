import { hasUsableDelay } from "@/lib/core/delayQuality";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { isPlannerOnlyLine } from "@/lib/core/text";
import { loadVehiclePositions, type VehiclePositionObservation } from "@/lib/analyticsHistoryStore";

const time = (ms: number) =>
  new Date(ms).toLocaleString("pl-PL", {
    timeZone: "Europe/Warsaw",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

export default function VehiclePositionReplay({
  vehicle,
  date,
  isPlanner,
}: {
  vehicle: string;
  date: string;
  isPlanner: boolean;
}) {
  const [records, setRecords] = useState<VehiclePositionObservation[] | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "ok">("loading");
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.CircleMarker | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setRecords(null);
    setIndex(0);
    setPlaying(false);
    void loadVehiclePositions(vehicle, date).then((result) => {
      if (cancelled) return;
      setRecords(result?.filter((point) => isPlanner || !isPlannerOnlyLine(point.line)) ?? null);
      setStatus(result === null ? "error" : "ok");
    });
    return () => {
      cancelled = true;
    };
  }, [vehicle, date, isPlanner]);
  useEffect(() => {
    if (!records?.length || !element.current) return;
    const instance = L.map(element.current).setView(
      [records[0].latitude, records[0].longitude],
      14,
    );
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(instance);
    marker.current = L.circleMarker([records[0].latitude, records[0].longitude], {
      radius: 9,
      color: "#0d4f3b",
      fillColor: "#20a878",
      fillOpacity: 1,
    }).addTo(instance);
    map.current = instance;
    return () => {
      instance.remove();
      map.current = null;
      marker.current = null;
    };
  }, [records]);
  useEffect(() => {
    const point = records?.[index];
    if (!point || !marker.current || !map.current) return;
    marker.current.setLatLng([point.latitude, point.longitude]);
    map.current.panTo([point.latitude, point.longitude], { animate: false });
  }, [index, records]);
  useEffect(() => {
    if (!playing || !records?.length) return;
    if (index >= records.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setIndex(index + 1), 1000);
    return () => window.clearTimeout(timer);
  }, [playing, records, index]);
  const point = records?.[index];
  let pointDelayKnown = false;
  if (point) {
    try {
      pointDelayKnown = hasUsableDelay(JSON.parse(point.rawJson));
    } catch {
      /* Brak wiarygodnej próbki. */
    }
  }
  return (
    <section
      className="mt-3 rounded-xl border border-line bg-raised p-3"
      data-testid="position-replay"
    >
      <h5 className="text-2sm font-extrabold text-ink">
        Odtwarzanie GPS · #{vehicle} · {date}
      </h5>
      <p className="mt-1 text-tiny text-mute">
        Pozycje całego pojazdu z wybranego dnia, nie tylko tego kursu. Każdy punkt to pomiar źródła;
        przerwy i brak sygnału nie są interpolowane. Pozycja nie potwierdza odjazdu z przystanku.
      </p>
      {status === "loading" && <p className="mt-2 text-2sm">Pobieranie pozycji…</p>}
      {status === "error" && (
        <p className="mt-2 text-2sm">Nie udało się pobrać historii pozycji.</p>
      )}
      {status === "ok" && !point && (
        <p className="mt-2 text-2sm">
          Brak zapisanych pozycji w tym dniu. Starsze dane mogły nie być zbierane.
        </p>
      )}
      {point && (
        <>
          <div
            ref={element}
            className="mt-2 h-64 w-full rounded-lg"
            aria-label="Mapa zapisanych pozycji GPS"
          />
          <p className="mt-2 text-2sm font-bold">
            {time(point.observedMs)} · próbka {index + 1} / {records!.length} · linia{" "}
            {point.line || "brak danych"}
          </p>
          <p className="text-tiny text-mute">
            GPS: {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)} · opóźnienie źródła:{" "}
            {!pointDelayKnown || point.delayMs == null
              ? "brak danych"
              : `${Math.round(point.delayMs / 60000)} min`}{" "}
            · numer z wozu: {point.brigade || "brak danych"} (niepełna brygada)
          </p>
          <input
            aria-label="Wybierz próbkę GPS"
            className="mt-2 w-full"
            type="range"
            min={0}
            max={records!.length - 1}
            value={index}
            onChange={(event) => {
              setPlaying(false);
              setIndex(Number(event.target.value));
            }}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-lg border border-line px-3 py-1 text-2sm"
              onClick={() => {
                setPlaying(false);
                setIndex((n) => Math.max(0, n - 1));
              }}
            >
              Poprzednia
            </button>
            <button
              type="button"
              className="rounded-lg border border-line px-3 py-1 text-2sm"
              onClick={() => {
                if (!playing && index === records!.length - 1) setIndex(0);
                setPlaying(!playing);
              }}
            >
              {playing ? "Pauza" : "Odtwórz"}
            </button>
            <button
              type="button"
              className="rounded-lg border border-line px-3 py-1 text-2sm"
              onClick={() => {
                setPlaying(false);
                setIndex((n) => Math.min(records!.length - 1, n + 1));
              }}
            >
              Następna
            </button>
          </div>
          <details className="mt-2 text-tiny">
            <summary>Szczegóły próbki źródłowej</summary>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all">{point.rawJson}</pre>
          </details>
        </>
      )}
    </section>
  );
}
