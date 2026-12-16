import assert from "node:assert/strict";
import React, { act, useState } from "react";
import { JSDOM } from "jsdom";
import { createRoot } from "react-dom/client";
import { useDutySimulation } from "../src/lib/hooks/useDutySimulation";
import type { CoursePreview } from "../src/lib/engine/gtfsStore";
const dom = new JSDOM('<div id="root"></div>');
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const root = createRoot(document.getElementById("root")!);
let api: ReturnType<typeof useDutySimulation>;
const starts: string[] = [];
const errors: string[] = [];
const date = "20261216";
const trip = (id: string) => ({ tripId: id, dateId: date, stops: [{}, {}] }) as CoursePreview;
let resolveLate: (c: CoursePreview) => void;
const load = async (id: string) =>
  id === "late"
    ? new Promise<CoursePreview>((resolve) => {
        resolveLate = resolve;
      })
    : id === "missing"
      ? null
      : trip(id);
const showToast = (message: string) => errors.push(message);
function Harness({ complete = false }: { complete?: boolean }) {
  const [route, setRoute] = useState<{ id: string } | null>(null);
  api = useDutySimulation({
    load,
    showToast,
    simulationComplete: complete,
    courseNavRoute: route,
    courseNavMode: "sim",
    present: () => {},
    stopCourseNavigation: () => setRoute(null),
    startCourseNavigation: (course, sim) => {
      assert.ok(sim);
      starts.push(course.tripId);
      setRoute({ id: `${course.tripId}|${date}` });
    },
  });
  return null;
}
await act(async () => root.render(<Harness />));
await act(async () => api.simulateDuty(["A", "B"], date));
assert.deepEqual(starts, ["A"]);
await act(async () => root.render(<Harness complete />));
await act(async () => api.cancelDuty());
await act(async () => api.simulateDuty(["C", "D"], date));
await act(async () => {
  await new Promise((r) => setTimeout(r, 3100));
});
assert.deepEqual(starts, ["A", "C", "D"]);
await act(async () => api.simulateDuty(["late"], date));
await act(async () => api.cancelDuty());
await act(async () => resolveLate(trip("late")));
assert.deepEqual(starts, ["A", "C", "D"]);
await act(async () => api.simulateDuty(["missing"], date));
assert.equal(errors.length, 1);
await act(async () => root.unmount());
dom.window.close();
console.log("OK: automatyczny kolejny kurs, anulowanie postoju i pobierania, niedostępny kurs");
