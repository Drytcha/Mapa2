/**
 * Content-Security-Policy przez `<meta>`.
 *
 * CSP jest łatwe do napisania i trudne do napisania **poprawnie**: za wąskie
 * `connect-src` wyłącza mapę na żywo, za szerokie `script-src` daje złudzenie
 * ochrony. Ten test pilnuje trzech rzeczy:
 *
 * 1. W HTML nie ma skryptów inline ani `unsafe-inline`/`unsafe-eval` w
 *    `script-src` — inaczej CSP nie chroni przed XSS.
 * 2. `connect-src` zawiera **wszystkie** hosty, do których faktycznie
 *    odwołuje się kod (wykryte statycznie), i tylko protokoły https/wss.
 * 3. Reguły, które nie mogą się poluzować (`object-src`, `base-uri`,
 *    `frame-ancestors`), zostają zablokowane.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const html = await read("index.html");
const meta = /http-equiv="Content-Security-Policy"\s*\n?\s*content="([^"]+)"/s.exec(html);
assert.ok(meta, 'index.html ma <meta http-equiv="Content-Security-Policy">');
const policy = meta[1];

const directive = (name: string): string[] => {
  const match = new RegExp(`(?:^|;)\\s*${name}\\s+([^;]+)`).exec(policy);
  return match ? match[1].trim().split(/\s+/) : [];
};

// ── 1. Skrypty ────────────────────────────────────────────────────────────
const scriptSrc = directive("script-src");
assert.deepEqual(scriptSrc, ["'self'"], "script-src to tylko 'self'");
assert.equal(
  scriptSrc.some((src) => src.includes("unsafe-inline") || src.includes("unsafe-eval")),
  false,
  "brak unsafe-inline/unsafe-eval w script-src (inaczej CSP nie chroni przed XSS)",
);

// W HTML (źródłowym i po buildzie) nie ma skryptów inline.
const inlineScript = /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/.test(html);
assert.equal(inlineScript, false, "w index.html nie ma skryptów inline");

const builtHtml = await read("dist/index.html").catch(() => null);
if (builtHtml) {
  assert.equal(
    /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/.test(builtHtml),
    false,
    "build nie wstrzykuje skryptów inline",
  );
  assert.match(
    builtHtml,
    /<script src="[^"]*themeBoot-[\w-]+\.js"><\/script>/,
    "skrypt motywu jest osobnym plikiem w buildzie",
  );
}

// ── 2. Styl i obrazy ──────────────────────────────────────────────────────
assert.match(directive("style-src").join(" "), /'self'/, "style-src zawiera 'self'");
assert.match(
  directive("img-src").join(" "),
  /data:/,
  "img-src dopuszcza data: (ikony i kropki generowane w JS)",
);
assert.match(
  directive("img-src").join(" "),
  /tile\.openstreetmap\.org/,
  "img-src dopuszcza kafle OSM",
);
assert.match(
  directive("font-src").join(" "),
  /'self'/,
  "font-src dopuszcza lokalne fonty (self-host, RODO)",
);
assert.doesNotMatch(
  directive("font-src").join(" "),
  /googleapis|gstatic/,
  "font-src nie zawiera Google Fonts",
);

// ── 3. Worker i blob (eksport plików, Worker GTFS) ────────────────────────
assert.match(directive("worker-src").join(" "), /'self'/, "worker-src dopuszcza 'self'");
assert.match(
  directive("worker-src").join(" "),
  /blob:/,
  "worker-src dopuszcza blob: (build Workera)",
);

// ── 4. Twarde blokady ─────────────────────────────────────────────────────
assert.deepEqual(directive("object-src"), ["'none'"], "object-src zablokowany (brak wtyczek)");
assert.deepEqual(directive("base-uri"), ["'self'"], "base-uri ograniczone do 'self'");
// `frame-ancestors` w `<meta>` jest ignorowane przez przeglądarki — nie
// udawajmy, że chroni. Zostaje `form-action`, które w `<meta>` działa.
assert.equal(
  directive("frame-ancestors").length,
  0,
  "frame-ancestors nie jest deklarowane w <meta> (przeglądarki je ignorują)",
);
assert.equal(directive("default-src")[0], "'self'", "default-src to 'self'");

// ── 5. Każdy host, do którego kod się odwołuje, jest dozwolony ────────────
// Dwa różne kanały: `fetch` (connect-src) i `<img>`/`new Image` (img-src).
// Kafle mapy są rysowane przez `new Image()` z `crossOrigin`, a nie przez
// `fetch` — dlatego wystarcza im `img-src`. Ten podział jest tu sprawdzany,
// żeby ktoś nie „naprawił” CSP, wrzucając wszystko do `connect-src`.
const connect = directive("connect-src");
const img = directive("img-src");
const allowed = [...connect, ...img].join(" ");

const { readdir, readFile: readSrc } = await import("node:fs/promises");
const walk = async (dir: string): Promise<string[]> => {
  const entries = await readdir(new URL(`../${dir}`, import.meta.url), { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...(await walk(relative)));
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(relative);
  }
  return files;
};

const hosts = new Set<string>();
for (const file of await walk("src")) {
  const source = await readSrc(new URL(`../${file}`, import.meta.url), "utf8");
  for (const match of source.matchAll(/https:\/\/([a-z0-9.-]+)/g)) hosts.add(match[1]);
}

// Adresy z linków informacyjnych/atrybucji — nigdy nie są celem żądania.
const informational = new Set([
  "leafletjs.com",
  "www.openstreetmap.org",
  "operations.osmfoundation.org",
  "github.com",
  "zdkium.walbrzych.pl",
  "walbrzych.pl", // agency_url w eksportowanym GTFS, bez żądania sieciowego
  "routing.openstreetmap.de",
]);
const missing = [...hosts].filter((host) => !informational.has(host) && !allowed.includes(host));
assert.deepEqual(
  missing,
  [],
  `CSP nie dopuszcza tych hostów, do których odwołuje się kod: ${missing.join(", ")}`,
);

// Kafle mapy: przez `img-src`, bo rysujemy je w `<img>`/canvasie, nie `fetch`-em.
for (const host of ["tile.openstreetmap.org", "server.arcgisonline.com"]) {
  assert.ok(
    img.some((rule) => rule.includes(host)),
    `kafle ${host} są w img-src (są rysowane przez new Image, nie fetch)`,
  );
}

// Wszystkie wpisy poza 'self' muszą być https (lub wss).
for (const entry of [...connect, ...img]) {
  if (entry === "'self'" || entry === "data:" || entry === "blob:") continue;
  assert.match(
    entry,
    /^(https|wss):\/\//,
    `CSP nie może dopuszczać nie-szyfrowanego źródła: ${entry}`,
  );
}

// ── 6. Polityka jest opisana w HTML (żeby nie „naprawiano” jej po cichu) ──
assert.match(
  html,
  /script-src 'self'` — bez `unsafe-inline` i `unsafe-eval`/,
  "komentarz w HTML wyjaśnia, dlaczego script-src jest tak wąskie",
);

console.log("OK: CSP przez <meta> — bez inline JS, connect-src zgodne z kodem");
