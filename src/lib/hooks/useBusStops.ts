import { useEffect, useState } from "react";
import type { BusStop } from "../types";
import { ensureGtfsSeeded, gtfsStopsToBusStops } from "../engine/gtfsStore";
import seedStops from "../../data/walbrzych-official-stops.json";

export function useBusStops(): { stops: BusStop[]; source: string } {
  const [stops, setStops] = useState<BusStop[]>(() =>
    (
      seedStops as Array<{ id: number; name: string; lon: number; lat: number; lines: string[] }>
    ).map((s) => ({
      id: String(s.id),
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      lines: s.lines,
      shelter: false,
      source: "snapshot" as const,
    })),
  );
  const [source, setSource] = useState("migawka (seed)");
  useEffect(() => {
    let cancelled = false;
    void ensureGtfsSeeded().then((store) => {
      if (cancelled || !store) return;
      const gtfsStops = gtfsStopsToBusStops(store);
      if (gtfsStops.length > 0) {
        setStops(gtfsStops);
        setSource("GTFS");
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return { stops, source };
}
