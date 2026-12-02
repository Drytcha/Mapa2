import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import HistoryCharts from "../src/components/HistoryCharts";
import HistoricalTripDetail from "../src/components/HistoricalTripDetail";
import { formatLocalDateId, type HistoricalTripRecord } from "../src/lib/analyticsHistoryStore";
import { readFileSync } from "node:fs";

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
const chart = renderToStaticMarkup(
  <HistoryCharts
    records={[record]}
    days={7}
    line="7"
    timeOfDay="all"
    selectedHour={8}
    onSelectHour={() => {}}
    onSelectLine={() => {}}
  />,
);
assert.match(chart, /08:00/);
assert.match(chart, /aria-pressed="true"/);
const stops = renderToStaticMarkup(<HistoricalTripDetail record={record} />);
assert.match(stops, /Godziny są planowane/);
assert.match(stops, /nie zawierają potwierdzonych czasów/);
const tripSource = readFileSync("src/components/TripsHistoryPanel.tsx", "utf8");
assert.match(tripSource, /<HistoricalTripDetail record=\{selectedTrip\}/);
assert.match(tripSource, /Obserwacje GPS/);
assert.doesNotMatch(tripSource, /line-through/);
const workflow = readFileSync(".github/workflows/deploy-cloudflare.yml", "utf8");
assert.match(
  workflow,
  /github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request'/,
);
console.log("OK: analityka godzinowa i planowane przystanki bez pozorowania obserwacji GPS");
