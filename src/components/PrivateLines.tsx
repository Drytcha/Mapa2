import { useState } from "react";
import { ensureGtfsSeeded, searchGtfsStops, getTripOrderedStops } from "@/lib/engine/gtfsStore";
import { validLine, type PrivateLine, type LineStop } from "@/lib/privateLine";
const clock = (n: number) =>
  [Math.floor(n / 60) % 24, Math.floor(n % 60)].map((v) => String(v).padStart(2, "0")).join(":");
function printLine(p: PrivateLine) {
  const w = window.open("", "_blank");
  if (!w) throw Error("Zezwól na otwieranie okien do wydruku.");
  const d = w.document;
  d.title = `Linia ${p.line} – ${p.variant}`;
  const style = d.createElement("style");
  style.textContent =
    "@page{size:A4;margin:15mm}body{font:14px Arial;color:#14322c}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:6px;border-bottom:1px solid #aaa}tr{break-inside:avoid}";
  d.head.append(style);
  const title = d.createElement("h1");
  title.textContent = d.title;
  d.body.append(
    title,
    "Projekt niezatwierdzony • " + p.stops[0].name + " → " + p.stops.at(-1)?.name,
  );
  const t = d.createElement("table");
  d.body.append(t);
  const head = t.createTHead().insertRow();
  for (const label of ["Lp.", "Przystanek", "Godzina", "Obsługa"]) {
    const th = d.createElement("th");
    th.textContent = label;
    head.append(th);
  }
  const b = t.createTBody();
  p.stops.forEach((s, i) => {
    const row = b.insertRow();
    for (const v of [String(i + 1), s.name, s.time || "—", s.sometimes ? "Czasami" : "Stała"])
      row.insertCell().textContent = v;
  });
  d.body.append("Czasami – przystanek obsługiwany tylko przez wybrane kursy.");
  w.print();
}
export default function PrivateLines({ base, initialKey }: { base: string; initialKey: string }) {
  const [key, K] = useState(initialKey),
    [list, L] = useState<Pick<PrivateLine, "id" | "line" | "variant">[] | null>(null),
    [draft, D] = useState<PrivateLine | null>(null),
    [line, N] = useState("5"),
    [trips, T] = useState<{ id: string; label: string }[]>([]),
    [query, Q] = useState(""),
    [hits, H] = useState<LineStop[]>([]),
    [msg, M] = useState(""),
    [busy, B] = useState(false),
    [dirty, F] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    B(true);
    M("");
    try {
      await fn();
    } catch (e) {
      M(e instanceof Error ? e.message : "Błąd połączenia");
    } finally {
      B(false);
    }
  };
  async function api(method = "GET", id = "", body?: PrivateLine) {
    const r = await fetch(base + "/private" + (id ? "?id=" + encodeURIComponent(id) : ""), {
      method,
      cache: "no-store",
      headers: { "x-planner-key": key.trim(), "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (!r.ok)
      throw Error(
        r.status === 401
          ? "Nieprawidłowy klucz planisty."
          : "Nie udało się wykonać operacji w bazie. Sprawdź połączenie i konfigurację Workera.",
      );
    return r.json();
  }
  function edit(stops: LineStop[]) {
    if (draft) {
      D({ ...draft, stops });
      F(true);
    }
  }
  function move(i: number, j: number) {
    if (!draft) return;
    const a = [...draft.stops];
    a.splice(j, 0, ...a.splice(i, 1));
    edit(a);
  }
  async function courses() {
    const { base: g } = await ensureGtfsSeeded();
    const rows = [...g.rawTripsById.values()]
      .filter((t) => t.routeShort === line.trim())
      .sort((a, b) => a.startMinutes - b.startMinutes)
      .map((t) => ({
        id: t.rawTripId,
        label: `${clock(t.startMinutes)} ${t.firstStopName} → ${t.lastStopName} · ${t.stopCount} prz. · ${t.serviceId} · ${t.kursowkaCode}`,
      }));
    T(rows);
    if (!rows.length) M("Brak kursów tej linii.");
  }
  async function copy(id: string) {
    const { base: g } = await ensureGtfsSeeded();
    const times = g.rawStopTimesByTrip.get(id) ?? [];
    const stops = (await getTripOrderedStops(id)).map((s) => {
      const st = times.find((t) => t.stopSequence === s.sequence);
      return {
        name: s.name,
        id: s.id,
        time: st ? clock(st.departureMinutes) : "",
        sometimes: false,
      };
    });
    if (stops.length !== times.length || stops.length < 2) throw Error("Niepełny przebieg kursu.");
    D({ id: crypto.randomUUID(), line: line.trim(), source: id, variant: "Podstawowy", stops });
    F(true);
  }
  return (
    <details className="rounded-xl border p-3 text-2sm">
      <summary className="cursor-pointer font-bold">Zamknięta baza linii · Planista</summary>
      <fieldset
        disabled={busy}
        className="mt-3 grid min-w-0 gap-2 [&_button]:rounded-lg [&_button]:border [&_button]:p-2 [&_input]:min-w-0 [&_input]:rounded-lg [&_input]:bg-canvas [&_input]:border [&_input]:p-2"
      >
        {!list ? (
          <>
            <input
              type="password"
              placeholder="Klucz planisty"
              value={key}
              onChange={(e) => K(e.target.value)}
            />
            <button disabled={!key.trim()} onClick={() => run(async () => L(await api()))}>
              Otwórz bazę
            </button>
          </>
        ) : !draft ? (
          <>
            <p>Projekty są dostępne tylko z kluczem planisty. Zapis nie publikuje trasy.</p>
            {list.map((p) => (
              <button key={p.id} onClick={() => run(async () => D(await api("GET", p.id)))}>
                Linia {p.line} · {p.variant}
              </button>
            ))}
            <label>Skopiuj kurs z GTFS</label>
            <input
              aria-label="Linia źródłowa"
              value={line}
              onChange={(e) => {
                N(e.target.value);
                T([]);
              }}
            />
            <button onClick={() => run(courses)}>Pokaż kursy</button>
            {trips.length > 0 && (
              <div className="grid max-h-72 gap-1 overflow-y-auto">
                {trips.map((t) => (
                  <button className="text-left" key={t.id} onClick={() => run(() => copy(t.id))}>
                    {t.label}
                  </button>
                ))}
              </div>
            )}
            <button
              onClick={() => {
                K("");
                L(null);
                T([]);
              }}
            >
              Zamknij bazę
            </button>
          </>
        ) : (
          <>
            <strong>{dirty ? "Niezapisany projekt" : "Zapisany projekt"}</strong>
            Numer nowej linii
            <input
              aria-label="Numer nowej linii"
              value={draft.line}
              onChange={(e) => {
                D({ ...draft, line: e.target.value });
                F(true);
              }}
            />
            Wariant
            <input
              aria-label="Wariant"
              value={draft.variant}
              onChange={(e) => {
                D({ ...draft, variant: e.target.value });
                F(true);
              }}
            />
            <button
              className="bg-brand text-on-brand"
              onClick={() =>
                run(async () => {
                  if (!validLine(draft))
                    throw Error("Wpisz numer, wariant i co najmniej dwa przystanki.");
                  await api("POST", "", draft);
                  F(false);
                  L([
                    { id: draft.id, line: draft.line, variant: draft.variant },
                    ...list.filter((x) => x.id !== draft.id),
                  ]);
                  M("Zapisano w zamkniętej bazie.");
                })
              }
            >
              Zapisz projekt
            </button>
            <button
              onClick={() => {
                D({ ...draft, id: crypto.randomUUID(), variant: draft.variant + " – kopia" });
                F(true);
              }}
            >
              Utwórz osobny wariant z kopii
            </button>
            <button disabled={!validLine(draft)} onClick={() => run(async () => printLine(draft))}>
              Drukuj / Zapisz jako PDF
            </button>
            <p>
              „Czasami” oznacza obsługę tylko na wybranych kursach. Po zmianie kolejności sprawdź
              godziny.
            </p>
            {draft.stops.map((s, i) => (
              <div className="border-b py-2" key={i}>
                <b>
                  {i + 1}. {s.name}
                </b>{" "}
                · {s.id}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="time"
                    aria-label={"Godzina " + s.name}
                    value={s.time}
                    onChange={(e) =>
                      edit(
                        draft.stops.map((x, j) => (j === i ? { ...x, time: e.target.value } : x)),
                      )
                    }
                  />
                  <label>
                    <input
                      type="checkbox"
                      checked={s.sometimes}
                      onChange={() =>
                        edit(
                          draft.stops.map((x, j) =>
                            j === i ? { ...x, sometimes: !s.sometimes } : x,
                          ),
                        )
                      }
                    />{" "}
                    Czasami
                  </label>
                  <button disabled={!i} aria-label="Przesuń wyżej" onClick={() => move(i, i - 1)}>
                    ↑
                  </button>
                  <button
                    disabled={i === draft.stops.length - 1}
                    aria-label="Przesuń niżej"
                    onClick={() => move(i, i + 1)}
                  >
                    ↓
                  </button>
                  <button onClick={() => edit(draft.stops.filter((_, j) => i !== j))}>Usuń</button>
                </div>
              </div>
            ))}
            <input
              placeholder="Nazwa przystanku"
              value={query}
              onChange={(e) => {
                Q(e.target.value);
                H([]);
              }}
            />
            <button
              disabled={query.trim().length < 2}
              onClick={() =>
                run(async () => {
                  const rows = await searchGtfsStops(query, 30);
                  H(rows.map((s) => ({ id: s.id, name: s.name, time: "", sometimes: false })));
                  if (!rows.length) M("Brak przystanków.");
                })
              }
            >
              Szukaj przystanku
            </button>
            {hits.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  edit([...draft.stops, s]);
                  H([]);
                  Q("");
                }}
              >
                + {s.name} · {s.id}
              </button>
            ))}
            <button
              onClick={() => {
                if (!dirty || confirm("Porzucić niezapisane zmiany?")) {
                  D(null);
                  F(false);
                  H([]);
                  M("");
                }
              }}
            >
              Wróć do bazy
            </button>
            {list.some((p) => p.id === draft.id) && (
              <button
                onClick={() =>
                  run(async () => {
                    if (confirm("Usunąć projekt z bazy?")) {
                      await api("DELETE", draft.id);
                      L(list.filter((p) => p.id !== draft.id));
                      D(null);
                      F(false);
                    }
                  })
                }
              >
                Usuń projekt
              </button>
            )}
          </>
        )}
      </fieldset>
      <p className="sticky bottom-0 bg-canvas" role="status">
        {busy ? "Ładowanie…" : msg}
      </p>
    </details>
  );
}
