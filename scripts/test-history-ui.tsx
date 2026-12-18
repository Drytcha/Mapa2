import { hasHistoryTripDetails, hasHistoryTripText } from "../src/lib/historyTripQuality";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import HistoryCharts from "../src/components/HistoryCharts";
import HistoryHeatmap from "../src/components/HistoryHeatmap";
import { hasHistoryChartData } from "../src/lib/historyInsights";
import StopDelayList from "../src/components/StopDelayList";
import TripStopTimeline, {
  pairTripStops,
  roundedGpsMinutes,
} from "../src/components/TripStopTimeline";
import type { StopObservation } from "../src/lib/analyticsHistoryStore";
import HistoricalTripDetail from "../src/components/HistoricalTripDetail";
import { formatLocalDateId, type HistoricalTripRecord } from "../src/lib/analyticsHistoryStore";
import { readFileSync } from "node:fs";
import { delayTone } from "../src/lib/delayTone";

assert.match(delayTone(-2), /text-green-800/);
assert.match(delayTone(0), /text-emerald-700/);
assert.match(delayTone(2), /text-amber-700/);
assert.match(delayTone(5), /text-orange-700/);
assert.match(delayTone(15), /text-red-700/);
assert.match(delayTone(Number.NaN), /text-mute/);

const now = Date.now();
const record: HistoricalTripRecord = {
  id: `${formatLocalDateId(now)}|10|trip`,
  dateId: formatLocalDateId(now),
  hour: 8,
  line: "7",
  brigade: "7/01",
  vehicleId: "10",
  destination: "B",
  firstStop: "A",
  lastStop: "B",
  scheduledStartMs: null,
  actualStartMs: null,
  scheduledEndMs: null,
  actualEndMs: null,
  firstDelayMin: 1,
  lastDelayMin: 5,
  maxDelayMin: 5,
  firstSeenMs: now,
  lastSeenMs: now,
};
assert.equal(
  hasHistoryTripDetails({ ...record, destination: "—", firstStop: "—", lastStop: "—" }),
  false,
);
assert.equal(
  hasHistoryTripDetails({ ...record, destination: "  ", firstStop: "-", lastStop: "brak danych" }),
  false,
);
assert.equal(
  hasHistoryTripDetails({ ...record, destination: "Kozice", firstStop: "—", lastStop: "—" }),
  true,
);
assert.equal(
  hasHistoryTripDetails({ ...record, destination: "—", firstStop: "Centrum", lastStop: "—" }),
  true,
);
assert.equal(hasHistoryTripText(null), false);
const chart = renderToStaticMarkup(
  <HistoryCharts
    records={[record]}
    hourlyRecords={[
      { dateId: record.dateId, hour: 8, line: "7", vehicleId: "10", delayMin: 5, observedMs: now },
    ]}
    days={7}
    line="7"
    timeOfDay="all"
    selectedHour={8}
    onSelectHour={() => {}}
    onSelectLine={() => {}}
    onSelectDay={() => {}}
  />,
);
assert.match(chart, /08:00/);
assert.match(chart, new RegExp(`${record.dateId}: 0% punktualnie, 1 obserwacji`));
assert.match(chart, /23:00/);
for (let hour = 0; hour < 24; hour++) {
  assert.match(chart, new RegExp(`>${String(hour).padStart(2, "0")}:00</text>`));
}
assert.match(chart, /h-\[280px\]/);
assert.match(chart, /min-w-\[720px\]/);
assert.match(chart, /Brak zapisanych obserwacji w tej godzinie/);
assert.match(chart, /aria-pressed="true"/);
assert.match(
  chart,
  /średnie opóźnienie 5 min, 90% w granicach 5 min, punktualnie 0%, 1 obserwacji/,
);
assert.match(chart, /Opóźnienie 4–9 min: 1 obserwacji/);
assert.match(chart, /Opóźnienie 1–3 min \(w normie\)/);
assert.match(chart, /role="button"/);
const hourlySample = {
  dateId: record.dateId,
  hour: 9,
  line: "7",
  vehicleId: "10",
  delayMin: 4,
  observedMs: now,
};
assert.equal(
  hasHistoryChartData([], []),
  false,
  "nie pokazuj wykresów, gdy brak obu rodzajów danych",
);
assert.equal(
  hasHistoryChartData([], [hourlySample]),
  true,
  "same obserwacje godzinowe wystarczają do pokazania wykresu",
);
assert.equal(hasHistoryChartData([record], []), true);
const hourlyOnlyChart = renderToStaticMarkup(
  <HistoryCharts
    records={[]}
    hourlyRecords={[hourlySample]}
    days={7}
    line="all"
    timeOfDay="all"
    selectedHour={null}
    onSelectHour={() => {}}
    onSelectLine={() => {}}
    onSelectDay={() => {}}
  />,
);
assert.match(hourlyOnlyChart, /data-testid="history-hourly-chart"/);
assert.match(hourlyOnlyChart, /09:00, średnie opóźnienie 4 min, 90% w granicach 4 min/);
const heatmap = renderToStaticMarkup(
  <HistoryHeatmap
    samples={[
      { dateId: record.dateId, hour: 8, line: "7", vehicleId: "10", delayMin: 5, observedMs: now },
      { dateId: record.dateId, hour: 8, line: "7", vehicleId: "11", delayMin: 1, observedMs: now },
    ]}
  />,
);
assert.match(heatmap, /średnio 3.0 min, 2 obserwacji/);
assert.match(heatmap, /brak danych/);
assert.match(heatmap, /Dotknij pola/);
assert.equal(renderToStaticMarkup(<HistoryHeatmap samples={[]} />), "");
const list = renderToStaticMarkup(
  <StopDelayList
    rows={[
      { name: "11 Listopada – Stara", sequence: 1, hours: new Map([[8, { count: 2, sum: -10 }]]) },
      { id: "284", name: "Centrum", sequence: 2, hours: new Map([[9, { count: 2, sum: 6 }]]) },
      { id: "999", name: "Bez danych", sequence: 3, isMain: false, hours: new Map() },
    ]}
  />,
);
assert.match(list, /11 Listopada – Stara/);
assert.match(list, /-5 min/);
assert.match(list, /\+3 min/);
assert.match(list, /2 obserwacji/);
assert.match(list, /Centrum \(284\)/);
assert.match(list, /Bez danych \(999\)/);
assert.match(list, /data-stop-kind="variant"/);
assert.match(list, /ml-6 border-l-2/);
assert.match(list, /data-stop-kind="main"/);
assert.match(list, /Brak obserwacji/);
assert.match(list, /nie w chwili odjazdu/);
assert.match(list, /bg-green-800/);
assert.match(list, /bg-amber-400/);
assert.equal(renderToStaticMarkup(<StopDelayList rows={[]} />), "");
const stops = renderToStaticMarkup(<HistoricalTripDetail record={record} />);
assert.match(stops, /Wyszukiwanie w rozkładzie/);
const stopHistorySource = readFileSync("src/components/StopHistoryPanel.tsx", "utf8");
assert.match(
  stopHistorySource,
  /className="mt-2 overflow-x-auto" data-testid="stop-observations-table-scroll"/,
);
assert.match(stopHistorySource, /min-w-\[720px\]/);
// Wybór trasy (kierunku) w panelu opóźnień: bez tego lista mieszała oba kierunki
// linii i nie dało się porównać opóźnień jednej trasy.
assert.match(stopHistorySource, /data-testid="history-route-picker"/);
assert.match(stopHistorySource, /aria-pressed=\{selectedRoute === route\.key\}/);
assert.match(stopHistorySource, /filterStopRouteVariants\(variants, routes, selectedRoute\)/);
assert.match(stopHistorySource, /Wszystkie trasy/);
const vehicleHistorySource = readFileSync("src/components/VehicleHistory.tsx", "utf8");
assert.match(vehicleHistorySource, /matchObservedTrip\(store\.base, matching\)/);
assert.match(vehicleHistorySource, /sample\.tripId === sourceTripId/);
assert.match(
  vehicleHistorySource,
  /<TripStopTimeline\s+stops=\{stops\}\s+observations=\{observations\}\s+proximity=\{proximity\}\s+visits=\{visits\}\s+\/>/,
);
const plan = [
  { id: "742", name: "Plac", departureMs: now, sequence: 1 },
  { id: "744", name: "Centrum", departureMs: now + 60000, sequence: 2 },
];
const proximityMarkup = renderToStaticMarkup(
  <TripStopTimeline
    stops={plan}
    observations={null}
    proximity={new Map([[0, { observedMs: now, distanceMeters: 12 }]])}
  />,
);
/*
 * Gdy plan jest znany, sam odczyt GPS przy przystanku daje opóźnienie — dla
 * linii 30 (brak kursu i przystanków w źródle) to jedyny dowód, więc panel
 * musi pokazać „Punktualnie/Opóźnienie X min", a nie tylko „GPS w pobliżu".
 * Odczyt dokładnie w planie to „Punktualnie", nie „Opóźnienie 0 min".
 */
// Godzina zależy od `now` w teście — sprawdzamy strukturę, nie konkretną minutę.
assert.match(proximityMarkup, /Punktualnie · <span class="metric">\d{2}:\d{2}<\/span>/);
assert.match(proximityMarkup, /nie potwierdzony odjazd/);
assert.match(proximityMarkup, /~12 m od przystanku/);
assert.doesNotMatch(proximityMarkup, /Opóźnienie 0 min/);
// Bez planu (departureMs = 0) nie zmyślamy opóźnienia — zostaje sam odczyt GPS.
const noPlanMarkup = renderToStaticMarkup(
  <TripStopTimeline
    stops={[{ id: "742", name: "Plac", departureMs: 0, sequence: 1 }]}
    observations={null}
    proximity={new Map([[0, { observedMs: now, distanceMeters: 12 }]])}
  />,
);
assert.match(noPlanMarkup, /GPS w pobliżu/);
assert.doesNotMatch(noPlanMarkup, /Punktualnie|Opóźnienie/);
// Odczyt 3 minuty po planie to opóźnienie, a nie „GPS w pobliżu".
const lateMarkup = renderToStaticMarkup(
  <TripStopTimeline
    stops={plan}
    observations={null}
    proximity={new Map([[0, { observedMs: now + 180_000, distanceMeters: 10 }]])}
  />,
);
assert.match(lateMarkup, /Opóźnienie <span class="metric">3<\/span> min|Opóźnienie 3 min/);
const sample: StopObservation = {
  dateId: record.dateId,
  hour: 8,
  line: "2",
  vehicleId: "16",
  destination: "Koniec",
  stopName: "Plac",
  sequence: 0,
  scheduledMs: now,
  observedMs: now - 30000,
  delayMin: -1,
  delayMs: -61000,
};
const unknown = { ...sample, stopName: "Nieznany" };
const paired = pairTripStops(plan, [sample, unknown]);
assert.equal(paired.byIndex.get(0), sample);
assert.deepEqual(paired.unmatched, [unknown]);
assert.equal(pairTripStops([plan[0], { ...plan[0], id: "inne" }], [sample]).byIndex.size, 0);
const timeline = renderToStaticMarkup(
  <TripStopTimeline stops={plan} observations={[sample, unknown]} />,
);
assert.match(timeline, /Plac.*742/);
assert.match(timeline, /Centrum.*744/);
assert.match(timeline, /Przyspieszenie 1 min/);
assert.match(timeline, /<s class="metric">/);
assert.doesNotMatch(timeline, /1 s|odczyt/);
for (const [ms, expected] of [
  [30000, 0],
  [30001, 1],
  [90000, 1],
  [110000, 2],
  [-90000, -1],
  [-110000, -2],
])
  assert.equal(roundedGpsMinutes(ms), expected);
assert.match(timeline, /Planowo/);
assert.doesNotMatch(timeline, /Orientacyjnie/);
assert.doesNotMatch(timeline, /Brak GPS|Bez opóźnienia/);
assert.match(timeline, /Nieprzypisane obserwacje/);
assert.match(timeline, /nie potwierdzony odjazd/);
assert.doesNotMatch(timeline, /faktyczny odjazd|punktualnie/);
const punctual = renderToStaticMarkup(
  <TripStopTimeline stops={plan} observations={[{ ...sample, delayMs: 30000 }]} />,
);
assert.match(punctual, /Punktualnie/);
assert.match(punctual, /Planowo/);
const farPlan = [plan[0], { ...plan[1], departureMs: now + 11 * 60000 }];
assert.match(
  renderToStaticMarkup(<TripStopTimeline stops={farPlan} observations={[sample]} />),
  /Planowo/,
);
assert.doesNotMatch(
  renderToStaticMarkup(<TripStopTimeline stops={plan} observations={null} />),
  /Brak GPS|Nie udało się pobrać obserwacji/,
);
const fallback = renderToStaticMarkup(<TripStopTimeline stops={null} observations={[sample]} />);
assert.match(fallback, /Zapisane obserwacje GPS/);
assert.match(
  renderToStaticMarkup(<TripStopTimeline stops={plan} observations={null} />),
  /Planowo/,
);
assert.match(vehicleHistorySource, /Szacunkowo dopasowany kurs rozkładowy/);
const analyticsSource = readFileSync("src/components/AnalyticsPanel.tsx", "utf8");
assert.match(analyticsSource, /hasHistoryChartData\(historyChartRecords, historyHeatmapSamples\)/);
assert.match(analyticsSource, /data-testid="analytics-history-empty"/);
assert.match(analyticsSource, /history-empty-hourly-count/);
assert.match(
  analyticsSource,
  /data-testid="analytics-history-empty"[\s\S]*?\{historyCharts\}[\s\S]*?\{historyHeatmap\}/,
);
assert.match(analyticsSource, /delayTone\(live\.highestDelay\.delayMin\)/);
assert.match(analyticsSource, /delayTone\(live\.lowestDelay\.delayMin\)/);
assert.match(analyticsSource, /delayTone\(delayMin\)/);
assert.doesNotMatch(analyticsSource, /Mała liczba zapisów — wynik może być niereprezentatywny/);
const detailSource = readFileSync("src/components/HistoricalTripDetail.tsx", "utf8");
assert.match(detailSource, /sample\.tripId === sourceTripId/);
assert.match(detailSource, /matchObservedTrip\(base, matching\)/);
assert.match(detailSource, /<TripStopTimeline\s+stops=\{stops\}\s+observations=\{observations\}/);
const tripSource = readFileSync("src/components/TripsHistoryPanel.tsx", "utf8");
/*
 * Kurs bez rozkładu (linia 30) ma `destination`/`firstStop`/`lastStop` = „—”,
 * ale konkretny wóz — to zapisany przejazd, nie pusta próbka GPS. Filtr listy
 * musi go wpuścić, inaczej historia linii 30 jest pusta mimo danych w D1.
 */
assert.match(
  tripSource,
  /hasHistoryTripDetails\(r\) \|\| hasHistoryTripText\(r\.vehicleId\)/,
  "lista kursów pokazuje przejazdy bez nazw przystanków, ale z konkretnym pojazdem",
);
assert.doesNotMatch(
  tripSource,
  /records\.filter\(\(r\) => \(isPlanner \|\| !isPlannerOnlyLine\(r\.line\)\) && hasHistoryTripDetails\(r\)\)/,
  "stara reguła „tylko rekordy z nazwami” już nie obowiązuje",
);
// Brak wspólnej historii ≠ brak kursów: panel musi to powiedzieć wprost.
assert.match(
  tripSource,
  /loadHistoryWithStatus\(\)/,
  "panel zna status odpowiedzi serwera, nie tylko listę rekordów",
);
assert.match(
  tripSource,
  /data-testid="history-remote-unavailable"/,
  "panel ostrzega, gdy wspólna historia nie odpowiedziała",
);
assert.match(tripSource, /Spróbuj ponownie/, "ostrzeżenie daje ponowienie bez przeładowania");
assert.match(tripSource, /history-selection-summary/);
assert.match(tripSource, /history-trip-card/);
assert.match(tripSource, /Poprzedni kurs/);
assert.match(tripSource, /potwierdzenie\s+odjazdów/);
assert.match(tripSource, /<HistoricalTripDetail record=\{selectedTrip\}/);
assert.match(tripSource, /history-trip-header/);
assert.match(tripSource, /sticky -top-3/);
assert.match(timeline, /Godzina według GPS/);
assert.match(timeline, /border-l-\[3px\]/);
assert.doesNotMatch(tripSource, /line-through/);
const workflow = readFileSync(".github/workflows/deploy-cloudflare.yml", "utf8");
assert.match(
  workflow,
  /github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request'/,
);
console.log("OK: analityka godzinowa i planowane przystanki bez pozorowania obserwacji GPS");
