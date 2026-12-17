import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker/index";
const sqlite = new DatabaseSync(":memory:");
const DB = {
  prepare(sql: string) {
    const stmt = sqlite.prepare(sql);
    return {
      run: () => stmt.run(),
      all: () => ({ results: stmt.all() }),
      bind: (...args: string[]) => ({
        first: () => stmt.get(...args),
        run: () => stmt.run(...args),
      }),
    };
  },
};
const id = crypto.randomUUID();
const draft = {
  id,
  line: "5A",
  variant: "A",
  source: "5",
  path: [
    [50, 16],
    [50.1, 16.1],
    [50.2, 16],
  ],
  stops: ["Rusinów", "Szczawno"].map((name, i) => ({
    id: String(i),
    lat: 50 + 0.2 * i,
    lon: 16,
    name,
    time: "",
    sometimes: !!i,
  })),
};
const call = (method: string, key = "test", data?: unknown, query = "") =>
  worker.fetch(
    new Request("https://example.test/api/new-routes/private" + query, {
      method,
      headers: { "x-planner-key": key },
      body: JSON.stringify(data),
    }),
    { DB, PLANNER_WRITE_KEY: "test" } as never,
  );
for (const method of ["GET", "POST", "DELETE"])
  assert.equal((await call(method, "bad")).status, 401);
assert.equal((await call("POST", "test", {})).status, 400);
assert.equal((await call("POST", "test", draft)).status, 200);
assert.deepEqual(await (await call("GET")).json(), [{ id, line: "5A", variant: "A" }]);
assert.deepEqual(await (await call("GET", "test", undefined, "?id=" + id)).json(), draft);
await call("DELETE", "test", undefined, "?id=" + id);
assert.deepEqual(await (await call("GET")).json(), []);
sqlite.close();
