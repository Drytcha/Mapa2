import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MapInfoSidebar, { type MapInfoSidebarProps } from "../src/components/MapInfoSidebar";
import { DEFAULT_VISIBILITY } from "../src/lib/visibility";

const noop = () => {};
const base: MapInfoSidebarProps = {
  open: true,
  onClose: noop,
  isPlanner: false,
  mapStopCount: 0,
  busLoading: false,
  onRefreshBusStops: noop,
  visibility: DEFAULT_VISIBILITY,
  onVisibilityChange: noop,
  signalCount: 0,
  turnaroundCount: 0,
  onHome: noop,
  locationStatus: "idle",
  userLocation: null,
  followingUser: false,
  onLocate: noop,
  onRetryLocation: noop,
  onOpenKursowki: noop,
  onOpenTripPlanner: noop,
  onOpenMileage: noop,
  analyticsContent: <div>Widok analityki</div>,
  historyContent: <div>Widok historii</div>,
};
for (const role of ["traveler", "planner", "dispatcher"] as const) {
  const props = {
    ...base,
    role,
    isPlanner: role === "planner",
    isDispatcher: role === "dispatcher",
  };
  const mobile = renderToStaticMarkup(<MapInfoSidebar {...props} showRail={false} />);
  assert.match(mobile, /data-testid="sidebar-nav-analytics"/);
  assert.match(mobile, /data-testid="sidebar-nav-history"/);
  const desktop = renderToStaticMarkup(<MapInfoSidebar {...props} showRail />);
  assert.match(desktop, /data-testid="rail-analytics"/);
  assert.match(desktop, /data-testid="rail-history"/);
  assert.doesNotMatch(desktop, /data-testid="sidebar-nav-analytics"/);
  if (role === "traveler") assert.doesNotMatch(mobile, /Kalkulator km/);
  for (const [view, label] of [
    ["analytics", "Widok analityki"],
    ["history", "Widok historii"],
  ] as const) {
    const detail = renderToStaticMarkup(<MapInfoSidebar {...props} showRail={false} view={view} />);
    assert.match(detail, new RegExp(label));
    assert.match(detail, /data-testid="map-sidebar-back"/);
  }
}
console.log("OK: mobilne menu zapewnia dostęp do analityki i historii dla wszystkich ról");
