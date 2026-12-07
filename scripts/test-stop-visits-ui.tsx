import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import TripStopTimeline, {
  pairTripVisits,
  visitDelayMinutes,
} from "../src/components/TripStopTimeline";
import type { StopVisit } from "../src/lib/analyticsHistoryStore";
import type { HistoricalScheduledStop } from "../src/lib/historyTripStops";

const now = 1_800_000_000_000;
const plan: HistoricalScheduledStop[] = [
  { id: "742", name: "Plac", departureMs: now - 120_000, sequence: 1 },
  { id: "744", name: "Centrum", departureMs: now, sequence: 2 },
];

function visit(overrides: Partial<StopVisit> = {}): StopVisit {
  return {
    dateId: "2026-12-07",
    hour: 12,
    line: "10",
    vehicleId: "16",
    tripId: "trip-1",
    sequence: 2,
    stopName: "Centrum",
    scheduledMs: now,
    observedMs: now,
    arrivedMs: now,
    departedMs: null,
    windowFromMs: now - 60_000,
    windowToMs: now,
    dwellS: null,
    delayMin: 0,
    method: "next_advanced",
    ...overrides,
  };
}

/* 1. Dopasowanie: po numerze przystanku, nie po nazwie. */
const paired = pairTripVisits(plan, [visit()]);
assert.equal(paired.byIndex.get(1)?.length, 1, "przejazd trafia do przystanku o tym numerze");
assert.equal(paired.byIndex.get(0), undefined);
assert.equal(paired.unmatched.length, 0);

/* 2. Kilka kursów tego samego przystanku (linia jeżdżona wielokrotnie) nie ginie. */
const twice = pairTripVisits(plan, [
  visit(),
  { ...visit(), tripId: "trip-2", arrivedMs: now + 60_000 },
]);
assert.equal(twice.byIndex.get(1)?.length, 2, "każdy przejazd zostaje, nie tylko ostatni");

/* 3. Przejazd przystanku spoza dopasowanego kursu ląduje w „nieprzypisanych”. */
const foreign = pairTripVisits(plan, [visit({ sequence: 99, stopName: "Inny", scheduledMs: 0 })]);
assert.equal(foreign.unmatched.length, 1);

/* 4. Opóźnienie liczone z dowodu, nie z planu. */
assert.equal(visitDelayMinutes(visit({ arrivedMs: now + 120_000, delayMin: 2 })), 2);
assert.equal(
  visitDelayMinutes(visit({ arrivedMs: now - 60_000, delayMin: null, scheduledMs: now })),
  -1,
);
assert.equal(visitDelayMinutes(visit({ arrivedMs: null, delayMin: null })), null);

/* 5. Znany przejazd: godzina z dowodu, plan przekreślony. */
const markup = renderToStaticMarkup(
  <TripStopTimeline
    stops={plan}
    observations={null}
    visits={[visit({ delayMin: 3, arrivedMs: now + 180_000 })]}
  />,
);
assert.match(markup, /Opóźnienie 3 min/, "minuty opóźnienia pochodzą z przejazdu");
assert.match(markup, /Faktyczny przejazd wykryty/);
assert.doesNotMatch(
  markup,
  /nie potwierdzony odjazd/,
  "przy dowodzie nie ma już zastrzeżenia o szacunku",
);

/* 6. Punktualny przejazd jest wprost nazwany. */
assert.match(
  renderToStaticMarkup(<TripStopTimeline stops={plan} visits={[visit({ delayMin: 0 })]} />),
  /Punktualnie/,
);

/* 7. Postój: pokazany odjazd i czas zatrzymania. */
const dwell = renderToStaticMarkup(
  <TripStopTimeline
    stops={plan}
    visits={[visit({ method: "dwell", departedMs: now + 45_000, dwellS: 45, delayMin: 1 })]}
  />,
);
assert.match(dwell, /odjazd/);
assert.match(dwell, /postój 45 s/);

/* 8. Brak dowodu czasu (dziura w GPS) nie udaje godziny. */
const coarse = renderToStaticMarkup(
  <TripStopTimeline
    stops={plan}
    visits={[visit({ method: "coarse", arrivedMs: null, delayMin: null })]}
  />,
);
assert.match(coarse, /Przejazd wykryty/);
assert.match(coarse, /czas niepewny/);
assert.doesNotMatch(coarse, /Punktualnie|Opóźnienie/, "bez dowodu nie ma werdyktu o opóźnieniu");

/* 9. Brak przejazdów zachowuje dotychczasowe zachowanie. */
const withoutVisits = renderToStaticMarkup(
  <TripStopTimeline stops={plan} observations={null} visits={null} />,
);
assert.match(withoutVisits, /GPS: szacunek przed przystankiem/);
assert.match(withoutVisits, /Planowo/);

console.log("OK: przejazdy przystanków w osi kursu — dopasowanie, opóźnienie, postój, brak dowodu");
