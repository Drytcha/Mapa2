import { useEffect, useState } from "react";
import { loadHistoryRecords } from "../../lib/core/storage";
import { downloadText } from "../../lib/engine/dutyRoster";
import { EmptyState, Button } from "../UI";

interface HistoryRecord {
  dateId?: string;
  hour?: number;
  line?: string;
  brigade?: string;
  vehicleId?: string;
  destination?: string;
  maxDelayMin?: number | null;
  firstSeenMs?: number;
  lastSeenMs?: number;
}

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
  return "\uFEFF" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
}

export function HistoryPanel() {
  const [records, setRecords] = useState<HistoryRecord[]>([]);
  const [filter, setFilter] = useState("");
  useEffect(() => {
    void loadHistoryRecords().then((r) => setRecords(r as HistoryRecord[]));
  }, []);
  const filtered = records.filter(
    (r) =>
      !filter ||
      String(r.line || "").includes(filter) ||
      String(r.vehicleId || "").includes(filter) ||
      String(r.brigade || "").includes(filter),
  );
  return (
    <div className="flex flex-col gap-3 p-3">
      <div>
        <p className="text-lg2 font-bold">Historia kursów</p>
        <p className="text-tiny text-slate-500">
          Tylko brygady potwierdzone (confirmed) — hipotezy GPS nie trafiają do historii. Klucz:
          data | wóz | kurs.
        </p>
      </div>
      <input
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filtr linii, wozu lub brygady"
        aria-label="Filtr historii"
        className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
      />
      {filtered.length === 0 ? (
        <EmptyState
          title="Brak historii"
          hint="Historia zapisuje się automatycznie, gdy aplikacja widzi autobusy na żywo (tylko brygady potwierdzone)."
        />
      ) : (
        <>
          <ul className="flex flex-col gap-1">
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
                {r.destination ? <span className="text-slate-400"> → {r.destination}</span> : null}
              </li>
            ))}
          </ul>
          <Button variant="secondary" onClick={() => downloadText("historia.csv", toCsv(filtered))}>
            Eksport historii (CSV)
          </Button>
        </>
      )}
    </div>
  );
}
