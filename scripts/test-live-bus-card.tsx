import React from "react";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import LiveBusRunPanel from "../src/components/LiveBusRunPanel";
import BusInfoDialog from "../src/components/BusInfoDialog";
import { LiveBusCard } from "../src/components/MapOverlaysLazy";
import FleetOperatorPanel from "../src/components/FleetOperatorPanel";
import type { VehicleTripStop } from "../src/lib/engine/gtfsStore";

/**
 * Karta pojazdu w stylu myBus 3.0: lista „Odjazdy” pokazuje **wszystkie**
 * przystanki kursu, przebyte wyszarzone, autobus oznaczony na osi,
 * godzina planowa + prognoza GPS, legenda kolorów pod listą.
 */

const DAY = Date.UTC(2026, 10, 22, 0, 0, 0);
const at = (hours: number, minutes: number) => DAY + (hours * 60 + minutes) * 60_000;

function stop(
  sequence: number,
  name: string,
  hours: number,
  minutes: number,
  passed = false,
): VehicleTripStop {
  const ms = at(hours, minutes);
  return { sequence, name, scheduledArrival: ms, scheduledDeparture: ms, passed };
}

const stops: VehicleTripStop[] = [
  stop(1, "Wałbrzych Rynek", 10, 0, true),
  stop(2, "Piaskowa Góra", 10, 12, true),
  { ...stop(3, "Podzamcze", 10, 22), predictedDeparture: at(10, 24) },
  stop(4, "Szczawienko", 10, 30),
  stop(5, "Kozice", 10, 40),
];

const html = renderToStaticMarkup(
  <LiveBusRunPanel stops={stops} complete loading={false} delaySeconds={120} isRealtime />,
);

// 1. Cała trasa: 5 przystanków, w tym 2 przebyte.
assert.equal((html.match(/data-testid="trip-stop"/g) ?? []).length, 5);
assert.equal((html.match(/data-status="passed"/g) ?? []).length, 2);
assert.equal((html.match(/data-status="current"/g) ?? []).length, 1);
assert.equal((html.match(/data-status="next"/g) ?? []).length, 1);
assert.equal((html.match(/data-status="final"/g) ?? []).length, 1);

// 2. Przebyte przystanki nie znikają z listy i są wyszarzone (przekreślone).
const passedRow = html.slice(html.indexOf('data-status="passed"'));
assert.match(passedRow, /Wałbrzych Rynek/);
assert.match(passedRow, /line-through/);

// 3. Autobus jest zaznaczony na osi, końcowy podpisany.
assert.match(html, /następny/);
assert.match(html, /końcowy/);

// 4. Godzina planowa i prognoza GPS (10:22 planowo → 10:24 z +2 min opóźnienia).
assert.match(html, /11:22/);
assert.match(html, /11:24/);
const predictedChip = html.match(/background:#fca5a5[^>]*>[^<]*(?:<!-- -->)?GTFS-RT[\s\S]*?11:24/);
assert.match(html, /2 min opóźnienia/);
assert.ok(predictedChip, "prognoza powinna dostać kolor punktualności");

// 5. Legenda kolorów pod listą, razem ze stanem „czeka na odjazd”.
assert.match(html, /Legenda punktualności/);
assert.match(html, /Czeka na odjazd/);
assert.match(html, /Opóźnienie powyżej 3 min/);
assert.match(html, /Tylko rozkład/);
assert.match(html, /Czas polski/);

// 6. Gdy kursu nie ma w paczce, karta mówi o tym wprost — nie zmyśla przebytych.
const partial = renderToStaticMarkup(
  <LiveBusRunPanel
    stops={stops.filter((item) => !item.passed)}
    complete={false}
    loading={false}
    delaySeconds={0}
    isRealtime={false}
  />,
);
assert.match(partial, /Niepełny kurs GPS/);
assert.doesNotMatch(partial, /data-status="final"/);
assert.ok(!partial.includes('data-status="passed"'));

const estimate = renderToStaticMarkup(
  <LiveBusRunPanel
    stops={stops.filter((item) => !item.passed)}
    complete
    estimated
    loading={false}
    delaySeconds={0}
    isRealtime
  />,
);
assert.match(estimate, /Kurs z rozkładu/);
assert.doesNotMatch(estimate, /data-status="current"|data-status="next"|data-status="passed"/);
assert.doesNotMatch(estimate, /Szac\. wg GPS:/);

// 7. Puste dane: komunikat zamiast pustej listy.
const empty = renderToStaticMarkup(
  <LiveBusRunPanel stops={[]} complete={false} loading delaySeconds={0} isRealtime={false} />,
);
assert.match(empty, /Wczytywanie kursu/);

// 8. Cała karta pojazdu: kierunek, chipsy stanu, zakładki Odjazdy/Szczegóły.
const bus = {
  vehicleId: "1234",
  model: "Solaris Urbino 12",
  operatorKey: "mzuk" as const,
  operatorName: "MZUK",
  operatorSource: "auto" as const,
  routeName: "9",
  routeColor: "#1e6fbf",
  brigade: "01",
  dutyCode: "9/01",
  dutyStatus: "confirmed" as const,
  dutyLine: "9",
  dutySource: "trip" as const,
  kursowka: "9/01",
  tripId: "t1",
  lat: 50.78,
  lon: 16.28,
  bearing: null,
  delaySeconds: 120,
  speedKmh: 32,
  headsign: "Kozice",
  timestamp: at(10, 20),
  upcomingStops: [
    {
      sequence: 3,
      name: "Podzamcze",
      scheduledArrival: at(10, 22),
      scheduledDeparture: at(10, 22),
    },
  ],
};
const card = renderToStaticMarkup(
  <LiveBusCard
    bus={bus}
    onClose={() => undefined}
    onOpenKursowka={() => undefined}
    onCenter={() => undefined}
    onSetOperator={() => undefined}
  />,
);
assert.match(card, /Kozice/, "kierunek kursu w nagłówku");
assert.doesNotMatch(card, /Pojazd #1234/);
assert.doesNotMatch(card, /Zadanie 9\/01/);
const header = card.slice(
  card.indexOf('data-testid="bus-card-header"'),
  card.indexOf('aria-label="Zamknij kartę autobusu"'),
);
const headerMeta = header.slice(header.indexOf('data-testid="bus-card-header-meta"'));
assert.match(header, /Brygada 9\/01/);
assert.match(header, /#1234/);
assert.match(headerMeta, /Solaris Urbino 12/);
assert.match(headerMeta, /2 min/);
assert.ok(
  card.indexOf('data-testid="bus-card-header-meta"') <
    card.indexOf('aria-label="Zamknij kartę autobusu"'),
);
assert.match(card, /data-testid="bus-card-vertical"/);
assert.match(card, /max-sm:flex-row/);
assert.match(card, /max-sm:gap-y-1/);
assert.match(card, /data-testid="bus-card-actions"/);
assert.match(card, /data-testid="bus-card-menu-toggle"/);
assert.match(card, /data-testid="bus-info-button"/);
assert.match(card, /Informacje o autobusie/);
const busInfo = renderToStaticMarkup(
  <BusInfoDialog
    open
    bus={bus}
    destination="Kozice"
    duty="9/01"
    delayDescription="2 min opóźnienia"
    onClose={() => undefined}
  />,
);
assert.match(busInfo, /data-testid="bus-info-panel"/);
assert.match(busInfo, /Informacje o autobusie/);
assert.match(busInfo, /#1234/);
assert.match(busInfo, /Solaris Urbino 12/);
assert.match(busInfo, /Kozice/);
assert.match(busInfo, /Ostatnia pozycja GPS/);
assert.match(card, /flex-col items-stretch/);
assert.match(card, /data-testid="bus-pane-odjazdy"/);
assert.match(card, /data-testid="bus-pane-szczegoly"/);
assert.match(
  card,
  /max-sm:max-h-\[50dvh\]/,
  "pionowa karta mieści się na telefonie i jest przewijana",
);
const numbered = renderToStaticMarkup(
  <LiveBusRunPanel
    stops={[{ ...stops[0], stopId: "474" }]}
    complete
    loading={false}
    delaySeconds={0}
    isRealtime
    compact
  />,
);
assert.match(numbered, /\(474\)/);
const compactRun = renderToStaticMarkup(
  <LiveBusRunPanel stops={stops} complete loading={false} delaySeconds={120} isRealtime compact />,
);
assert.match(compactRun, /!overflow-visible/, "lista kursu nie tworzy zagnieżdżonego przewijania");
// Domyślnie otwarta jest lista „Odjazdy” (myBus 3.0), a nie szczegóły.
assert.match(
  card,
  /aria-pressed="true"[^>]*data-testid="bus-pane-odjazdy"|data-testid="bus-pane-odjazdy"[^>]*aria-pressed="true"/,
);

// 9. Panel planisty „Przewoźnik wozów” — zmiana firmy bez klikania autobusu na mapie.
// Do tej pory przewoźnika dało się ustawić tylko w karcie pojazdu, czyli po
// kliknięciu konkretnego wozu; przy pustej liście GPS nie było żadnej drogi.
const skaBus = {
  ...bus,
  vehicleId: "501",
  operatorKey: "ska" as const,
  operatorName: "Śląskie Konsorcjum Autobusowe (ŚKA)",
  operatorSource: "manual" as const,
};
const operatorPanel = renderToStaticMarkup(
  <FleetOperatorPanel
    buses={[bus, skaBus]}
    onSetOperator={() => undefined}
    collapsed={false}
    onToggleCollapse={() => undefined}
  />,
);
assert.match(operatorPanel, /data-testid="fleet-operator-panel"/);
assert.match(operatorPanel, /Przewoźnik wozów/);
assert.match(operatorPanel, /Przypisanie firmy do numeru wozu/);
assert.match(
  operatorPanel,
  /data-testid="operator-row-1234"/,
  "każdy wóz z GPS ma swój wiersz z przyciskami MZUK / ŚKA",
);
assert.match(operatorPanel, /1 ręcznie/, "nagłówek liczy ręczne przypisania");
assert.match(operatorPanel, /Przywróć auto \(1\)/, "jest zbiorcze przywrócenie automatu");
assert.match(
  operatorPanel,
  /aria-pressed="true"[^>]*aria-label="Ustaw Śląskie Konsorcjum Autobusowe \(ŚKA\) dla wozu #501/,
  "wiersz pokazuje, że wóz 501 jest ustawiony ręcznie na ŚKA",
);
assert.match(
  operatorPanel,
  /aria-pressed="true"[^>]*aria-label="Ustaw MZUK Sp\. z o\.o\. dla wozu #1234/,
  "wozy bez ręcznego przypisania pokazują operatora z automatu",
);

const emptyOperatorPanel = renderToStaticMarkup(
  <FleetOperatorPanel
    buses={[]}
    onSetOperator={() => undefined}
    collapsed={false}
    onToggleCollapse={() => undefined}
  />,
);
assert.match(
  emptyOperatorPanel,
  /Brak wozów z GPS\./,
  "przy pustej liście GPS panel pokazuje krótki komunikat",
);

// Edytor przewoźnika w karcie planisty jest pionowy.
const plannerCard = renderToStaticMarkup(
  <LiveBusCard
    bus={bus}
    isPlanner
    onClose={() => undefined}
    onOpenKursowka={() => undefined}
    onCenter={() => undefined}
    onSetOperator={() => undefined}
  />,
);
assert.match(plannerCard, /data-testid="operator-editor"/, "planista widzi edytor przewoźnika");
assert.match(plannerCard, /mt-1 flex flex-col gap-1/, "przyciski przewoźnika są jeden pod drugim");
assert.doesNotMatch(plannerCard, /grid-cols-3 gap-1/);

console.log("OK: karta przebiegu kursu — wszystkie przystanki, oś, GPS, legenda, zakładki");

const unknownCard = renderToStaticMarkup(
  <LiveBusCard
    bus={{
      ...bus,
      routeName: "8",
      brigade: "04",
      kursowka: "",
      dutyCode: null,
      dutyStatus: "unresolved",
      headsign: null,
      upcomingStops: [],
      delaySeconds: 0,
      delayKnown: false,
    }}
    onClose={() => undefined}
    onOpenKursowka={() => undefined}
    onCenter={() => undefined}
    onSetOperator={() => undefined}
  />,
);
assert.match(unknownCard, /Brak kierunku/);
assert.match(unknownCard, /Brak danych o opóźnieniu/);
assert.doesNotMatch(unknownCard, /Kurs techniczny|Planowo \(na czas\)/);

const modelHtml = renderToStaticMarkup(
  <LiveBusRunPanel
    stops={[{ ...stops[2], predictionSource: "model" }]}
    complete
    estimated
    loading={false}
    delaySeconds={0}
    isRealtime={false}
  />,
);
assert.match(modelHtml, /GPS:/);
assert.match(modelHtml, /2 min opóźnienia/);
assert.doesNotMatch(modelHtml, /Czasy przyjazdu pochodzą z trasy GTFS/);
