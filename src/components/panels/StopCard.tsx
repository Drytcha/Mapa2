import { useState } from "react";
import type { BusStop, StopDepartureItem } from "../../lib/types";
import { Button } from "../UI";
import { Star } from "lucide-react";
import { loadFavorites, toggleFavorite } from "../../lib/favorites";
import GtfsSchedule from "./GtfsSchedule";

/**
 * Karta przystanku — nagłówek (źródło, nazwa, linie, ulubione) + pełny
 * rozkład dnia ze starej wersji (GtfsSchedule). Karty siedzą w panelu
 * bocznym (jak BusStopCard przed full clearem), nie jako pływające okno.
 */
export function StopCard({
  stop,
  onClose,
  onPreviewCourse,
}: {
  stop: BusStop;
  onClose: () => void;
  onPreviewCourse: (item: StopDepartureItem) => void;
}) {
  const [fav, setFav] = useState(() => loadFavorites().stops.includes(stop.id));
  const sourceLabel =
    stop.source === "osm"
      ? "OSM"
      : stop.source === "snapshot"
        ? "Migawka · dane mogą być nieaktualne"
        : "Rozkład Wałbrzych";

  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-mini text-slate-400">
            Przystanek · {sourceLabel}
            {stop.ref ? ` · stan. ${stop.ref}` : ""}
          </p>
          <p className="mt-0.5 break-words text-lg2 font-bold leading-snug">{stop.name}</p>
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
      <GtfsSchedule stop={stop} onPreviewCourse={onPreviewCourse} />
    </div>
  );
}
