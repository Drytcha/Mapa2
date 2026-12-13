import { useCallback, useEffect, useState } from "react";
import { Download, GitCompareArrows } from "lucide-react";
import {
  feedHistoryBase,
  listFeedVersions,
  fetchFeedVersionStore,
  diffFeedStores,
  formatFeedDiff,
  type FeedHistoryManifest,
  type FeedDiff,
} from "../../lib/feedHistory";
import { Button, ErrorState } from "../UI";

function fmtBytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} kB`;
}

function fmtDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("pl-PL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/**
 * Historia wersji rozkładu: archiwum GTFS (scripts/gtfs-updates.mjs, snapshot
 * co6h przy zmianie treści) — lista zapisanych wersji, pobranie paczki i
 * porównanie dwóch wersji (co się zmieniło: linie, kursy, przystanki, usługi).
 */
export function FeedHistoryPanel() {
  const [manifest, setManifest] = useState<FeedHistoryManifest | null>(null);
  const [sourceId, setSourceId] = useState("walbrzych-full");
  const [verA, setVerA] = useState("");
  const [verB, setVerB] = useState("");
  const [diff, setDiff] = useState<{
    labelA: string;
    labelB: string;
    text: string;
    data: FeedDiff;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applySource = useCallback((m: FeedHistoryManifest, id: string) => {
    const versions = m.sources[id]?.versions ?? [];
    setVerB(versions[0]?.name ?? "");
    setVerA(versions[1]?.name ?? versions[0]?.name ?? "");
    setDiff(null);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const m = await listFeedVersions();
        if (!alive) return;
        setManifest(m);
        const ids = Object.keys(m.sources);
        const preferred = ids.includes("walbrzych-full") ? "walbrzych-full" : (ids[0] ?? "");
        setSourceId(preferred);
        applySource(m, preferred);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Nie udało się wczytać historii.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [applySource]);

  const versions = manifest?.sources[sourceId]?.versions ?? [];

  const compare = async () => {
    if (!verA || !verB) return;
    setBusy(true);
    setError(null);
    setDiff(null);
    try {
      const [storeA, storeB] = await Promise.all([
        fetchFeedVersionStore(sourceId, verA),
        fetchFeedVersionStore(sourceId, verB),
      ]);
      const data = diffFeedStores(storeA, storeB);
      setDiff({
        labelA: verA.replace(/\.zip$/, ""),
        labelB: verB.replace(/\.zip$/, ""),
        text: formatFeedDiff(data, verA.replace(/\.zip$/, ""), verB.replace(/\.zip$/, "")),
        data,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Porównanie nie powiodło się.");
    } finally {
      setBusy(false);
    }
  };

  const downloadReport = () => {
    if (!diff) return;
    const blob = new Blob([diff.text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `zmiany-rozkladu-${diff.labelA}-vs-${diff.labelB}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-3 p-3">
      <div>
        <p className="text-lg2 font-bold">Historia rozkładu</p>
        <p className="text-mini text-slate-400">
          Archiwum wersji GTFS — każda zmiana treści paczki jest zapisywana (snapshot co6h). Możesz
          pobrać dowolną wersję i porównać, co się zmieniło między jedną a drugą.
        </p>
      </div>

      {error && <ErrorState message={error} onRetry={() => void compare()} />}
      {!manifest && !error && <p className="text-mini text-slate-400">Ładowanie historii…</p>}

      {manifest && (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-2xs text-slate-400">Źródło rozkładu</span>
            <select
              value={sourceId}
              onChange={(e) => {
                setSourceId(e.target.value);
                applySource(manifest, e.target.value);
              }}
              className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-2 text-body"
            >
              {Object.keys(manifest.sources).map((id) => (
                <option key={id} value={id}>
                  {id} ({manifest.sources[id].versions.length}{" "}
                  {manifest.sources[id].versions.length === 1 ? "wersja" : "wersji"})
                </option>
              ))}
            </select>
          </label>
          <p className="text-2xs text-slate-500">
            {manifest.sources[sourceId]?.origin} — ostatnia aktualizacja archiwum:{" "}
            {manifest.updated ? fmtDate(manifest.updated) : "—"}
          </p>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-2xs text-slate-400">Wersja A (starsza)</span>
              <select
                value={verA}
                onChange={(e) => setVerA(e.target.value)}
                className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-2 text-mini"
              >
                {versions.map((v) => (
                  <option key={v.name} value={v.name}>
                    {fmtDate(v.fetchedAt)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-2xs text-slate-400">Wersja B (nowsza)</span>
              <select
                value={verB}
                onChange={(e) => setVerB(e.target.value)}
                className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-2 text-mini"
              >
                {versions.map((v) => (
                  <option key={v.name} value={v.name}>
                    {fmtDate(v.fetchedAt)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex gap-2">
            <Button onClick={() => void compare()} disabled={busy || !verA || !verB}>
              <GitCompareArrows size={14} className="mr-1 inline" />
              {busy ? "Porównywanie…" : "Porównaj wersje"}
            </Button>
            {diff && (
              <Button variant="secondary" onClick={downloadReport}>
                <Download size={14} className="mr-1 inline" />
                Pobierz raport
              </Button>
            )}
          </div>

          {diff && (
            <div
              className="rounded-[10px] border border-white/10 bg-white/5 p-3"
              data-testid="feed-diff"
            >
              <p className="text-body font-semibold">
                Zmiany: {diff.labelA} → {diff.labelB}
              </p>
              <div className="mt-2 flex flex-wrap gap-3">
                <table className="text-mini">
                  <thead>
                    <tr className="text-2xs text-slate-400">
                      <th className="pr-3 text-left">Statystyka</th>
                      <th className="pr-3 text-right">A</th>
                      <th className="pr-3 text-right">B</th>
                      <th className="text-right">Δ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diff.data.stats.map((s) => (
                      <tr key={s.key}>
                        <td className="pr-3">{s.key}</td>
                        <td className="pr-3 text-right">{s.before ?? "—"}</td>
                        <td className="pr-3 text-right">{s.after ?? "—"}</td>
                        <td
                          className={`text-right ${
                            s.before != null && s.after != null && s.after !== s.before
                              ? "text-amber-400"
                              : "text-slate-500"
                          }`}
                        >
                          {s.before != null && s.after != null
                            ? `${s.after - s.before >= 0 ? "+" : ""}${s.after - s.before}`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-2xs text-slate-300">
                {diff.text}
              </pre>
            </div>
          )}

          <div className="rounded-[10px] border border-white/10 bg-white/5 p-2">
            <p className="text-2xs text-slate-400">Zapisane wersje (kliknij, aby pobrać paczkę)</p>
            <ul className="mt-1 flex flex-col gap-1">
              {versions.map((v) => (
                <li key={v.name} className="flex items-center justify-between gap-2 text-mini">
                  <span>
                    {fmtDate(v.fetchedAt)}{" "}
                    <span className="text-2xs text-slate-500">
                      · linie {v.stats.routes ?? "?"} · kursy {v.stats.trips ?? "?"} · przystanki{" "}
                      {v.stats.stops ?? "?"} · {fmtBytes(v.bytes)}
                    </span>
                  </span>
                  <a
                    href={`${feedHistoryBase()}/${sourceId}/${v.name}`}
                    download={v.name}
                    className="flex items-center gap-1 rounded border border-white/15 px-2 py-0.5 text-2xs text-slate-200 hover:bg-white/10"
                    aria-label={`Pobierz wersję ${v.name}`}
                  >
                    <Download size={11} /> Pobierz
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
