import { useEffect, useRef, useState } from "react";
import {
  ensureGtfsSeeded,
  getGtfsStore,
  getGtfsLines,
  getLineRouteGeometry,
  getLineStops,
  gtfsScheduleSnapshots,
} from "../../lib/engine/gtfsStore";
import { parseGtfsArchive } from "../../lib/engine/gtfsArchiveParser";
import { routeQualityAudit, scheduleDiff, buildScheduleDiffCsv } from "../../lib/engine/routeAudit";
import { buildCustomGtfs } from "../../lib/engine/customGtfsBuilder";
import { downloadText } from "../../lib/engine/dutyRoster";
import { distanceM } from "../../lib/core/geo";
import { serviceDateId } from "../../lib/core/time";
import type { GtfsLineItem, RouteQualityIssue, ScheduleDiffResult } from "../../lib/types";
import { useRolePreferences } from "../../lib/stores/rolePreferences";
import { Button, EmptyState, FieldLabel, Pill } from "../UI";

export function LinesPanel({ onShowLine }: { onShowLine: (line: string) => void }) {
  // Audyt tras (błędy/ostrzeżenia geometrii) — wyłącznie dla planisty.
  const role = useRolePreferences((s) => s.role);
  const [lines, setLines] = useState<GtfsLineItem[]>([]);
  const [auditLine, setAuditLine] = useState<string | null>(null);
  const [issues, setIssues] = useState<RouteQualityIssue[]>([]);
  const [diff, setDiff] = useState<ScheduleDiffResult | null>(null);
  const [diffMsg, setDiffMsg] = useState<string | null>(null);
  const [cmpFileName, setCmpFileName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [bLine, setBLine] = useState("");
  const [bHeadsign, setBHeadsign] = useState("");
  const [bDate, setBDate] = useState(() => serviceDateId(Date.now()));
  const [bStops, setBStops] = useState("Rynek;50.7698,16.2812\nGaleria;50.7705,16.2848");
  const [bMsg, setBMsg] = useState<string | null>(null);

  useEffect(() => {
    void ensureGtfsSeeded().then((store) => {
      const s = store ?? getGtfsStore();
      if (s) setLines(getGtfsLines(s));
    });
  }, []);

  const runAudit = (line: string) => {
    const store = getGtfsStore();
    if (!store) return;
    if (auditLine === line) {
      setAuditLine(null);
      setIssues([]);
      return;
    }
    const path = getLineRouteGeometry(store, line);
    const stops = getLineStops(store, line);
    let expected = 0;
    for (let i = 1; i < stops.length; i++) {
      expected += distanceM([stops[i - 1].lat, stops[i - 1].lon], [stops[i].lat, stops[i].lon]);
    }
    setAuditLine(line);
    setIssues(
      routeQualityAudit({
        stops,
        path,
        expectedLengthKm: stops.length > 1 ? expected / 1000 : undefined,
      }),
    );
  };

  const compareSchedule = async (file: File) => {
    setCmpFileName(file.name);
    setDiff(null);
    setDiffMsg(null);
    try {
      const store = (await ensureGtfsSeeded()) ?? getGtfsStore();
      if (!store) {
        setDiffMsg("Brak lokalnego rozkładu do porównania.");
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const incoming = parseGtfsArchive(bytes);
      const date = serviceDateId(Date.now());
      const result = scheduleDiff(
        gtfsScheduleSnapshots(store, date),
        gtfsScheduleSnapshots(incoming, date),
      );
      setDiff(result);
      setDiffMsg(
        `Porównano: +${result.totalAdded} / −${result.totalRemoved} / ~${result.totalChanged} kursów.`,
      );
    } catch {
      setDiffMsg("Nie udało się sparsować paczki — to poprawny plik .zip GTFS?");
    }
  };

  const downloadBuilderZip = () => {
    const stops = bStops
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [name, coords] = l.split(";");
        const [lat, lon] = (coords ?? "").split(",").map(Number);
        return { name: (name ?? "").trim(), lat, lon };
      })
      .filter((s) => s.name && Number.isFinite(s.lat) && Number.isFinite(s.lon));
    const { zip, errors } = buildCustomGtfs({
      line: bLine,
      headsign: bHeadsign || bLine,
      path: stops.map((s) => [s.lat, s.lon] as [number, number]),
      stops,
      serviceDate: bDate,
    });
    if (!zip) {
      setBMsg(errors.join(" "));
      return;
    }
    const blob = new Blob([zip as unknown as BlobPart], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gtfs-${bLine.trim() || "linia"}.zip`;
    a.click();
    URL.revokeObjectURL(url);
    setBMsg(`Zapisano paczkę GTFS dla linii ${bLine.trim()} (${stops.length} przystanków).`);
  };

  if (lines.length === 0)
    return (
      <div className="p-3">
        <EmptyState title="Brak linii" hint="Pobieram rozkład GTFS…" />
      </div>
    );
  return (
    <div className="flex flex-col gap-3 p-3">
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
            {role === "planner" && (
              <div className="mt-1 flex gap-1">
                <Button variant="secondary" onClick={() => runAudit(l.line)}>
                  {auditLine === l.line ? "Ukryj audyt" : "Audyt trasy"}
                </Button>
              </div>
            )}
            {role === "planner" && auditLine === l.line && (
              <div className="mb-1 rounded-[8px] border border-white/10 bg-white/5 p-2">
                {issues.length === 0 ? (
                  <p className="text-mini text-emerald-300">
                    Brak zastrzeżeń — geometria i przystanki są spójne.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {issues.map((iss, i) => (
                      <li key={i} className="text-mini">
                        <Pill
                          className={
                            iss.severity === "error"
                              ? "border-red-500/40 text-red-300"
                              : "border-amber-500/40 text-amber-300"
                          }
                        >
                          {iss.severity === "error" ? "błąd" : "ostrzeżenie"}
                        </Pill>{" "}
                        {iss.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      {/* Diff rozkładu (5.10) — audyt, wyłącznie dla planisty. */}
      {role === "planner" && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-white/10 bg-white/5 p-3">
          <p className="text-body font-semibold">Porównaj rozkład (diff)</p>
          <p className="text-tiny text-slate-500">
            Wczytaj drugą paczkę .zip GTFS — porównamy kursy dnia rozkładowego (dodane/usunięte/
            zmienione).
          </p>
          <input
            ref={fileRef}
            type="file"
            accept=".zip"
            aria-label="Paczka GTFS do porównania"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void compareSchedule(f);
            }}
            className="text-mini"
          />
          {cmpFileName && <p className="text-mini text-slate-400">Plik: {cmpFileName}</p>}
          {diffMsg && <p className="text-mini text-slate-300">{diffMsg}</p>}
          {diff && (
            <>
              <ul className="flex flex-col gap-1">
                {diff.lines.slice(0, 30).map((l) => (
                  <li key={l.line} className="flex justify-between text-mini">
                    <span className="font-semibold">{l.line}</span>
                    <span className="text-slate-400">
                      +{l.added} −{l.removed} ~{l.changed} · bez zmian {l.unchanged}
                    </span>
                  </li>
                ))}
              </ul>
              <Button
                variant="secondary"
                onClick={() => downloadText("roznica-rozkladu.csv", buildScheduleDiffCsv(diff))}
              >
                Pobierz diff (CSV)
              </Button>
            </>
          )}
        </div>
      )}

      {/* Kreator własnej linii GTFS (5.10) */}
      <div className="flex flex-col gap-2 rounded-[10px] border border-white/10 bg-white/5 p-3">
        <button
          type="button"
          onClick={() => setBuilderOpen((v) => !v)}
          className="flex items-center justify-between text-body font-semibold"
          aria-expanded={builderOpen}
        >
          Kreator własnej linii (ZIP GTFS)
          <span className="text-slate-400">{builderOpen ? "▾" : "▸"}</span>
        </button>
        {builderOpen && (
          <div className="flex flex-col gap-2">
            <label className="flex flex-col gap-1">
              <FieldLabel>Oznaczenie linii (np. N1)</FieldLabel>
              <input
                value={bLine}
                onChange={(e) => setBLine(e.target.value)}
                className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
                aria-label="Oznaczenie linii kreatora"
              />
            </label>
            <label className="flex flex-col gap-1">
              <FieldLabel>Kierunek (headsign)</FieldLabel>
              <input
                value={bHeadsign}
                onChange={(e) => setBHeadsign(e.target.value)}
                placeholder="np. Rynek – Biały Kamień"
                className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
                aria-label="Kierunek"
              />
            </label>
            <label className="flex flex-col gap-1">
              <FieldLabel>Dzień usługi</FieldLabel>
              <input
                type="date"
                value={bDate}
                onChange={(e) => setBDate(e.target.value)}
                className="ctl-h-9 rounded-[8px] border border-white/15 bg-white/5 px-2 text-mini"
                aria-label="Dzień usługi"
              />
            </label>
            <label className="flex flex-col gap-1">
              <FieldLabel>Przystanki — „Nazwa;lat,lon” (jeden w linii)</FieldLabel>
              <textarea
                value={bStops}
                onChange={(e) => setBStops(e.target.value)}
                rows={4}
                className="rounded-[8px] border border-white/15 bg-white/5 px-2 py-1 text-mini"
                aria-label="Przystanki kreatora"
              />
            </label>
            <Button variant="secondary" onClick={downloadBuilderZip}>
              Pobierz paczkę GTFS (ZIP)
            </Button>
            {bMsg && <p className="text-mini text-slate-300">{bMsg}</p>}
            <p className="text-tiny text-slate-500">
              Paczka zawiera agency/stops/routes/trips/stop_times/calendar/shapes — importuj ją do
              własnych testów rozkładu.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
