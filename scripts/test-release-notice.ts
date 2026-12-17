import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker/index";
import { majorUpdate } from "../src/config/majorUpdate";
const sqlite = new DatabaseSync(":memory:");
const DB = {
  prepare(sql: string) {
    const stmt = sqlite.prepare(sql);
    return {
      run: () => stmt.run(),
      bind: (...args: string[]) => ({
        first: () => stmt.get(...args),
        run: () => stmt.run(...args),
      }),
    };
  },
};
async function check(ip: string) {
  const response = await worker.fetch(
    new Request(`https://example.test/api/history/release/${majorUpdate.id}`, {
      method: "POST",
      headers: { Origin: "https://drytcha.github.io", "CF-Connecting-IP": ip },
    }),
    { DB } as never,
  );
  assert.equal(response.status, 200);
  return (await response.json()).show;
}
const results = await Promise.all([check("192.0.2.1"), check("192.0.2.1")]);
assert.equal(results.filter(Boolean).length, 1);
assert.equal(await check("192.0.2.1"), false);
assert.equal(await check("192.0.2.2"), true);
sqlite.close();
