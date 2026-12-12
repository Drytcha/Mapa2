/**
 * Składanie polskiego tekstu do kluczy porównawczych — przeniesione ze
 * starej wersji (2f961fc: src/lib/core/text.ts).
 */

const MAX_MEMO_ENTRIES = 2_000;
const foldCache = new Map<string, string>();
const stopKeyCache = new Map<string, string>();

function memoSet(map: Map<string, string>, key: string, value: string): string {
  if (map.size >= MAX_MEMO_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
  return value;
}

/**
 * Case-insensitive Polish diacritic folding (`ł` -> `l`, strips NFD accents).
 * Bounded LRU cache prevents repeated Unicode NFD passes when filtering stops/places.
 */
export function foldPolish(value: string): string {
  if (!value) return "";
  const hit = foldCache.get(value);
  if (hit !== undefined) return hit;
  const folded = value
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return memoSet(foldCache, value, folded);
}

/**
 * Canonical comparison key for bus stop names and headsigns:
 * strips Polish diacritics, "na żądanie" / "n/z" / "nz" suffixes, and punctuation.
 */
export function foldStopKey(value: string): string {
  if (!value) return "";
  const hit = stopKeyCache.get(value);
  if (hit !== undefined) return hit;
  const key = foldPolish(value)
    .replace(/\(?\bna zadanie\b\)?|\bn\/z\b|\bn\s+z\b|\bnz\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return memoSet(stopKeyCache, value, key);
}
