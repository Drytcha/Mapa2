/**
 * React #185 („Maximum update depth exceeded”) w Kursówkach.
 *
 * Prawdziwa pętla: `visibleItems` w `BrigadesPanel` był liczony w `useMemo`,
 * ale zwracał **nowe obiekty** (`{ ...item, trips, lineIds, tripCount }`).
 * Efekt niżej robił `setDetail(item.trips)`, co wymusza kolejny render →
 * memo liczyło się od nowa → znowu nowe referencje → efekt → `setDetail`…
 * React przerywał po ~50 iteracjach i cała mapa znikała za ekranem błędu.
 *
 * Ten test pilnuje dwóch rzeczy:
 *  1. filtrowanie nie tworzy nowych obiektów (tożsamość elementów zostaje),
 *  2. hierarchia kodu nie wraca do kopiowania (`{ ...item`).
 *
 * Test jest statyczny (czyta źródło), bo pętla zależy od kolejności renderów
 * i w SSR się nie ujawni.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(
  new URL("../src/components/BrigadesPanel.tsx", import.meta.url),
  "utf8",
);

// 1. Ekstrahujemy ciało `useMemo` z `visibleItems`.
const memoStart = source.indexOf("const visibleItems = useMemo(");
assert.ok(memoStart > 0, "`visibleItems` nadal jest liczony w useMemo");

const memoEnd = source.indexOf(
  "}, [plannerItems, showTechnicalNotes, canLoadToPlanner]);",
  memoStart,
);
assert.ok(memoEnd > memoStart, "znaleziono koniec useMemo (lista zależności)");
const memoBody = source.slice(memoStart, memoEnd);

assert.doesNotMatch(
  memoBody,
  /\{\s*\.\.\.item/,
  "memo nie może kopiować elementów — nowe referencje napędzają pętlę setState (#185)",
);
assert.match(
  memoBody,
  /items\.filter\(/,
  "filtrowanie po liniach wewnętrznych zostaje (płytkie, bez kopii)",
);

// 2. Filtrowanie nadal ukrywa linie tylko-planisty.
assert.match(
  memoBody,
  /!isPlannerOnlyLine\(trip\.lineId\)/,
  "kursy linii technicznych są odfiltrowane",
);
assert.match(
  memoBody,
  /!isPlannerOnlyLine\(line\)/,
  "linie techniczne są odfiltrowane także z listy linii brygady",
);
assert.match(
  memoBody,
  /showTechnicalNotes/,
  "planista z podglądem technicznym widzi wszystko (bez filtra)",
);

// 3. Efekt, który ustawia `detail`, nie może dostawać nowej tablicy przy
//    każdym renderze. Sprawdzamy, że zależy od `visibleItems` (stabilnego),
//    a nie od czegoś liczonego inline.
const detailEffectStart = source.indexOf("const item = visibleItems.find(");
assert.ok(detailEffectStart > 0, "efekt wyboru brygady nadal istnieje");
const depsLine = source.slice(detailEffectStart, source.indexOf("}, [", detailEffectStart) + 40);
assert.match(
  depsLine,
  /\}, \[visibleItems, selectedBlockId\]\)/,
  "efekt zależy wyłącznie od stabilnej listy i wybranej brygady",
);

console.log("OK: Kursówki nie wpadają w pętlę #185 (stabilne referencje listy brygad)");

assert.match(
  memoBody,
  /canLoadToPlanner \? items : items\.filter\(\(item\) => !item\.unassigned\)/,
  "nieprzypisane tylko dla planisty",
);
assert.match(memoBody, /!item\.unassigned/, "podróżny nie widzi nieprzypisanych");

assert.match(
  source,
  /\}, \[result, manualAssignments, lineId, showTechnicalNotes\]\);/,
  "edytowana lista również ma stabilne zależności",
);
