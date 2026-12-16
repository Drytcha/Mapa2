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
import { useCoursePlayback, type PlaybackStop } from "../../lib/stores/coursePlayback";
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
  const [overlayNotice, setOverlayNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setOverlayNotice(null);
    // Zmiana kursu: stara jazda nieaktualna. Przy samym otwarciu panelu
    // (ten sam klucz) jazda w tle przetrwuje — HUD „Panel” wraca do niej.
    const courseKey = departure?.tripId || vehicle?.tripId || vehicle?.vehicleId || "";
    const pb = useCoursePlayback.getState();
    if (pb.meta && pb.meta.key !== courseKey) pb.stop();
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

  // Odtwarzanie żyje w globalnym sklepie (HUD na mapie czyta je też po
  // zwinięciu panelu); marker jazdy wylicza App ze sklepu.
  const playIndex = useCoursePlayback((s) => s.index);
  const playing = useCoursePlayback((s) => s.playing);

  const line = departure?.routeShort || vehicle?.routeName || "";
  const overlayColor = () => departure?.routeColor || vehicle?.routeColor || routeColorFor(line);
  const overlayTitle = departure
    ? `Kurs: linia ${departure.routeShort} · ${departure.clock}`
    : vehicle
      ? `Kurs: linia ${vehicle.routeName}${vehicle.headsign ? ` · ${vehicle.headsign}` : ""}`
      : "";
  // Klucz identyfikujący kurs — sklep playbacku porównuje go przy otwarciu.
  const courseKey = departure?.tripId || vehicle?.tripId || vehicle?.vehicleId || overlayTitle;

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
    // Nawigacja (GPS) zastępuje odtwarzanie z listy.
    useCoursePlayback.getState().stop();
    showOnMap();
    onStartNav(nav);
  };

  const togglePlay = () => {
    if (!stops.length || !store) return;
    const pb = useCoursePlayback.getState();
    if (pb.index < 0 || pb.index >= stops.length - 1) {
      // Start od początku — przystanki z rozwiązanymi koordynatami (marker).
      const resolved: PlaybackStop[] = stops.map((s) => {
        const rec = s.stopId ? store.stops.get(s.stopId) : undefined;
        return rec ? { name: s.name, lat: rec.stopLat, lon: rec.stopLon } : { name: s.name };
      });
      if (activeOverlayTitle !== overlayTitle) showOnMap();
      pb.start({ key: courseKey, title: overlayTitle, line, color: overlayColor() }, resolved);
      // Na telefonie zwijamy panel — HUD i marker jazdy widać na mapie.
      onHidePanel();
      return;
    }
    pb.toggle();
  };

  const stopPlay = () => {
    useCoursePlayback.getState().stop();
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
        <div
          className="flex flex-wrap gap-2 [&>button]:h-11 [&>button]:min-w-[calc(50%_-_0.25rem)] sm:[&>button]:min-w-0"
          data-testid="course-run-controls"
        >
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
                {playIndex >= 0 ? "Dalej" : "Symuluj"}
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
