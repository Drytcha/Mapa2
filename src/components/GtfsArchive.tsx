import { useState } from "react";
import { historyApiBase } from "@/lib/analyticsHistoryStore";
import { parseExternalGtfsZipForDiff, type ScheduleSourceArchive } from "@/lib/engine/scheduleDiff";
type Entry = {
  hash: string;
  date: string;
  version: string;
  lines: number;
  trips: number;
  stops: number;
  delta?: { lines: number; trips: number; stops: number };
};
const label = (e: Entry) =>
  `${e.version || "GTFS"} · ${new Date(e.date).toLocaleString("pl-PL")} · ${e.hash.slice(0, 8)}`;
export default function GtfsArchive({
  select,
}: {
  select: (side: "A" | "B", data: ScheduleSourceArchive) => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]),
    [busy, setBusy] = useState(false),
    [msg, setMessage] = useState(""),
    [open, setOpen] = useState(false);
  async function run(fn: (base: string) => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      const base = historyApiBase();
      if (!base) throw Error("Brak połączenia z API archiwum.");
      await fn(base + "/gtfs/");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Nie udało się wczytać danych.");
    } finally {
      setBusy(false);
    }
  }
  function load() {
    setOpen(true);
    void run(async (base) => {
      const r = await fetch(base + "index.json");
      if (!r.ok) throw Error("Katalog niedostępny. Możesz nadal wgrać ZIP ręcznie.");
      const rows: Entry[] = await r.json();
      if (!Array.isArray(rows) || rows.some((x) => !/^[a-f0-9]{64}$/.test(x.hash)))
        throw Error("Nieprawidłowy katalog.");
      setEntries(rows);
      if (!rows.length) setMessage("Brak zapisanych paczek.");
      else if (r.headers.has("X-Archive-Stale"))
        setMessage("Kopia katalogu z pamięci podręcznej – brak połączenia z GitHub.");
    });
  }
  async function read(base: string, e: Entry) {
    const r = await fetch(base + e.hash + ".zip");
    if (!r.ok) throw Error("Pobranie ZIP nie powiodło się.");
    const bytes = await r.arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    if (digest !== e.hash) throw Error("Błędna suma SHA-256 paczki.");
    const data = parseExternalGtfsZipForDiff(new Uint8Array(bytes), label(e));
    if (!data.services.length) throw Error("Brak aktywnych kursów.");
    data.id = "history:" + e.hash;
    return data;
  }
  return (
    <fieldset
      disabled={busy}
      className="max-h-[30dvh] shrink-0 overflow-y-auto border-b border-line p-2 text-mini [&_button]:rounded-lg [&_button]:border [&_button]:p-2"
    >
      <button onClick={() => (open ? setOpen(false) : load())}>
        {open ? "Zwiń archiwum" : "Archiwum GTFS"}
      </button>
      {open && (
        <>
          <button onClick={load}>Odśwież</button>
          {entries.length > 1 && (
            <button
              onClick={() =>
                run(async (base) => {
                  const a = await read(base, entries[1]);
                  const b = await read(base, entries[0]);
                  select("A", a);
                  select("B", b);
                  setOpen(false);
                })
              }
            >
              Porównaj dwie ostatnie wersje
            </button>
          )}
          <div role="status">{busy ? "Wczytywanie…" : msg}</div>
          {entries.map((e) => (
            <div className="border-t border-line py-2" key={e.hash}>
              <b>{label(e)}</b>
              <p>
                Linie: {e.lines} · Kursy: {e.trips} · Przystanki: {e.stops}
              </p>
              {e.delta && (
                <p>
                  Zmiana liczby linii / kursów / przystanków:{" "}
                  {[e.delta.lines, e.delta.trips, e.delta.stops]
                    .map((v) => (v > 0 ? "+" + v : v))
                    .join(" / ")}
                </p>
              )}
              {(["A", "B"] as const).map((side) => (
                <button
                  key={side}
                  onClick={() =>
                    run(async (base) => {
                      select(side, await read(base, e));
                      setMessage(`Wersja ${side}: ${label(e)}`);
                    })
                  }
                >
                  Ustaw {side}
                </button>
              ))}{" "}
              <a className="underline" href={`${historyApiBase()}/gtfs/${e.hash}.zip`} download>
                Pobierz ZIP
              </a>
            </div>
          ))}
        </>
      )}
    </fieldset>
  );
}
