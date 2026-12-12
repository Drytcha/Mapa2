import { useEffect, useMemo, useState } from "react";
import { loadHistoryRecords } from "../../lib/core/storage";
import { downloadText } from "../../lib/engine/dutyRoster";
import {
  recentDayIds,
  hourInRange,
  type HistoryInsightRecord,
} from "../../lib/core/historyInsights";
import { EmptyState, Button } from "../UI";
import { cn } from "../../config/classMerge";
import { HistoryStats, HistoryHeatmap, HistoryDayChart, HistoryHourFilter } from "./HistoryCharts";

type HistoryRecord = HistoryInsightRecord;

function toCsv(records: HistoryRecord[]): string {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const rows: Array<Array<string | number>> = [
    ["Data", "Godzina", "Linia", "Brygada", "Wóz", "Kierunek", "Max opóźnienie (min)"],
    ...records.map((r) => [
      r.dateId ?? "",
      r.hour ?? "",
      r.line ?? "",
      r.brigade ?? "",
      r.vehicleId ?? "",
      r.destination ?? "",
      r.maxDelayMin ?? "",
    ]),
  ];
  return "﻿" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
}

const DAY_PRESETS: Array<{ label: string; days: number | null }> = [
  { label: "7 dni", days: 7 },
  { label: "30 dni", days: 30 },
  { label: "Wszystko", days: null },
];

export function HistoryPanel() {
  const [records, setRecords] = useState<HistoryRecord[]>([]);
  const [filter, setFilter] = useState("");
  const [days, setDays] = useState<number | null>(7);
  const [hourFrom, setHourFrom] = useState(0);
  const [hourTo, setHourTo] = useState(23);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  useEffect(() => {
    void loadHistoryRecords().then((r) => setRecords(r as HistoryRecord[]));
  }, []);

  // Zakres dni + godziny + filtr tekstowy — podstawa wykresów i listy.
  const scoped = useMemo(() => {
    const window = days === null ? null : recentDayIds(days);
    const term = filter.trim().toLowerCase();
    return records.filter((r) => {
      if (window && r.dateId && !window.has(r.dateId)) return false;
      if (window && !r.dateId) return false;
      const h = r.hour;
      if (typeof h === "number" && !hourInRange(h, hourFrom, hourTo)) return false;
      if (term) {
        const hay = `${r.line ?? ""} ${r.vehicleId ?? ""} ${r.brigade ?? ""} ${r.destination ?? ""}`;
        if (!hay.toLowerCase().includes(term)) return false;
      }
      return true;
    });
  }, [records, days, hourFrom, hourTo, filter]);

  // Lista i CSV dodatkowo uwzględniają dzień wybrany kliknięciem na wykresie.
  const filtered = useMemo(
    () => (selectedDay ? scoped.filter((r) => r.dateId === selectedDay) : scoped),
    [scoped, selectedDay],
  );

  const hasAny = records.length > 0;
  const hasVisible = scoped.length > 0;

  return (
    <div className="flex flex-col gap-3 p-3">
      <div>
        <p className="text-lg2 font-bold">Historia kursów</p>
        <p className="text-tiny text-slate-500">
          Tylko brygady potwierdzone (confirmed) — hipotezy GPS nie trafiają do historii. Klucz:
          data | wóz | kurs.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="group" aria-label="Zakres dni">
          {DAY_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setDays(p.days);
                setSelectedDay(null);
              }}
              className={cn(
                "rounded-full border px-2.5 py-1 text-tiny",
                days === p.days
                  ? "border-emerald-500/60 bg-emerald-600/25 text-emerald-200"
                  : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filtr linii, wozu lub brygady"
          aria-label="Filtr historii"
          className="ctl-h-9 min-w-[180px] flex-1 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
        />
      </div>

      {!hasAny ? (
        <EmptyState
          title="Brak historii"
          hint="Historia zapisuje się automatycznie, gdy aplikacja widzi autobusy na żywo (tylko brygady potwierdzone)."
        />
      ) : (
        <>
          <HistoryStats records={scoped} />
          {!hasVisible ? (
            <EmptyState
              title="Brak wpisów dla filtrów"
              hint="Zmień zakres dni, godziny albo wyczyść filtr."
            />
          ) : (
            <>
              <HistoryHeatmap records={scoped} />
              <HistoryDayChart
                records={scoped}
                selectedDay={selectedDay}
                onSelectDay={setSelectedDay}
              />
              <HistoryHourFilter
                records={records}
                from={hourFrom}
                to={hourTo}
                onChange={(f, t) => {
                  setHourFrom(f);
                  setHourTo(t);
                  setSelectedDay(null);
                }}
              />
              {selectedDay && (
                <div className="flex items-center justify-between rounded-[10px] border border-emerald-500/30 bg-emerald-600/10 px-3 py-2 text-mini">
                  <span>
                    Pokazano dzień <b>{selectedDay}</b>.
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedDay(null)}
                    className="underline text-emerald-200"
                  >
                    Wyczyść
                  </button>
                </div>
              )}
              <ul className="flex flex-col gap-1" data-testid="history-list">
                {filtered.slice(0, 50).map((r, i) => (
                  <li
                    key={i}
                    className="rounded-[8px] border border-white/10 bg-white/5 px-2 py-2 text-mini"
                  >
                    <span className="font-bold">{String(r.line || "")}</span> · wóz{" "}
                    {String(r.vehicleId || "")} · {String(r.dateId || "")} ·{" "}
                    <span className="text-slate-300">{String(r.brigade || "")}</span>
                    {typeof r.maxDelayMin === "number" && (
                      <span
                        className={
                          r.maxDelayMin > 3
                            ? "text-red-300"
                            : r.maxDelayMin > 0
                              ? "text-amber-300"
                              : "text-emerald-300"
                        }
                      >
                        {" "}
                        {r.maxDelayMin > 0 ? `+${r.maxDelayMin}` : r.maxDelayMin} min
                      </span>
                    )}
                    {r.destination ? (
                      <span className="text-slate-400"> → {r.destination}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
              <Button
                variant="secondary"
                onClick={() => downloadText("historia.csv", toCsv(filtered))}
              >
                Eksport historii (CSV)
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}
