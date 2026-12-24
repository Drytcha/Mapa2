import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import BrigadesPanel from "../src/components/BrigadesPanel";
import { getActiveDates } from "../src/lib/engine/brigades";

const props = {
  routes: [],
  liveVehicles: [],
  onSelectBus: () => {},
  onLoadTripToPlanner: () => {},
};

// Panel zawsze startuje od dzisiejszego dnia rozkładowego (przełącznik 04:00
// w `getActiveDates`), niezależnie od adresu URL, propsa z datą powrotu
// z podglądu kursu i czegokolwiek zapisanego w przeglądarce.
const today = getActiveDates()[1];
assert.ok(today?.current, "getActiveDates()[1] to dzisiejszy dzień");
const todayIso = `${today.id.slice(0, 4)}-${today.id.slice(4, 6)}-${today.id.slice(6, 8)}`;

const panel = renderToStaticMarkup(<BrigadesPanel {...props} />);
assert.match(panel, /aria-pressed="true"[^>]*>Dziś/, "przycisk „Dziś” jest aktywny na starcie");
assert.match(
  panel,
  new RegExp(`value="${todayIso}"`),
  `pole daty pokazuje dziś (${todayIso}), nie ostatnio wybraną datę`,
);
// Ponowne otwarcie (świeży montaż) daje ten sam wynik — dziś, nie zapisaną datę.
const reopened = renderToStaticMarkup(<BrigadesPanel {...props} />);
assert.match(reopened, new RegExp(`value="${todayIso}"`));
assert.match(reopened, /aria-pressed="true"[^>]*>Dziś/);

const panelSource = readFileSync("src/components/BrigadesPanel.tsx", "utf8");
// Data startowa pochodzi wyłącznie z zegara; nie ma propsa ani odczytu daty z URL.
assert.doesNotMatch(panelSource, /initialDateId/, "panel nie przyjmuje daty powrotu z zewnątrz");
assert.doesNotMatch(panelSource, /match\[2\]/, "data z hasha URL nie jest odczytywana");
assert.match(panelSource, /useState\(\(\) => getActiveDates\(\)\[1\]\.id\)/);
// Data nie jest zapisywana do adresu URL — w hashu zostaje tylko linia.
assert.doesNotMatch(panelSource, /\?date=\$\{dateId\}/, "wybrana data nie trafia do adresu URL");
assert.match(
  panelSource,
  /#\/walbrzych\/brigades\/\$\{encodeURIComponent\(lineId\)\}`/,
  "hash linku do brygad niesie linię, ale nie datę",
);
// Ani do cookies, ani do storage przeglądarki.
assert.doesNotMatch(panelSource, /document\.cookie/, "brak zapisu daty do cookies");
assert.doesNotMatch(
  panelSource,
  /writeStorageText\([^)]*dateId/,
  "wybrana data nie jest zapisywana do storage przeglądarki",
);

const dialogSource = readFileSync("src/components/KursowkiDialog.tsx", "utf8");
assert.doesNotMatch(dialogSource, /initialDateId/, "dialog nie przekazuje daty do panelu brygad");

const appSource = readFileSync("src/components/MapPlanerApp.tsx", "utf8");
assert.doesNotMatch(
  appSource,
  /kursowkaReturnDateId|initialDateId/,
  "MapPlanerApp nie trzyma daty powrotu do Kursówek",
);

console.log("OK: Kursówki i brygady zawsze startują od dzisiejszej daty, bez zapisu w URL/cookies");
