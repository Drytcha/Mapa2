import { useState } from "react";
import { isNewRoutePoint, type NewRoutePoint } from "@/lib/newRoutes";
const key = "mapa2:custom-stops:v1";
function readStops(): NewRoutePoint[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(rows) ? rows.filter(isNewRoutePoint) : [];
  } catch {
    return [];
  }
}
export default function CustomStop({
  onPick,
  onAdd,
}: {
  onPick: (active: boolean, name?: string) => void;
  onAdd: (p: NewRoutePoint) => void;
}) {
  const [name, setName] = useState("");
  const [stops, setStops] = useState(readStops);
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) setStops(readStops());
      }}
      className="min-w-0 rounded-xl border border-line p-2 text-2sm"
    >
      <summary className="cursor-pointer font-bold text-brand-ink">
        + Utwórz przystanek / moje przystanki
      </summary>
      <div className="mt-2 grid min-w-0 gap-2">
        <input
          aria-label="Nazwa nowego przystanku"
          placeholder="Nazwa nowego przystanku"
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="min-w-0 rounded-lg border border-line bg-surface p-2"
        />
        <button
          type="button"
          disabled={!name.trim()}
          className="rounded-lg bg-brand p-2 font-bold text-on-brand disabled:opacity-50"
          onClick={(e) => {
            onPick(true, name.trim());
            setName("");
            e.currentTarget.closest("details")?.removeAttribute("open");
          }}
        >
          Wskaż miejsce na mapie
        </button>
        <p className="text-mini text-mute">
          Kliknij na mapie, aby dodać przystanek do trasy. Nie zmienia to oficjalnej bazy GTFS.
        </p>
        <div className="grid max-h-44 overflow-y-auto">
          {stops
            .filter((s) => s.name.toLowerCase().includes(name.trim().toLowerCase()))
            .map((s) => (
              <button
                type="button"
                key={s.stopId}
                className="border-t border-line p-2 text-left"
                onClick={() => onAdd(s)}
              >
                + {s.name}
              </button>
            ))}
        </div>
      </div>
    </details>
  );
}
