import CustomStop from "./CustomStop";
import { SOMETIMES_STOP_LABEL } from "@/lib/types";
import { useLocalRoutes } from "@/lib/hooks/useLocalRoutes";
import { useRouteDrafts } from "@/lib/hooks/useRouteDrafts";
import { validPath } from "@/lib/routeDrag";
import StopTiles from "./StopTiles";
import { NEW_ROUTE_POINT_EVENT, isNewRoutePoint } from "@/lib/newRoutes";
import { placeStop, useRoadEditor } from "./RouteTools";
import type { NewRoutePreview } from "@/lib/newRoutes";
import CopyGtfsCourse from "./CopyGtfsCourse";
import { useState, useEffect } from "react";
import { searchGtfsStops, ensureGtfsSeeded, stopPointFor } from "@/lib/engine/gtfsStore";
import { validLine, type PrivateLine, type LineStop } from "@/lib/privateLine";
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
    for (const v of [
      String(i + 1),
      s.name,
      s.time || "—",
      s.sometimes ? SOMETIMES_STOP_LABEL : "Stała",
    ])
      row.insertCell().textContent = v;
  });
  d.body.append(
    `Znacznik „${SOMETIMES_STOP_LABEL}” oznacza, że przystanek jest obsługiwany tylko na wybranych kursach.`,
  );
  w.print();
}
export default function PrivateLines({
  base,
  initialKey,
  onPreview,
  onMap,
  pickActive,
  onPick,
}: {
  base: string;
  initialKey: string;
  onPreview: (p: NewRoutePreview | null) => void;
  onMap: () => void;
  pickActive: boolean;
  onPick: (active: boolean, name?: string) => void;
}) {
  const [key, K] = useState(initialKey),
    [list, L] = useState<Pick<PrivateLine, "id" | "line" | "variant">[] | null>(null),
    [draft, D] = useState<PrivateLine | null>(null),
    [query, Q] = useState(""),
    [hits, H] = useState<LineStop[]>([]),
    [msg, M] = useState(""),
    [busy, B] = useState(false),
    [dirty, F] = useState(false);
  const validLocal: (d: PrivateLine) => boolean = (d) =>
    typeof d?.id === "string" &&
    typeof d.line === "string" &&
    typeof d.variant === "string" &&
    Array.isArray(d.stops) &&
    d.stops.every((s) => typeof s?.name === "string") &&
    (!d.path || validPath(d.path));
  const local = useLocalRoutes("private", validLocal);
  const backup = useRouteDrafts("private", draft?.id ?? "", dirty ? draft : null, validLocal);
  function resume(project: PrivateLine) {
    reset();
    setUndo(null);
    D(project);
    F(true);
    if (!project.path && project.stops.length >= 2) recalc();
  }
  const { controls, placement, action, setAction, recalc, reset, pending } = useRoadEditor(
    draft?.stops ?? [],
    draft?.path,
    (path) => {
      D((d) => (d ? { ...d, path } : null));
      F(true);
    },
  );
  const [undo, setUndo] = useState<PrivateLine | null>(null);
  useEffect(() => {
    if (!draft) return;
    if (draft.stops.some((s) => s.lat === undefined || s.lon === undefined)) {
      onPreview(null);
      return;
    }
    onPreview({
      line: draft.line,
      label: draft.variant,
      path: draft.path,
      points: draft.stops.map((s) => ({
        name: s.name,
        stopId: s.id,
        lat: s.lat!,
        lon: s.lon!,
        sometimes: s.sometimes,
      })),
      onAdjust: (change) => {
        const { path, stop, position } = change;
        recalc(change);
        setUndo(draft);
        D({
          ...draft,
          path,
          stops: draft.stops.map((s, i) =>
            i === stop ? { ...s, lat: position[0], lon: position[1] } : s,
          ),
        });
        F(true);
      },
    });
    return () => onPreview(null);
  }, [draft, onPreview, recalc]);
  async function openProject(id: string) {
    const previous = backup.records.find((r) => r.id === id);
    if (previous) {
      resume(previous.value);
      return;
    }
    const project: PrivateLine = await api("GET", id);
    if (project.stops.some((s) => s.lat === undefined)) {
      const store = await ensureGtfsSeeded().catch(() => null);
      if (store)
        project.stops = project.stops.map((s) => {
          if (s.lat !== undefined) return s;
          const p = stopPointFor(store.base, s.id);
          return p ? { ...s, lat: p.lat, lon: p.lon } : s;
        });
    }
    setUndo(null);
    reset();
    D(project);
  }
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
      const sameOrder =
        stops.length === draft.stops.length &&
        stops.every(
          (s, i) =>
            s.id === draft.stops[i].id &&
            s.lat === draft.stops[i].lat &&
            s.lon === draft.stops[i].lon,
        );
      if (!sameOrder) {
        setUndo(draft);
        setAction("append");
        recalc();
      }
      D({ ...draft, stops, path: sameOrder ? draft.path : undefined });
      F(true);
    }
  }
  function chooseStop(s: LineStop) {
    if (!draft) return;
    const replace =
      action === "start" ? draft.stops[0] : action === "end" ? draft.stops.at(-1) : null;
    const selected = replace ? { ...s, time: replace.time, sometimes: replace.sometimes } : s;
    edit(placeStop(draft.stops, selected, action));
    setAction("append");
    onPick(false);
    H([]);
    Q("");
  }
  useEffect(() => {
    if (!draft || !pickActive) return;
    const receive = (e: Event) => {
      const p = (e as CustomEvent).detail;
      if (isNewRoutePoint(p))
        chooseStop({
          name: p.name,
          id: p.stopId || p.name,
          lat: p.lat,
          lon: p.lon,
          time: "",
          sometimes: false,
        });
    };
    window.addEventListener(NEW_ROUTE_POINT_EVENT, receive);
    return () => window.removeEventListener(NEW_ROUTE_POINT_EVENT, receive);
  });
  function move(i: number, j: number) {
    if (!draft) return;
    const a = [...draft.stops];
    a.splice(j, 0, ...a.splice(i, 1));
    edit(a);
  }
  return (
    <details className="rounded-xl border p-3 text-2sm">
      <summary className="cursor-pointer font-bold">
        Zamknięta baza linii · Planista
        {backup.records.length > 0 ? ` · Szkice: ${backup.records.length}` : ""}
      </summary>
      <fieldset
        disabled={busy}
        className="mt-3 grid min-w-0 gap-2 [&_button:not([aria-roledescription])]:rounded-lg [&_button:not([aria-roledescription])]:border [&_button:not([aria-roledescription])]:p-2 [&_input]:min-w-0 [&_input]:rounded-lg [&_input]:bg-canvas [&_input]:border [&_input]:p-2"
      >
        {!draft &&
          local.routes.map(({ id, value }) => (
            <div key={id} className="flex gap-1">
              <button
                type="button"
                className="flex-1 text-left"
                onClick={() => resume(backup.records.find((x) => x.id === id)?.value ?? value)}
              >
                Edytuj na urządzeniu · {value.line} · {value.variant}
              </button>
              <button type="button" onClick={() => local.remove(id)}>
                Usuń
              </button>
            </div>
          ))}
        {!draft &&
          backup.records.map(({ id, value }) => (
            <div key={id} className="flex gap-1">
              <button
                type="button"
                className="flex-1 text-left font-bold text-brand-ink"
                onClick={() => resume(value)}
              >
                Wznów szkic · {value.line} · {value.variant} · {value.stops.length} przyst.
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirm("Usunąć tylko szkic z urządzenia?")) backup.discard(id);
                }}
              >
                Usuń szkic
              </button>
            </div>
          ))}
        {!draft && (
          <CopyGtfsCourse
            onCopy={({ id, line, stops, path }) => {
              reset();
              if (!path) recalc();
              setUndo(null);
              D({
                id: crypto.randomUUID(),
                line,
                source: id,
                path,
                variant: "Podstawowy",
                stops: stops.map(({ id, name, time, sometimes, lat, lon }) => ({
                  lat,
                  lon,
                  id,
                  name,
                  time,
                  sometimes,
                })),
              });
              F(true);
            }}
          />
        )}
        {!list && (
          <>
            <input
              type="password"
              placeholder="Klucz planisty do zapisu i odczytu"
              value={key}
              onChange={(e) => K(e.target.value)}
            />
            <button disabled={!key.trim()} onClick={() => run(async () => L(await api()))}>
              Otwórz bazę
            </button>
          </>
        )}
        {!draft ? (
          list && (
            <>
              <p>Projekty są dostępne tylko z kluczem planisty. Zapis nie publikuje trasy.</p>
              {list.map((p) => (
                <button key={p.id} onClick={() => run(async () => openProject(p.id))}>
                  Linia {p.line} · {p.variant}
                </button>
              ))}
              <button
                onClick={() => {
                  K("");
                  L(null);
                }}
              >
                Zamknij bazę
              </button>
            </>
          )
        ) : (
          <>
            <strong>{dirty ? backup.notice : "Zapisany projekt"}</strong>
            {controls}
            {placement}
            <CustomStop
              onPick={onPick}
              onAdd={(p) =>
                chooseStop({
                  id: p.stopId || p.name,
                  name: p.name,
                  lat: p.lat,
                  lon: p.lon,
                  time: "",
                  sometimes: false,
                })
              }
            />
            <button type="button" onClick={() => onPick(!pickActive)}>
              {pickActive ? "Anuluj wybór" : "Wybierz przystanek na mapie"}
            </button>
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
                  H(
                    rows.map((s) => ({
                      id: s.id,
                      name: s.name,
                      lat: s.lat,
                      lon: s.lon,
                      time: "",
                      sometimes: false,
                    })),
                  );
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
                  chooseStop(s);
                }}
              >
                + {s.name} · {s.id}
              </button>
            ))}
            <p>Przeciągnij numer przystanku lub chwyć linię, aby poprawić przebieg na mapie.</p>
            <button type="button" onClick={onMap}>
              Edytuj na mapie
            </button>
            {undo && (
              <button
                type="button"
                onClick={() => {
                  reset();
                  D({ ...draft, path: undo.path, stops: undo.stops });
                  F(true);
                  setUndo(null);
                }}
              >
                Cofnij zmianę
              </button>
            )}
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
              type="button"
              className="bg-brand text-on-brand"
              disabled={pending || !validLine(draft)}
              onClick={() => {
                if (!local.save(draft.id, draft)) {
                  M("Nie udało się zapisać na urządzeniu.");
                  return;
                }
                backup.discard(draft.id);
                F(false);
                M("Zapisano na urządzeniu, bez udostępniania.");
              }}
            >
              Zapisz bez udostępniania
            </button>
            <button
              disabled={pending}
              className="bg-brand text-on-brand"
              onClick={() =>
                run(async () => {
                  if (!key.trim()) throw Error("Podaj klucz planisty do zapisu.");
                  if (!validLine(draft))
                    throw Error("Wpisz numer, wariant i co najmniej dwa przystanki.");
                  await api("POST", "", draft);
                  if (!backup.discard(draft.id, draft)) {
                    M("Zapisano wcześniejszą wersję. Nowsze zmiany pozostają w szkicu.");
                    return;
                  }
                  F(false);
                  if (list)
                    L([
                      { id: draft.id, line: draft.line, variant: draft.variant },
                      ...(list ?? []).filter((x) => x.id !== draft.id),
                    ]);
                  M("Zapisano w zamkniętej bazie.");
                })
              }
            >
              Zapisz w bazie na serwerze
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
              Zaznacz „{SOMETIMES_STOP_LABEL}”, aby oznaczyć obsługę przystanku tylko na wybranych
              kursach. Po zmianie kolejności sprawdź godziny.
            </p>
            <StopTiles items={draft.stops} onChange={edit}>
              {(s, i) => (
                <>
                  <span className="mr-auto text-mini text-mute">ID: {s.id}</span>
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
                    {SOMETIMES_STOP_LABEL}
                  </label>
                  {i > 0 && i < draft.stops.length - 1 && (
                    <>
                      <button onClick={() => edit(draft.stops.slice(i))}>Zacznij tutaj</button>
                      <button onClick={() => edit(draft.stops.slice(0, i + 1))}>
                        Zakończ tutaj
                      </button>
                    </>
                  )}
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
                </>
              )}
            </StopTiles>
            <button
              onClick={() => {
                reset();
                onPick(false);
                D(null);
                F(false);
                H([]);
                M("");
              }}
            >
              Wróć do bazy
            </button>
            {list?.some((p) => p.id === draft.id) && (
              <button
                onClick={() =>
                  run(async () => {
                    if (confirm("Usunąć projekt z bazy?")) {
                      await api("DELETE", draft.id);
                      backup.discard(draft.id);
                      L(list.filter((p) => p.id !== draft.id));
                      reset();
                      onPick(false);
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
