import { useEffect, useState } from "react";
import { Map as MapIcon, Pause, Play, Square } from "lucide-react";
import type { GtfsMemoryStore, LiveBusVehicle, StopDepartureItem } from "../../lib/types";
import {
  ensureGtfsSeeded,
  getBrigadeShapeOverlay,
  getGtfsStore,
  getTripStops,
  type BrigadeShapeOverlay,
  type VehicleTripStop,
} from "../../lib/engine/gtfsStore";
import { routeColorFor } from "../../lib/engine/fleetEnrich";
import { buildDriverNav, type DriverNav, type NavStop } from "../../lib/engine/driverNav";
import { mergeVehicleProgress } from "../../lib/liveBusProgress";
import { serviceDateId } from "../../lib/core/time";
import { Button } from "../UI";
import { CourseRun } from "./CourseRun";

/** Pozycja markera „jazdy po kursie” na mapie. */
export interface RunMarker {
  lat: number;
  lon: number;
  color: string;
}

/**
 * Schemat przystanków kursu — pełny przebieg od pierwszego do końcowego
 * przystanku (stary widok „Jak jedzie”). Dla odjazdu: sam rozkład GTFS;
 * dla autobusu: rozkład + postęp GPS (przebyte wyszarzone, wóz na osi).
 *
 * Dodatkowo: „Trasa na mapie” (overlay geometryczny na głównej mapie)
 * oraz „Jazda po kursie” — odtwarzanie przejazdu przystanek po przystanku
 * z markerem na mapie i podświetleniem w liście.
 */
export function CoursePanel({
  vehicle,
  departure,
  onClose,
  activeOverlayTitle,
  onShowOverlay,
  onRunMarker,
  onStartNav,
  onHidePanel,
}: {
  vehicle?: LiveBusVehicle;
  departure?: StopDepartureItem;
  onClose: () => void;
  /** Tytuł aktywnego overlaya na mapie — przełącznik „Zdejmij z mapy”. */
  activeOverlayTitle: string | null;
  /** Pokaż/zdejmij trasę kursu na mapie (toggle po tytule w App). */
  onShowOverlay: (overlay: BrigadeShapeOverlay) => void;
  /** Aktualizacja markera jazdy po kursie (null = brak). */
  onRunMarker: (marker: RunMarker | null) => void;
  /** Start nawigacji kierowcy (trasa + GPS + karta na mapie). */
  onStartNav: (nav: DriverNav) => void;
  /** Ukryj panel na telefonie — mapa widoczna, jazda/nawigacja trwa dalej. */
  onHidePanel: () => void;
}) {
  const [store, setStore] = useState<GtfsMemoryStore | null>(null);
  const [stops, setStops] = useState<VehicleTripStop[]>([]);
  const [complete, setComplete] = useState(false);
  const [estimated, setEstimated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [playIndex, setPlayIndex] = useState(-1);
  const [overlayNotice, setOverlayNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    // Zmiana kursu: reset jazdy i podglądu.
    setPlaying(false);
    setPlayIndex(-1);
    setOverlayNotice(null);
    void ensureGtfsSeeded().then((storeRaw) => {
      if (cancelled) return;
      const storeVal = storeRaw ?? getGtfsStore();
      setStore(storeVal);
      const store = storeVal;
      if (departure) {
        // Podgląd odjazdu: pełny rozkład kursu, bez markera GPS.
        const tripStops = store
          ? getTripStops(store, departure.tripId, departure.serviceDateId)
          : null;
        setStops(tripStops ?? []);
        setComplete(Boolean(tripStops));
        setEstimated(true);
        setLoading(false);
        return;
      }
      if (vehicle) {
        const serviceDate = vehicle.tripServiceDate || serviceDateId(Date.now());
        const tripStops =
          vehicle.tripId && store ? getTripStops(store, vehicle.tripId, serviceDate) : null;
        if (tripStops) {
          setStops(mergeVehicleProgress(tripStops, vehicle));
          setComplete(true);
        } else {
          // Brak dopasowania do paczki: tylko znane przystanki GPS — bez zmyślania trasy.
          setStops(
            (vehicle.upcomingStops ?? []).map((s) => ({
              sequence: s.sequence,
              name: s.name,
              scheduledArrival: s.scheduledArrival,
              scheduledDeparture: s.scheduledDeparture,
              passed: false,
            })),
          );
          setComplete(false);
        }
        setEstimated(false);
        setLoading(false);
        return;
      }
      setStops([]);
      setComplete(false);
      setEstimated(false);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [vehicle, departure]);

  // Odtwarzanie: kolejny przystanek co1,3 s.
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setPlayIndex((i) => (i + 1 < stops.length ? i + 1 : i));
    }, 1300);
    return () => window.clearInterval(id);
  }, [playing, stops.length]);

  // Ostatni przystanek osiągnięty → pauza (marker zostaje na końcu).
  useEffect(() => {
    if (playing && playIndex >= stops.length - 1) setPlaying(false);
  }, [playing, playIndex, stops.length]);

  // Marker jazdy na mapie — pozycja aktualnego przystanku.
  useEffect(() => {
    if (playIndex < 0 || playIndex >= stops.length || !store) {
      onRunMarker(null);
      return;
    }
    const s = stops[playIndex];
    const rec = s.stopId ? store.stops.get(s.stopId) : undefined;
    onRunMarker(rec ? { lat: rec.stopLat, lon: rec.stopLon, color: overlayColor() } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playIndex, stops, store, onRunMarker]);

  // Przy odmontowaniu panelu marker znika z mapy.
  useEffect(() => () => onRunMarker(null), [onRunMarker]);

  const line = departure?.routeShort || vehicle?.routeName || "";
  const overlayColor = () => departure?.routeColor || vehicle?.routeColor || routeColorFor(line);
  const overlayTitle = departure
    ? `Kurs: linia ${departure.routeShort} · ${departure.clock}`
    : vehicle
      ? `Kurs: linia ${vehicle.routeName}${vehicle.headsign ? ` · ${vehicle.headsign}` : ""}`
      : "";

  /** Trasa kursu na mapie: shapes.txt (jak brygada), fallback = linia po przystankach. */
  const showOnMap = () => {
    if (!store || !stops.length || !overlayTitle) return;
    const tripId = departure?.tripId || vehicle?.tripId || null;
    let ov: BrigadeShapeOverlay | null = tripId
      ? getBrigadeShapeOverlay(store, overlayTitle, overlayColor(), [tripId])
      : null;
    if (!ov) {
      const pts: Array<[number, number]> = [];
      const sts: Array<{ name: string; lat: number; lon: number }> = [];
      for (const s of stops) {
        const r = s.stopId ? store.stops.get(s.stopId) : undefined;
        if (!r) continue;
        pts.push([r.stopLat, r.stopLon]);
        sts.push({ name: s.name, lat: r.stopLat, lon: r.stopLon });
      }
      if (pts.length > 1)
        ov = { title: overlayTitle, color: overlayColor(), polylines: [pts], stops: sts };
    }
    if (ov) onShowOverlay(ov);
    else setOverlayNotice("Brak geometrii trasy tego kursu — nie udało się narysować na mapie.");
    // Na telefonie panel zakrywa mapę — zwijamy, żeby było widać trasę.
    onHidePanel();
  };

  /** Nawigacja kierowcy: trasa na mapie + GPS + karta z ETA/opóźnieniem. */
  const startNavigation = () => {
    if (!store || stops.length < 2) return;
    const pts: NavStop[] = [];
    for (const s of stops) {
      const r = s.stopId ? store.stops.get(s.stopId) : undefined;
      if (r)
        pts.push({ name: s.name, lat: r.stopLat, lon: r.stopLon, plannedMs: s.scheduledDeparture });
    }
    const nav = buildDriverNav(overlayTitle, overlayColor(), pts);
    if (!nav) {
      setOverlayNotice("Za mało znanych przystanków, aby nawigować ten kurs.");
      return;
    }
    showOnMap();
    onStartNav(nav);
  };

  const togglePlay = () => {
    if (!stops.length) return;
    if (playIndex < 0 || playIndex >= stops.length - 1) {
      setPlayIndex(0);
      setPlaying(true);
      // Na telefonie zwijamy panel — marker jazdy widać na mapie.
      onHidePanel();
      return;
    }
    setPlaying((p) => !p);
  };

  const stopPlay = () => {
    setPlaying(false);
    setPlayIndex(-1);
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-start justify-between">
        <p className="text-lg2 font-bold">Przebieg kursu</p>
        <Button variant="ghost" onClick={onClose} aria-label="Zamknij przebieg kursu">
          ✕
        </Button>
      </div>
      {vehicle && (
        <p className="text-mini text-slate-400">
          Linia {vehicle.routeName} · wóz {vehicle.vehicleId} ·{" "}
          {stops.length > 0
            ? `${stops[0].name} → ${stops[stops.length - 1].name}`
            : vehicle.headsign || ""}
        </p>
      )}
      {departure && (
        <p className="text-mini text-slate-400">
          Linia {departure.routeShort} ·{" "}
          {stops.length > 0
            ? `${stops[0].name} → ${stops[stops.length - 1].name}`
            : departure.headsign}{" "}
          · {departure.clock}
        </p>
      )}
      {!vehicle && !departure ? (
        <p className="text-mini text-slate-400">
          Wybierz autobus na mapie lub odjazd z przystanku, aby zobaczyć schemat przystanków.
        </p>
      ) : (
        <CourseRun
          stops={stops}
          complete={complete}
          loading={loading}
          estimated={estimated}
          delaySeconds={vehicle?.delaySeconds ?? 0}
          isRealtime={Boolean(vehicle?.delayKnown)}
          focusIndex={playIndex >= 0 ? playIndex : null}
          emptyLabel="Brak przystanków kursu w rozkładzie GTFS."
        />
      )}
      {(vehicle || departure) && stops.length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="course-run-controls">
          <Button variant="secondary" onClick={showOnMap}>
            <MapIcon size={14} className="mr-1 inline" />
            {activeOverlayTitle === overlayTitle ? "Zdejmij z mapy" : "Trasa na mapie"}
          </Button>
          <Button variant="secondary" onClick={togglePlay} aria-label="Jazda po kursie">
            {playing ? (
              <>
                <Pause size={14} className="mr-1 inline" /> Pauza
              </>
            ) : (
              <>
                <Play size={14} className="mr-1 inline" />
                {playIndex >= 0 ? "Dalej" : "Jedź"}
              </>
            )}
          </Button>
          <Button variant="secondary" onClick={startNavigation} aria-label="Nawiguj">
            🧭 Nawiguj
          </Button>
          {playIndex >= 0 && (
            <Button variant="secondary" onClick={stopPlay} aria-label="Zatrzymaj jazdę">
              <Square size={14} className="mr-1 inline" /> Stop
            </Button>
          )}
        </div>
      )}
      {overlayNotice && (
        <p className="text-tiny text-amber-300" role="alert">
          {overlayNotice}
        </p>
      )}
      <Button variant="secondary" onClick={onClose}>
        Zamknij
      </Button>
    </div>
  );
}
