import { useEffect, useMemo, useState } from "react";
import { loadHistoryRecords } from "../../lib/core/storage";
import type { LiveTrafficSummary } from "../../lib/types";
import { Pill } from "../UI";

interface HistoryRecord {
  dateId?: string;
  hour?: number;
  line?: string;
  vehicleId?: string;
  maxDelayMin?: number | null;
}

const DELAY_BUCKETS: Array<{ label: string; test: (d: number) => boolean }> = [
  { label: "≤ −5 min", test: (d) => d <= -5 },
  { label: "−5…0", test: (d) => d > -5 && d <= 0 },
  { label: "0…3", test: (d) => d > 0 && d <= 3 },
  { label: "3…10", test: (d) => d > 3 && d <= 10 },
  { label: "> 10", test: (d) => d > 10 },
];

export function AnalyticsPanel({ summary }: { summary: LiveTrafficSummary | null }) {
  const [records, setRecords] = useState<HistoryRecord[]>([]);
  useEffect(() => {
    void loadHistoryRecords().then((r) => setRecords(r as HistoryRecord[]));
  }, []);

  const stats = useMemo(() => {
    const withDelay = records.filter(
      (r) => typeof r.maxDelayMin === "number" && Number.isFinite(r.maxDelayMin),
    );
    const delays = withDelay.map((r) => r.maxDelayMin as number);
    const avg = delays.length ? delays.reduce((s, d) => s + d, 0) / delays.length : null;
    const max = delays.length ? Math.max(...delays) : null;
    const onTime = delays.filter((d) => d <= 0).length;
    const slight = delays.filter((d) => d > 0 && d <= 3).length;
    const late = delays.filter((d) => d > 3).length;
    const buckets = DELAY_BUCKETS.map((b) => ({
      label: b.label,
      count: delays.filter(b.test).length,
    }));
    const byHour = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      count: records.filter((r) => r.hour === h).length,
    }));
    return {
      trips: records.length,
      vehicles: new Set(records.map((r) => r.vehicleId)).size,
      avg,
      max,
      onTime,
      slight,
      late,
      measured: delays.length,
      buckets,
      byHour,
    };
  }, [records]);

  const maxBucket = Math.max(1, ...stats.buckets.map((b) => b.count));
  const maxHour = Math.max(1, ...stats.byHour.map((h) => h.count));

  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Analityka opóźnień</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-tiny uppercase text-slate-400">Wozów na żywo</p>
          <p className="text-xl2 font-bold">{summary?.totalVehicles ?? "—"}</p>
        </div>
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-tiny uppercase text-slate-400">Śr. opóźnienie (żywo)</p>
          <p className="text-xl2 font-bold">
            {summary ? `${Math.round(summary.avgDelaySeconds / 60)} min` : "—"}
          </p>
        </div>
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-tiny uppercase text-slate-400">Maks. opóźnienie (żywo)</p>
          <p className="text-xl2 font-bold">
            {summary ? `${Math.round(summary.maxDelaySeconds / 60)} min` : "—"}
          </p>
        </div>
        <div className="rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-tiny uppercase text-slate-400">Kursów w historii</p>
          <p className="text-xl2 font-bold">{stats.trips}</p>
        </div>
      </div>
      <Pill>Korki: {summary?.congestionLevel ?? "—"}</Pill>

      {stats.measured > 0 ? (
        <>
          <div className="grid grid-cols-3 gap-2 text-mini">
            <div className="rounded-[8px] border border-emerald-500/30 bg-emerald-500/5 p-2">
              <p className="text-tiny text-slate-400">Na czas (≤ 0)</p>
              <p className="font-bold text-emerald-300">{stats.onTime}</p>
            </div>
            <div className="rounded-[8px] border border-amber-500/30 bg-amber-500/5 p-2">
              <p className="text-tiny text-slate-400">Lekko (0–3)</p>
              <p className="font-bold text-amber-300">{stats.slight}</p>
            </div>
            <div className="rounded-[8px] border border-red-500/30 bg-red-500/5 p-2">
              <p className="text-tiny text-slate-400">Późno (&gt; 3)</p>
              <p className="font-bold text-red-300">{stats.late}</p>
            </div>
          </div>

          <div>
            <p className="text-mini font-medium">
              Rozkład opóźnień (histogram z historii, n = {stats.measured})
            </p>
            <div className="mt-1 flex h-24 items-end gap-1">
              {stats.buckets.map((b) => (
                <div key={b.label} className="flex flex-1 flex-col items-center gap-1">
                  <div
                    className="w-full rounded-t bg-emerald-500/70"
                    style={{ height: `${Math.max(4, (b.count / maxBucket) * 100)}%` }}
                    title={`${b.count} kursów`}
                  />
                  <span className="text-3xs text-slate-500">{b.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="text-mini font-medium">Rekordy historii wg godziny (Europe/Warsaw)</p>
            <div className="mt-1 flex h-20 items-end gap-px">
              {stats.byHour.map((h) => (
                <div
                  key={h.hour}
                  className="flex-1 rounded-t bg-sky-500/70"
                  style={{ height: `${Math.max(2, (h.count / maxHour) * 100)}%` }}
                  title={`${h.hour}:00 — ${h.count} rekordów`}
                />
              ))}
            </div>
            <div className="flex justify-between text-3xs text-slate-500">
              <span>00</span>
              <span>06</span>
              <span>12</span>
              <span>18</span>
              <span>23</span>
            </div>
          </div>

          <p className="text-mini text-slate-400">
            Średnie opóźnienie z historii:{" "}
            <strong className="text-slate-200">{stats.avg?.toFixed(1)} min</strong> · maks:{" "}
            <strong className="text-slate-200">{stats.max} min</strong> · wozów w danych:{" "}
            {stats.vehicles}. Wykresy liczone z lokalnej IndexedDB (tylko brygady potwierdzone).
          </p>
        </>
      ) : (
        <p className="text-mini text-slate-400">
          Brak zmierzonych opóźnień w historii — pojawią się po tym, jak aplikacja zobaczy autobusy
          z potwierdzoną brygadą i pomiarem opóźnienia.
        </p>
      )}
    </div>
  );
}
