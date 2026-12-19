import assert from "node:assert/strict";
import {
  findNewRouteGeometryAnchorIndices,
  isNewRouteGeometryEditable,
  moveNewRouteGeometryVertex,
  newRouteGeometryAnchors,
  removeNewRouteGeometryVertices,
  simplifyNewRouteGeometry,
} from "../src/lib/newRouteGeometryEditor";
import { pathHasOrderedPoints, type LatLng } from "../src/lib/routeEditorGeometry";

const stops = [
  { name: "Start", lat: 50.77, lon: 16.28 },
  { name: "Środek", lat: 50.775, lon: 16.285 },
  { name: "Koniec", lat: 50.78, lon: 16.29 },
];
const viaPoints = [{ lat: 50.772, lon: 16.282, legIndex: 0 }];
const anchors = newRouteGeometryAnchors(stops, viaPoints);
assert.deepEqual(
  anchors,
  [
    [50.77, 16.28],
    [50.772, 16.282],
    [50.775, 16.285],
    [50.78, 16.29],
  ],
  "przystanki i punkty pośrednie zachowują kolejność trasy",
);

// A dense turn can be simplified without losing any routing anchor.
const dense: LatLng[] = [
  [50.77, 16.28],
  [50.7705, 16.2805],
  [50.771, 16.281],
  [50.7715, 16.2815],
  [50.772, 16.282],
  [50.7725, 16.2825],
  [50.773, 16.283],
  [50.7735, 16.2835],
  [50.774, 16.284],
  [50.7745, 16.2845],
  [50.775, 16.285],
  [50.776, 16.286],
  [50.777, 16.287],
  [50.778, 16.288],
  [50.779, 16.289],
  [50.78, 16.29],
];
const protectedIndices = findNewRouteGeometryAnchorIndices(dense, anchors);
assert.deepEqual(protectedIndices, [0, 4, 10, 15]);
assert.equal(isNewRouteGeometryEditable(dense, anchors), true);
const simplified = simplifyNewRouteGeometry(dense, anchors, 8);
assert.equal(simplified.blocked, false);
assert.ok(simplified.path.length < dense.length, "uproszczenie redukuje gęste wierzchołki");
assert.equal(pathHasOrderedPoints(simplified.path, anchors, 2), true);
assert.deepEqual(
  findNewRouteGeometryAnchorIndices(simplified.path, anchors),
  [0, 1, 2, simplified.path.length - 1],
  "wszystkie kotwice pozostają w uproszczonej geometrii",
);

// Box-selected ordinary vertices are removed together; anchors are skipped.
const selected = [1, 2, 3, 4, 5, 10, 11, 12];
const removed = removeNewRouteGeometryVertices(dense, selected, anchors);
assert.equal(removed.blocked, false);
assert.ok(removed.removedCount >= 3, "usuwa wiele punktów zakrętu naraz");
assert.equal(removed.protectedCount, 2, "nie usuwa przystanku ani punktu pośredniego");
assert.equal(pathHasOrderedPoints(removed.path, anchors, 2), true);
assert.ok(removed.path.length >= 2);

const protectedOnly = removeNewRouteGeometryVertices(dense, [0, 4, 10, 15], anchors);
assert.equal(protectedOnly.blocked, true);
assert.deepEqual(protectedOnly.path, dense);

const moved = moveNewRouteGeometryVertex(dense, 11, [50.7765, 16.2865], anchors);
assert.equal(moved.blocked, false);
assert.deepEqual(moved.path[11], [50.7765, 16.2865]);
const protectedMove = moveNewRouteGeometryVertex(dense, 10, [50.9, 16.9], anchors);
assert.equal(protectedMove.blocked, true, "przesunięcie kotwicy jest blokowane");
assert.deepEqual(protectedMove.path, dense);

const invalid = removeNewRouteGeometryVertices(
  [
    [50.77, 16.28],
    [50.78, 16.29],
  ],
  [0, 1],
  anchors,
);
assert.equal(invalid.blocked, true, "nie edytuje geometrii, która omija przystanki");

console.log("OK: edycja geometrii nowych tras chroni przystanki i punkty pośrednie");
