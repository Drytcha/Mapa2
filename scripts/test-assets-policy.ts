/**
 * Polityka assetów zewnętrznych.
 *
 * Aplikacja na GitHub Pages nie może wysyłać adresu IP użytkownika do firm
 * trzecich "przy okazji" renderowania (RODO). Fonty i inne zasoby krytyczne
 * muszą być hostowane razem z aplikacją, a nie z CDN.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const indexHtml = await read("index.html");
const globalsCss = await read("src/app/globals.css");
const pkg = JSON.parse(await read("package.json")) as {
  dependencies?: Record<string, string>;
};

// 1. Zero zewnętrznych arkuszy fontów w HTML.
for (const host of ["fonts.googleapis.com", "fonts.gstatic.com"]) {
  assert.ok(
    !indexHtml.includes(host),
    `index.html nie może odwoływać się do ${host} (RODO + blokujący request)`,
  );
}

// 2. Fonty są w paczce, nie z CDN — i tylko podzbiory, których używamy.
assert.match(
  globalsCss,
  /url\("@fontsource-variable\/manrope\/files\/manrope-latin-wght-normal\.woff2"\)/,
  "Manrope (latin) jest wczytywany z paczki @fontsource-variable",
);
assert.match(
  globalsCss,
  /url\("@fontsource-variable\/manrope\/files\/manrope-latin-ext-wght-normal\.woff2"\)/,
  "Manrope (latin-ext, polskie znaki) jest wczytywany z paczki",
);
assert.match(
  globalsCss,
  /url\("@fontsource-variable\/jetbrains-mono\/files\/jetbrains-mono-latin-wght-normal\.woff2"\)/,
  "JetBrains Mono (latin) jest wczytywany z paczki",
);
assert.match(
  globalsCss,
  /url\("@fontsource-variable\/jetbrains-mono\/files\/jetbrains-mono-latin-ext-wght-normal\.woff2"\)/,
  "JetBrains Mono (latin-ext) jest wczytywany z paczki",
);
// Podzbiory cyrylicy/greki/wietnamskiego są zbędne w polskiej aplikacji i
// dodawały ~6 kB gzip samych deklaracji `@font-face` do CSS.
assert.doesNotMatch(
  globalsCss,
  /cyrillic|greek|vietnamese/,
  "arkusz nie deklaruje zbędnych podzbiorów (cyrylica/greka/wietnamski)",
);
// Liczymy realne deklaracje (na początku linii), nie wzmianki w komentarzach.
assert.equal(
  (globalsCss.match(/^@font-face \{/gm) ?? []).length,
  4,
  "są dokładnie 4 deklaracje @font-face (2 rodziny × latin + latin-ext)",
);
assert.ok(
  pkg.dependencies?.["@fontsource-variable/manrope"],
  "Manrope jest zależnością produkcyjną (musi być w buildzie)",
);
assert.ok(
  pkg.dependencies?.["@fontsource-variable/jetbrains-mono"],
  "JetBrains Mono jest zależnością produkcyjną (musi być w buildzie)",
);

// 3. Rodziny w @theme wskazują na warianty zmienne, inaczej CSS nie znajdzie fontu.
assert.match(
  globalsCss,
  /--font-sans: "Manrope Variable"/,
  "Tailwind używa rodziny 'Manrope Variable' zgodnej z @font-face",
);
assert.match(
  globalsCss,
  /--font-mono: "JetBrains Mono Variable"/,
  "Tailwind używa rodziny 'JetBrains Mono Variable' zgodnej z @font-face",
);

// 4. Żaden inny plik źródłowy nie pobiera już fontów z Google.
//    Interesują nas realne odwołania (url/@import/link), nie wzmianki w komentarzach.
const { globSync } = await import("node:fs");
const offenders: string[] = [];
for (const file of globSync("src/**/*.{ts,tsx,css,html}") as string[]) {
  const text = (await read(file)).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  if (
    /url\([^)]*fonts\.(googleapis|gstatic)\.com|@import[^;]*fonts\.|href="[^"]*fonts\.(googleapis|gstatic)\.com/.test(
      text,
    )
  ) {
    offenders.push(file);
  }
}
assert.deepEqual(offenders, [], `te pliki nadal ładują fonty z Google: ${offenders.join(", ")}`);

// 5. `font-display` jest ustawiony (brak = niewidoczny tekst do 3 s).
assert.equal(
  (globalsCss.match(/font-display: swap/g) ?? []).length,
  4,
  "każda deklaracja @font-face ma font-display: swap",
);

console.log("OK: fonty hostowane lokalnie, zero odwołań do Google CDN (RODO)");
