/**
 * PWA: manifest, ikony, Service Worker i rejestracja.
 *
 * Test pilnuje rzeczy, które łatwo zepsuć „przy okazji” i których nie widać
 * w codziennym dev-zie (Service Worker działa tylko w buildzie):
 *
 * 1. Manifest ma wszystkie pola wymagane do instalacji (name, short_name,
 *    start_url, display, icons 192 + 512) i jest poprawnym JSON-em.
 * 2. Ikony istnieją **fizycznie** i mają zadeklarowane rozmiary (przeglądarki
 *    odrzucają instalację, gdy rozmiar w manifeście kłamie).
 * 3. `sw.js` w buildzie ma podlewaną wersję (nie `__SW_VERSION__`), jest
 *    w katalogu głównym (kontroluje nawigację na `/`) i nie cache'uje API.
 * 4. Rejestracja jest wyłączona w dev i nie wywala aplikacji przy błędzie.
 * 5. CSP (`script-src 'self'`, `worker-src`) nadal pozwala na SW.
 */
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const exists = (path: string) =>
  stat(new URL(`../${path}`, import.meta.url)).then(
    (info) => info.size > 0,
    () => false,
  );

// ── 1. Manifest ──────────────────────────────────────────────────────────
const manifestRaw = await read("public/manifest.webmanifest");
const manifest = JSON.parse(manifestRaw);

assert.equal(manifest.lang, "pl", "manifest deklaruje język pl");
assert.equal(manifest.display, "standalone", "manifest otwiera się jako aplikacja (standalone)");
assert.ok(manifest.name.length > 0, "manifest ma `name`");
assert.ok(manifest.short_name.length <= 12, "`short_name` mieści się pod ikoną (≤ 12 znaków)");
assert.equal(manifest.start_url, ".", "start_url jest względny (GitHub Pages / prefiks)");
assert.equal(manifest.scope, ".", "scope jest względny");
assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i, "theme_color to kolor HEX");
assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i, "background_color to kolor HEX");

const sizes = new Set(manifest.icons.map((icon: { sizes: string }) => icon.sizes));
assert.ok(sizes.has("192x192"), "ikona 192×192 jest w manifeście");
assert.ok(sizes.has("512x512"), "ikona 512×512 jest w manifeście");
assert.ok(
  manifest.icons.every((icon: { type: string }) => /^image\//.test(icon.type)),
  "każda ikona ma typ MIME",
);

// ── 2. Ikony istnieją i mają właściwe wymiary ────────────────────────────
for (const icon of manifest.icons) {
  assert.ok(await exists(`public/${icon.src}`), `ikona public/${icon.src} istnieje`);
}
for (const [file, expected] of [
  ["icon-192.png", 192],
  ["icon-512.png", 512],
  ["apple-touch-icon.png", 180],
] as const) {
  const buffer = await readFile(new URL(`../public/${file}`, import.meta.url));
  assert.equal(buffer.subarray(1, 4).toString("ascii"), "PNG", `${file} jest PNG`);
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  assert.equal(width, expected, `${file} ma szerokość ${expected}px`);
  assert.equal(height, expected, `${file} ma wysokość ${expected}px`);
}

// ── 3. Service Worker ────────────────────────────────────────────────────
const template = await read("src/app/sw.template.js");
assert.match(template, /__SW_VERSION__/, "szablon SW ma miejsce na wersję cache");
assert.match(template, /network-first|await fetch\(request\)/, "nawigacja idzie najpierw do sieci");
assert.match(
  template,
  /url\.origin !== self\.location\.origin\) return/,
  "SW nie przechwytuje żądań cross-origin (API, kafle)",
);
assert.match(template, /\/assets\//, "SW cache'uje assety z hashem");
assert.match(template, /caches\.delete/, "SW sprząta stare wersje cache przy aktywacji");

const builtSw = await read("dist/sw.js").catch(() => null);
if (builtSw) {
  assert.doesNotMatch(builtSw, /__PRECACHE_ASSETS__/, "precache ma listę rzeczywistych plików");
  assert.doesNotMatch(
    builtSw,
    /__CRITICAL_ASSETS__/,
    "precache fazy 1 ma listę rzeczywistych plików",
  );
  assert.match(
    builtSw,
    /PRECACHE_REST/,
    "SW nasłuchuje wiadomości uruchamiającej drugą fazę precache",
  );
  assert.match(builtSw, /assets\/TripsHistoryPanel-[^"]+\.js/, "precache obejmuje historię");
  assert.match(builtSw, /assets\/AnalyticsPanel-[^"]+\.js/, "precache obejmuje analitykę");
  assert.doesNotMatch(builtSw, /__SW_VERSION__/, "wersja w sw.js jest podlewa (brak placeholdera)");
  assert.match(builtSw, /const VERSION = "[0-9a-f]{12}"/, "wersja SW to skrót 12 znaków");
  assert.match(
    builtSw,
    /SHELL_CACHE = `mapplaner-shell-\$\{VERSION\}`/,
    "nazwy cache zawierają wersję",
  );
}

// ── 4. Rejestracja ───────────────────────────────────────────────────────
const registration = await read("src/app/serviceWorker.ts");
assert.match(registration, /if \(import\.meta\.env\.DEV\) return;/, "brak SW w dev-serwerze");
// Prettier łamie łańcuch na dwie linie, więc dopasowujemy elastycznie.
assert.match(
  registration,
  /navigator\.serviceWorker\s*\n?\s*\.register/,
  "rejestracja używa navigator.serviceWorker.register",
);
assert.match(
  registration,
  /import\.meta\.env\.BASE_URL/,
  "ścieżka SW respektuje BASE_URL (GitHub Pages)",
);
assert.match(registration, /\.catch\(/, "błąd rejestracji nie wywala aplikacji");

const main = await read("src/main.tsx");
assert.match(main, /registerServiceWorker\(\)/, "main.tsx rejestruje Service Worker");

// ── 5. CSP nie blokuje SW ────────────────────────────────────────────────
const html = await read("index.html");
const csp = /http-equiv="Content-Security-Policy"\s*\n?\s*content="([^"]+)"/s.exec(html);
assert.ok(csp, "CSP jest zadeklarowane");
const workerSrc = /worker-src\s+([^;]+)/.exec(csp[1])?.[1] ?? "";
assert.match(workerSrc, /'self'/, "worker-src dopuszcza 'self' (Service Worker)");
const scriptSrc = /script-src\s+([^;]+)/.exec(csp[1])?.[1] ?? "";
assert.equal(
  scriptSrc.trim(),
  "'self'",
  "script-src to 'self' (bez unsafe-inline — SW i motyw są osobnymi plikami)",
);

// ── 6. PWA jest opisana w README (żeby nie zniknęła przy refaktorze) ─────
const readme = await read("README.md");
assert.match(readme, /Service Worker|offline/i, "README opisuje pracę offline");

assert.match(
  html,
  /name="mobile-web-app-capable"[^>]*content="yes"/,
  "meta mobile-web-app-capable (nowoczesna instalowalność)",
);
assert.match(
  html,
  /name="apple-mobile-web-app-capable"[^>]*content="yes"/,
  "meta apple-mobile-web-app-capable (iOS)",
);
const splashRefs = [
  ...html.matchAll(
    /apple-touch-startup-image"[^>]*href="%BASE_URL%(splash\/splash-(\d+)x(\d+)\.png)"/g,
  ),
];
assert.ok(
  splashRefs.length >= 4,
  "ekrany startowe iOS (apple-touch-startup-image) są zadeklarowane",
);
for (const [, ref, width, height] of splashRefs) {
  const buffer = await readFile(new URL(`../public/${ref}`, import.meta.url));
  assert.equal(buffer.subarray(1, 4).toString("ascii"), "PNG", `${ref} jest PNG`);
  assert.equal(buffer.readUInt32BE(16), Number(width), `${ref} ma szerokość ${width}px`);
  assert.equal(buffer.readUInt32BE(20), Number(height), `${ref} ma wysokość ${height}px`);
}

console.log(
  "OK: PWA — manifest, ikony, Service Worker z wersją, zgodność z CSP i instalacja na iPhonie",
);
