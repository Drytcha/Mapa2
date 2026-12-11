import { useEffect, useState } from "react";
import { ensureGtfsSeeded, getGtfsStore } from "../../lib/engine/gtfsStore";
import { getDutyCatalog } from "../../lib/engine/dutyRoster";
import { serviceDateId, formatClock } from "../../lib/core/time";
import type { BrigadeItem } from "../../lib/types";
import { EmptyState } from "../UI";

export function MileagePanel() {
  const [items, setItems] = useState<BrigadeItem[]>([]);
  const [fromHour, setFromHour] = useState(0);
  const [toHour, setToHour] = useState(24);
  useEffect(() => {
    void ensureGtfsSeeded().then((store) => {
      const s = store ?? getGtfsStore();
      if (s) setItems(getDutyCatalog(s, serviceDateId(Date.now())));
    });
  }, []);
  const inRange = items.filter((i) => {
    const h = new Date(i.firstMs).getHours();
    return h >= fromHour && h < toHour;
  });
  const totalKm = inRange.reduce((a, i) => a + i.km, 0);
  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Kalkulator km kursówki</p>
      <div className="flex gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-tiny uppercase text-slate-400">Od godziny</span>
          <input
            type="number"
            min={0}
            max={24}
            value={fromHour}
            onChange={(e) => setFromHour(Number(e.target.value))}
            className="ctl-h-9 w-20 rounded-[10px] border border-white/15 bg-white/5 px-2"
            aria-label="Od godziny"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-tiny uppercase text-slate-400">Do godziny</span>
          <input
            type="number"
            min={0}
            max={24}
            value={toHour}
            onChange={(e) => setToHour(Number(e.target.value))}
            className="ctl-h-9 w-20 rounded-[10px] border border-white/15 bg-white/5 px-2"
            aria-label="Do godziny"
          />
        </label>
      </div>
      <p className="text-body">
        Razem: <strong>{totalKm.toFixed(1)} km</strong> w {inRange.length} brygadach
      </p>
      {inRange.length === 0 ? (
        <EmptyState title="Brak brygad w przedziale" hint="Zmień zakres godzin." />
      ) : (
        <ul className="flex flex-col gap-1">
          {inRange.slice(0, 50).map((i) => (
            <li
              key={i.duty}
              className="flex justify-between rounded-[8px] border border-white/10 bg-white/5 px-2 py-2 text-mini"
            >
              <span>
                {i.duty} · linia {i.line}
              </span>
              <span>
                {formatClock(i.firstMs)}–{formatClock(i.lastMs)} · {i.km} km
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
