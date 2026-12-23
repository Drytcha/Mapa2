/**
 * Prefetch po pierwszej klatce nie może wysyłać każdemu tego samego.
 *
 * Pasażer (domyślna rola) nie ma w swoim widoku sygnalizacji świetlnej ani
 * zawracania — to warstwy planisty — ani kursówek, więc migawka brygad
 * (`live-duty-snapshot.json`, 83 kB / 19 kB gz) jest dla niego martwym
 * transferem. Wcześniej `main.tsx` pobierał wszystkie trzy po
 * `requestIdleCallback` niezależnie od roli.
 *
 * Test pilnuje trzech rzeczy:
 *  1. zestaw migawek rośnie z uprawnieniami roli (nic nie ginie po drodze),
 *  2. `main.tsx` naprawdę korzysta z tej funkcji, a nie z listy na sztywno,
 *  3. każdy klucz z zestawu ma loader w `builtInData` (literówka nie wyjdzie
 *     jako cichy `null` w konsoli).
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { startupPrefetchKeys, type StartupDataKey } from "../src/lib/startupPrefetch";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// ── 1. Zestawy per rola ───────────────────────────────────────────────────
const traveler = startupPrefetchKeys("traveler");
const dispatcher = startupPrefetchKeys("dispatcher");
const planner = startupPrefetchKeys("planner");

assert.deepEqual(traveler, ["officialStops"], "pasażer pobiera tylko przystanki");
assert.deepEqual(
  dispatcher,
  ["dutySnapshot", "officialStops"],
  "dyspozytor dostaje kursówki, ale nie warstwy planisty",
);
assert.deepEqual(
  planner,
  ["signals", "turnarounds", "dutySnapshot", "officialStops"],
  "planista dostaje wszystkie migawki",
);

// Nieznana/uszkodzona rola nie może wywrócić startu ani pobrać „wszystkiego”.
assert.deepEqual(startupPrefetchKeys(""), ["officialStops"]);
assert.deepEqual(startupPrefetchKeys("admin"), ["officialStops"]);

// ── 2. Nadzbiór: kolejna rola nic nie traci względem pasażera ────────────
for (const set of [dispatcher, planner]) {
  for (const key of traveler) assert.ok(set.includes(key), `brak ${key} w ${set.join(",")}`);
}
for (const key of dispatcher) assert.ok(planner.includes(key), `brak ${key} u planisty`);

// ── 3. Bez duplikatów i tylko znane klucze ────────────────────────────────
const known = new Set<StartupDataKey>(["signals", "turnarounds", "officialStops", "dutySnapshot"]);
for (const role of ["traveler", "dispatcher", "planner"]) {
  const keys = startupPrefetchKeys(role);
  assert.equal(new Set(keys).size, keys.length, `${role}: zestaw bez duplikatów`);
  for (const key of keys) assert.ok(known.has(key), `${role}: nieznany klucz ${key}`);
}

// ── 4. `main.tsx` używa funkcji, a nie listy na sztywno ───────────────────
const main = await read("src/main.tsx");
assert.match(main, /startupPrefetchKeys\(role\)/, "main.tsx liczy zestaw z roli");
assert.doesNotMatch(
  main,
  /prefetchBuiltInData\(\[\s*"signals"/,
  "main.tsx nie ma już zaszytej listy sygnałów/zawracania",
);
assert.match(main, /prefetchDutySnapshotForRole\(role\)/, "migawka brygad tylko dla służb");

// Kursowki: lazy-chunk jest widoczny z raila dla każdej roli, więc startuje
// pobranie w idle razem z migawkami — bez tego pierwsze otwarcie czeka na
// siatkę kilku chunków naraz.
assert.match(
  main,
  /void import\("\.\/components\/KursowkiDialog"\)/,
  "main.tsx preloaduje chunk kursówek po pierwszej klatce",
);
assert.match(
  main,
  /void import\("\.\/components\/CoursePreviewCard"\)/,
  "main.tsx preloaduje podgląd kursu (druga część przepływu)",
);

// ── 5. Każdy klucz ma loader w `builtInData` ──────────────────────────────
const builtIn = await read("src/lib/engine/builtInData.ts");
for (const key of known) {
  assert.match(
    builtIn,
    new RegExp(`\\b${key}:\\s*\\(\\)\\s*=>\\s*import\\(`),
    `builtInData ma loader dla "${key}"`,
  );
}

// ── 6. Polityka roli dla brygad jest spójna z zestawem ────────────────────
const brigade = await read("src/lib/engine/brigadeVerification.ts");
assert.match(brigade, /export function prefetchDutySnapshotForRole\(role: string\): void/);
assert.match(
  brigade,
  /if \(role !== "planner" && role !== "dispatcher"\) return;/,
  "prefetch brygad pomija pasażera",
);
for (const role of ["traveler", "dispatcher", "planner"]) {
  const wantsSnapshot = startupPrefetchKeys(role).includes("dutySnapshot");
  assert.equal(
    wantsSnapshot,
    role === "planner" || role === "dispatcher",
    `${role}: decyzja o migawce brygad zgodna z polityką w brigadeVerification`,
  );
}

console.log("OK: prefetch po starcie zależy od roli (pasażer: -22 kB gzip migawek)");
