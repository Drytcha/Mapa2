import { useEffect, useRef, useState } from "react";
import {
  type ScheduleDiffResult,
  type TripDiffItem,
  type DiffStop,
  type ScheduleTripSnapshot,
} from "@/lib/engine/scheduleDiff";
import { minutesToClock } from "@/lib/core/time";

function points(t: ScheduleTripSnapshot | null) {
  return t?.path?.length
    ? t.path
    : (t?.stops ?? []).filter((s) => s.lat && s.lon).map((s): [number, number] => [s.lat, s.lon]);
}
function changed(a: DiffStop, b?: DiffStop) {
  return (
    !b ||
    a.id !== b.id ||
    a.name !== b.name ||
    a.lat !== b.lat ||
    a.lon !== b.lon ||
    a.arrival !== b.arrival ||
    a.departure !== b.departure
  );
}
function describe(s?: DiffStop) {
  return s
    ? `${s.name} (${s.id}) · ${minutesToClock(s.arrival)} / ${minutesToClock(s.departure)}`
    : "—";
}
function TripMap({ item }: { item: TripDiffItem }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    let map: import("leaflet").Map | undefined;
    void import("leaflet").then((L) => {
      if (!active || !el.current) return;
      const a = points(item.oldTrip),
        b = points(item.newTrip);
      if (!a.length && !b.length) return;
      map = L.map(el.current, { scrollWheelZoom: false }).fitBounds(L.latLngBounds([...a, ...b]), {
        padding: [14, 14],
        maxZoom: 17,
      });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap contributors",
      }).addTo(map);
      const segments = (p: [number, number][]) => p.slice(1).map((end, i) => [p[i], end]);
      const old = segments(a),
        next = segments(b);
      const keys = new Set(old.map((s) => s.join(",")));
      L.polyline(a, { color: "#dc2626", weight: 6 }).addTo(map);
      for (const common of [true, false])
        L.polyline(
          next.filter((s) => keys.has(s.join(",")) === common),
          { color: common ? "#2563eb" : "#15803d", weight: 6 },
        ).addTo(map);
      for (const [t, other] of [
        [item.oldTrip, item.newTrip],
        [item.newTrip, item.oldTrip],
      ])
        for (const s of t?.stops ?? []) {
          if (!s.lat || !s.lon || other?.stops?.some((x) => !changed(s, x))) continue;
          const label = document.createElement("span");
          label.textContent = describe(s);
          L.circleMarker([s.lat, s.lon], { radius: 5, color: "#ea580c", fillOpacity: 1 })
            .bindTooltip(label)
            .addTo(map);
        }
    });
    return () => {
      active = false;
      map?.remove();
    };
  }, [item]);
  return <div ref={el} className="relative z-0 h-64 w-full" />;
}
export function TripComparison({ item }: { item: TripDiffItem }) {
  const [open, O] = useState(false);
  const a = item.oldTrip,
    b = item.newTrip;
  if (!a?.stops && !b?.stops) return null;
  return (
    <details className="w-full text-mini" onToggle={(e) => O(e.currentTarget.open)}>
      <summary className="cursor-pointer font-bold">
        Mapa i przystanki · {a?.operatorKey || "—"} → {b?.operatorKey || "—"}
      </summary>
      {open && (
        <>
          <TripMap item={item} />
          <p>
            Czerwony: A · zielony: B · niebieski: identyczne odcinki · pomarańczowy: zmiana
            przystanku lub czasu.
          </p>
          {((a && !a.path?.length) || (b && !b.path?.length)) && (
            <p>Brak geometrii – połączono przystanki linią prostą.</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            {[a, b].map((t, j) => (
              <div key={j}>
                <b>{j ? "B" : "A"} · przyjazd / odjazd</b>
                {t?.stops?.map((s, i) => (
                  <p
                    key={i}
                    className={changed(s, (j ? a : b)?.stops?.[i]) ? "font-bold underline" : ""}
                  >
                    {i + 1}. {describe(s)}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </details>
  );
}
export function printComparison(diff: ScheduleDiffResult) {
  const w = window.open("", "_blank");
  if (!w) return false;
  const d = w.document;
  d.title = "Porównanie GTFS";
  const style = d.createElement("style");
  style.textContent =
    "@page{size:A4 landscape;margin:12mm}body{font:12px Arial}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ccc;text-align:left;padding:5px}tr{break-inside:avoid}";
  d.head.append(style);
  const title = d.createElement("h1");
  title.textContent = `GTFS: ${diff.labelA} → ${diff.labelB}`;
  d.body.append(title);
  const t = diff.totals;
  d.body.append(
    `Dodano: ${t.addedCount} · usunięto: ${t.removedCount} · zmieniono: ${t.changedCount} · różnica: ${(t.metersDelta / 1000).toFixed(2)} km`,
  );
  const table = d.createElement("table");
  d.body.append(table);
  const head = table.createTHead().insertRow();
  for (const v of ["Linia", "Zmiana", "Kurs A", "Kurs B", "Δ km"]) {
    const th = d.createElement("th");
    th.textContent = v;
    head.append(th);
  }
  const body = table.createTBody();
  function course(c: ScheduleTripSnapshot | null) {
    return c
      ? `${minutesToClock(c.startMinutes)} ${c.firstStopName} → ${c.lastStopName} · ${c.kursowkaCode} ${c.operatorKey} · ${c.stopCount} prz.`
      : "—";
  }
  for (const x of diff.trips) {
    if (x.kind === "unchanged") continue;
    const row = body.insertRow();
    for (const v of [
      x.routeShort,
      { added: "Dodano", removed: "Usunięto", changed: "Zmieniono" }[x.kind],
      course(x.oldTrip),
      course(x.newTrip),
      (x.lengthDeltaMeters / 1000).toFixed(2),
    ])
      row.insertCell().textContent = v;
  }
  w.print();
  return true;
}
