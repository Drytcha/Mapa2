import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const source = (await readFile("src/app/sw.template.js", "utf8"))
  .replaceAll("__SW_VERSION__", "new-version")
  .replace(
    "__PRECACHE_ASSETS__",
    JSON.stringify(["assets/Analytics-new.js", "assets/index-new.css", "assets/missing.js"]),
  );

for (const base of ["https://example.test/", "https://example.test/Mapa2/"]) {
  const stores = new Map<string, Map<string, Response>>();
  const cacheStorage = {
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name)!;
      const key = (r: Request | string) => (typeof r === "string" ? new URL(r, base).href : r.url);
      return {
        async match(r: Request | string) {
          return map.get(key(r))?.clone();
        },
        async put(r: Request | string, response: Response) {
          map.set(key(r), response.clone());
        },
        async delete(r: Request | string) {
          return map.delete(key(r));
        },
        async add(r: Request) {
          map.set(key(r), new Response("shell", { headers: { "content-type": "text/html" } }));
        },
      };
    },
  };
  class ScopedRequest extends Request {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === "string" ? new URL(input, base) : input, init);
    }
  }
  const listeners: Record<string, (event: never) => void> = {};
  let skip = 0;
  let claim = 0;
  const networkCalls: string[] = [];
  const fakeFetch = async (request: Request) => {
    networkCalls.push(request.url);
    if (request.url.endsWith("missing.js"))
      return new Response("<html>SPA fallback</html>", {
        headers: { "content-type": "text/html" },
      });
    if (request.url.endsWith(".css"))
      return new Response("body{}", { headers: { "content-type": "text/css" } });
    return new Response("export default 1", {
      headers: { "content-type": "application/javascript" },
    });
  };
  const self = {
    registration: { scope: base },
    location: new URL(base),
    addEventListener(type: string, handler: (event: never) => void) {
      listeners[type] = handler;
    },
    async skipWaiting() {
      skip++;
    },
    clients: {
      async claim() {
        claim++;
      },
    },
  };
  runInNewContext(source, {
    self,
    caches: cacheStorage,
    fetch: fakeFetch,
    Request: ScopedRequest,
    Response,
    URL,
    Set,
    Array,
    Promise,
  });
  // Trzy poprzednie wydania oraz cache innej aplikacji tej samej domeny.
  await cacheStorage.open("another-app");
  await cacheStorage.open("mapplaner-assets-oldest");
  await cacheStorage.open("mapplaner-assets-older");
  const old = await cacheStorage.open("mapplaner-assets-old");
  await old.put(
    new ScopedRequest("assets/old-history.js"),
    new Response("old code", { headers: { "content-type": "application/javascript" } }),
  );
  await old.put(
    new ScopedRequest("assets/missing.js"),
    new Response("cached html", { headers: { "content-type": "text/html" } }),
  );
  let pending: Promise<unknown> | undefined;
  listeners.install({
    waitUntil: (p: Promise<unknown>) => {
      pending = p;
    },
  } as never);
  await pending;
  assert.equal(skip, 1);
  const current = await cacheStorage.open("mapplaner-assets-new-version");
  assert.ok(await current.match(new ScopedRequest("assets/Analytics-new.js")));
  assert.ok(await current.match(new ScopedRequest("assets/index-new.css")));
  assert.equal(await current.match(new ScopedRequest("assets/missing.js")), undefined);
  assert.equal(await old.match(new ScopedRequest("assets/missing.js")), undefined);
  listeners.activate({
    waitUntil: (p: Promise<unknown>) => {
      pending = p;
    },
  } as never);
  await pending;
  assert.equal(claim, 1);
  assert.ok(stores.has("another-app"));
  assert.ok(!stores.has("mapplaner-assets-oldest"));
  assert.ok(stores.has("mapplaner-assets-old"));
  assert.equal([...stores.keys()].filter((x) => x.startsWith("mapplaner-assets-")).length, 3);
  async function get(path: string) {
    let result: Promise<Response> | undefined;
    listeners.fetch({
      request: new ScopedRequest(path),
      respondWith: (p: Promise<Response>) => {
        result = p;
      },
    } as never);
    assert.ok(result);
    return result;
  }
  const before = networkCalls.length;
  assert.equal(
    await (await get("assets/old-history.js")).text(),
    "old code",
    "otwarta starsza karta korzysta ze starszego cache",
  );
  assert.equal(networkCalls.length, before);
  assert.equal(
    (await get("assets/missing.js")).status,
    404,
    "SPA HTML nie jest poprawnym chunkiem",
  );
  let intercepted = false;
  listeners.fetch({
    request: new ScopedRequest("https://elsewhere.test/assets/x.js"),
    respondWith: () => {
      intercepted = true;
    },
  } as never);
  assert.equal(intercepted, false);
}
console.log("OK: SW przechowuje wersje, wykrywa HTML zamiast chunków i działa pod /Mapa2/");
