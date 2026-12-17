/**
 * Strażnik planera nowych tras: API Workera + logika linku.
 *
 * Ta funkcja ma dwie właściwości, których złamanie jest ciche i kosztowne:
 *
 * 1. **Trasa zawsze jest nieautoryzowana.** Gdyby klient mógł ustawić status,
 *    „nowa trasa” mogłaby wyglądać jak zatwierdzony rozkład. Test wysyła
 *    `status: "autoryzowana"` i sprawdza, że w bazie ląduje `nieautoryzowana`.
 * 2. **Zapis wymaga klucza.** Bez tego każdy mógłby dopisywać trasy do
 *    publicznej listy. Test sprawdza 401 bez klucza, 401 z obcym kluczem,
 *    503 gdy Worker nie ma sekretu i 200 z właściwym.
 *
 * Do tego sprawdzamy, że link z QR (`/nowe-trasy/?slug=<kod>`) działa na
 * statycznym GitHub Pages i że stare linki ścieżkowe nadal się otwierają.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  NEW_ROUTES_GROUP,
  NEW_ROUTES_NOTICE,
  NEW_ROUTE_STATUS,
  isNewRouteSlug,
  loadNewRoute,
  loadNewRoutes,
  newRouteSharePath,
  newRouteShareUrl,
  newRoutesApiBase,
  sanitizeNewRoute,
  saveNewRoute,
} from "../src/lib/newRoutes";
import { newRouteSlugFromPath, newRouteSlugFromUrl, SIDEBAR_PATHS } from "../src/lib/sidebarRoutes";
import { generatePagesRoutes } from "./pages-routes";
import {
  dedupeRoutePoints,
  formatRouteLength,
  isDegenerateRoute,
} from "../src/lib/newRouteGeometry";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

// ─────────────────────────── logika linku i modelu ───────────────────────────

assert.equal(SIDEBAR_PATHS.newRoutes, "nowe-trasy", "widok ma własną, czytelną ścieżkę");
assert.equal(
  newRouteSharePath("/Mapa2/", "7K3M9QXB2T4A"),
  "/Mapa2/nowe-trasy/?slug=7K3M9QXB2T4A",
  "link wskazuje statyczny plik, który GitHub Pages publikuje",
);
assert.equal(
  newRouteShareUrl("/Mapa2", "7K3M9QXB2T4A", "https://drytcha.github.io"),
  "https://drytcha.github.io/Mapa2/nowe-trasy/?slug=7K3M9QXB2T4A",
);
assert.equal(
  newRouteSlugFromUrl("/Mapa2/nowe-trasy/", "?slug=7K3M9QXB2T4A", "/Mapa2"),
  "7K3M9QXB2T4A",
  "kod z query stringu jest odczytywany z linku GitHub Pages",
);
assert.equal(
  newRouteSlugFromUrl("/Mapa2/nowe-trasy", "?slug=7K3M9QXB2T4A&utm_source=qr", "/Mapa2"),
  "7K3M9QXB2T4A",
  "parametry analityczne nie psują linku z QR",
);
assert.equal(
  newRouteSlugFromUrl("/Mapa2/nowe-trasy/7K3M9QXB2T4A", "", "/Mapa2"),
  "7K3M9QXB2T4A",
  "stary link ścieżkowy pozostaje obsługiwany",
);
assert.equal(
  newRouteSlugFromUrl("/Mapa2/nowe-trasy/", "?slug=../etc", "/Mapa2"),
  null,
  "nieprawidłowy kod z query nie jest otwierany",
);
assert.equal(
  newRouteSlugFromPath("/Mapa2/nowe-trasy/7K3M9QXB2T4A", "/Mapa2"),
  "7K3M9QXB2T4A",
  "starszy kod ścieżkowy jest nadal odczytywany",
);
assert.equal(newRouteSlugFromPath("/Mapa2/nowe-trasy", "/Mapa2"), null, "sama lista to nie trasa");
assert.equal(
  newRouteSlugFromPath("/Mapa2/nowe-trasy/a/b", "/Mapa2"),
  null,
  "zagnieżdżona ścieżka nie jest kodem",
);
assert.equal(newRouteSlugFromPath("/Mapa2/historia", "/Mapa2"), null, "inny widok to nie trasa");

const pageRoutesDir = mkdtempSync(path.join(tmpdir(), "mapa2-pages-routes-"));
try {
  writeFileSync(path.join(pageRoutesDir, "index.html"), "app-shell");
  generatePagesRoutes(pageRoutesDir);
  assert.equal(
    readFileSync(path.join(pageRoutesDir, "nowe-trasy", "index.html"), "utf8"),
    "app-shell",
    "GitHub Pages dostaje plik dla statycznego widoku nowych tras",
  );
  assert.equal(
    readFileSync(path.join(pageRoutesDir, "404.html"), "utf8"),
    "app-shell",
    "starsze dynamiczne linki zachowują fallback na GitHub Pages",
  );
} finally {
  rmSync(pageRoutesDir, { recursive: true, force: true });
}

assert.equal(isNewRouteSlug("7K3M9QXB2T4A"), true);
// Bez 0/O/1/I/L — te znaki mylą się przy przepisywaniu z ekranu.
for (const bad of ["000000000000", "IIIIIIIIIIII", "/../../etc", "abc", "", "7K3M9QXB2T4A'"]) {
  assert.equal(isNewRouteSlug(bad), false, `odrzucony kod: ${JSON.stringify(bad)}`);
}

const apiBase = newRoutesApiBase("https://mapa2.xdrytcha.workers.dev/api/history");
assert.equal(apiBase, "https://mapa2.xdrytcha.workers.dev/api/new-routes", "jedno API, jedna baza");
assert.equal(newRoutesApiBase(""), "/api/new-routes", "brak konfiguracji = własny origin");

// ─────────────────────────────── trasa na mapie ───────────────────────────────

const points = [
  { name: "Mieszka I", lat: 50.79, lon: 16.28, stopId: "s1" },
  { name: "Konopnickiej", lat: 50.8, lon: 16.29, stopId: "s2" },
  { name: "Mieszka I", lat: 50.79, lon: 16.28, stopId: "s1" },
];
assert.equal(
  dedupeRoutePoints([...points, points[2]]).length,
  3,
  "zachowujemy pętlę A-B-A, ignorując tylko podwójne kliknięcie",
);
assert.equal(isDegenerateRoute([points[0]]), true, "jeden przystanek to nie trasa");
assert.equal(isDegenerateRoute([points[0], points[1]]), false, "dwa różne przystanki to trasa");
assert.equal(formatRouteLength(0), "—");
assert.equal(formatRouteLength(640), "640 m");
assert.equal(formatRouteLength(4321), "4,3 km", "polski przecinek dziesiętny");

// ─────────────────────────── panel i Worker: kontrakt ───────────────────────────

const panel = read("src/components/NewRoutesPanel.tsx");
// Komunikat pochodzi ze wspólnej stałej — tekst nie może się rozjechać z API.
assert.equal(NEW_ROUTES_NOTICE, "NOWE TRASY, NIEAUTORYZOWANE", "wymagany komunikat grupy");
assert.match(panel, /\{NEW_ROUTES_NOTICE\}/, "panel renderuje ten komunikat, a nie własny tekst");
assert.match(
  panel,
  /data-testid="new-routes-notice"/,
  "komunikat ma zaczep testowy (sprawdzany w przeglądarce)",
);
assert.match(panel, /encodeQr\(/, "panel generuje kod QR sam, bez zewnętrznej usługi");
assert.match(panel, /new-route-share/, "sekcja udostępniania istnieje");
assert.match(panel, /NEW_ROUTE_POINT_EVENT/, "panel słucha zdarzenia z mapy");
// Planista rysuje; każdy może oglądać.
assert.match(panel, /isPlanner && \(/, "tworzenie tylko dla planisty");
assert.match(panel, /onPreviewRoute\(route\)/, "wybrana trasa trafia na mapę");

/*
 * Podłączenie mapy. W tym środowisku nie ma paczki GTFS, więc nie da się
 * kliknąć prawdziwego przystanku — dlatego pilnujemy kodu, który to robi:
 * klik w przystanek musi najpierw sprawdzić tryb planera, a dopiero potem
 * otwierać kartę przystanku.
 */
const app = read("src/components/MapPlanerApp.tsx");
assert.match(
  app,
  /onBusStopClick=\{\(stop\) => \{\s*\/\*[\s\S]*?\*\/\s*if \(handleNewRouteStopClick\(stop\)\) return;/,
  "klik w przystanek w trybie planera dodaje punkt trasy i przerywa dalszą obsługę",
);
assert.match(
  app,
  /new CustomEvent\(NEW_ROUTE_POINT_EVENT/,
  "mapa wysyła zdarzenie z przystankiem do panelu",
);
assert.match(
  app,
  /newRouteSlugFromUrl\(window\.location\.pathname, window\.location\.search, base\)/,
  "link z kodem w query albo starszej ścieżce otwiera planer tras, a nie mapę",
);
assert.match(
  app,
  /sidebarView === "newRoutes" &&\s*\(newRoutePick \|\| newRouteOverlayState\)/,
  "zamknięcie listy przystanków nie ukrywa przebiegu nowej trasy na mapie",
);
assert.match(app, /buildNewRouteOverlay/, "trasa jest rysowana istniejącą nakładką mapy");

const worker = read("worker/index.ts");
assert.match(worker, /NEW_ROUTES_STATUS = "nieautoryzowana"/, "status w jednym miejscu");
assert.match(worker, /x-planner-key/, "zapis wymaga nagłówka z kluczem planisty");
assert.match(worker, /PLANNER_WRITE_KEY/, "klucz pochodzi z sekretu Workera");
// Status nie może pochodzić z żądania.
assert.match(
  worker,
  /NEW_ROUTES_STATUS,\s*\n\s*serializedRoute/,
  "status w INSERT jest stałą, nie wartością z żądania",
);
assert.equal(
  /body\.status/.test(worker),
  false,
  "treść żądania nie może ustawiać statusu autoryzacji",
);

// ───────────────────────── API: zachowanie (fałszywa D1) ─────────────────────────

/** Minimalna D1: wystarczy do sprawdzenia kontraktu HTTP i kształtu zapytań. */
function fakeDb() {
  const rows = new Map<string, Record<string, unknown>>();
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) {
          values = args;
          return statement;
        },
        async all() {
          statements.push({ sql, values });
          if (sql.includes("FROM new_routes")) {
            return {
              results: [...rows.values()].sort(
                (a, b) => Number(b.created_at) - Number(a.created_at),
              ),
            };
          }
          return { results: [] };
        },
        async first() {
          statements.push({ sql, values });
          if (sql.includes("FROM new_routes") && sql.includes("WHERE slug = ?")) {
            return rows.get(String(values[0])) ?? null;
          }
          if (sql.includes("FROM new_routes")) return null;
          return null;
        },
        async run() {
          statements.push({ sql, values });
          if (sql.includes("INSERT INTO new_routes")) {
            const [
              slug,
              group_name,
              line,
              label,
              note,
              status,
              points_json,
              created_at,
              updated_at,
            ] = values as [string, string, string, string, string, string, string, number, number];
            rows.set(slug, {
              slug,
              group_name,
              line,
              label,
              note,
              status,
              points_json,
              created_at,
              updated_at,
            });
          }
          if (sql.includes("DELETE FROM new_routes")) rows.delete(String(values[0]));
          return {};
        },
      };
      return statement;
    },
    async batch() {
      return [];
    },
  };
  return { db, rows, statements };
}

const { default: workerHandler } = await import("../worker/index");
const KEY = "klucz-testowy-123";

function call(
  db: ReturnType<typeof fakeDb>["db"],
  env: Record<string, unknown>,
  init: { method?: string; body?: unknown; key?: string; search?: string } = {},
) {
  const url = `https://example.test/api/new-routes${init.search ?? ""}`;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init.key) headers["x-planner-key"] = init.key;
  return workerHandler.fetch(
    new Request(url, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
    { DB: db, ...env },
  );
}

const draftBody = {
  line: "30",
  label: "Linia 30 — propozycja",
  note: "Wałbrzych – Świebodzice",
  // Klient próbuje „autoryzować” trasę — serwer musi to zignorować.
  status: "autoryzowana",
  path: [
    [50.79, 16.28],
    [50.795, 16.284],
    [50.8, 16.29],
  ],
  points: [
    { name: "Mieszka I", lat: 50.79, lon: 16.28 },
    { name: "Konopnickiej", lat: 50.8, lon: 16.29 },
  ],
};

{
  const { db, rows } = fakeDb();

  // Bez sekretu w Workerze zapis jest wyłączony — nie „przyjmuje wszystkiego”.
  const notConfigured = await call(db, {}, { method: "POST", body: draftBody, key: KEY });
  assert.equal(notConfigured.status, 503, "brak PLANNER_WRITE_KEY = zapis wyłączony");

  // Bez klucza i z obcym kluczem — 401.
  assert.equal(
    (await call(db, { PLANNER_WRITE_KEY: KEY }, { method: "POST", body: draftBody })).status,
    401,
  );
  assert.equal(
    (await call(db, { PLANNER_WRITE_KEY: KEY }, { method: "POST", body: draftBody, key: "obcy" }))
      .status,
    401,
    "obcy klucz nie zapisuje",
  );
  assert.equal(rows.size, 0, "nieudane próby nic nie zapisały");

  // Zapis poprawny.
  const created = await call(
    db,
    { PLANNER_WRITE_KEY: KEY },
    { method: "POST", body: draftBody, key: KEY },
  );
  assert.equal(created.status, 200, "zapis z kluczem przechodzi");
  const createdBody = (await created.json()) as { slug: string; route: Record<string, unknown> };
  assert.ok(isNewRouteSlug(createdBody.slug), "serwer zwraca kod trasy do linku");
  assert.equal(
    createdBody.route.status,
    NEW_ROUTE_STATUS,
    "status z żądania jest ignorowany — trasa zostaje nieautoryzowana",
  );
  assert.equal(createdBody.route.groupName, NEW_ROUTES_GROUP, "trasa ląduje w grupie nowych tras");
  assert.equal(rows.size, 1, "trasa trafiła do bazy");

  // Lista pokazuje trasę wraz z ostrzeżeniem o statusie.
  const list = await call(db, {}, {});
  assert.equal(list.status, 200);
  const listBody = (await list.json()) as {
    routes: unknown[];
    status: string;
    dbConfigured: boolean;
  };
  assert.equal(listBody.status, NEW_ROUTE_STATUS);
  assert.equal(listBody.dbConfigured, true);
  assert.equal(listBody.routes.length, 1, "lista widzi zapisaną trasę");

  // Odczyt po kodzie — dokładnie to robi osoba, która zeskanowała QR.
  const bySlug = await call(db, {}, { search: `?slug=${createdBody.slug}` });
  assert.equal(bySlug.status, 200);
  const bySlugBody = (await bySlug.json()) as { route: { points: unknown[]; path: unknown[] } };
  assert.deepEqual(bySlugBody.route.path, draftBody.path);
  assert.equal(bySlugBody.route.points.length, 2, "link zwraca pełną trasę");

  // Zły kod: 400, brak trasy: 404.
  assert.equal((await call(db, {}, { search: "?slug=../etc" })).status, 400);
  assert.equal((await call(db, {}, { search: "?slug=7K3M9QXB2T4A" })).status, 404);

  // Zapis bez dwóch przystanków i bez numeru linii — 400, nie „prawie trasa”.
  assert.equal(
    (
      await call(
        db,
        { PLANNER_WRITE_KEY: KEY },
        {
          method: "POST",
          key: KEY,
          body: { ...draftBody, points: [{ name: "Mieszka I", lat: 50.79, lon: 16.28 }] },
        },
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await call(
        db,
        { PLANNER_WRITE_KEY: KEY },
        { method: "POST", key: KEY, body: { ...draftBody, line: "" } },
      )
    ).status,
    400,
  );

  // Edycja pod tym samym linkiem: kod się nie zmienia, data utworzenia zostaje.
  const before = rows.get(createdBody.slug)!;
  const edited = await call(
    db,
    { PLANNER_WRITE_KEY: KEY },
    {
      method: "POST",
      key: KEY,
      body: { ...draftBody, slug: createdBody.slug, note: "poprawiony opis" },
    },
  );
  assert.equal(edited.status, 200);
  const after = rows.get(createdBody.slug)!;
  assert.equal(after.note, "poprawiony opis", "opis zaktualizowany");
  assert.equal(after.created_at, before.created_at, "link zachowuje datę utworzenia");
  assert.ok(Number(after.updated_at) >= Number(before.updated_at), "data zmiany rośnie");

  // Usunięcie wymaga klucza.
  assert.equal(
    (
      await call(
        db,
        { PLANNER_WRITE_KEY: KEY },
        { method: "DELETE", search: `?slug=${createdBody.slug}` },
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await call(
        db,
        { PLANNER_WRITE_KEY: KEY },
        {
          method: "DELETE",
          key: KEY,
          search: `?slug=${createdBody.slug}`,
        },
      )
    ).status,
    200,
  );
  assert.equal(rows.size, 0, "trasa usunięta");
}

// ──────────────────── frontend ↔ API: kształt odpowiedzi ────────────────────

const routeFixture = {
  slug: "7K3M9QXB2T4A",
  groupName: NEW_ROUTES_GROUP,
  line: "30",
  label: "Linia 30",
  note: "",
  status: "autoryzowana", // Czytać nie wolno: status zawsze normalizujemy.
  points: [
    { name: "Mieszka I", lat: 50.79, lon: 16.28 },
    { name: "Konopnickiej", lat: 50.8, lon: 16.29 },
  ],
  createdAt: 1,
  updatedAt: 2,
};

{
  const fakeFetch = async (input: string) => {
    const url = new URL(input, "https://example.test");
    if (url.searchParams.get("slug") === "7K3M9QXB2T4A") {
      return new Response(JSON.stringify({ ok: true, route: routeFixture }), { status: 200 });
    }
    if (url.searchParams.get("slug")) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify({ ok: true, dbConfigured: true, routes: [routeFixture] }), {
      status: 200,
    });
  };

  const list = await loadNewRoutes("/api/new-routes", fakeFetch);
  assert.equal(list.remoteAvailable, true);
  assert.equal(list.routes.length, 1);
  assert.equal(
    list.routes[0].status,
    NEW_ROUTE_STATUS,
    "frontend też nie wierzy w status „autoryzowana”",
  );

  const one = await loadNewRoute("/api/new-routes", "7K3M9QXB2T4A", fakeFetch);
  assert.equal(one.state, "found");
  const missing = await loadNewRoute("/api/new-routes", "7K3M9QXB2T4Z", fakeFetch);
  assert.equal(missing.state, "missing", "nieistniejący kod to jasny komunikat, nie błąd sieci");

  // Awaria serwera ≠ brak tras: panel musi umieć to rozróżnić.
  const down = await loadNewRoutes(
    "/api/new-routes",
    async () => new Response("", { status: 503 }),
  );
  assert.equal(down.remoteAvailable, false, "awaria serwera jest widoczna dla UI");

  const networkError = await loadNewRoutes("/api/new-routes", async () => {
    throw new Error("offline");
  });
  assert.equal(networkError.remoteAvailable, false, "błąd sieci nie udaje pustej listy");

  // Zapis bez klucza nie wychodzi z przeglądarki.
  let called = false;
  const noKey = await saveNewRoute(
    "/api/new-routes",
    { line: "30", points: routeFixture.points },
    "",
    async () => {
      called = true;
      return new Response("{}");
    },
  );
  assert.equal(noKey.state, "unauthorized");
  assert.equal(called, false, "bez klucza nie ma nawet żądania do serwera");

  const unauthorized = await saveNewRoute(
    "/api/new-routes",
    { line: "30", points: routeFixture.points },
    "zly",
    async () => new Response("{}", { status: 401 }),
  );
  assert.equal(unauthorized.state, "unauthorized");

  const savedRoute = await saveNewRoute(
    "/api/new-routes",
    { line: "30", points: routeFixture.points },
    "dobry",
    async () => new Response(JSON.stringify({ ok: true, route: routeFixture }), { status: 200 }),
  );
  assert.equal(savedRoute.state, "saved");
}

// Sanityzacja: trasa z punktem bez nazwy nie może wejść na listę.
assert.equal(
  sanitizeNewRoute({
    ...routeFixture,
    points: [
      { lat: 1, lon: 1 },
      { name: "A", lat: 2, lon: 2 },
    ],
  })?.points.length,
  1,
  "punkt bez nazwy jest odrzucany",
);
assert.equal(sanitizeNewRoute({ ...routeFixture, slug: "" }), null, "trasa bez kodu nie istnieje");

console.log(
  `OK: planer nowych tras — API pilnuje klucza i statusu „${NEW_ROUTE_STATUS}”, link z QR prowadzi do trasy`,
);
