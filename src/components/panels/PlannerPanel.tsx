import { useEffect, useState } from "react";
import { FileDown } from "lucide-react";
import PdfExportDialog from "../PdfExportDialog";
import { routeOsrm, estimateToll } from "../../lib/engine/geo";
import { calculateJourney, defaultScheduleSettings } from "../../lib/engine/schedule";
import { fetchTrafficSignals } from "../../lib/engine/overpass";
import {
  buildOverride,
  loadOverridesFile,
  upsertOverride,
  diffPaths,
  pathLengthKm,
} from "../../lib/engine/routeEditorCore";
import { downloadText } from "../../lib/engine/dutyRoster";
import { exportPdf } from "../../lib/pdfExport";
import { formatClock, serviceDateId } from "../../lib/core/time";
import { DEFAULT_FLEET } from "../../lib/fleetProfiles";
import type {
  BusStop,
  RouteData,
  ScheduleSettings,
  TrafficSignalIntersection,
  VehicleProfile,
} from "../../lib/types";
import { Button, FieldLabel, Pill } from "../UI";

const LAST_ROUTE_KEY = "mapplaner.last-route.v4";

interface LastRoute {
  savedAt: number;
  points: Array<[number, number]>;
  distance: number;
  duration: number;
}

interface PlannerPanelProps {
  onRoute: (r: RouteData) => void;
  stops: BusStop[];
  setWaypoints: (points: Array<[number, number]>) => void;
  waypoints: Array<[number, number]>;
  pickActive: boolean;
  onTogglePick: () => void;
  onClear: () => void;
  signals: TrafficSignalIntersection[];
}

function loadLastRoute(): LastRoute | null {
  try {
    const raw = localStorage.getItem(LAST_ROUTE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as LastRoute;
    if (Array.isArray(v.points) && v.points.length >= 2) return v;
  } catch {
    /* ignore */
  }
  return null;
}

export function PlannerPanel({
  onRoute,
  stops: availableStops,
  setWaypoints,
  waypoints,
  pickActive,
  onTogglePick,
  onClear,
  signals,
}: PlannerPanelProps) {
  const stops = [...availableStops].sort((a, b) => a.name.localeCompare(b.name, "pl"));
  const [profileId, setProfileId] = useState(DEFAULT_FLEET[0].id);
  const [route, setRoute] = useState<RouteData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRoute, setLastRoute] = useState<LastRoute | null>(() => loadLastRoute());
  const [overrideLine, setOverrideLine] = useState("");
  const [overrideShape, setOverrideShape] = useState("");
  const [overrideMsg, setOverrideMsg] = useState<string | null>(null);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleSettings>(() => defaultScheduleSettings());
  const [routeSignals, setRouteSignals] = useState<TrafficSignalIntersection[]>([]);
  const [signalsLoading, setSignalsLoading] = useState(false);

  const profile: VehicleProfile = DEFAULT_FLEET.find((f) => f.id === profileId) ?? DEFAULT_FLEET[0];

  useEffect(() => {
    setRouteSignals(signals);
  }, [signals]);

  const updatePoints = (points: PlannerPanelProps["waypoints"]) => {
    onClear();
    setWaypoints(points);
    setRoute(null);
    setError(null);
  };

  const compute = async () => {
    const points = waypoints;
    if (points.length < 2) {
      setError("Wybierz start i cel trasy.");
      return;
    }
    if (points.length > 50) {
      setError("Maksymalnie 50 punktów trasy.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const r = await routeOsrm(points);
      const adjusted: RouteData = {
        ...r,
        duration: Math.round(r.duration * profile.timeFactor),
        distance: Math.round(r.distance * profile.distanceFactor),
      };
      setRoute(adjusted);
      onRoute(adjusted);
      const last: LastRoute = {
        savedAt: Date.now(),
        points,
        distance: adjusted.distance,
        duration: adjusted.duration,
      };
      localStorage.setItem(LAST_ROUTE_KEY, JSON.stringify(last));
      setLastRoute(last);
    } catch {
      setError("Nie udało się wyznaczyć trasy — sprawdź sieć i spróbuj ponownie.");
    } finally {
      setLoading(false);
    }
  };

  const loadSignals = async () => {
    if (!route || route.coords.length < 2) return;
    setSignalsLoading(true);
    try {
      const lats = route.coords.map((c) => c[0]);
      const lons = route.coords.map((c) => c[1]);
      const pad = 0.004;
      const found = await fetchTrafficSignals({
        minLat: Math.min(...lats) - pad,
        maxLat: Math.max(...lats) + pad,
        minLon: Math.min(...lons) - pad,
        maxLon: Math.max(...lons) + pad,
      });
      setRouteSignals(found);
    } finally {
      setSignalsLoading(false);
    }
  };

  const journey = route
    ? calculateJourney(schedule, {
        baseSeconds: Math.round(route.duration / 1000),
        signalCount: schedule.trafficLightsEnabled ? routeSignals.length : 0,
      })
    : null;

  const exportRouteCsv = () => {
    if (!route) return;
    const rows = [
      ["Krok", "Instrukcja", "Dystans (m)"],
      ...route.steps.map((s, i) => [String(i + 1), s.instruction, String(Math.round(s.distance))]),
    ];
    downloadText(
      "trasa.csv",
      "\uFEFF" + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(";")).join("\r\n"),
    );
  };

  const exportRoutePdf = () => {
    if (!route) return;
    void exportPdf({
      filename: "trasa.pdf",
      heading: "Plan trasy — Mapa2",
      meta: [
        `Dystans: ${(route.distance / 1000).toFixed(1)} km · czas: ${Math.round(route.duration / 60)} min · profil: ${profile.name}`,
        `Myto (szacunek): ${estimateToll(route.distance / 1000, profile.weightT).toFixed(2)} zł · dzień rozkładowy: ${serviceDateId(Date.now())}`,
        journey
          ? `Harmonogram (${schedule.mode}): odjazd ${formatClock(journey.departure)} → przyjazd ${formatClock(journey.arrival)} (bufor ${Math.round(journey.bufferSeconds / 60)} min, sygnały ${journey.signalCount} × ${schedule.secondsPerSignal} s)`
          : "",
      ].filter(Boolean),
      sections: [
        {
          title: "Kroki",
          rows: route.steps.map(
            (s, i) => `${i + 1}. ${s.instruction} — ${Math.round(s.distance)} m`,
          ),
        },
      ],
      note: "Trasa wyznaczona publicznym OSRM — gabaryty pojazdu nie są weryfikowane przez usługę.",
    });
  };

  const saveOverride = () => {
    if (!route || !overrideLine.trim()) {
      setOverrideMsg("Podaj oznaczenie linii, aby zapisać nadpisanie.");
      return;
    }
    const o = buildOverride({
      lineShort: overrideLine.trim(),
      shapeId: overrideShape.trim() || null,
      path: route.coords,
      updatedBy: "planista",
    });
    const prev = loadOverridesFile().overrides[`${o.lineShort}|${o.variantKey}`];
    upsertOverride(o);
    const diff = prev ? diffPaths(prev.path, o.path) : null;
    setOverrideMsg(
      diff && (diff.changed || diff.added || diff.removed)
        ? `Zapisano nadpisanie ${o.variantKey} (zmienione punkty: ${diff.changed}).`
        : `Zapisano nadpisanie ${o.variantKey}.`,
    );
  };

  const restoreLast = () => {
    if (!lastRoute) return;
    updatePoints(lastRoute.points);
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <div>
        <p className="text-lg2 font-bold">Planer tras</p>
        <p className="text-mini text-slate-400">
          Wybierz start i cel z listy przystanków lub zaznacz punkty na mapie. Ostatnia trasa
          zapisuje się lokalnie.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant={pickActive ? "primary" : "secondary"} onClick={onTogglePick}>
          {pickActive ? "Zakończ klikanie" : "Dodaj punkty z mapy"}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            onClear();
            setRoute(null);
            setOverrideMsg(null);
          }}
        >
          Wyczyść
        </Button>
        {lastRoute && (
          <Button variant="secondary" onClick={restoreLast}>
            Przywróć ostatnią ({lastRoute.points.length} pkt)
          </Button>
        )}
      </div>
      {pickActive && (
        <p className="text-mini text-amber-300">
          Tryb aktywny: klikaj trasę na mapie. PPM na punkt usuwa go, Esc kończy tryb.
        </p>
      )}

      <ol className="flex flex-col gap-2 rounded-xl border border-white/10 p-3">
        {Array.from({ length: Math.max(2, waypoints.length) }, (_, i) => {
          const point = waypoints[i];
          const stop = point && stops.find((s) => s.lat === point[0] && s.lon === point[1]);
          const label =
            i === 0 ? "Start" : i === Math.max(1, waypoints.length - 1) ? "Cel" : `Przez ${i}`;
          return (
            <li key={i} className="flex items-center gap-2">
              <span className="text-emerald-300">{i + 1}</span>
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <FieldLabel>{label}</FieldLabel>
                <select
                  className="ctl-h-9 w-full rounded-lg border border-white/15 bg-slate-900 px-2 text-mini"
                  disabled={i > waypoints.length}
                  value={stop?.id ?? ""}
                  onChange={(e) => {
                    const selected = stops.find((s) => s.id === e.target.value);
                    if (!selected) return;
                    const next = [...waypoints];
                    next[i] = [selected.lat, selected.lon];
                    updatePoints(next);
                  }}
                >
                  <option disabled value="">
                    {point ? `Punkt na mapie ${i + 1}` : "Wybierz przystanek"}
                  </option>
                  {stops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.ref || s.id}
                    </option>
                  ))}
                </select>
              </label>
              {point && (
                <button
                  className="p-2"
                  aria-label={`Usuń punkt ${i + 1}`}
                  onClick={() => updatePoints(waypoints.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {waypoints.length >= 2 && waypoints.length < 50 && (
        <label className="flex flex-col gap-1">
          <FieldLabel>Dodaj przystanek przed celem</FieldLabel>
          <select
            className="ctl-h-9 rounded-lg bg-slate-900 px-2 text-mini"
            value=""
            onChange={(e) => {
              const stop = stops.find((s) => s.id === e.target.value);
              if (!stop) return;
              const next = [...waypoints];
              next.splice(next.length - 1, 0, [stop.lat, stop.lon]);
              updatePoints(next);
            }}
          >
            <option value="" disabled>
              ＋ Dodaj punkt pośredni
            </option>
            {stops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.ref || s.id}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="flex flex-col gap-1">
        <FieldLabel>Profil pojazdu</FieldLabel>
        <select
          value={profileId}
          onChange={(e) => setProfileId(e.target.value)}
          className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
          aria-label="Profil pojazdu"
        >
          {DEFAULT_FLEET.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name} ({f.lengthM} m, {f.weightT} t)
            </option>
          ))}
        </select>
      </label>

      <Button variant="primary" onClick={() => void compute()} loading={loading}>
        Wyznacz trasę
      </Button>
      {error && <p className="text-mini text-amber-300">{error}</p>}

      {route && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-body font-semibold">
            {(route.distance / 1000).toFixed(1)} km · {Math.round(route.duration / 60)} min
          </p>
          <p className="text-mini text-slate-400">
            Myto szacunkowe: {estimateToll(route.distance / 1000, profile.weightT).toFixed(2)} zł ·
            długość punktowana: {pathLengthKm(route.coords).toFixed(1)} km
          </p>
          {route.engine === "demo" && <Pill>Schemat / demonstracja</Pill>}
          <ul className="flex flex-col gap-1">
            {route.steps.slice(0, 10).map((s, i) => (
              <li key={i} className="text-mini">
                {s.instruction} — {Math.round(s.distance)} m
              </li>
            ))}
          </ul>
          <p className="text-tiny text-slate-500">
            Publiczny OSRM nie weryfikuje gabarytów pojazdu — sprawdź ograniczenia przed wyjazdem.
          </p>

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={exportRouteCsv}>
              CSV kroków
            </Button>
            <Button variant="secondary" onClick={exportRoutePdf}>
              PDF trasy
            </Button>
            <Button
              variant="secondary"
              onClick={() => setPdfOpen(true)}
              disabled={route.engine !== "osrm"}
            >
              <FileDown className="h-3.5 w-3.5" />
              Mapa PDF
            </Button>
          </div>
        </div>
      )}

      {/* Harmonogram przejazdu (5.7) */}
      <div className="flex flex-col gap-2 rounded-[10px] border border-white/10 bg-white/5 p-3">
        <p className="text-body font-semibold">Harmonogram przejazdu</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <FieldLabel>Tryb</FieldLabel>
            <select
              value={schedule.mode}
              onChange={(e) =>
                setSchedule((s) => ({ ...s, mode: e.target.value as ScheduleSettings["mode"] }))
              }
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
              aria-label="Tryb harmonogramu"
            >
              <option value="now">Teraz</option>
              <option value="departure">Odjazd</option>
              <option value="arrival">Przyjazd</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <FieldLabel>Godzina</FieldLabel>
            <input
              type="time"
              value={schedule.time}
              onChange={(e) => setSchedule((s) => ({ ...s, time: e.target.value }))}
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
              aria-label="Godzina"
            />
          </label>
          <label className="flex flex-col gap-1">
            <FieldLabel>Korekta szczytowa %</FieldLabel>
            <input
              type="number"
              min={0}
              max={100}
              value={schedule.peakDelayPercent}
              onChange={(e) =>
                setSchedule((s) => ({ ...s, peakDelayPercent: Number(e.target.value) }))
              }
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
              aria-label="Korekta szczytowa"
            />
          </label>
          <label className="flex flex-col gap-1">
            <FieldLabel>Bufor (min)</FieldLabel>
            <input
              type="number"
              min={0}
              max={60}
              value={schedule.bufferMinutes}
              onChange={(e) =>
                setSchedule((s) => ({ ...s, bufferMinutes: Number(e.target.value) }))
              }
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
              aria-label="Bufor minut"
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-3 text-mini">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={schedule.trafficEnabled}
              onChange={(e) => setSchedule((s) => ({ ...s, trafficEnabled: e.target.checked }))}
            />
            Uwzględnij ruch
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={schedule.trafficLightsEnabled}
              onChange={(e) =>
                setSchedule((s) => ({ ...s, trafficLightsEnabled: e.target.checked }))
              }
            />
            Sygnały ({schedule.secondsPerSignal} s)
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={schedule.occurrence === "later"}
              onChange={(e) =>
                setSchedule((s) => ({ ...s, occurrence: e.target.checked ? "later" : "earlier" }))
              }
            />
            Odjazd później (slot 5 min)
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void loadSignals()} loading={signalsLoading}>
            Policz sygnalizacje na trasie
          </Button>
        </div>
        {routeSignals.length > 0 && (
          <p className="text-mini text-slate-400">
            Sygnalizacji w okolicy trasy:{" "}
            <strong className="text-slate-200">{routeSignals.length}</strong>
          </p>
        )}
        {journey && (
          <div className="rounded-[8px] border border-emerald-500/25 bg-emerald-500/5 p-2 text-mini">
            <p>
              Odjazd <strong>{formatClock(journey.departure)}</strong> → przyjazd{" "}
              <strong>{formatClock(journey.arrival)}</strong>
              {journey.targetArrival !== undefined && (
                <> (cel: {formatClock(journey.targetArrival)})</>
              )}
            </p>
            <p className="text-slate-400">
              Przejazd {Math.round(journey.travelSeconds / 60)} min = baza{" "}
              {Math.round(journey.baseSeconds / 60)} + ruch {Math.round(journey.delaySeconds / 60)}{" "}
              + sygnały {Math.round(journey.signalSeconds / 60)} · bufor{" "}
              {Math.round(journey.bufferSeconds / 60)} min
            </p>
          </div>
        )}
      </div>

      {/* Zapis nadpisania trasy (5.9) */}
      <div className="flex flex-col gap-2 rounded-[10px] border border-white/10 bg-white/5 p-3">
        <p className="text-body font-semibold">Zapisz trasę jako nadpisanie</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <FieldLabel>Linia</FieldLabel>
            <input
              value={overrideLine}
              onChange={(e) => setOverrideLine(e.target.value)}
              placeholder="np. 15"
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
              aria-label="Oznaczenie linii"
            />
          </label>
          <label className="flex flex-col gap-1">
            <FieldLabel>Wariant (shape_id)</FieldLabel>
            <input
              value={overrideShape}
              onChange={(e) => setOverrideShape(e.target.value)}
              placeholder="np. sh-123"
              className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
              aria-label="Klucz wariantu"
            />
          </label>
        </div>
        <Button variant="secondary" onClick={saveOverride} disabled={!route}>
          Zapisz lokalnie
        </Button>
        {route && (
          <PdfExportDialog
            open={pdfOpen}
            onClose={() => setPdfOpen(false)}
            route={route}
            points={waypoints.length >= 2 ? waypoints : (lastRoute?.points ?? [])}
            routeReady={route.engine === "osrm" && route.coords.length >= 2}
          />
        )}
        {overrideMsg && <p className="text-mini text-emerald-300">{overrideMsg}</p>}
        <p className="text-tiny text-slate-500">
          Nadpisania trzymamy lokalnie (klucz variant:shape_id). Publikacja na GitHubie dostępna w
          ustawieniach konfiguracji repo.
        </p>
      </div>
    </div>
  );
}
