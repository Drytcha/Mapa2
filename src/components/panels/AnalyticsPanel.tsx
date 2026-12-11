import { useEffect, useState } from "react";
import { loadHistoryRecords } from "../../lib/core/storage";
import type { LiveTrafficSummary } from "../../lib/types";
import { Pill } from "../UI";

export function AnalyticsPanel({ summary }: { summary: LiveTrafficSummary | null }) {
  const [historyCount, setHistoryCount] = useState(0);
  useEffect(() => {
    void loadHistoryRecords().then((r) => setHistoryCount(r.length));
  }, []);
  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Analityka opóźnień</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-tiny uppercase text-slate-400">Wozów na żywo</p>
          <p className="text-xl2 font-bold">{summary?.totalVehicles ?? "—"}</p>
        </div>
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-tiny uppercase text-slate-400">Śr. opóźnienie</p>
          <p className="text-xl2 font-bold">
            {summary ? `${Math.round(summary.avgDelaySeconds / 60)} min` : "—"}
          </p>
        </div>
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-tiny uppercase text-slate-400">Maks. opóźnienie</p>
          <p className="text-xl2 font-bold">
            {summary ? `${Math.round(summary.maxDelaySeconds / 60)} min` : "—"}
          </p>
        </div>
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-tiny uppercase text-slate-400">Punktualność</p>
          <p className="text-xl2 font-bold">
            {summary && summary.totalVehicles
              ? `${Math.round((summary.onTimeCount / Math.max(1, summary.onTimeCount + summary.delayedCount)) * 100)}%`
              : "—"}
          </p>
        </div>
      </div>
      <Pill>Korki: {summary?.congestionLevel ?? "—"}</Pill>
      <p className="text-mini text-slate-400">
        Rekordów historii lokalnej: {historyCount}. Źródło: IndexedDB (dane zbierane w trakcie
        używania) + opcjonalny Worker D1.
      </p>
      <div>
        <p className="text-mini font-medium">Rozkład opóźnień (wizualizacja)</p>
        <div className="mt-1 flex h-24 items-end gap-1">
          {[10, 25, 40, 30, 55, 70, 45, 20].map((h, i) => (
            <div
              key={i}
              className="flex-1 rounded-t bg-emerald-500/70"
              style={{ height: `${h}%` }}
              title={`${h}%`}
            />
          ))}
        </div>
        <p className="text-tiny text-slate-500">
          Wykres poglądowy — pełna heatmapa godzin w wersji z historią D1.
        </p>
      </div>
    </div>
  );
}
