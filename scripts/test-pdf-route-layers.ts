import assert from "node:assert/strict";
import {
  MAIN_ROUTE_COLOR,
  SOMETIMES_ROUTE_COLOR,
  VARIANT_ROUTE_WEIGHT_PDF,
} from "../src/lib/sometimesRouteSegments";

type Operation = {
  op: string;
  args?: unknown[];
  fillStyle?: string;
  strokeStyle?: string;
  lineWidth?: number;
};

const operations: Operation[] = [];
const styleStack: Array<Partial<Operation>> = [];
const context = {
  fillStyle: "#000000",
  strokeStyle: "#000000",
  lineWidth: 1,
  lineDash: [] as number[],
  setLineDash(dash: number[]) {
    this.lineDash = [...dash];
  },
  globalAlpha: 1,
  save() {
    styleStack.push({
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
    });
  },
  restore() {
    Object.assign(this, styleStack.pop() ?? {});
  },
  scale() {},
  fillRect(...args: unknown[]) {
    operations.push({ op: "fillRect", args, fillStyle: this.fillStyle });
  },
  beginPath() {
    operations.push({ op: "beginPath" });
  },
  moveTo(...args: unknown[]) {
    operations.push({ op: "moveTo", args });
  },
  lineTo(...args: unknown[]) {
    operations.push({ op: "lineTo", args });
  },
  arc(...args: unknown[]) {
    operations.push({ op: "arc", args });
  },
  fill() {
    operations.push({ op: "fill", fillStyle: this.fillStyle });
  },
  stroke() {
    operations.push({
      op: "stroke",
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
      args: this.lineDash,
    });
  },
  fillText(...args: unknown[]) {
    operations.push({ op: "fillText", args, fillStyle: this.fillStyle });
  },
};

// jsPDF only needs a valid image while building the document. The map itself
// is inspected through the canvas operations above, so no native canvas package
// or browser is required for this regression.
const tinyJpeg =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpgA//Z";
const canvas = {
  width: 0,
  height: 0,
  getContext: () => context,
  toDataURL: () => tinyJpeg,
};
const globals = globalThis as any;
const previousGlobals = {
  document: globals.document,
  Image: globals.Image,
  localStorage: globals.localStorage,
};
globals.document = { createElement: () => canvas };
globals.Image = class {};
globals.localStorage = { getItem: () => null, setItem: () => {} };

async function main() {
  try {
    const { createRoutePdf } = await import("../src/lib/pdf");
    const coords: [number, number][] = [
      [50, 16],
      [50, 16.005],
      [50, 16.01],
      [50, 16.03],
      [50, 16.04],
    ];
    const waypoints: any[] = [
      { id: "a", label: "A", short: "A", lat: 50, lon: 16 },
      { id: "anchor", label: "anchor", short: "anchor", lat: 50, lon: 16.005, isStop: false },
      { id: "b", label: "B", short: "B", lat: 50, lon: 16.01 },
      { id: "c", label: "C", short: "C", lat: 50.002, lon: 16.02, sometimes: true },
      { id: "d", label: "D", short: "D", lat: 50, lon: 16.03 },
      { id: "e", label: "E", short: "E", lat: 50, lon: 16.04 },
    ];
    await createRoutePdf({
      route: {
        coords,
        variantBranches: [
          {
            id: "variant-2-2",
            startStopIndex: 2,
            endStopIndex: 2,
            prevFixedStopIndex: 1,
            nextFixedStopIndex: 3,
            path: [
              [50, 16.01],
              [50.002, 16.02],
              [50, 16.03],
            ],
            overlapsMainOnly: false,
          },
        ],
        distance: 4000,
        duration: 0,
        steps: [],
        engine: "demo",
        labels: ["A", "anchor", "B", "D", "E"],
      } as any,
      waypoints,
      metrics: {
        id: "test",
        name: "test",
        distance: 4000,
        duration: 0,
        restrictions: 0,
        toll: 0,
        automaticDuration: 0,
      } as any,
      vehicle: "bus" as any,
      options: {
        format: "a4",
        orientation: "landscape",
        includeWaypoints: false,
        includeInstructions: false,
        background: false,
      },
      documentContext: { allowNonRoadRoute: true, stopListStyle: "stops" },
    });

    const markers = operations.flatMap((operation, index) => {
      // Stop badges have radius 10/13; the separate geometry anchor has radius 5.
      if (operation.op !== "arc" || operation.args?.[2] === 5) return [];
      const [fill, stroke, label] = operations.slice(index + 1, index + 4);
      return [{ fill, stroke, label }];
    });
    assert.equal(markers.length, 5, "mapa ma pięć znaczników przystanków");
    assert.equal(
      operations.filter((operation) => operation.op === "arc" && operation.args?.[2] === 5).length,
      1,
      "kotwica geometrii nadal jest rysowana osobno",
    );

    // White intermediate badges used to cover the route and make fixed stops
    // look disconnected. They must use the same colour as the main line.
    for (const index of [1, 3]) {
      assert.equal(
        markers[index].fill?.fillStyle,
        MAIN_ROUTE_COLOR,
        `stały przystanek ${index + 1} nie może mieć białego wypełnienia`,
      );
      assert.equal(
        markers[index].stroke?.strokeStyle,
        MAIN_ROUTE_COLOR,
        `obrys stałego przystanku ${index + 1} nie może przerywać linii`,
      );
      assert.equal(
        markers[index].label?.fillStyle,
        "#ffffff",
        `numer stałego przystanku ${index + 1} musi być kontrastowy`,
      );
    }
    assert.equal(
      markers[2].fill?.fillStyle,
      SOMETIMES_ROUTE_COLOR,
      "przystanek sometimes zachowuje swój kolor",
    );
    assert.equal(
      markers[4].label?.fillStyle,
      "#ffffff",
      "numer końcowego przystanku jest widoczny także w wariancie listy",
    );

    const sometimesIndex = operations.findIndex(
      (operation) =>
        operation.op === "stroke" &&
        operation.strokeStyle === SOMETIMES_ROUTE_COLOR &&
        operation.lineWidth === VARIANT_ROUTE_WEIGHT_PDF &&
        Array.isArray(operation.args) &&
        operation.args[0] === 8 &&
        operation.args[1] === 6,
    );
    const mainIndex = operations.findIndex(
      (operation) =>
        operation.op === "stroke" &&
        operation.strokeStyle === MAIN_ROUTE_COLOR &&
        operation.lineWidth === 4.5,
    );
    assert.ok(
      sometimesIndex >= 0 && mainIndex > sometimesIndex,
      "dashed variant branch is rendered behind solid main route",
    );
  } finally {
    for (const key of ["document", "Image", "localStorage"] as const) {
      const previous = previousGlobals[key];
      if (previous === undefined) delete globals[key];
      else globals[key] = previous;
    }
  }
}

await main();
console.log("OK: PDF zachowuje ciągłość linii przez stałe przystanki i czytelne numery");
