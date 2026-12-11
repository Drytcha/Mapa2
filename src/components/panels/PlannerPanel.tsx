import { useState } from "react";
import { routeOsrm, estimateToll } from "../../lib/engine/geo";
import { DEFAULT_FLEET } from "../../lib/fleetProfiles";
import type { RouteData, VehicleProfile } from "../../lib/types";
import { Button, FieldLabel, Pill } from "../UI";

export function PlannerPanel({ onRoute }: { onRoute: (r: RouteData) => void }) {
  const [pointsText, setPointsText] = useState("50.7714,16.2843\n50.7785,16.2965");
  const [profileId, setProfileId] = useState(DEFAULT_FLEET[0].id);
  const [route, setRoute] = useState<RouteData | null>(null);
  const [loading, setLoading] = useState(false);

  const profile: VehicleProfile = DEFAULT_FLEET.find((f) => f.id === profileId) ?? DEFAULT_FLEET[0];

  const compute = async () => {
    const points = pointsText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [lat, lon] = l.split(",").map(Number);
        return [lat, lon] as [number, number];
      })
      .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon));
    if (points.length < 2) return;
    setLoading(true);
    const r = await routeOsrm(points);
    const adjusted: RouteData = {
      ...r,
      duration: Math.round(r.duration * profile.timeFactor),
      distance: Math.round(r.distance * profile.distanceFactor),
    };
    setRoute(adjusted);
    onRoute(adjusted);
    setLoading(false);
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Planer tras</p>
      <label className="flex flex-col gap-1">
        <FieldLabel>Punkty (lat,lon — jeden na linię)</FieldLabel>
        <textarea
          value={pointsText}
          onChange={(e) => setPointsText(e.target.value)}
          rows={4}
          className="rounded-[10px] border border-white/15 bg-white/5 px-3 py-2 text-mini"
          aria-label="Punkty trasy"
        />
      </label>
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
      {route && (
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-body font-semibold">
            {(route.distance / 1000).toFixed(1)} km · {Math.round(route.duration / 60)} min
          </p>
          <p className="text-mini text-slate-400">
            Myto szacunkowe: {estimateToll(route.distance / 1000, profile.weightT).toFixed(2)} zł
          </p>
          {route.engine === "demo" && <Pill>Schemat / demonstracja</Pill>}
          <ul className="mt-2 flex flex-col gap-1">
            {route.steps.slice(0, 10).map((s, i) => (
              <li key={i} className="text-mini">
                {s.instruction} — {Math.round(s.distance)} m
              </li>
            ))}
          </ul>
          <p className="mt-2 text-tiny text-slate-500">
            Publiczny OSRM nie weryfikuje gabarytów pojazdu — sprawdź ograniczenia przed wyjazdem.
          </p>
        </div>
      )}
    </div>
  );
}
