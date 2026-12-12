import { useEffect, useState } from "react";
import type { BusStop, StopDepartureItem } from "../../lib/types";
import { ensureGtfsSeeded, getGtfsStore, getStopDepartures } from "../../lib/engine/gtfsStore";
import { serviceDateId, formatClock } from "../../lib/core/time";
import { lineLegend } from "../../lib/lineLegend";
import { Button, Pill, EmptyState } from "../UI";
import { Star } from "lucide-react";
import { loadFavorites, toggleFavorite } from "../../lib/favorites";

export function StopCard({
  stop,
  onClose,
  onPreviewCourse,
}: {
  stop: BusStop;
  onClose: () => void;
  onPreviewCourse: (item: StopDepartureItem) => void;
}) {
  const [departures, setDepartures] = useState<StopDepartureItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [fav, setFav] = useState(() => loadFavorites().stops.includes(stop.id));

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void ensureGtfsSeeded().then((store) => {
      if (cancelled) return;
      const s = store ?? getGtfsStore();
      if (!s) {
        setLoading(false);
        return;
      }
      const gtfsId = stop.gtfsId || stop.id;
      const items = getStopDepartures(s, gtfsId, serviceDateId(Date.now()), Date.now());
      setDepartures(items);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [stop]);

  const legend = lineLegend(stop.lines[0] || "");
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-lg2 font-bold">{stop.name}</p>
          <p className="text-mini text-slate-400">{stop.lines.join(", ") || "brak linii"}</p>
        </div>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            aria-label={fav ? "Usuń z ulubionych" : "Dodaj do ulubionych"}
            onClick={() => {
              const f = toggleFavorite("stops", stop.id);
              setFav(f.stops.includes(stop.id));
            }}
          >
            <Star size={16} fill={fav ? "#f59e0b" : "none"} />
          </Button>
          <Button variant="ghost" onClick={onClose} aria-label="Zamknij panel przystanku">
            ✕
          </Button>
        </div>
      </div>
      {Object.keys(legend).length > 0 && (
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-2">
          <p className="text-tiny uppercase tracking-wider text-slate-400">Legenda wariantów</p>
          <p className="text-mini">
            {Object.entries(legend)
              .map(([k, v]) => `${k} = ${v}`)
              .join(" · ")}
          </p>
        </div>
      )}
      <div className="flex gap-2">
        <Pill>Teraz</Pill>
        <Pill>Odjazdy z rozkładu GTFS</Pill>
      </div>
      {loading ? (
        <p className="text-mini text-slate-400">Ładowanie odjazdów…</p>
      ) : departures.length === 0 ? (
        <EmptyState title="Brak odjazdów w tym dniu" hint="Spróbuj innego dnia lub przystanku." />
      ) : (
        <ul className="flex flex-col gap-1">
          {departures.slice(0, 20).map((d) => (
            <li key={`${d.tripId}-${d.atMs}`}>
              <button
                type="button"
                onClick={() => onPreviewCourse(d)}
                className="flex w-full items-center justify-between rounded-[8px] border border-white/10 bg-white/5 px-2 py-2 text-left hover:bg-white/10"
              >
                <span>
                  <span className="font-bold" style={{ color: d.routeColor }}>
                    {d.routeShort}
                  </span>{" "}
                  <span className="text-mini text-slate-300">{d.headsign}</span>
                  {d.legendCode && (
                    <span className="ml-1 text-tiny text-amber-300">{d.legendCode}</span>
                  )}
                </span>
                <span className="text-mini">
                  {d.clock} <span className="text-slate-400">({d.minutes} min)</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-tiny text-slate-500">
        Godzina z rozkładu; prognoza GPS z różnicą pojawi się, gdy wóz będzie na kursie. Data
        rozkładowa ≠ kalendarzowa po północy.
      </p>
      <p className="text-tiny text-slate-500">{formatClock(Date.now())}</p>
    </div>
  );
}
