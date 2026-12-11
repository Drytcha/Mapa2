import { useEffect, useState } from "react";
import { loadHistoryRecords } from "../../lib/core/storage";
import { EmptyState } from "../UI";

export function HistoryPanel() {
  const [records, setRecords] = useState<Array<Record<string, unknown>>>([]);
  const [filter, setFilter] = useState("");
  useEffect(() => {
    void loadHistoryRecords().then(setRecords);
  }, []);
  const filtered = records.filter(
    (r) =>
      !filter ||
      String(r.line || "").includes(filter) ||
      String(r.vehicleId || "").includes(filter),
  );
  return (
    <div className="flex flex-col gap-3 p-3">
      <p className="text-lg2 font-bold">Historia kursów</p>
      <input
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filtr linii lub wozu"
        aria-label="Filtr historii"
        className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
      />
      {filtered.length === 0 ? (
        <EmptyState
          title="Brak historii"
          hint="Historia zapisuje się automatycznie, gdy aplikacja widzi autobusy na żywo (tylko brygady potwierdzone)."
        />
      ) : (
        <ul className="flex flex-col gap-1">
          {filtered.slice(0, 50).map((r, i) => (
            <li
              key={i}
              className="rounded-[8px] border border-white/10 bg-white/5 px-2 py-2 text-mini"
            >
              <span className="font-bold">{String(r.line || "")}</span> · wóz{" "}
              {String(r.vehicleId || "")} · {String(r.dateId || "")} · {String(r.brigade || "")}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
