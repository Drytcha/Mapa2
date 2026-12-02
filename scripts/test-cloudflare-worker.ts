import assert from "node:assert/strict";
import worker from "../worker/index";

const batches: Array<Array<{ sql: string; values: unknown[] }>> = [];
const db = {
  prepare(sql: string) {
    return {
      sql,
      values: [] as unknown[],
      bind(...values: unknown[]) {
        return { ...this, values };
      },
      async run() {},
      async first() {
        return { cnt: 1 };
      },
      async all() {
        return { results: [] };
      },
    };
  },
  async batch(statements: Array<{ sql: string; values: unknown[] }>) {
    batches.push(statements);
    return [];
  },
};
const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async (input) => {
    assert.match(String(input), /\/positions\//);
    return Response.json({
      positions: [
        {
          vehicle: { id: "123" },
          routeName: "18",
          brigade: "03",
          delay: 120000,
          headsign: "Centrum",
          upcomingStops: [
            { name: "A", scheduledDeparture: 1800000000000 },
            { name: "B", scheduledDeparture: 1800000600000 },
          ],
        },
      ],
    });
  };
  await worker.scheduled({}, { DB: db });
  assert.equal(batches[0].length, 2);
  const row = batches[0][0].values;
  assert.equal(row[3], "18");
  assert.equal(row[5], "123");
  assert.equal(row[13], 2);
  assert.match(String(row[0]), /1800000600000/);
  assert.match(batches[0][1].sql, /^DELETE/);
  await assert.rejects(worker.scheduled({}, {}), /bindingu D1/);
  globalThis.fetch = async () => Response.json({ unexpected: [] });
  await assert.rejects(worker.scheduled({}, { DB: db }), /brak positions/);
  const health = await worker.fetch(new Request("https://example.com/api/history/health"), {});
  assert.equal(((await health.json()) as { ok: boolean }).ok, false);
  const healthy = await worker.fetch(new Request("https://example.com/api/history/health"), {
    DB: db,
  });
  assert.equal(((await healthy.json()) as { count: number }).count, 1);
} finally {
  globalThis.fetch = originalFetch;
}
console.log("OK: Cloudflare collector");
