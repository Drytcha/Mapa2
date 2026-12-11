import { useEffect, useState } from "react";
import { ensureGtfsSeeded, getGtfsStore, getGtfsLines } from "../../lib/engine/gtfsStore";
import type { GtfsLineItem } from "../../lib/types";
import { EmptyState } from "../UI";

export function LinesPanel({ onShowLine }: { onShowLine: (line: string) => void }) {
  const [lines, setLines] = useState<GtfsLineItem[]>([]);
  useEffect(() => {
    void ensureGtfsSeeded().then((store) => {
      const s = store ?? getGtfsStore();
      if (s) setLines(getGtfsLines(s));
    });
  }, []);
  if (lines.length === 0)
    return (
      <div className="p-3">
        <EmptyState title="Brak linii" hint="Pobieram rozkład GTFS…" />
      </div>
    );
  return (
    <div className="flex flex-col gap-2 p-3">
      <p className="text-lg2 font-bold">Linie autobusowe</p>
      <ul className="flex flex-col gap-1">
        {lines.map((l) => (
          <li key={l.line}>
            <button
              type="button"
              onClick={() => onShowLine(l.line)}
              className="flex w-full items-center justify-between rounded-[8px] border border-white/10 bg-white/5 px-2 py-2 hover:bg-white/10"
            >
              <span className="font-bold" style={{ color: l.color }}>
                {l.line}
              </span>
              <span className="text-mini text-slate-400">
                {l.trips} kursów · {l.variants} wariantów
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
