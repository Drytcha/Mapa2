/**
 * `PersistentCache` — cache, który przeżywa odświeżenie strony.
 *
 * W Node nie ma IndexedDB, więc `idbGetKv`/`idbSetKv` degradują się do mapy
 * w pamięci (dokładnie ta sama ścieżka, co w trybie prywatnym przeglądarki).
 * Dlatego testujemy kontrakt klasy: TTL, ewidencję kluczy i limit rozmiaru —
 * a nie samą bazę.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PersistentCache } from "../src/lib/core/persistentCache";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// ── 1. Wpis żyje do upływu TTL ────────────────────────────────────────────
{
  let now = 1_000;
  const cache = new PersistentCache<number>({
    namespace: "test-ttl",
    ttlMs: 60_000,
    maxEntries: 10,
    now: () => now,
  });
  cache.set("a", 42);
  assert.equal(cache.peek("a"), 42, "świeży wpis jest dostępny");
  now += 59_999;
  assert.equal(cache.peek("a"), 42, "wpis żyje tuż przed upływem TTL");
  now += 2;
  assert.equal(cache.peek("a"), undefined, "po TTL wpis przestaje być dostępny");
  assert.equal(cache.size, 0, "przeterminowany wpis jest usuwany z pamięci przy odczycie");
}

// ── 2. Wartość `null` też jest zapamiętana ────────────────────────────────
{
  const cache = new PersistentCache<number | null>({
    namespace: "test-null",
    ttlMs: 60_000,
    maxEntries: 10,
  });
  cache.set("brak", null);
  assert.equal(cache.peek("brak"), null, "„nie ma trasy” to też odpowiedź (nie pytamy ponownie)");
}

// ── 3. Zapis przeżywa nową instancję (ciepły start procesu) ───────────────
{
  const first = new PersistentCache<string>({
    namespace: "test-shared",
    ttlMs: 60_000,
    maxEntries: 10,
  });
  await first.setAndFlush("ulica", "Wałbrzych, Rynek");
  const second = new PersistentCache<string>({
    namespace: "test-shared",
    ttlMs: 60_000,
    maxEntries: 10,
  });
  assert.equal(second.peek("ulica"), undefined, "nowa instancja ma pustą pamięć podręczną");
  assert.equal(
    await second.get("ulica"),
    "Wałbrzych, Rynek",
    "odczyt sięga do warstwy trwałej (w Node: do mapy storage)",
  );
  assert.equal(second.peek("ulica"), "Wałbrzych, Rynek", "odczyt uzupełnia pamięć podręczną");
}

// ── 4. Limit rozmiaru wycina najstarsze wpisy ─────────────────────────────
{
  const cache = new PersistentCache<number>({
    namespace: "test-limit",
    ttlMs: 60_000,
    maxEntries: 3,
  });
  for (let i = 0; i < 6; i += 1) await cache.setAndFlush(`k${i}`, i);
  await flush();
  assert.equal(cache.peek("k5"), 5, "najnowszy wpis zostaje");
  assert.equal(cache.peek("k4"), 4, "drugi najnowszy zostaje");
  assert.equal(cache.peek("k3"), 3, "trzeci najnowszy zostaje");
  assert.equal(cache.peek("k2"), undefined, "czwarty od końca jest wycięty (limit 3)");
}

// ── 5. Klucze różnych przestrzeni nie kolidują ────────────────────────────
{
  const one = new PersistentCache<string>({ namespace: "ns-1", ttlMs: 60_000, maxEntries: 5 });
  const two = new PersistentCache<string>({ namespace: "ns-2", ttlMs: 60_000, maxEntries: 5 });
  await one.setAndFlush("x", "jeden");
  await two.setAndFlush("x", "dwa");
  const oneReloaded = new PersistentCache<string>({
    namespace: "ns-1",
    ttlMs: 60_000,
    maxEntries: 5,
  });
  const twoReloaded = new PersistentCache<string>({
    namespace: "ns-2",
    ttlMs: 60_000,
    maxEntries: 5,
  });
  assert.equal(await oneReloaded.get("x"), "jeden");
  assert.equal(await twoReloaded.get("x"), "dwa");
}

// ── 6. `delete` usuwa wpis z pamięci i z indeksu ──────────────────────────
{
  const cache = new PersistentCache<string>({
    namespace: "test-del",
    ttlMs: 60_000,
    maxEntries: 5,
  });
  await cache.setAndFlush("y", "wartość");
  await cache.deleteAndFlush("y");
  assert.equal(cache.peek("y"), undefined, "wpis znika z pamięci");
  const reloaded = new PersistentCache<string>({
    namespace: "test-del",
    ttlMs: 60_000,
    maxEntries: 5,
  });
  assert.equal(await reloaded.get("y"), undefined, "wpis znika też z warstwy trwałej");
}

// ── 7. Produkcja: geokodowanie i marszruty używają trwałego cache ─────────
{
  const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
  const geo = await read("src/lib/geo.ts");
  const walking = await read("src/lib/walkingRouter.ts");

  assert.match(geo, /new PersistentCache<Place\[\]>\(\{[\s\S]*?namespace: "geo-search"/);
  assert.match(geo, /new PersistentCache<Place \| null>\(\{[\s\S]*?namespace: "geo-rev"/);
  assert.match(
    geo,
    /const persisted = await persistentGeocode\.get\(cacheKey\)/,
    "wyszukiwanie adresu sprawdza cache trwały",
  );
  assert.match(
    geo,
    /persistentGeocode\.set\(cacheKey, results\)/,
    "wynik wyszukiwania trafia do cache trwałego",
  );
  assert.match(
    geo,
    /persistentReverse\.set\(key, place\)/,
    "nazwa ulicy z „co tu jest” trafia do cache trwałego",
  );

  assert.match(walking, /namespace: "walk"/);
  assert.match(
    walking,
    /const restored = await persisted\.get\(key\)/,
    "marszruta piesza jest odtwarzana z IndexedDB po odświeżeniu strony",
  );
  assert.match(
    walking,
    /persisted\.set\(key, route\)/,
    "także wynik „nie ma trasy” jest zapamiętany",
  );

  // Cache trwały nie może być używany dla danych, które zmieniają się co chwilę.
  for (const [name, source] of [
    ["gtfsRt.ts", await read("src/lib/engine/gtfsRt.ts")],
    ["liveBrigades.ts", await read("src/lib/engine/liveBrigades.ts")],
  ] as const) {
    assert.doesNotMatch(
      source,
      /PersistentCache/,
      `${name} nie może trwale cache'ować danych na żywo (GPS/brygady zmieniają się co sekundy)`,
    );
  }
}

console.log("OK: trwały cache geokodowania i marszrut (TTL, limit, przestrzenie nazw)");
