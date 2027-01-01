/**
 * Przebieg kursu → klik w przystanek: ma otworzyć **rozkład przystanku**
 * (widok „stop" w sidebarze) i przybliżyć mapę na przystanku, a nie tylko
 * wybrać przystanek docelowy podróżnego. Test pilnuje kontraktu panelu
 * (`CoursePreviewCard`) i podpięcia w aplikacji (`MapPlanerApp`).
 *
 * Wybór przystanku docelowego (podróżny wysiada wcześniej) zostaje jako
 * osobny guzik przy wierszu — inaczej jedno kliknięcie musiałoby robić dwie
 * rzeczy naraz i mieszać trasę z rozkładem.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CoursePreviewCard from "../src/components/CoursePreviewCard";
import type { CoursePreview } from "../src/lib/engine/gtfsStore";

const noop = () => {};

const coursePath: [number, number][] = [
  [50.77, 16.28],
  [50.77, 16.29],
  [50.77, 16.3],
];

const course = {
  tripId: "trip-1",
  dateId: "20261231",
  routeShort: "10",
  routeLong: "Wałbrzych — Szczawienko",
  headsign: "Szczawienko",
  dutyCode: "10/02",
  operatorKey: "mzuk",
  operatorName: "MZUK",
  color: "#0d4f3b",
  textColor: "#ffffff",
  startMs: 0,
  endMs: 1_200_000,
  distanceMeters: 4200,
  path: coursePath,
  polylines: [coursePath],
  approximate: false,
  unresolvedGaps: 0,
  stops: [
    {
      id: "1001",
      name: "Start",
      lat: 50.77,
      lon: 16.28,
      sequence: 1,
      arrivalMs: 0,
      departureMs: 0,
      afterMidnight: false,
    },
    {
      id: "1002",
      name: "Pośredni",
      lat: 50.77,
      lon: 16.295,
      sequence: 2,
      arrivalMs: 600_000,
      departureMs: 600_000,
      afterMidnight: false,
    },
    {
      id: "1003",
      name: "Koniec",
      lat: 50.77,
      lon: 16.3,
      sequence: 3,
      arrivalMs: 1_200_000,
      departureMs: 1_200_000,
      afterMidnight: false,
    },
  ],
} satisfies CoursePreview;

/* ── 1. Klik w przystanek = rozkład przystanku (nowe zachowanie) ─────────── */

const opened: string[] = [];
const withOpenStop = renderToStaticMarkup(
  <CoursePreviewCard
    course={course}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
    onSelectRouteTarget={noop}
    onOpenStop={(stop) => opened.push(stop.id)}
  />,
);
assert.match(
  withOpenStop,
  /Otwórz rozkład przystanku: Pośredni/,
  "wiersz przystanku zapowiada otwarcie rozkładu (title)",
);
assert.match(
  withOpenStop,
  /Kliknij przystanek: rozkład i mapa\./,
  "nagłówek listy mówi, co robi klik w przystanek",
);
assert.match(
  withOpenStop,
  /data-testid="course-preview-stop-target"/,
  "wybór przystanku docelowego ma osobny guzik (podróżny wysiada wcześniej)",
);
assert.equal(
  withOpenStop.match(/data-testid="course-preview-stop-center"/g)?.length ?? 0,
  0,
  "bez osobnego „Pokaż na mapie” — klik w wiersz już centruje mapę",
);
assert.equal(
  withOpenStop.match(/data-testid="course-preview-stop"/g)?.length,
  course.stops.length,
  "każdy przystanek kursu ma wiersz",
);

/* ── 2. Bez handlera rozkładu zachowanie zostaje po staremu ─────────────── */

const passengerOnly = renderToStaticMarkup(
  <CoursePreviewCard
    course={course}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
    onSelectRouteTarget={noop}
  />,
);
assert.match(
  passengerOnly,
  /data-testid="course-preview-stop-center"/,
  "podróżny nadal ma guzik „Pokaż na mapie” przy wierszu",
);
assert.equal(
  passengerOnly.match(/data-testid="course-preview-stop-target"/g)?.length ?? 0,
  0,
  "bez rozkładu klik w wiersz nadal wybiera przystanek docelowy",
);
assert.match(
  passengerOnly,
  /Kliknij przystanek, aby zobaczyć trasę do niego\./,
  "bez rozkładu lista nadal zapowiada trasę do przystanku",
);

const plain = renderToStaticMarkup(
  <CoursePreviewCard
    course={course}
    onClose={noop}
    onFit={noop}
    onBack={noop}
    onSelectStop={noop}
  />,
);
assert.match(plain, /Pokaż na mapie: Pośredni/, "bez żadnego handlera zostaje samo wycentrowanie");
assert.equal(
  plain.match(/data-testid="course-preview-stop-(target|center)"/g)?.length ?? 0,
  0,
  "bez handlerów nie ma dodatkowych guzików",
);

/* ── 3. Aplikacja podpina rozkład przystanku + centrowanie mapy ──────────── */

const app = readFileSync("src/components/MapPlanerApp.tsx", "utf8");
assert.match(
  app,
  /const openStopFromCourse = useCallback\(\s*\(stop: CoursePreviewStop\) => \{/,
  "aplikacja ma handler kliknięcia w przystanek kursu",
);
assert.match(
  app,
  /gtfsId: stop\.id/,
  "rozkład jest pobierany po identyfikatorze GTFS przystanku z kursu",
);
assert.match(
  app,
  /source: "timetable"/,
  "przystanek kursu jest traktowany jak przystanek z rozkładu (nie OSM)",
);
assert.match(
  app,
  /selectStopFromFinder\(\{/,
  "handler otwiera widok przystanku i centruje mapę (jak wyszukiwarka przystanków)",
);
assert.equal(
  app.match(/onOpenStop=\{openStopFromCourse\}/g)?.length,
  2,
  "oba warianty panelu kursu (rail i telefon) dostają obsługę rozkładu",
);
// Otwarcie przystanku ma jednoznacznie ustawić widok: „stop" + sidebar,
// i przybliżyć mapę do zoomu 16 wycentrowanego na przystanku.
assert.match(
  app,
  /sidebarActions\.setView\("stop"\);[\s\S]{0,600}?runOnMap\(\(map\) => map\.centerOn\(stop\.lat, stop\.lon, 16\)\)/,
  "widok przystanku otwiera kartę przystanku i centruje mapę na zoomie 16",
);
// Hook testowy E2E: bieżący zoom i środek mapy w DOM (bez API Leafleta).
const mapView = readFileSync("src/components/MapView.tsx", "utf8");
assert.match(
  mapView,
  /container\.dataset\.zoom = z\.toFixed\(2\)/,
  "mapa publikuje zoom dla testów",
);
assert.match(
  mapView,
  /container\.dataset\.center = /,
  "mapa publikuje środek widoku dla testów (wycentrowanie na przystanku)",
);
assert.match(
  mapView,
  /map\.on\("moveend zoomend", syncZoomTier\)/,
  "zoom i środek odświeżają się po każdej zmianie widoku",
);

// Trasa kursu musi zostać na mapie: handler nie czyści overlayu kursu.
const handler = app.slice(
  app.indexOf("const openStopFromCourse = useCallback("),
  app.indexOf("// Klik w kropkę przystanku na mapie"),
);
assert.ok(handler.length > 0, "handler jest zdefiniowany przed obsługą kliknięć w mapę");
assert.doesNotMatch(
  handler,
  /setKursowkaOverlay\(null\)/,
  "otwarcie rozkładu nie kasuje przebiegu kursu z mapy",
);

// Funkcja musi być zapowiedziana w „Co nowego" (stała zasada publikacji).
const notice = readFileSync("src/config/majorUpdate.ts", "utf8");
assert.match(
  notice,
  /Przystanek w przebiegu kursu otwiera swój rozkład/,
  "„Co nowego” opisuje klik w przystanek i przybliżenie mapy",
);
assert.match(notice, /rozkład tego przystanku/, "komunikat mówi, co dokładnie się otwiera");

console.log(
  "OK: klik w przystanek w przebiegu kursu — rozkład przystanku, przybliżenie i wycentrowanie mapy, osobny guzik trasy do przystanku dla podróżnego",
);
