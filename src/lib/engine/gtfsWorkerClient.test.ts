import { describe, it, expect } from "vitest";
import { isGtfsWorkerAvailable, prepareGtfsViaWorker } from "./gtfsWorkerClient";

describe("gtfsWorkerClient — fallback w środowisku bez Workera", () => {
  it("w Node (bez window) Worker jest niedostępny", () => {
    expect(isGtfsWorkerAvailable()).toBe(false);
  });

  it("prepareGtfsViaWorker zwraca null → wołający parsuje samodzielnie", async () => {
    expect(await prepareGtfsViaWorker(new Uint8Array([0]), "2026-12-12")).toBeNull();
  });
});
