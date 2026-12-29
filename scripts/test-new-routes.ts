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
  deleteNewRoute,
  isNewRouteSlug,
  loadNewRoute,
  loadNewRoutes,
  newRouteSharePath,
  newRouteShareUrl,
  newRoutesApiBase,
  sanitizeNewRoute,
  saveNewRoute,
  saveNewRouteOrder,
} from "../src/lib/newRoutes";
import { newRouteSlugFromPath, newRouteSlugFromUrl, SIDEBAR_PATHS } from "../src/lib/sidebarRoutes";
import { generatePagesRoutes } from "./pages-routes";
import {
  buildRouteBetweenPoints,
  dedupeRoutePoints,
  formatRouteLength,
  interleaveRouteViaPoints,
  isDegenerateRoute,
  nearestRouteLegIndex,
  normalizeRouteDraftGeometry,
  orderRouteViaPoints,
  partitionViaPointsForBranches,
  reverseRouteViaPoints,
  remapRouteViaPoints,
  routeLengthMeters,
} from "../src/lib/newRouteGeometry";
import { buildNewRoutePdfData } from "../src/lib/newRoutePdf";
import { buildFallbackRoute, routeInsertionIndex } from "../src/lib/geo";
import {
  placeRouteStop,
  routeStopIndexAt,
  routeStops,
  routeVias,
  routeWithStopOrder,
} from "../src/lib/routePointModel";
import { waypointProgress } from "../src/lib/waypointProgress";
import { getStopNumberBadgeOffsets } from "../src/lib/stopNumberBadges";
import { buildCourseNavRoute } from "../src/lib/courseNavigation";
import { SOMETIMES_STOP_LABEL } from "../src/lib/types";
import {
  MAIN_ROUTE_COLOR,
  SOMETIMES_ROUTE_COLOR,
  SOMETIMES_ROUTE_COLOR_DARK,
  SOMETIMES_ROUTE_OPACITY,
  VARIANT_ARROW_MIN_LENGTH_M,
  VARIANT_ROUTE_DASH_ARRAY,
  collapseOutAndBackBranch,
  groupSometimesStopBranches,
  sanitizeVariantPaths,
  splitRouteBySometimesStops,
  trimBranchOverlapWithMain,
} from "../src/lib/sometimesRouteSegments";
import {
  DEFAULT_PDF_OPTIONS,
  getPdfLayout,
  getPdfStopListLayout,
  PDF_STOP_LIST_MAX_FONT_SIZE,
  splitPdfStopColumns,
} from "../src/lib/printLayout";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

// Współdzielone pozycje przystanków (np. 6 i 33 na kursach w przeciwnych
// kierunkach) muszą dostać osobne, stabilne miejsca na plakietki z numerami.
const sharedStopBadgePoints = [
  { x: 120, y: 80 },
  { x: 120, y: 80 },
  { x: 124, y: 83 },
];
const sharedStopBadgeOffsets = getStopNumberBadgeOffsets(sharedStopBadgePoints);
assert.deepEqual(sharedStopBadgeOffsets[0], [0, 0], "pierwszy numer zachowuje pozycję przystanku");
assert.ok(
  sharedStopBadgeOffsets.slice(1).some(([x, y]) => x !== 0 || y !== 0),
  "kolejne numery współdzielące punkt są rozsuwane",
);
for (let first = 0; first < sharedStopBadgePoints.length; first += 1) {
  for (let second = first + 1; second < sharedStopBadgePoints.length; second += 1) {
    const firstX = sharedStopBadgePoints[first].x + sharedStopBadgeOffsets[first][0];
    const firstY = sharedStopBadgePoints[first].y + sharedStopBadgeOffsets[first][1];
    const secondX = sharedStopBadgePoints[second].x + sharedStopBadgeOffsets[second][0];
    const secondY = sharedStopBadgePoints[second].y + sharedStopBadgeOffsets[second][1];
    assert.ok(
      Math.abs(firstX - secondX) >= 26 || Math.abs(firstY - secondY) >= 26,
      "żadne dwie numerowane plakietki nie nachodzą na siebie",
    );
  }
}
assert.deepEqual(
  getStopNumberBadgeOffsets([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]),
  [
    [0, 0],
    [0, 0],
  ],
  "odległe przystanki zachowują pozycję na mapie",
);

const sometimesRoutePath: [number, number][] = [
  [50.75, 16.25],
  [50.75, 16.26],
  [50.75, 16.27],
  [50.75, 16.28],
  [50.75, 16.29],
];
const sometimesRouteSegments = splitRouteBySometimesStops(sometimesRoutePath, [
  { lat: 50.75, lon: 16.25 },
  { lat: 50.75, lon: 16.26 },
  { lat: 50.75, lon: 16.27, sometimes: true },
  { lat: 50.75, lon: 16.28 },
  { lat: 50.75, lon: 16.29 },
]);
assert.deepEqual(
  sometimesRouteSegments,
  [
    { path: sometimesRoutePath.slice(0, 2), sometimes: false },
    { path: sometimesRoutePath.slice(1, 4), sometimes: true },
    { path: sometimesRoutePath.slice(3), sometimes: false },
  ],
  "odcinki przy przystanku obsługiwanym tylko wybranymi kursami mają osobny kolor",
);
assert.equal(MAIN_ROUTE_COLOR, "#16803c", "główna trasa używa wyrazistego koloru zielonego");
assert.equal(
  SOMETIMES_ROUTE_COLOR,
  "#d97706",
  "trasa wariantowa ma wyraźnie odrębny kolor bursztynowy",
);
assert.equal(
  SOMETIMES_ROUTE_COLOR_DARK,
  "#fbbf24",
  "trasa wariantowa zachowuje kontrast na ciemnej mapie",
);
assert.equal(SOMETIMES_ROUTE_OPACITY, 0.88, "trasa wariantowa ma ustalone krycie 88%");
assert.equal(VARIANT_ROUTE_DASH_ARRAY, "8 6", "trasa wariantowa jest rysowana linią przerywaną");
assert.equal(VARIANT_ARROW_MIN_LENGTH_M, 150, "strzałki na wariantach pokazują się od 150 m");

// ── Testy dwuwarstwowego grupowania i przycinania odgałęzień wariantowych ──
{
  const branchStops = [
    { name: "1", lat: 50.75, lon: 16.25 },
    { name: "2", lat: 50.75, lon: 16.26 },
    { name: "3*", lat: 50.752, lon: 16.265, sometimes: true },
    { name: "4*", lat: 50.752, lon: 16.27, sometimes: true },
    { name: "5", lat: 50.75, lon: 16.28 },
    { name: "6", lat: 50.75, lon: 16.29 },
    { name: "7*", lat: 50.748, lon: 16.295, sometimes: true },
    { name: "8", lat: 50.75, lon: 16.31 },
  ];
  const grouped = groupSometimesStopBranches(branchStops);
  assert.equal(grouped.allVariant, false);
  assert.deepEqual(
    grouped.fixedStops.map((s) => s.name),
    ["1", "2", "5", "6", "8"],
    "trasa główna zawiera wyłącznie przystanki stałe",
  );
  assert.equal(grouped.branches.length, 2, "dwa osobne bloki sometimes tworzą dwie gałęzie");
  assert.deepEqual(
    grouped.branches[0].routingStops.map((s) => s.name),
    ["2", "3*", "4*", "5"],
  );
  assert.deepEqual(
    grouped.branches[1].routingStops.map((s) => s.name),
    ["6", "7*", "8"],
  );

  // Wariant na początku i na końcu trasy (brak prevFixed / nextFixed)
  const edgeStops = [
    { name: "S0*", lat: 50.75, lon: 16.2, sometimes: true },
    { name: "S1", lat: 50.75, lon: 16.21 },
    { name: "S2", lat: 50.75, lon: 16.22 },
    { name: "S3*", lat: 50.75, lon: 16.23, sometimes: true },
  ];
  const edgeGrouped = groupSometimesStopBranches(edgeStops);
  assert.equal(edgeGrouped.branches[0].prevFixedStopIndex, null);
  assert.equal(edgeGrouped.branches[0].nextFixedStopIndex, 1);
  assert.equal(edgeGrouped.branches[1].prevFixedStopIndex, 2);
  assert.equal(edgeGrouped.branches[1].nextFixedStopIndex, null);

  // Wszystkie przystanki wariantowe (<= 1 stały) => allVariant: true
  const allVarGrouped = groupSometimesStopBranches([
    { name: "V1*", lat: 50.75, lon: 16.2, sometimes: true },
    { name: "F1", lat: 50.75, lon: 16.21 },
    { name: "V2*", lat: 50.75, lon: 16.22, sometimes: true },
  ]);
  assert.equal(allVarGrouped.allVariant, true);

  // Przycinanie wspólnego prefiksu i sufiksu przy skrzyżowaniu (P2: A)
  const mainLine: [number, number][] = [
    [50.75, 16.25],
    [50.75, 16.26],
    [50.75, 16.27],
    [50.75, 16.28],
  ];
  const detourBranch: [number, number][] = [
    [50.75, 16.25],
    [50.75, 16.26], // wspólne z mainLine
    [50.752, 16.262], // odgałęzienie
    [50.752, 16.268], // odgałęzienie
    [50.75, 16.27], // powrót na mainLine
    [50.75, 16.28], // wspólne z mainLine
  ];
  const trimmed = trimBranchOverlapWithMain(detourBranch, mainLine);
  assert.equal(trimmed.overlapsMainOnly, false);
  assert.equal(trimmed.path.length, 4, "wspólny początek i koniec zostały przycięte do skrzyżowań");
  assert.ok(Math.abs(trimmed.splitPoint![1] - 16.26) < 1e-5, "splitPoint leży na rozjeździe");
  assert.ok(Math.abs(trimmed.mergePoint![1] - 16.27) < 1e-5, "mergePoint leży na powrocie");

  // Pojedynczy przystanek wariantowy leżący dokładnie na trasie głównej (P4: A)
  const onMainOnly = trimBranchOverlapWithMain(mainLine, mainLine);
  assert.equal(onMainOnly.overlapsMainOnly, true);
  assert.equal(onMainOnly.path.length, 0);

  // Kieszeń tam-i-z-powrotem (złożona do jednej linii) vs pętla (zachowana) (P3: C)
  const outAndBack: [number, number][] = [
    [50.75, 16.26],
    [50.752, 16.26],
    [50.754, 16.26],
    [50.752, 16.26005],
    [50.75, 16.26005],
  ];
  const collapsed = collapseOutAndBackBranch(outAndBack);
  assert.equal(collapsed.collapsedOutAndBack, true, "kieszeń tam-i-z-powrotem zostaje zwinięta");
  assert.equal(collapsed.path.length, 3);

  const realLoop: [number, number][] = [
    [50.75, 16.26],
    [50.752, 16.26],
    [50.752, 16.262],
    [50.75, 16.262],
    [50.75, 16.26005],
  ];
  const keptLoop = collapseOutAndBackBranch(realLoop);
  assert.equal(keptLoop.collapsedOutAndBack, false, "szeroka pętla zachowuje obie nitki");
  assert.equal(keptLoop.path.length, 5);

  // Podział viaPoints między trasę główną i gałąź wariantową
  const partitioned = partitionViaPointsForBranches(
    branchStops,
    grouped.fixedStopIndices,
    grouped.branches,
    [
      { lat: 50.75, lon: 16.255, legIndex: 0 }, // 1 -> 2 (stały)
      { lat: 50.751, lon: 16.262, legIndex: 1 }, // 2 -> 3* (wariant)
      { lat: 50.75, lon: 16.285, legIndex: 4 }, // 5 -> 6 (stały)
    ],
  );
  assert.equal(partitioned.mainViaPoints.length, 2);
  assert.equal(partitioned.mainViaPoints[0].legIndex, 0);
  assert.equal(partitioned.mainViaPoints[1].legIndex, 2);
  assert.equal(partitioned.branchViaPoints.get(grouped.branches[0].id)?.length, 1);

  // Walidacja sanitizeVariantPaths (P10: A)
  const sanitized = sanitizeVariantPaths(
    [
      {
        id: "variant-2-3",
        startStopIndex: 2,
        endStopIndex: 3,
        prevFixedStopIndex: 1,
        nextFixedStopIndex: 4,
        path: [
          [50.75, 16.26],
          [50.752, 16.265],
        ],
        snapped: true,
      },
      {
        id: "invalid",
        startStopIndex: 99,
        endStopIndex: 100,
        path: [[0, 0]],
      },
    ],
    branchStops.length,
  );
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].id, "variant-2-3");

  // buildRouteBetweenPoints bez OSRM (fallback) wyklucza przystanki wariantowe z mainPath
  const built = await buildRouteBetweenPoints([
    { name: "1", lat: 50.75, lon: 16.25 },
    { name: "2", lat: 50.75, lon: 16.26 },
    { name: "3*", lat: 50.753, lon: 16.265, sometimes: true },
    { name: "4", lat: 50.75, lon: 16.27 },
  ]);
  assert.equal(built.allVariant, false);
  assert.ok(
    built.path.every(([lat]) => Math.abs(lat - 50.75) < 1e-4),
    "trasa główna omija przystanek wariantowy 3*",
  );
  assert.equal(built.variantBranches?.length, 1);
  assert.equal(built.variantBranches?.[0].overlapsMainOnly, false);
}

// Regresja: kotwice geometrii między przystankami nie mogą przesuwać granicy
// wyróżnionego odcinka. Przystanki 7–10 są obsługiwane tylko wybranymi kursami,
// więc cały odcinek 6–11 musi być jednym segmentem, również z geometrią OSRM.
const regressionStops = [
  { name: "5", lat: 50.75, lon: 16.25 },
  { name: "6", lat: 50.75, lon: 16.26 },
  { name: "7", lat: 50.75, lon: 16.27, sometimes: true },
  { name: "8", lat: 50.75, lon: 16.28, sometimes: true },
  { name: "9", lat: 50.75, lon: 16.29, sometimes: true },
  { name: "10", lat: 50.75, lon: 16.3, sometimes: true },
  { name: "11", lat: 50.75, lon: 16.31 },
  { name: "12", lat: 50.75, lon: 16.32 },
];
const regressionPath: [number, number][] = [];
const regressionMixed: Array<(typeof regressionStops)[number] & { isStop?: boolean }> = [];
for (let index = 0; index < regressionStops.length; index += 1) {
  const stop = regressionStops[index];
  if (index >= 2 && index <= 6) {
    const via = {
      name: `via-${index}`,
      lat: stop.lat,
      lon: 16.25 + (index - 0.5) * 0.01,
      isStop: false as const,
    };
    regressionPath.push([via.lat, via.lon]);
    regressionMixed.push(via);
  }
  regressionPath.push([stop.lat, stop.lon]);
  regressionMixed.push(stop);
}
assert.deepEqual(
  routeStops(regressionMixed).map((point) => point.name),
  regressionStops.map((point) => point.name),
  "punkty geometrii nie wchodzą do listy przystanków",
);
assert.equal(routeVias(regressionMixed).length, 5, "wszystkie kotwice geometrii są zachowane");
assert.deepEqual(
  splitRouteBySometimesStops(regressionPath, regressionMixed),
  [
    { path: regressionPath.slice(0, 2), sometimes: false },
    { path: regressionPath.slice(1, 12), sometimes: true },
    { path: regressionPath.slice(11), sometimes: false },
  ],
  "wyróżnienie zaczyna się dokładnie przy przystanku 6 i kończy przy 11",
);

// Independent boundaries: only the legs entering/leaving C are sometimes.
// Geometry anchors must not create extra stops or move either boundary.
const independentStops = [
  { name: "A", lat: 50, lon: 16 },
  { name: "B", lat: 50, lon: 16.01 },
  { name: "C", lat: 50, lon: 16.02, sometimes: true },
  { name: "D", lat: 50, lon: 16.03 },
  { name: "E", lat: 50, lon: 16.04 },
];
const independentPath: [number, number][] = [];
const independentMixed: Array<(typeof independentStops)[number] & { isStop?: boolean }> = [];
for (let index = 0; index < independentStops.length; index += 1) {
  if (index > 0) {
    const via = {
      name: `geometry-${index}`,
      lat: 50.001,
      lon: 16 + (index - 0.5) * 0.01,
      isStop: false as const,
    };
    independentPath.push([via.lat, via.lon]);
    independentMixed.push(via);
  }
  const stop = independentStops[index];
  independentPath.push([stop.lat, stop.lon]);
  independentMixed.push(stop);
}
assert.deepEqual(
  splitRouteBySometimesStops(independentPath, independentMixed),
  [
    { path: independentPath.slice(0, 3), sometimes: false },
    { path: independentPath.slice(2, 7), sometimes: true },
    { path: independentPath.slice(6), sometimes: false },
  ],
  "niezależne granice sometimes pozostają na prawdziwych przystankach",
);

// A four-stop fixture shared by map, PDF and simulation regressions. The
// geometry anchors are interleaved in the input, not hidden in a second array.
const fourRouteStops = [
  { name: "A", lat: 50, lon: 16 },
  { name: "B", lat: 50, lon: 16.01, sometimes: true },
  { name: "C", lat: 50, lon: 16.02 },
  { name: "D", lat: 50, lon: 16.03 },
];
const fourMixedStops: Array<{
  name: string;
  lat: number;
  lon: number;
  sometimes?: boolean;
  isStop?: boolean;
}> = [
  fourRouteStops[0],
  { name: "geometry-V1", lat: 50.001, lon: 16.005, isStop: false },
  fourRouteStops[1],
  { name: "geometry-V2", lat: 50.001, lon: 16.015, isStop: false },
  fourRouteStops[2],
  { name: "geometry-V3", lat: 50.001, lon: 16.025, isStop: false },
  fourRouteStops[3],
];
const fourPath = fourMixedStops.map((point) => [point.lat, point.lon] as [number, number]);
assert.deepEqual(
  routeStops(fourMixedStops).map((point) => point.name),
  ["A", "B", "C", "D"],
  "cztery prawdziwe przystanki zachowują numerację",
);
assert.equal(routeVias(fourMixedStops).length, 3, "wszystkie kotwice są zachowane");
assert.equal(routeStopIndexAt(fourMixedStops, 2), 1, "przystanek B ma indeks 1 po kotwicy");
assert.equal(routeStopIndexAt(fourMixedStops, 1), undefined, "kotwica nie ma indeksu przystanku");
assert.equal(routeStopIndexAt(fourMixedStops, 6), 3, "końcowy przystanek D ma indeks 3");
assert.equal(
  routeStopIndexAt(fourMixedStops, 99),
  undefined,
  "nieprawidłowy indeks jest odrzucany",
);
const reorderedFour = routeWithStopOrder(fourMixedStops, [
  fourMixedStops[6],
  fourMixedStops[2],
  fourMixedStops[0],
  fourMixedStops[4],
]);
assert.deepEqual(
  reorderedFour.map((point) => point.name),
  ["D", "geometry-V1", "B", "geometry-V2", "A", "geometry-V3", "C"],
  "przeciąganie kafelków zmienia tylko przystanki, nie przesuwa kotwic",
);
const edgeAndInternalAnchors = normalizeRouteDraftGeometry(
  [
    { name: "leading", lat: 49.99, lon: 15.99, isStop: false },
    fourRouteStops[0],
    { name: "internal", lat: 50.001, lon: 16.005, isStop: false },
    fourRouteStops[1],
    { name: "trailing", lat: 50.04, lon: 16.04, isStop: false },
  ],
  [{ lat: 50.002, lon: 16.002, legIndex: 0 }],
);
assert.deepEqual(
  edgeAndInternalAnchors.points.map((point) => point.name),
  ["leading", "A", "B", "trailing"],
  "normalizacja zachowuje skrajne kotwice i przenosi tylko wewnętrzne do viaPoints",
);
assert.deepEqual(
  interleaveRouteViaPoints(edgeAndInternalAnchors.points, edgeAndInternalAnchors.viaPoints).map(
    (point) => point.name,
  ),
  ["leading", "A", "Punkt pośredni 1", "Punkt pośredni 2", "B", "trailing"],
  "przeplatanie odtwarza pełną geometrię z oboma reprezentacjami kotwic",
);
const edgePlacement = [
  { name: "leading", lat: 49.99, lon: 15.99, isStop: false },
  fourRouteStops[0],
  fourRouteStops[1],
  { name: "trailing", lat: 50.04, lon: 16.04, isStop: false },
];
const appendedStop = { name: "new", lat: 50.02, lon: 16.02 };
assert.deepEqual(
  placeRouteStop(edgePlacement, appendedStop, "append").map((point) => point.name),
  ["leading", "A", "B", "new", "trailing"],
  "dodanie końca nie zastępuje skrajnej kotwicy geometrii",
);
assert.deepEqual(
  placeRouteStop(edgePlacement, appendedStop, "prepend").map((point) => point.name),
  ["leading", "new", "A", "B", "trailing"],
  "dodanie początku zachowuje kotwicę przed prawdziwym startem",
);
assert.deepEqual(
  placeRouteStop(edgePlacement, appendedStop, "start").map((point) => point.name),
  ["leading", "new", "B", "trailing"],
  "zmiana startu podmienia prawdziwy przystanek, nie kotwicę",
);
assert.deepEqual(
  splitRouteBySometimesStops(fourPath, fourMixedStops).map((segment) => segment.sometimes),
  [true, false],
  "granica sometimes nie jest przesuwana przez kotwice geometrii",
);
assert.ok(
  splitRouteBySometimesStops(fourPath, fourMixedStops).some((segment) =>
    segment.path.some(([lat, lon]) => lat === 50.001 && lon === 16.005),
  ),
  "mapa zachowuje kotwicę w ścieżce segmentu",
);

const fourNavigation = buildCourseNavRoute({
  title: "Linia 30 · cztery przystanki",
  lineShort: "30",
  color: "#f59e0b",
  polylines: [fourPath],
  stops: fourMixedStops,
  simulationOnly: true,
});
assert.deepEqual(
  fourNavigation?.stops.map((stop) => [stop.name, stop.number]),
  [
    ["A", 1],
    ["B", 2],
    ["C", 3],
    ["D", 4],
  ],
  "symulacja numeruje tylko cztery prawdziwe przystanki",
);
assert.equal(fourNavigation?.path.length, fourPath.length, "symulacja nie skraca geometrii");
assert.equal(fourNavigation?.simulationOnly, true);

const unauthorizedRouteNav = buildCourseNavRoute({
  title: "30 · Nowa trasa",
  lineShort: "30",
  color: "#f59e0b",
  polylines: [
    [
      [50.75, 16.25],
      [50.76, 16.26],
    ],
  ],
  stops: [
    { name: "Początek", lat: 50.75, lon: 16.25, sequence: 1 },
    { name: "Koniec", lat: 50.76, lon: 16.26, sequence: 2 },
  ],
  simulationOnly: true,
});
assert.equal(
  unauthorizedRouteNav?.simulationOnly,
  true,
  "nowa trasa oznacza nawigację tylko jako symulację",
);
assert.equal(unauthorizedRouteNav?.routeShort, "30", "symulacja pokazuje numer nowej linii");
assert.equal(unauthorizedRouteNav?.hasScheduleTimes, false, "nowa trasa nie udaje rozkładu jazdy");

const mixedNavigation = buildCourseNavRoute({
  title: "30 · Mieszana trasa",
  lineShort: "30",
  color: "#f59e0b",
  polylines: [
    [
      [50, 16],
      [50.005, 16.005],
      [50, 16.02],
      [50.005, 16.015],
      [50.01, 16.02],
    ],
  ],
  stops: [
    { name: "A", lat: 50, lon: 16 },
    { name: "geometry-V", lat: 50.005, lon: 16.005, isStop: false },
    { name: "B", lat: 50, lon: 16.02 },
    { name: "geometry-W", lat: 50.005, lon: 16.015, isStop: false },
    { name: "C", lat: 50.01, lon: 16.02 },
  ],
  simulationOnly: true,
});
assert.deepEqual(
  mixedNavigation?.stops.map((stop) => stop.name),
  ["A", "B", "C"],
  "symulacja pomija kotwice geometrii w liście przystanków",
);
assert.ok(
  mixedNavigation?.path.some(([lat, lon]) => lat === 50.005 && lon === 16.005),
  "symulacja zachowuje kotwicę w pełnej geometrii",
);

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
const viaTestStops = [
  { name: "A", lat: 50, lon: 16 },
  { name: "B", lat: 50, lon: 16.02 },
  { name: "C", lat: 50.01, lon: 16.02 },
];
const viaTestPoint = { lat: 50, lon: 16.015, legIndex: 0 };
assert.deepEqual(
  interleaveRouteViaPoints(viaTestStops, [viaTestPoint]).map(({ name, lat, lon }) => [
    name,
    lat,
    lon,
  ]),
  [
    ["A", 50, 16],
    ["Punkt pośredni 1", 50, 16.015],
    ["B", 50, 16.02],
    ["C", 50.01, 16.02],
  ],
  "punkt OSRM trafia między przystanki, ale oryginalna lista przystanków pozostaje osobna",
);
assert.equal(nearestRouteLegIndex(viaTestStops, viaTestPoint).legIndex, 0);
const mixedRoutingPoints = [
  viaTestStops[0],
  { name: "embedded-A", lat: 50.002, lon: 16.002, isStop: false as const },
  viaTestStops[1],
  { name: "embedded-B", lat: 50.005, lon: 16.015, isStop: false as const },
  viaTestStops[2],
];
const onceInterleaved = interleaveRouteViaPoints(mixedRoutingPoints, [
  { lat: 50.002, lon: 16.002, legIndex: 0 },
  { lat: 50.005, lon: 16.015, legIndex: 1 },
  { lat: 50.003, lon: 16.003, legIndex: 0 },
]);
const twiceInterleaved = interleaveRouteViaPoints(onceInterleaved, [
  { lat: 50.002, lon: 16.002, legIndex: 0 },
  { lat: 50.005, lon: 16.015, legIndex: 1 },
  { lat: 50.003, lon: 16.003, legIndex: 0 },
]);
assert.deepEqual(
  twiceInterleaved,
  onceInterleaved,
  "przeplatanie już przeplatanego wejścia nie dubluje kotwic",
);
assert.deepEqual(
  routeStops(onceInterleaved).map((point) => point.name),
  ["A", "B", "C"],
  "przeplatanie nie zmienia listy prawdziwych przystanków",
);
assert.equal(routeVias(onceInterleaved).length, 3, "wszystkie kotwice geometrii pozostają");
const repeatedLoopVias = [
  { lat: 50.004, lon: 16.004, legIndex: 0 },
  { lat: 50.004, lon: 16.004, legIndex: 0 },
];
assert.equal(
  routeVias(interleaveRouteViaPoints(viaTestStops.slice(0, 2), repeatedLoopVias)).length,
  2,
  "świadoma pętla przez ten sam punkt geometrii nie jest deduplikowana",
);
const loopPath: [number, number][] = [
  [50, 16],
  [50.02, 16],
  [50.02, 16.02],
  [50, 16.02],
  [50.01, 16.02],
];
const loopVia = { lat: 50.02, lon: 16.01 };
assert.equal(
  nearestRouteLegIndex(viaTestStops, loopVia).legIndex,
  1,
  "bez geometrii prosta linia może wskazać inny odcinek",
);
assert.equal(
  nearestRouteLegIndex(viaTestStops, loopVia, loopPath).legIndex,
  0,
  "klik na objazd pętli musi trafić na rzeczywisty odcinek A → B",
);
const orderedVias = orderRouteViaPoints(
  viaTestStops.slice(0, 2),
  [
    { lat: 50.01, lon: 16.015, legIndex: 0 },
    { lat: 50.01, lon: 16.005, legIndex: 0 },
  ],
  [
    [50, 16],
    [50.01, 16.005],
    [50.01, 16.015],
    [50, 16.02],
  ],
);
assert.deepEqual(
  orderedVias.map((via) => via.lon),
  [16.005, 16.015],
  "punkty OSRM na jednym odcinku zachowują kolejność jazdy",
);
assert.deepEqual(
  reverseRouteViaPoints(viaTestStops, [
    { lat: 50.001, lon: 16.001, legIndex: 0 },
    { lat: 50.002, lon: 16.002, legIndex: 0 },
    { lat: 50.011, lon: 16.021, legIndex: 1 },
    { lat: 50.012, lon: 16.022, legIndex: 1 },
  ]).map((via) => [via.legIndex, via.lat]),
  [
    [0, 50.012],
    [0, 50.011],
    [1, 50.002],
    [1, 50.001],
  ],
  "odwrócenie trasy odwraca także odcinki i kolejność punktów OSRM",
);
const insertedStop = { name: "Nowy", lat: 50, lon: 16.01 };
assert.equal(
  remapRouteViaPoints(
    viaTestStops,
    [viaTestStops[0], insertedStop, viaTestStops[1], viaTestStops[2]],
    [viaTestPoint],
  )[0].legIndex,
  1,
  "wstawienie przystanku przypina via do najbliższego nowego odcinka zamiast do obcego indeksu",
);
assert.equal(formatRouteLength(0), "—");
assert.equal(formatRouteLength(640), "640 m");
assert.equal(formatRouteLength(4321), "4,3 km", "polski przecinek dziesiętny");

// ─────────────────────────── panel i Worker: kontrakt ───────────────────────────

const panel = read("src/components/NewRoutesPanel.tsx");
assert.equal(
  SOMETIMES_STOP_LABEL,
  "Tylko wybranymi kursami",
  "status jest opisany tylko wybranymi kursami",
);
assert.doesNotMatch(panel, /Czasami/, "panel nie pokazuje już etykiety „Czasami”");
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
assert.match(panel, /NEW_ROUTE_POINT_EVENT/, "panel słucha zdarzenia z mapy dla przystanków");
assert.match(panel, /NEW_ROUTE_VIA_POINT_EVENT/, "panel osobno odbiera punkty pośrednie OSRM");
assert.match(
  panel,
  /data-testid="new-route-via-pick-toggle"/,
  "edytor udostępnia osobny tryb dodawania via z mapy",
);
assert.match(
  panel,
  /<DndContext[\s\S]*?<SortableContext/,
  "kafelki są listą sortowalną drag-and-drop",
);
assert.match(
  panel,
  /useSortable\(\{ id: route\.slug/,
  "każda trasa ma stabilny identyfikator sortowania",
);
assert.match(
  panel,
  /data-testid="new-route-card-handle"/,
  "planista ma osobny uchwyt przeciągania",
);
assert.match(panel, /onClick=\{onSelect\}/, "kafelek zachowuje niezależne wybieranie trasy");
assert.match(panel, /saveNewRouteOrder\(/, "zmiana kafelków zapisuje kolejność przez API");
assert.match(panel, /data-testid="new-route-print"/, "szczegóły nowej trasy mają przycisk PDF");
assert.match(
  panel,
  /data-testid="new-route-simulate"/,
  "każdy użytkownik może uruchomić symulację w szczegółach nieautoryzowanej trasy",
);
assert.match(
  panel,
  /data-testid="new-route-stop-sometimes"/,
  "edytor nowych tras pozwala oznaczyć przystanek obsługiwany tylko wybranymi kursami",
);
assert.match(panel, /point\.sometimes &&/, "szczegóły pokazują znacznik „Tylko wybranymi kursami”");
assert.match(
  panel,
  /documentContext=\{printData\.documentContext\}/,
  "PDF dostaje opis nowej trasy",
);
assert.match(
  panel,
  /buildNewRoutePdfData\(\s*viewing,\s*activeMainPath,\s*shareUrl,/,
  "QR wydruku korzysta z tego samego linku co udostępnianie trasy",
);
const pdfDialogSource = read("src/components/PdfExportDialog.tsx");
const pdfRendererSource = read("src/lib/pdf.ts");
assert.match(pdfDialogSource, /option value="a4"/, "eksport pozwala wybrać papier A4");
assert.match(pdfDialogSource, /option value="a3"/, "eksport pozwala wybrać papier A3");
assert.match(
  pdfDialogSource,
  /option value="portrait"/,
  "eksport pozwala wybrać pionową stronę mapy",
);
assert.match(
  pdfDialogSource,
  /option value="landscape"/,
  "eksport pozwala wybrać poziomą stronę mapy",
);
assert.match(
  pdfDialogSource,
  /stopListStyle === "stops"/,
  "PDF nowej trasy pokazuje listę przystanków",
);
assert.match(
  pdfRendererSource,
  /allowNonRoadRoute/,
  "PDF akceptuje geometrię orientacyjną nowej trasy",
);
assert.match(
  pdfRendererSource,
  /stopListStyle === "stops"/,
  "PDF rysuje numery dla kolejności przystanków",
);
assert.match(
  pdfRendererSource,
  /image\.crossOrigin = "anonymous"/,
  "podkład PDF ładuje kafle w trybie CORS obsługiwanym przez img-src",
);
assert.match(
  pdfRendererSource,
  /loadMapTileImage\(url, controller\.signal\)/,
  "renderowanie PDF rysuje bezpośrednio kafle z new Image",
);
assert.doesNotMatch(
  pdfRendererSource,
  /fetch\(url, \{ mode: "cors"/,
  "kafle PDF nie omijają img-src przez fetch blokowany przez connect-src",
);
assert.match(
  pdfRendererSource,
  /splitPdfStopColumns\(stops, availableHeight, availableHeight - qrReserve\)/,
  "lista przystanków w PDF mieści się w dwóch kolumnach o różnej wysokości",
);
assert.match(
  pdfRendererSource,
  /compactMapHeader = documentContext\?\.stopListStyle === "stops"/,
  "pierwsza strona listy przystanków pomija duży nagłówek nad mapą",
);
assert.match(
  pdfRendererSource,
  /doc\.addPage\("a4", "portrait"\)/,
  "lista przystanków ma osobną stronę A4 w pionie, niezależnie od rozmiaru mapy",
);
assert.match(
  pdfRendererSource,
  /options\.includeWaypoints \|\| documentContext\?\.stopListStyle === "stops"/,
  "lista przystanków nowej trasy jest zawsze dołączana",
);
assert.match(
  pdfRendererSource,
  /getPdfStopListLayout\(waypoints\.length, availableHeight, \{\s*secondColumnReserve: qrReserve,?\s*\}\)/,
  "czcionka i kolumny listy są dobierane do jednej strony z rezerwą QR",
);
assert.match(
  pdfRendererSource,
  /const qrReserve = qrCode \? PDF_QR_RESERVE_MM : 0/,
  "miejsce QR jest rezerwowane wyłącznie w drugiej kolumnie",
);
assert.match(
  pdfRendererSource,
  /getPdfQrPlacement\(rightColumnX, stopPage\.bottom, "left"\)/,
  "QR stoi na dole drugiej kolumny przystanków, nie na prawej krawędzi strony",
);
assert.equal(PDF_STOP_LIST_MAX_FONT_SIZE, 24, "czcionka przystanków może sięgać 24 pt");
assert.doesNotMatch(
  pdfRendererSource,
  /km: odcinek \/ narastająco/,
  "lista przystanków na wydruku nie zawiera kolumny kilometrażu",
);
// Planista rysuje; każdy może oglądać.
assert.match(panel, /isPlanner && \(/, "tworzenie tylko dla planisty");
assert.match(panel, /onPreviewRoute\(route\)/, "wybrana trasa trafia na mapę");
assert.match(
  panel,
  /viaPoints: viewing\.viaPoints \?\? \[\]/,
  "symulacja zachowuje osobne kotwice OSRM zamiast dopisywać je do przystanków",
);
const privateLinesSource = read("src/components/PrivateLines.tsx");
assert.match(
  privateLinesSource,
  /sometimes: s\.sometimes/,
  "podgląd zamkniętej bazy linii przekazuje status obsługi tylko wybranymi kursami",
);
const copyGtfsSource = read("src/components/CopyGtfsCourse.tsx");
assert.match(
  copyGtfsSource,
  /sometimes: false/,
  "kopiowanie kursu z GTFS nie nadaje automatycznie statusu sometimes",
);
const mapViewSource = read("src/components/MapView.tsx");
assert.match(
  mapViewSource,
  /fillColor: sometimes[\s\S]{0,180}variantColor/,
  "przystanek obsługiwany tylko wybranymi kursami ma kolor warstwy wariantowej",
);
assert.match(
  mapViewSource,
  /const hasSometimesStop = serviceStops\.some\(\(stop\) => stop\.sometimes === true\)/,
  "obecność prawdziwego przystanku obsługiwanego tylko wybranymi kursami uruchamia podział trasy",
);
assert.match(
  mapViewSource,
  /\{ name: "routeCasing", z: "380", passive: true \}/,
  "obwódka głównej trasy jest pod warstwami kolorów",
);
assert.match(
  mapViewSource,
  /\{ name: "kursowkaUnderlay", z: "390", passive: true \}/,
  "odgałęzienia wariantowe są rysowane pod aktywną trasą bazową",
);
assert.match(
  mapViewSource,
  /const overlayPane = "kursowka"/,
  "pełna linia pozostaje w górnym panelu niezależnie od znaczników przystanków",
);
assert.match(
  mapViewSource,
  /pane: overlayPane/,
  "wszystkie linie główne używają tego samego panelu",
);
assert.match(
  mapViewSource,
  /const main = darkTiles \? MAIN_ROUTE_COLOR_DARK : MAIN_ROUTE_COLOR/,
  "główna trasa używa wyrazistego koloru, nie koloru pobocznego",
);
assert.match(
  mapViewSource,
  /dashArray: VARIANT_ROUTE_DASH_ARRAY/,
  "odgałęzienia wariantowe używają linii przerywanej",
);
assert.match(
  mapViewSource,
  /opacity: hasSometimesStop && !targetDimmed && !approximate \? 1 : opacity/,
  "pełna linia kursu jest główna, ale tryby target i approximate nadal przygaszają",
);
assert.match(
  mapViewSource,
  /deriveFallbackVariantBranches\(drawable\[0\], serviceStops, drawable\[0\]\)/,
  "mapa wyprowadza odgałęzienia dla starszych zapisanych tras bez variantPaths",
);
assert.match(
  mapViewSource,
  /for \(const branch of variantBranches\) \{[\s\S]*?L\.polyline\(path, \{\s*color,/,
  "nakładka nowej trasy zachowuje pierwszeństwo linii standardowej nad wariantami",
);
assert.match(
  mapViewSource,
  /for \(const branch of effectiveVariants\) \{[\s\S]*?L\.polyline\(route\.coords, \{\s*color: main,/,
  "aktywna trasa planera zachowuje pierwszeństwo linii bazowej nad wariantami",
);
assert.match(
  mapViewSource,
  /kursowkaOverlay\.onAdjustVariant/,
  "mapa umożliwia przeciąganie także odgałęzień wariantowych",
);
assert.match(mapViewSource, /opacity: casingOpacity/);
assert.match(mapViewSource, /opacity: lineOpacity/);
assert.match(
  pdfRendererSource,
  /deriveFallbackVariantBranches\(route\.coords, waypoints, route\.coords\)/,
  "PDF wyprowadza odgałęzienia dla starszych tras bez variantBranches",
);
assert.match(
  pdfRendererSource,
  /ctx\.globalAlpha = SOMETIMES_ROUTE_OPACITY/,
  "PDF ustawia dedykowane krycie warstwy wariantowej",
);
assert.match(
  pdfRendererSource,
  /VARIANT_ROUTE_DASH_CANVAS/,
  "PDF rysuje odgałęzienia wariantowe linią przerywaną",
);
assert.match(
  pdfRendererSource,
  /line\(route\.coords, MAIN_ROUTE_COLOR, 4\.5\)/,
  "PDF rysuje ciągłą linię standardową kolorem głównym na wierzchu wariantów",
);
assert.match(
  pdfRendererSource,
  /for \(const branch of variantBranches\) \{[\s\S]*?line\(route\.coords, MAIN_ROUTE_COLOR, 4\.5\)/,
  "PDF zachowuje pierwszeństwo linii standardowej nad odgałęzieniami wariantowymi",
);
assert.match(
  pdfRendererSource,
  /point\.sometimes\s*\?\s*SOMETIMES_ROUTE_COLOR/,
  "znacznik „Tylko wybranymi kursami” w PDF jest czytelny i spójny z kolorem odcinka",
);
assert.match(
  mapViewSource,
  /addStopNumberBadge\(stop, index \+ 1, offsets\[index\], false\)/,
  "numery przy kolorowych przystankach obsługiwanych tylko wybranymi kursami pozostają czytelne",
);

/*
 * Podłączenie mapy. W tym środowisku nie ma paczki GTFS, więc nie da się
 * kliknąć prawdziwego przystanku — dlatego pilnujemy kodu, który to robi:
 * klik w przystanek musi najpierw sprawdzić tryb planera, a dopiero potem
 * otwierać kartę przystanku.
 */
const app = read("src/components/MapPlanerApp.tsx");
assert.match(
  app,
  /data-testid="new-route-map-mode-toggle"[\s\S]*?const editAfterViaPick = newRouteViaPick && !editingOnMap;[\s\S]*?setEditingOnMap\(editAfterViaPick \? !isRailViewport : false\)/,
  "dolny przycisk kończy wybór via i jednym dotknięciem włącza edycję przebiegu",
);
assert.match(
  app,
  /onBusStopClick=\{handleMapBusStopClick\}/,
  "klik w przystanek na mapie idzie przez nazwany handler (stabilny dla memo MapView)",
);
assert.match(
  app,
  /const handleMapBusStopClick = useCallback\([\s\S]*?\(stop: BusStop\) => \{[\s\S]*?if \(newRouteViaPick\)[\s\S]*?if \(handleNewRouteStopClick\(stop\)\) return;/,
  "klik w mapę rozróżnia via OSRM od przystanku i przerywa dalszą obsługę",
);
assert.match(
  app,
  /new CustomEvent\(NEW_ROUTE_POINT_EVENT/,
  "mapa wysyła zdarzenie z przystankiem do panelu",
);
assert.match(
  app,
  /new CustomEvent\(NEW_ROUTE_VIA_POINT_EVENT/,
  "mapa wysyła współrzędne via osobnym zdarzeniem",
);
assert.match(
  app,
  /viaPoints:\s*routeVias\(route\.points\)\.length > 0[\s\S]*?route\.viaPoints \?\? \[\]/,
  "nakładka zachowuje osobne viaPoints i nie włącza ich do listy przystanków",
);
assert.match(app, /stops: overlayStops/, "nakładka zachowuje flagi kotwic dla dragowania");
assert.match(
  mapViewSource,
  /const marker = L\.circleMarker\(\[via\.lat, via\.lon\][\s\S]*?interactive: !pickingRouteStops[\s\S]*?marker\.on\("click"[\s\S]*?L\.DomEvent\.stop/,
  "marker via podczas wybierania przystanków nie przesłania kliknięcia w mapę",
);
assert.match(
  app,
  /newRouteSlugFromUrl\(window\.location\.pathname, window\.location\.search, base\)/,
  "link z kodem w query albo starszej ścieżce otwiera planer tras, a nie mapę",
);
assert.match(
  app,
  /const mapOverlay = newRouteViewActive \? newRouteOverlayState : overlayWithTarget/,
  "widok nowych tras nie pokazuje poprzedniej kursówki pod przebiegiem OSRM",
);
assert.match(
  app,
  /route=\{newRouteViewActive \? EMPTY_ROUTE : activeRoute\}/,
  "widok nowych tras ukrywa poprzednią główną trasę planera",
);
assert.match(
  app,
  /waypoints=\{isPlanner && !newRouteViewActive \? waypoints : EMPTY_WAYPOINTS\}/,
  "widok nowych tras ukrywa stare punkty planera, ale zachowuje punkty nowej nakładki",
);
assert.match(app, /buildNewRouteOverlay/, "trasa jest rysowana istniejącą nakładką mapy");
assert.match(
  app,
  /const overlayStops = routingPoints\.map/,
  "dragowanie otrzymuje surową sekwencję routingu, nie tylko przefiltrowane przystanki",
);
assert.match(
  app,
  /routeStopIndexAt\(routingPoints, change\.stop\)/,
  "surowe indeksy dragowania są mapowane z powrotem na przystanki edytora",
);
assert.match(app, /onSimulateRoute=\{handleSimulateNewRoute\}/);
assert.match(app, /startCourseNavigation\(overlay, true\)/);
assert.match(app, /simulationOnly: true/, "nowe trasy pozostają trybem wyłącznie symulacyjnym");
const courseNavigationHook = read("src/lib/hooks/useCourseNavigation.ts");
assert.match(courseNavigationHook, /forceSim\s*\|\|\s*simulationOnly/);
assert.match(courseNavigationHook, /nextMode === "gps" && courseNavRoute\?\.simulationOnly/);
const courseNavHud = read("src/components/CourseNavigationHud.tsx");
assert.match(courseNavHud, /Trasa nieautoryzowana · tylko symulacja/);
assert.match(
  courseNavHud,
  /!simulationOnly && \([\s\S]{0,500}?course-nav-mode-gps/,
  "sterownik nie oferuje nawigacji GPS dla trasy nieautoryzowanej",
);
assert.match(
  app,
  /sometimes: point\.sometimes/,
  "nakładka mapy zachowuje status nowych przystanków",
);

const worker = read("worker/index.ts");
assert.match(worker, /NEW_ROUTES_STATUS = "nieautoryzowana"/, "status w jednym miejscu");
assert.match(worker, /x-planner-key/, "zapis wymaga nagłówka z kluczem planisty");
assert.match(worker, /PLANNER_WRITE_KEY/, "klucz pochodzi z sekretu Workera");
assert.match(worker, /sanitizeNewRouteViaPoints/, "Worker waliduje i zapisuje osobne punkty OSRM");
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

/** Minimalna D1 z możliwością zasymulowania starego schematu bez kolejności. */
function fakeDb({ legacySchema = false }: { legacySchema?: boolean } = {}) {
  const rows = new Map<string, Record<string, unknown>>();
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  let tableExists = legacySchema;
  let hasSortOrderColumn = !legacySchema;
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
            const sorted = [...rows.values()].sort(
              (a, b) =>
                Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) ||
                Number(b.created_at) - Number(a.created_at),
            );
            const limit = sql.includes("LIMIT ?") ? Number(values[0]) : sorted.length;
            return { results: sorted.slice(0, limit) };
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
          if (sql.includes("CREATE TABLE IF NOT EXISTS new_routes") && !tableExists) {
            tableExists = true;
            hasSortOrderColumn = sql.includes("sort_order INTEGER");
          }
          if (sql.includes("ALTER TABLE new_routes ADD COLUMN sort_order")) {
            if (hasSortOrderColumn) throw new Error("duplicate column name: sort_order");
            hasSortOrderColumn = true;
          }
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
            const previous = rows.get(slug);
            rows.set(slug, {
              slug,
              group_name,
              line,
              label,
              note,
              status,
              points_json,
              sort_order: previous?.sort_order ?? 0,
              created_at,
              updated_at,
            });
          }
          if (sql.includes("UPDATE new_routes SET sort_order = CASE")) {
            const orderCases = [...sql.matchAll(/WHEN \? THEN (\d+)/g)];
            orderCases.forEach((orderCase, index) => {
              const slug = String(values[index]);
              const row = rows.get(slug);
              if (row) rows.set(slug, { ...row, sort_order: Number(orderCase[1]) });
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
  return { db, rows, statements, hasSortOrderColumn: () => hasSortOrderColumn };
}

const { default: workerHandler, newRouteRowToRecord } = await import("../worker/index");
const legacyRouteRecord = newRouteRowToRecord({
  slug: "LEGACY",
  points_json: JSON.stringify([
    { name: "Początek", lat: 50.79, lon: 16.28 },
    { name: "Koniec", lat: 50.8, lon: 16.29 },
  ]),
});
assert.deepEqual(
  legacyRouteRecord.viaPoints,
  [],
  "starsze rekordy zapisane jako tablica przystanków nadal wczytują się bez via",
);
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
  viaPoints: [{ lat: 50.795, lon: 16.284, legIndex: 0 }],
  points: [
    { name: "Mieszka I", lat: 50.79, lon: 16.28 },
    { name: "Konopnickiej", lat: 50.8, lon: 16.29, sometimes: true },
  ],
};

{
  const { db, rows, statements, hasSortOrderColumn } = fakeDb({ legacySchema: true });

  // Pierwsze żądanie migruje istniejącą tabelę D1 bez kolumny sortowania.
  const unavailable = await call(db, {}, {});
  assert.equal(unavailable.status, 200);
  assert.equal(hasSortOrderColumn(), true, "migracja dodaje sort_order do starszej tabeli");
  assert.ok(
    statements.some((statement) =>
      statement.sql.includes("ALTER TABLE new_routes ADD COLUMN sort_order"),
    ),
    "Worker próbuje idempotentnej migracji istniejącej tabeli",
  );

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
  assert.equal(
    (createdBody.route.points as Array<{ sometimes?: boolean }>)[1].sometimes,
    true,
    "Worker zapisuje znacznik przystanku obsługiwanego tylko wybranymi kursami",
  );
  assert.equal(
    (createdBody.route.points as unknown[]).length,
    2,
    "punktów OSRM nie dopisuje się do listy przystanków",
  );
  assert.deepEqual(
    createdBody.route.viaPoints,
    draftBody.viaPoints,
    "Worker zachowuje osobne punkty pośrednie w zapisanym rekordzie",
  );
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
  const listedRoute = listBody.routes[0] as { path?: unknown };
  assert.deepEqual(listedRoute.path, draftBody.path, "pełna lista zachowuje geometrię");

  // Lista kafelków jest lekka: nie przenosi path wszystkich tras. Pełny
  // rekord nadal jest dostępny po slug dla mapy i edytora.
  const summaryList = await call(db, {}, { search: "?summary=1" });
  assert.equal(summaryList.status, 200);
  const summaryBody = (await summaryList.json()) as {
    routes: Array<{ path?: unknown; points: unknown[] }>;
  };
  assert.equal(summaryBody.routes.length, 1);
  assert.equal(summaryBody.routes[0].path, undefined, "summary nie zawiera geometrii");
  assert.equal(summaryBody.routes[0].points.length, 2, "summary zachowuje przystanki");
  const oneRoute = await call(db, {}, { search: `?slug=${createdBody.slug}` });
  const oneRouteBody = (await oneRoute.json()) as { route: { path?: unknown } };
  assert.deepEqual(oneRouteBody.route.path, draftBody.path, "pobranie po slug zachowuje path");

  const createdSecond = await call(
    db,
    { PLANNER_WRITE_KEY: KEY },
    {
      method: "POST",
      key: KEY,
      body: { ...draftBody, line: "0", label: "0 przez Batorego" },
    },
  );
  const createdThird = await call(
    db,
    { PLANNER_WRITE_KEY: KEY },
    {
      method: "POST",
      key: KEY,
      body: { ...draftBody, line: "0", label: "0 k. Stary Zdrój" },
    },
  );
  assert.equal(createdSecond.status, 200);
  assert.equal(createdThird.status, 200);
  const secondSlug = ((await createdSecond.json()) as { slug: string }).slug;
  const thirdSlug = ((await createdThird.json()) as { slug: string }).slug;
  const requestedOrder = [secondSlug, createdBody.slug, thirdSlug];

  // Zmiana kolejności wymaga tego samego klucza co zapis tras.
  assert.equal(
    (
      await call(
        db,
        { PLANNER_WRITE_KEY: KEY },
        {
          method: "POST",
          body: { action: "reorder", slugs: requestedOrder },
        },
      )
    ).status,
    401,
    "bez klucza lista nie może zostać przestawiona",
  );
  assert.equal(
    (
      await call(
        db,
        { PLANNER_WRITE_KEY: KEY },
        {
          method: "POST",
          key: "obcy",
          body: { action: "reorder", slugs: requestedOrder },
        },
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
          method: "POST",
          key: KEY,
          body: { action: "reorder", slugs: [secondSlug, secondSlug, thirdSlug] },
        },
      )
    ).status,
    400,
    "duplikaty slugów nie są akceptowane",
  );
  assert.equal(
    (
      await call(
        db,
        { PLANNER_WRITE_KEY: KEY },
        {
          method: "POST",
          key: KEY,
          body: { action: "reorder", slugs: requestedOrder.slice(0, 2) },
        },
      )
    ).status,
    409,
    "niepełna lista nie może przesunąć ukrytych tras poza kolejność",
  );
  assert.deepEqual(
    [...rows.values()].map((row) => row.sort_order),
    [0, 0, 0],
    "odrzucona kolejność nie zmienia żadnego rekordu",
  );
  const reordered = await call(
    db,
    { PLANNER_WRITE_KEY: KEY },
    {
      method: "POST",
      key: KEY,
      body: { action: "reorder", slugs: requestedOrder },
    },
  );
  assert.equal(reordered.status, 200, "uprawniony planista może ustawić kolejność");
  assert.deepEqual(
    requestedOrder.map((slug, sortOrder) => rows.get(slug)?.sort_order === sortOrder),
    [true, true, true],
    "API zapisuje nowe pozycje w bazie",
  );
  const reloaded = await call(db, {}, {});
  const reloadedBody = (await reloaded.json()) as {
    routes: Array<{ slug: string; sortOrder: number }>;
  };
  assert.deepEqual(
    reloadedBody.routes.map((route) => route.slug),
    requestedOrder,
    "kolejność jest trwała i wraca z publicznej listy po ponownym odczycie",
  );
  assert.deepEqual(
    reloadedBody.routes.map((route) => route.sortOrder),
    [0, 1, 2],
  );

  // Odczyt po kodzie — dokładnie to robi osoba, która zeskanowała QR.
  const bySlug = await call(db, {}, { search: `?slug=${createdBody.slug}` });
  assert.equal(bySlug.status, 200);
  const bySlugBody = (await bySlug.json()) as {
    route: { points: unknown[]; path: unknown[]; viaPoints: unknown[] };
  };
  assert.deepEqual(bySlugBody.route.path, draftBody.path);
  assert.deepEqual(bySlugBody.route.viaPoints, draftBody.viaPoints, "link zachowuje via OSRM");
  assert.equal(bySlugBody.route.points.length, 2, "link zwraca dwa przystanki, bez via");
  assert.equal(
    (bySlugBody.route.points[1] as { sometimes?: boolean }).sometimes,
    true,
    "link zachowuje status przystanku obsługiwanego tylko wybranymi kursami",
  );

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
  assert.equal(after.sort_order, before.sort_order, "edycja trasy nie resetuje ręcznej kolejności");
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
  assert.equal(rows.size, 2, "usunięta trasa nie narusza pozostałych wpisów listy");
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
    { name: "Konopnickiej", lat: 50.8, lon: 16.29, sometimes: true },
  ],
  viaPoints: [{ lat: 50.795, lon: 16.284, legIndex: 0 }],
  sortOrder: 7,
  createdAt: 1,
  updatedAt: 2,
};

const mixedApiRoute = sanitizeNewRoute({
  ...routeFixture,
  points: [
    { name: "A", lat: 50, lon: 16 },
    { name: "geometry", lat: 50.001, lon: 16.001, isStop: false },
    { name: "B", lat: 50.01, lon: 16.01 },
  ],
  viaPoints: [
    { lat: 50.002, lon: 16.002, legIndex: 0 },
    { lat: 50.003, lon: 16.003, legIndex: 1 },
  ],
});
assert.equal(mixedApiRoute?.points[1].isStop, false, "API zachowuje flagę kotwicy geometrii");
assert.deepEqual(
  mixedApiRoute?.viaPoints,
  [{ lat: 50.002, lon: 16.002, legIndex: 0 }],
  "legIndex viaPoints odnosi się do prawdziwych przystanków, nie surowych indeksów",
);

const printableRoute = sanitizeNewRoute({ ...routeFixture, note: "przez Batorego" });
assert.ok(printableRoute, "trasa testowa nadaje się do wydruku");
const fourPrintRoute = {
  ...printableRoute,
  points: fourMixedStops,
  viaPoints: [],
} as unknown as typeof printableRoute;
const fourPrintData = buildNewRoutePdfData(fourPrintRoute, fourPath);
assert.ok(fourPrintData, "PDF akceptuje mieszane wejście z czterema przystankami");
assert.deepEqual(
  fourPrintData.waypoints.map((point) => point.label),
  ["A", "B", "C", "D"],
  "PDF wypisuje tylko cztery prawdziwe przystanki",
);
assert.deepEqual(fourPrintData.route.coords, fourPath, "PDF zachowuje pełną geometrię OSRM");
assert.equal(fourPrintData.route.legs?.length, 3, "PDF ma trzy odcinki między przystankami");
assert.equal(fourPrintData.waypoints[1].sometimes, true, "PDF nie gubi znacznika sometimes");

const printData = buildNewRoutePdfData(printableRoute, [
  [50.79, 16.28],
  [50.8, 16.29],
]);
assert.ok(printData, "PDF powstaje także z geometrii orientacyjnej nowych tras");
assert.equal(printData.route.engine, "demo");
assert.deepEqual(
  printData.waypoints.map((point) => point.label),
  ["Mieszka I", "Konopnickiej"],
);
assert.equal(
  printData.waypoints[1].sometimes,
  true,
  "PDF zachowuje znacznik „Tylko wybranymi kursami”",
);
assert.equal(printData.documentContext.stopListStyle, "stops");
assert.equal(printData.documentContext.routeNote, "przez Batorego");
assert.equal(printData.documentContext.heading, "NOWA TRASA — NIEAUTORYZOWANA");
assert.equal(printData.documentContext.fileNameStart, "nowa-trasa-30");
assert.equal(printData.documentContext.fileNameDestination, "Linia 30");
assert.equal(printData.documentContext.allowNonRoadRoute, true);
assert.equal(printData.documentContext.qrCodeText, undefined);

const qrShareUrl = "https://example.test/nowe-trasy/?slug=7K3M9QXB2T4A";
const printDataWithQr = buildNewRoutePdfData(
  printableRoute,
  [
    [50.79, 16.28],
    [50.8, 16.29],
  ],
  qrShareUrl,
);
assert.ok(printDataWithQr);
assert.equal(
  printDataWithQr.documentContext.qrCodeText,
  qrShareUrl,
  "wydruk nowej trasy koduje istniejący link udostępniania",
);

const mileageRoute = {
  ...printableRoute,
  points: [
    { name: "Początek", lat: 50.79, lon: 16.28, stopId: "start" },
    { name: "Środek", lat: 50.8, lon: 16.29, stopId: "middle" },
    { name: "Koniec", lat: 50.81, lon: 16.3, stopId: "end" },
  ],
};
const mileagePath: [number, number][] = [
  [50.79, 16.28],
  [50.795, 16.285],
  [50.8, 16.29],
  [50.805, 16.295],
  [50.81, 16.3],
];
const mileagePrintData = buildNewRoutePdfData(mileageRoute, mileagePath);
assert.ok(mileagePrintData, "PDF ma dane dla trasy z trzema przystankami");
const expectedFirstLeg = routeLengthMeters(mileagePath.slice(0, 3));
const expectedSecondLeg = routeLengthMeters(mileagePath.slice(2));
assert.ok(mileagePrintData.route.legs, "PDF zachowuje odległości między przystankami");
assert.ok(Math.abs(mileagePrintData.route.legs[0].distance - expectedFirstLeg) < 0.1);
assert.ok(Math.abs(mileagePrintData.route.legs[1].distance - expectedSecondLeg) < 0.1);
const mileageProgress = waypointProgress(
  mileagePrintData.route,
  mileagePrintData.waypoints,
  mileagePrintData.metrics,
);
assert.ok(Math.abs((mileageProgress[1].distance ?? 0) - expectedFirstLeg) < 0.1);
assert.ok(
  Math.abs((mileageProgress[2].distance ?? 0) - (expectedFirstLeg + expectedSecondLeg)) < 0.1,
  "kilometraż narastający odpowiada długości trasy do każdego przystanku",
);

// The shared PDF renderer receives raw OSRM legs and the raw planner array.
// Geometry anchors must be aggregated into stop legs, not make progress null.
const rawProgressPoints = [
  mileagePrintData.waypoints[0],
  {
    ...mileagePrintData.waypoints[1],
    id: "geometry-via",
    label: "Punkt geometrii",
    isStop: false as const,
  },
  ...mileagePrintData.waypoints.slice(1),
];
const rawProgressRoute = {
  ...mileagePrintData.route,
  legs: [
    { distance: expectedFirstLeg / 2, duration: 0 },
    { distance: expectedFirstLeg / 2, duration: 0 },
    { distance: expectedSecondLeg, duration: 0 },
  ],
};
const rawProgress = waypointProgress(rawProgressRoute, rawProgressPoints, mileagePrintData.metrics);
assert.deepEqual(
  rawProgress.map((item) => item.point.label),
  ["Początek", "Środek", "Koniec"],
  "PDF progress nie pokazuje punktu geometrii jako przystanku",
);
assert.ok(
  Math.abs((rawProgress[1].distance ?? 0) - expectedFirstLeg) < 0.1,
  "odcinki OSRM wokół kotwicy geometrii sumują się do odcinka przystanku",
);

const fallbackPoints = [
  { id: "A", label: "A", short: "A", lat: 50, lon: 16 },
  { id: "V", label: "V", short: "V", lat: 50.001, lon: 16.005, isStop: false as const },
  { id: "B", label: "B", short: "B", lat: 50, lon: 16.01 },
  { id: "C", label: "C", short: "C", lat: 50.01, lon: 16.02 },
];
const fallbackRoute = buildFallbackRoute(fallbackPoints);
const fallbackProgress = waypointProgress(fallbackRoute, fallbackPoints, {
  ...mileagePrintData.metrics,
  distance: fallbackRoute.distance,
  duration: fallbackRoute.duration,
});
assert.deepEqual(
  fallbackProgress.map((item) => item.point.label),
  ["A", "B", "C"],
  "fallback również filtruje punkty geometrii z progress",
);
assert.ok(
  Math.abs(
    (fallbackProgress[1].distance ?? 0) -
      (fallbackRoute.legs?.[0].distance ?? 0) -
      (fallbackRoute.legs?.[1].distance ?? 0),
  ) < 0.1,
  "fallback ma odcinki potrzebne do agregacji progress",
);

const mixedInsertionPoints = [
  fallbackPoints[0],
  fallbackPoints[1],
  fallbackPoints[2],
  {
    id: "W",
    label: "W",
    short: "W",
    lat: 50.001,
    lon: 16.015,
    isStop: false as const,
  },
  fallbackPoints[3],
];
const mixedInsertionRoute = buildFallbackRoute(mixedInsertionPoints);
assert.equal(
  routeInsertionIndex(mixedInsertionRoute, mixedInsertionPoints, [50, 16.009]),
  2,
  "wstawianie na mapie liczy kotwicę geometrii, ale nie przesuwa jej przed odcinkiem",
);
assert.deepEqual(
  [
    ...mixedInsertionPoints.slice(0, 2),
    { ...fallbackPoints[2], id: "new-stop" },
    ...mixedInsertionPoints.slice(2),
  ].map((point) => point.id),
  ["A", "V", "new-stop", "B", "W", "C"],
  "nowy przystanek trafia przed B, za kotwicą V",
);

const compactStops = Array.from({ length: 64 }, (_, index) => ({
  value: index + 1,
  height: 6.2,
}));
const [leftStopColumn, rightStopColumn] = splitPdfStopColumns(compactStops, 205);
assert.equal(leftStopColumn.length + rightStopColumn.length, compactStops.length);
assert.deepEqual(
  [...leftStopColumn, ...rightStopColumn].map(({ value }) => value),
  compactStops.map(({ value }) => value),
  "kolumny zachowują kolejność przystanków",
);
assert.ok(
  leftStopColumn.reduce((height, stop) => height + stop.height, 0) <= 205 &&
    rightStopColumn.reduce((height, stop) => height + stop.height, 0) <= 205,
  "64 kompaktowe przystanki mieszczą się na jednej stronie A4 w dwóch kolumnach",
);
assert.throws(
  () =>
    splitPdfStopColumns(
      Array.from({ length: 70 }, () => ({ value: 1, height: 6.2 })),
      205,
    ),
  /nie mieści się na jednej stronie/,
  "układ nie przepełnia strony przy zbyt wysokich wierszach",
);
const shortStopListLayout = getPdfStopListLayout(4, 205);
assert.equal(shortStopListLayout.columnCount, 1);
assert.equal(shortStopListLayout.fontSize, 24, "krótka lista może użyć czcionki 24 pt");
const qrStopListLayout = getPdfStopListLayout(50, 205, { secondColumnReserve: 40 });
assert.equal(qrStopListLayout.columnCount, 2, "QR wymaga drugiej kolumny przystanków");
const qrStopCells = Array.from({ length: 50 }, (_, index) => ({
  value: index,
  height: qrStopListLayout.rowHeight,
}));
const [qrLeftColumn, qrRightColumn] = splitPdfStopColumns(qrStopCells, 205, 165);
assert.equal(qrLeftColumn.length + qrRightColumn.length, 50, "QR nie gubi przystanków");
assert.ok(
  qrLeftColumn.reduce((height, stop) => height + stop.height, 0) <= 205 &&
    qrRightColumn.reduce((height, stop) => height + stop.height, 0) <= 165,
  "tylko druga kolumna jest skracana na potrzeby QR",
);
const fullStopListLayout = getPdfStopListLayout(50, 205);
assert.equal(fullStopListLayout.columnCount, 2);
assert.ok(
  fullStopListLayout.fontSize > 7.2,
  "50 przystanków mają większy tekst niż dawny limit 7,2 pt",
);
assert.ok(fullStopListLayout.fontSize <= 24);
assert.ok(
  fullStopListLayout.rowsPerColumn * fullStopListLayout.rowHeight <= 205,
  "50 przystanków mieści się na jednej stronie A4 w dwóch kolumnach",
);
const maxSupportedStopListLayout = getPdfStopListLayout(400, 195);
assert.ok(maxSupportedStopListLayout.fontSize <= PDF_STOP_LIST_MAX_FONT_SIZE);
const maxSupportedStopCells = Array.from({ length: 400 }, (_, index) => ({
  value: index,
  height: maxSupportedStopListLayout.rowHeight,
}));
const [maxLeftStopColumn, maxRightStopColumn] = splitPdfStopColumns(maxSupportedStopCells, 195);
assert.equal(
  maxLeftStopColumn.length + maxRightStopColumn.length,
  400,
  "maksymalna obsługiwana lista nowych tras (400 przystanków) pozostaje kompletna",
);
assert.ok(
  maxLeftStopColumn.reduce((height, stop) => height + stop.height, 0) <= 195 &&
    maxRightStopColumn.reduce((height, stop) => height + stop.height, 0) <= 195,
  "maksymalna obsługiwana lista mieści się na jednej stronie A4",
);

assert.equal(
  buildNewRoutePdfData(printableRoute, [[50.79, 16.28]]),
  null,
  "PDF nie powstaje bez pełnej geometrii co najmniej dwóch punktów",
);
const paperCoords: [number, number][] = [
  [50.79, 16.28],
  [50.8, 16.29],
];
assert.deepEqual(
  [
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a4" }, paperCoords).width,
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a4" }, paperCoords).height,
  ],
  [210, 297],
);
assert.deepEqual(
  [
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a3" }, paperCoords).width,
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a3" }, paperCoords).height,
  ],
  [297, 420],
);
assert.deepEqual(
  [
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a4", orientation: "portrait" }, paperCoords)
      .width,
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a4", orientation: "portrait" }, paperCoords)
      .height,
  ],
  [210, 297],
  "wybór orientacji pionowej działa na stronie mapy A4",
);
assert.deepEqual(
  [
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a4", orientation: "landscape" }, paperCoords)
      .width,
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a4", orientation: "landscape" }, paperCoords)
      .height,
  ],
  [297, 210],
  "wybór orientacji poziomej działa na stronie mapy A4",
);
assert.deepEqual(
  [
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a3", orientation: "portrait" }, paperCoords)
      .width,
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a3", orientation: "portrait" }, paperCoords)
      .height,
  ],
  [297, 420],
  "wybór orientacji pionowej działa na stronie mapy A3",
);
assert.deepEqual(
  [
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a3", orientation: "landscape" }, paperCoords)
      .width,
    getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a3", orientation: "landscape" }, paperCoords)
      .height,
  ],
  [420, 297],
  "wybór orientacji poziomej działa na stronie mapy A3",
);
const defaultMapLayout = getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a4" }, paperCoords);
const compactMapLayout = getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a4" }, paperCoords, {
  compactMapHeader: true,
});
assert.equal(
  compactMapLayout.map.y,
  20,
  "mapa w PDF nowej trasy zaczyna się przy górnym marginesie",
);
assert.equal(
  compactMapLayout.map.height,
  defaultMapLayout.map.height + 29,
  "pominięcie nagłówka zwiększa mapę o 29 mm",
);

{
  let listRequestUrl = "";
  const fakeFetch = async (input: string) => {
    const url = new URL(input, "https://example.test");
    if (!url.searchParams.has("slug")) listRequestUrl = input;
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
  assert.equal(
    new URL(listRequestUrl, "https://example.test").searchParams.get("summary"),
    "1",
    "lista kafelków prosi o odpowiedź bez geometrii",
  );
  assert.equal(list.routes.length, 1);
  assert.equal(list.routes[0].sortOrder, 7, "frontend zachowuje kolejność zapisaną przez API");
  assert.equal(
    list.routes[0].points[1].sometimes,
    true,
    "frontend zachowuje oznaczenie przystanku obsługiwanego tylko wybranymi kursami",
  );
  assert.deepEqual(
    list.routes[0].viaPoints,
    routeFixture.viaPoints,
    "frontend wczytuje osobne punkty pośrednie OSRM",
  );
  assert.equal(list.routes[0].points.length, 2, "wczytane via nie trafiają do listy przystanków");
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

  let saveRequestBody: Record<string, unknown> | undefined;
  const savedRoute = await saveNewRoute(
    "/api/new-routes",
    { line: "30", points: routeFixture.points, viaPoints: routeFixture.viaPoints },
    "dobry",
    async (_input, init) => {
      saveRequestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ ok: true, route: routeFixture }), { status: 200 });
    },
  );
  assert.equal(savedRoute.state, "saved");
  assert.deepEqual(
    saveRequestBody?.viaPoints,
    routeFixture.viaPoints,
    "zapis planisty wysyła viaPoints osobno od points",
  );

  let orderFetchCalled = false;
  const noOrderKey = await saveNewRouteOrder(
    "/api/new-routes",
    ["7K3M9QXB2T4A", "7K3M9QXB2T4B"],
    "",
    async () => {
      orderFetchCalled = true;
      return new Response("{}");
    },
  );
  assert.equal(noOrderKey.state, "unauthorized");
  assert.equal(orderFetchCalled, false, "bez klucza przeglądarka nie wysyła kolejności");

  let orderRequest: RequestInit | undefined;
  const savedOrder = await saveNewRouteOrder(
    "/api/new-routes",
    ["7K3M9QXB2T4B", "7K3M9QXB2T4A"],
    " dobry ",
    async (_input, init) => {
      orderRequest = init;
      return new Response("{}", { status: 200 });
    },
  );
  assert.equal(savedOrder.state, "saved");
  assert.equal(orderRequest?.method, "POST");
  assert.equal(new Headers(orderRequest?.headers).get("x-planner-key"), "dobry");
  assert.deepEqual(JSON.parse(String(orderRequest?.body)), {
    action: "reorder",
    slugs: ["7K3M9QXB2T4B", "7K3M9QXB2T4A"],
  });
  assert.equal(
    (
      await saveNewRouteOrder(
        "/api/new-routes",
        ["7K3M9QXB2T4A", "7K3M9QXB2T4B"],
        "zly",
        async () => new Response("{}", { status: 401 }),
      )
    ).state,
    "unauthorized",
    "serwer odrzucający klucz zgłasza brak uprawnień",
  );

  let deleteRequest: RequestInit | undefined;
  let deleteUrl = "";
  const deletedRoute = await deleteNewRoute(
    "/api/new-routes",
    routeFixture.slug,
    " dobry ",
    async (input, init) => {
      deleteUrl = String(input);
      deleteRequest = init;
      return Response.json({ ok: true, dbConfigured: true, slug: routeFixture.slug });
    },
  );
  assert.equal(deletedRoute.state, "deleted");
  assert.equal(deleteRequest?.method, "DELETE");
  assert.equal(new Headers(deleteRequest?.headers).get("x-planner-key"), "dobry");
  assert.equal(
    new URL(deleteUrl, "https://example.test").searchParams.get("slug"),
    routeFixture.slug,
    "usunięcie wskazuje dokładnie udostępnioną trasę",
  );

  let deleteWithoutKeyCalled = false;
  const noDeleteKey = await deleteNewRoute("/api/new-routes", routeFixture.slug, "", async () => {
    deleteWithoutKeyCalled = true;
    return new Response("{}");
  });
  assert.equal(noDeleteKey.state, "unauthorized");
  assert.equal(deleteWithoutKeyCalled, false, "bez klucza nie wysyłamy żądania DELETE");
  assert.equal(
    (
      await deleteNewRoute(
        "/api/new-routes",
        routeFixture.slug,
        "zly",
        async () => new Response("{}", { status: 401 }),
      )
    ).state,
    "unauthorized",
  );
  assert.equal(
    (
      await deleteNewRoute(
        "/api/new-routes",
        routeFixture.slug,
        "dobry",
        async () => new Response("{}", { status: 503 }),
      )
    ).state,
    "not-configured",
  );
  assert.deepEqual(
    await deleteNewRoute("/api/new-routes", routeFixture.slug, "dobry", async () =>
      Response.json({ error: "Nie można usunąć" }, { status: 500 }),
    ),
    { state: "error", message: "Nie można usunąć" },
  );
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
assert.equal(
  sanitizeNewRoute({ ...routeFixture, sortOrder: undefined })?.sortOrder,
  0,
  "starsze odpowiedzi bez pola kolejności pozostają zgodne wstecz",
);
assert.deepEqual(
  sanitizeNewRoute({
    ...routeFixture,
    viaPoints: [
      { lat: 50.795, lon: 16.284, legIndex: 0 },
      { lat: 50.795, lon: 16.284, legIndex: 1 },
      { lat: 95, lon: 16, legIndex: 0 },
    ],
  })?.viaPoints,
  [{ lat: 50.795, lon: 16.284, legIndex: 0 }],
  "via poza listą przystanków albo poza zakresem współrzędnych jest odrzucane",
);
assert.deepEqual(
  sanitizeNewRoute({ ...routeFixture, viaPoints: undefined })?.viaPoints,
  [],
  "odpowiedzi sprzed dodania via zachowują zgodność wstecz",
);

console.log(
  `OK: planer nowych tras — API pilnuje klucza i statusu „${NEW_ROUTE_STATUS}”, link z QR prowadzi do trasy`,
);
