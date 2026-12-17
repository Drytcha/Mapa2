import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker/index";
const sqlite = new DatabaseSync(":memory:");
const DB = {
  prepare(sql: string) {
    const stmt = sqlite.prepare(sql);
    return {
      run: () => stmt.run(),
      first: () => stmt.get(),
      bind: (data: string, date: number) => ({ run: () => stmt.run(data, date) }),
    };
  },
};
const get = (file: string) =>
  worker.fetch(new Request(`https://example.test/api/history/gtfs/${file}`), { DB } as never);
const original = globalThis.fetch;
let calls = 0;
const hash = "a".repeat(64);
try {
  globalThis.fetch = async (input) => {
    calls++;
    return String(input).endsWith("index.json") ? Response.json([{ hash }]) : new Response("zip");
  };
  assert.equal((await get("abc.zip")).status, 404);
  assert.equal(calls, 0);
  assert.deepEqual(await (await get("index.json")).json(), [{ hash }]);
  assert.deepEqual(await (await get("index.json")).json(), [{ hash }]);
  assert.equal(calls, 1);
  assert.equal(await (await get(hash + ".zip")).text(), "zip");
  sqlite.exec("UPDATE gtfs_catalog SET updated=0");
  globalThis.fetch = async () => new Response(null, { status: 503 });
  const fallback = await get("index.json");
  assert.equal(fallback.headers.get("X-Archive-Stale"), "1");
  assert.deepEqual(await fallback.json(), [{ hash }]);
} finally {
  globalThis.fetch = original;
  sqlite.close();
}
