// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import React, { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useNewRouteGeometryEditor } from "../src/components/useNewRouteGeometryEditor";
import type { LineEditorMapHandlers } from "../src/components/LineRouteEditorPanel";
import type { LineRouteEditorMapState } from "../src/components/MapView";
import type { LatLng } from "../src/lib/routeEditorGeometry";

const anchors: LatLng[] = [
  [50.77, 16.28],
  [50.775, 16.285],
  [50.78, 16.29],
];
const dense: LatLng[] = [
  [50.77, 16.28],
  [50.771, 16.281],
  [50.772, 16.282],
  [50.773, 16.283],
  [50.774, 16.284],
  [50.775, 16.285],
  [50.776, 16.286],
  [50.777, 16.287],
  [50.778, 16.288],
  [50.779, 16.289],
  [50.78, 16.29],
];
const stops = anchors.map(([lat, lon], index) => ({
  id: String(index),
  name: `Stop ${index}`,
  lat,
  lon,
  sequence: index + 1,
}));

function Harness() {
  const [path, setPath] = useState<LatLng[] | undefined>(dense);
  const [mapActive, setMapActive] = useState(false);
  const [mapState, setMapState] = useState<LineRouteEditorMapState | null>(null);
  const handlersRef = useRef<LineEditorMapHandlers | null>(null);
  const editor = useNewRouteGeometryEditor({
    enabled: true,
    mapActive,
    path,
    anchors,
    stops,
    fitKey: "test-route",
    lineShort: "test",
    onRequestMapActive: () => setMapActive(true),
    onExitMapActive: () => setMapActive(false),
    onRecalculate: () => {},
    onPathChange: setPath,
    onToast: () => {},
    onMapStateChange: setMapState,
    handlersRef,
  });
  return React.createElement(
    "div",
    {
      "data-testid": "harness",
      "data-path": JSON.stringify(path),
      "data-map-active": String(mapActive),
      "data-map-mode": mapState?.mode ?? "none",
      "data-selected": JSON.stringify(mapState?.selectedVertexIndices ?? []),
      "data-protected": JSON.stringify(mapState?.protectedVertexIndices ?? []),
    },
    React.createElement("button", { "data-testid": "start", onClick: editor.start }, "start"),
    React.createElement(
      "button",
      {
        "data-testid": "box",
        onClick: () => handlersRef.current?.onBoxSelect([1, 2, 3, 5], false),
      },
      "box",
    ),
    React.createElement(
      "button",
      {
        "data-testid": "delete-selected",
        onClick: () => handlersRef.current?.onDeleteSelected(),
      },
      "delete selected",
    ),
    React.createElement("button", { "data-testid": "undo", onClick: editor.undo }, "undo"),
    React.createElement("button", { "data-testid": "redo", onClick: editor.redo }, "redo"),
    React.createElement(
      "button",
      {
        "data-testid": "protected-move",
        onClick: () => handlersRef.current?.onVertexMove(2, 51, 17),
      },
      "protected move",
    ),
    React.createElement(
      "button",
      { "data-testid": "external-exit", onClick: () => setMapActive(false) },
      "external exit",
    ),
  );
}

test("new-route geometry editor selects, removes, undoes and exits with the map", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  const click = async (testId: string) =>
    act(async () => {
      element.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click();
    });
  const harness = () => element.querySelector<HTMLElement>('[data-testid="harness"]')!;
  try {
    await act(async () => root.render(React.createElement(Harness)));
    await click("start");
    expect(harness().dataset.mapActive).toBe("true");
    // Wejście startuje w trybie „Przeciągnij\" — jak w edytorze linii.
    expect(harness().dataset.mapMode).toBe("vertices");
    expect(JSON.parse(harness().dataset.protected ?? "[]")).toEqual([0, 5, 10]);

    await click("box");
    expect(JSON.parse(harness().dataset.selected ?? "[]")).toEqual([1, 2, 3]);
    await click("delete-selected");
    expect(JSON.parse(harness().dataset.path ?? "[]")).toHaveLength(8);
    expect(JSON.parse(harness().dataset.selected ?? "[]")).toEqual([]);

    await click("undo");
    expect(JSON.parse(harness().dataset.path ?? "[]")).toHaveLength(11);
    await click("redo");
    expect(JSON.parse(harness().dataset.path ?? "[]")).toHaveLength(8);

    await click("protected-move");
    expect(JSON.parse(harness().dataset.path ?? "[]")[2]).toEqual([50.775, 16.285]);
    await click("external-exit");
    expect(harness().dataset.mapActive).toBe("false");
    expect(harness().dataset.mapMode).toBe("none");
  } finally {
    await act(async () => root.unmount());
    element.remove();
  }
});
