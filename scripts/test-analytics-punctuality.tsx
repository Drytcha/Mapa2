import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  computeHistoryAnalytics,
  punctualityBreakdown,
  type HistoricalTripRecord,
} from "../src/lib/analyticsHistoryStore";
import PunctualityBreakdown from "../src/components/PunctualityBreakdown";

const one = (delay: number | null) => punctualityBreakdown([{ lastDelayMin: delay }]);

// Granice progów: opóźnienia są całkowitymi minutami, więc „powyżej X min”
// to wartość > X. -1…3 min to punktualność, ≤ -2 to przyspieszenie powyżej 1 min.
assert.equal(one(-2).earlyOver1Min, 1, "-2 min to przyspieszenie powyżej 1 min");
assert.equal(one(-1).earlyOver1Min, 0);
assert.equal(one(-1).onTime, 1, "-1 min wciąż jest punktualne");
assert.equal(one(3).onTime, 1, "3 min wciąż jest punktualne");
assert.equal(one(3).lateOver3Min, 0);
assert.equal(one(4).lateOver3Min, 1, "4 min to opóźnienie powyżej 3 min");
assert.equal(one(4).lateOver5Min, 0);
assert.equal(one(5).lateOver5Min, 0, "5 min to nie „powyżej 5 min”");
assert.equal(one(6).lateOver5Min, 1);
assert.equal(one(10).lateOver10Min, 0, "10 min to nie „powyżej 10 min”");
assert.equal(one(11).lateOver10Min, 1);
assert.equal(one(15).lateOver15Min, 0, "15 min to nie „powyżej 15 min”");
assert.equal(one(16).lateOver15Min, 1);
assert.equal(one(20).lateOver20Min, 0, "20 min to nie „powyżej 20 min”");
assert.equal(one(21).lateOver20Min, 1);
assert.equal(one(21).lateOver3Min, 1, "progi opóźnień są kumulatywne");

// Kurs bez pomiaru nie jest ani punktualny, ani przyspieszony/opóźniony.
assert.deepEqual(one(null), {
  totalTrips: 1,
  measuredTrips: 0,
  unmeasuredTrips: 1,
  earlyOver1Min: 0,
  onTime: 0,
  lateOver3Min: 0,
  lateOver5Min: 0,
  lateOver10Min: 0,
  lateOver15Min: 0,
  lateOver20Min: 0,
});
assert.equal(one(Number.NaN).unmeasuredTrips, 1, "NaN nie udaje pomiaru");
assert.deepEqual(punctualityBreakdown([]), {
  totalTrips: 0,
  measuredTrips: 0,
  unmeasuredTrips: 0,
  earlyOver1Min: 0,
  onTime: 0,
  lateOver3Min: 0,
  lateOver5Min: 0,
  lateOver10Min: 0,
  lateOver15Min: 0,
  lateOver20Min: 0,
});

const delays: Array<number | null> = [
  -5,
  -2,
  -1,
  0,
  3,
  4,
  5,
  6,
  10,
  11,
  15,
  16,
  20,
  21,
  30,
  null,
  Number.NaN,
];
const breakdown = punctualityBreakdown(delays.map((lastDelayMin) => ({ lastDelayMin })));
assert.deepEqual(breakdown, {
  totalTrips: 17,
  measuredTrips: 15,
  unmeasuredTrips: 2,
  earlyOver1Min: 2,
  onTime: 3,
  lateOver3Min: 10,
  lateOver5Min: 8,
  lateOver10Min: 6,
  lateOver15Min: 4,
  lateOver20Min: 2,
});
// Rozłączna trójka sumuje się do kursów z pomiarem; progi monotonicznie maleją.
assert.equal(
  breakdown.earlyOver1Min + breakdown.onTime + breakdown.lateOver3Min,
  breakdown.measuredTrips,
);
assert.ok(
  breakdown.lateOver3Min >= breakdown.lateOver5Min &&
    breakdown.lateOver5Min >= breakdown.lateOver10Min &&
    breakdown.lateOver10Min >= breakdown.lateOver15Min &&
    breakdown.lateOver15Min >= breakdown.lateOver20Min,
);

const record = (index: number, delay: number | null): HistoricalTripRecord => ({
  id: `2026-12-02|${index}|trip`,
  dateId: "2026-12-02",
  hour: 10,
  line: "2",
  brigade: "2/01",
  vehicleId: `${100 + index}`,
  destination: "B",
  firstStop: "A",
  lastStop: "B",
  scheduledStartMs: null,
  actualStartMs: null,
  scheduledEndMs: null,
  actualEndMs: null,
  firstDelayMin: delay,
  lastDelayMin: delay,
  maxDelayMin: delay,
  firstSeenMs: Date.parse("2026-12-02T10:00:00+01:00"),
  lastSeenMs: Date.parse("2026-12-02T10:00:00+01:00"),
});
const history = computeHistoryAnalytics(
  delays.map((delay, i) => record(i, delay)),
  {
    days: 7,
    line: "all",
    timeOfDay: "all",
    referenceDateId: "2026-12-02",
  },
);
assert.equal(history.totalTrips, 17);
assert.equal(history.measuredTrips, 15, "mianownikiem są kursy z pomiarem, nie wszystkie zapisy");
assert.deepEqual(history.punctuality, breakdown);
// 3/15, 10/15 i 2/15 — wcześniej dzielone przez 17 zapisów (z kursami bez pomiaru).
assert.equal(history.onTimePct, 20);
assert.equal(history.latePct, 67);
assert.equal(history.earlyPct, 13);
assert.equal(history.averageDelayMin, 8.9, "średnia 133/15, nie 133/17");
// Dotychczasowy rozkład paska wykresów zostaje bez zmian.
assert.deepEqual(history.distribution, {
  early: 2,
  onTime: 3,
  late4to9: 3,
  late10to14: 2,
  late15to24: 4,
  late25plus: 1,
});

// Tabela: etykiety progów z żądania, liczba kursów i udział procentowy w parze.
const markup = renderToStaticMarkup(<PunctualityBreakdown punctuality={breakdown} />);
assert.match(markup, /data-testid="analytics-delay-distribution"/);
assert.match(markup, /data-testid="analytics-punctuality-breakdown"/);
assert.match(markup, /Punktualność kursów/);
assert.match(markup, /Pomiar: 15 · pominięto 2\./);
assert.match(markup, /Ocena: ostatni zapisany pomiar opóźnienia kursu/);
assert.match(markup, /nie tylko ostatni przystanek/);
assert.match(markup, /Przyspieszenie: od 2 min przed czasem/);
assert.match(markup, /Punktualnie: od 1 min przed do 3 min opóźnienia/);
assert.match(markup, /Opóźnienie: od 4 min/);
assert.match(markup, /data-testid="analytics-punctuality-total"/);
assert.match(markup, /Wszystkie kursy<\/td><td[^>]*>17<\/td><td[^>]*>100%<\/td>/);
for (const [label, count, pct] of [
  ["Przyspieszenie powyżej 1 min", 2, 13],
  ["Punktualnie", 3, 20],
  ["Opóźnienie powyżej 3 min", 10, 67],
  ["w tym powyżej 5 min opóźnienia", 8, 53],
  ["w tym powyżej 10 min opóźnienia", 6, 40],
  ["w tym powyżej 15 min opóźnienia", 4, 27],
  ["w tym powyżej 20 min opóźnienia", 2, 13],
] as const) {
  assert.match(
    markup,
    new RegExp(`${label}</td><td[^>]*>${count}</td><td[^>]*>${pct}%</td>`),
    `${label}: ${count} (${pct}%)`,
  );
}
// Pasek pokazuje rozłączne pasma tych samych progów (4–5, 6–10, 11–15, 16–20, >20).
assert.match(markup, /Opóźnienie 4–5 min: 2 \(13%\)/);
assert.match(markup, /Opóźnienie 6–10 min: 2 \(13%\)/);
assert.match(markup, /Opóźnienie 11–15 min: 2 \(13%\)/);
assert.match(markup, /Opóźnienie 16–20 min: 2 \(13%\)/);
assert.match(markup, /procentów nie sumujemy/);
// Mianownik procentów jest nazwany wprost, wraz z kursami bez pomiaru.
assert.match(markup, /Pomiar: 15 · pominięto 2/);

// Duże liczby — komórki tabeli i zdanie nad nią (grupowanie separatorem
// zależy od ICU środowiska, więc dopuszczamy zarówno „1234”, jak i „1 234”).
const manyOnTime = punctualityBreakdown(Array.from({ length: 1234 }, () => ({ lastDelayMin: 0 })));
const manyMarkup = renderToStaticMarkup(<PunctualityBreakdown punctuality={manyOnTime} />);
assert.match(manyMarkup, /Pomiar: 1\s?234/);
assert.match(manyMarkup, /Punktualnie<\/td><td[^>]*>1\s?234<\/td><td[^>]*>100%<\/td>/);

// Bez żadnego pomiaru nie ma tabeli z zerami — jest komunikat o braku danych.
const noMeasurement = renderToStaticMarkup(
  <PunctualityBreakdown
    punctuality={punctualityBreakdown([{ lastDelayMin: null }, { lastDelayMin: null }])}
  />,
);
assert.match(noMeasurement, /Brak pomiarów/);
assert.match(noMeasurement, /2 bez pomiaru/);
assert.doesNotMatch(noMeasurement, /analytics-punctuality-breakdown/);

// Panel analityki pokazuje to zestawienie w zakładce Historia oraz liczby
// przyspieszonych/opóźnionych także na głównej karcie punktualności.
const panelSource = readFileSync("src/components/AnalyticsPanel.tsx", "utf8");
assert.match(panelSource, /<PunctualityBreakdown punctuality=\{history\.punctuality\} \/>/);
assert.match(panelSource, /history\.punctuality\.earlyOver1Min/);
assert.match(panelSource, /history\.punctuality\.lateOver3Min/);
assert.match(panelSource, /przyspieszenie powyżej 1 min:/);
assert.match(panelSource, /opóźnienie powyżej 3 min:/);

console.log("OK: punktualność kursów liczbowo i procentowo (progi 1/3/5/10/15/20 min)");
