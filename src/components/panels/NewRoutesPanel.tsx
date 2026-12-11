import { useState } from "react";
import type { NewRouteRecord } from "../../lib/types";
import { Button, EmptyState, FieldLabel } from "../UI";

const KEY = "mapplaner.new-routes.v1";
function loadLocal(): NewRouteRecord[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]") as NewRouteRecord[];
  } catch {
    return [];
  }
}
function saveLocal(routes: NewRouteRecord[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(routes));
  } catch {
    /* ignore */
  }
}
function slugify(): string {
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  let s = "";
  for (let i = 0; i < 12; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}

export function NewRoutesPanel() {
  const [routes, setRoutes] = useState<NewRouteRecord[]>(loadLocal);
  const [line, setLine] = useState("");
  const [label, setLabel] = useState("");
  const [pointsText, setPointsText] = useState("");

  const create = () => {
    if (!line.trim() || !label.trim()) return;
    const points = pointsText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [lat, lon] = l.split(",").map(Number);
        return { name: "", lat, lon };
      })
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
    if (points.length < 2) return;
    const record: NewRouteRecord = {
      slug: slugify(),
      groupName: "Nowe trasy (nieautoryzowane)",
      line: line.trim(),
      label: label.trim(),
      note: "",
      status: "nieautoryzowana",
      points,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const next = [record, ...routes];
    setRoutes(next);
    saveLocal(next);
    setLine("");
    setLabel("");
    setPointsText("");
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Nowe trasy</p>
      <p className="text-mini text-slate-400">
        Podgląd „Nowa trasa (nieautoryzowana)”. Zapis wspólny wymaga klucza planisty (Worker).
      </p>
      <label className="flex flex-col gap-1">
        <FieldLabel>Linia</FieldLabel>
        <input
          value={line}
          onChange={(e) => setLine(e.target.value)}
          className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-3"
          aria-label="Numer linii"
          placeholder="np. N1"
        />
      </label>
      <label className="flex flex-col gap-1">
        <FieldLabel>Nazwa</FieldLabel>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-3"
          aria-label="Nazwa trasy"
        />
      </label>
      <label className="flex flex-col gap-1">
        <FieldLabel>Punkty (lat,lon)</FieldLabel>
        <textarea
          value={pointsText}
          onChange={(e) => setPointsText(e.target.value)}
          rows={3}
          className="rounded-[10px] border border-white/15 bg-white/5 px-3 py-2 text-mini"
          aria-label="Punkty nowej trasy"
        />
      </label>
      <Button variant="primary" onClick={create}>
        Utwórz trasę lokalnie
      </Button>
      {routes.length === 0 ? (
        <EmptyState title="Brak nowych tras" hint="Utwórz pierwszą trasę powyżej." />
      ) : (
        <ul className="flex flex-col gap-1">
          {routes.map((r) => (
            <li
              key={r.slug}
              className="rounded-[8px] border border-white/10 bg-white/5 px-2 py-2 text-mini"
            >
              <span className="font-bold">{r.line}</span> · {r.label} ·{" "}
              <span className="text-slate-400">/{r.slug}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
