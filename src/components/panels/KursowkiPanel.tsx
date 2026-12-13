import { useEffect, useState } from "react";
import { ensureGtfsSeeded, getGtfsStore } from "../../lib/engine/gtfsStore";
import {
  getDutyCatalog,
  getDutyDetail,
  buildBrigadesCsv,
  downloadText,
} from "../../lib/engine/dutyRoster";
import { serviceDateId, formatClock } from "../../lib/core/time";
import { exportPdf } from "../../lib/pdfExport";
import type { BrigadeItem } from "../../lib/types";
import { Button, EmptyState, ErrorState, Pill } from "../UI";

export function KursowkiPanel() {
  const [items, setItems] = useState<BrigadeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<ReturnType<typeof getDutyDetail>>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const store = (await ensureGtfsSeeded()) ?? getGtfsStore();
      if (!store) {
        setError("Nie udało się pobrać rozkładu GTFS. Sprawdź sieć i spróbuj ponownie.");
        setLoading(false);
        return;
      }
      setItems(getDutyCatalog(store, serviceDateId(Date.now())));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Błąd ładowania kursówek.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filtered = items.filter(
    (i) =>
      !filter || i.duty.toLowerCase().includes(filter.toLowerCase()) || i.line.includes(filter),
  );
  return (
    <div className="flex flex-col gap-3 p-3">
      <div>
        <p className="text-lg2 font-bold">Kursówki i brygady</p>
        <p className="text-mini text-slate-400">
          Własny roster wyprowadzony z GTFS (block_id) i sygnału GPS — bez zewnętrznych baz.
          Kursówka potwierdzona tylko z dowodu rozkładu/kursu; hipotezy GPS nie trafiają tutaj.
        </p>
      </div>
      <input
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filtruj po brygadzie lub linii (np. 15/02, 15)"
        aria-label="Filtr kursówek"
        className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
      />
      <div className="flex gap-2">
        <Button onClick={() => downloadText("kursowki.csv", buildBrigadesCsv(filtered))}>
          Eksport CSV
        </Button>
        <Button variant="secondary" onClick={() => void load()}>
          Odśwież
        </Button>
      </div>
      {loading ? (
        <p className="text-mini text-slate-400">Ładowanie kursówek…</p>
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : filtered.length === 0 ? (
        <EmptyState title="Brak kursówek" hint="Rozkład GTFS nie zawiera bloków dla tego dnia." />
      ) : (
        <ul className="flex flex-col gap-1">
          {filtered.slice(0, 300).map((i) => (
            <li key={i.duty}>
              <button
                type="button"
                onClick={async () => {
                  setSelected(i.duty);
                  const store = getGtfsStore();
                  if (store) setDetail(getDutyDetail(store, serviceDateId(Date.now()), i.duty));
                }}
                className="flex w-full items-center justify-between rounded-[8px] border border-white/10 bg-white/5 px-2 py-2 text-left hover:bg-white/10"
              >
                <span>
                  <span className="font-bold">{i.duty}</span>{" "}
                  <span className="text-mini text-slate-400">
                    linia {i.line} ·{" "}
                    {i.operator === "mzuk" ? "MZUK" : i.operator === "ska" ? "ŚKA" : "Inny"}
                  </span>
                </span>
                <span className="text-mini text-slate-400">
                  {i.trips} kursów · {i.km} km
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && detail && (
        <div className="rounded-[10px] border border-emerald-500/30 bg-emerald-500/5 p-3">
          <p className="text-body font-semibold">Brygada {detail.item.duty}</p>
          <p className="text-mini text-slate-400">
            {formatClock(detail.item.firstMs)} – {formatClock(detail.item.lastMs)} ·{" "}
            {detail.item.km} km · {detail.item.trips} kursów
          </p>
          <ul className="mt-2 flex flex-col gap-1">
            {detail.trips.slice(0, 100).map((t) => (
              <li key={t.tripId} className="flex justify-between text-mini">
                <span>
                  {t.line} → {t.headsign || "—"}
                </span>
                <span className="text-slate-400">{formatClock(t.startMs)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <Pill>Źródło: GTFS block_id</Pill>
            <Button
              variant="secondary"
              onClick={() =>
                downloadText(
                  `brygada-${detail.item.duty.replace("/", "-")}.csv`,
                  buildBrigadesCsv([detail.item]),
                )
              }
            >
              CSV brygady
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                void exportPdf({
                  filename: `brygada-${detail.item.duty.replace("/", "-")}.pdf`,
                  heading: `Brygada ${detail.item.duty} — linia ${detail.item.line}`,
                  meta: [
                    `Przewoźnik: ${detail.item.operator === "mzuk" ? "MZUK" : detail.item.operator === "ska" ? "ŚKA" : "Inny"}`,
                    `Zakres: ${formatClock(detail.item.firstMs)} – ${formatClock(detail.item.lastMs)} · ${detail.item.trips} kursów · ${detail.item.km} km`,
                    `Dzień rozkładowy: ${serviceDateId(Date.now())}`,
                  ],
                  sections: [
                    {
                      title: "Kursy",
                      rows: detail.trips.map(
                        (t) =>
                          `${formatClock(t.startMs)} – ${formatClock(t.endMs)} · ${t.line} → ${t.headsign || "—"}`,
                      ),
                    },
                  ],
                  note: "Wygenerowano z własnego rostera MapPlaner (GTFS block_id). Hipotezy GPS nie są tu prezentowane jako potwierdzone.",
                });
              }}
            >
              PDF brygady
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
