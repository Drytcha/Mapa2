/* Lato Regular, SIL Open Font License 1.1 (see src/assets/fonts/LATO-OFL.txt).
 *
 * jsPDF accepts only a TTF byte string (`addFileToVFS`). The font used to sit
 * inlined in this module as 875 kB of base64 inside the JS bundle, so every
 * visitor downloaded it even when they never exported a PDF.
 *
 * Now:
 *  - Vite emits the subset as a hashed asset (`new URL(..., import.meta.url)`)
 *    and the JS only carries its URL,
 *  - the first PDF export fetches it once (`cache: "force-cache"`) and reuses
 *    the base64 for the rest of the session,
 *  - in Node (tests, scripts) the file is read from disk, so PDF tests keep
 *    working without a browser,
 *  - `SINGLE_FILE=1` still inlines it, because that plugin rewrites asset URLs.
 *
 * The subset contains 172 characters (ASCII, Polish diacritics, PDF
 * typography). `sanitizeLatoText` replaces anything outside it with `?`
 * instead of drawing empty glyph boxes.
 */
/** Resolved by Vite to `/assets/lato-*.ttf`; in Node it stays a `file://` URL. */
export const LATO_FONT_URL = new URL("../assets/fonts/lato-pl-subset.ttf", import.meta.url).href;

/** Characters present in the bundled subset (kept in sync with the font file). */
const SUBSET_RANGES: Array<[number, number]> = [
  [0x20, 0x7e], // printable ASCII
  [0x00a0, 0x017f], // Latin-1 supplement + Latin Extended-A (Polish diacritics)
  [0x2013, 0x2014], // en dash, em dash
  [0x2018, 0x201a], // single quotes
  [0x201c, 0x201e], // double quotes
  [0x2022, 0x2022], // bullet
  [0x2026, 0x2026], // ellipsis
  [0x20ac, 0x20ac], // euro
  [0x2192, 0x2192], // right arrow
];

function isInSubset(code: number): boolean {
  for (const [start, end] of SUBSET_RANGES) {
    if (code >= start && code <= end) return true;
  }
  return false;
}

/** Replaces glyphs missing from the subset so PDFs never show empty boxes. */
export function sanitizeLatoText(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x0a || code === 0x0d || code === 0x09) {
      out += char;
    } else if (code < 0x20 || code === 0x7f) {
      out += " ";
    } else if (isInSubset(code)) {
      out += char;
    } else {
      out += "?";
    }
  }
  return out;
}

let fontBase64Promise: Promise<string> | null = null;

function bytesToBase64(bytes: Uint8Array): string {
  // Large buffers are converted in slices: `String.fromCharCode(...bytes)` on
  // the whole file can overflow the argument stack in Safari.
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(binary);
}

function isNodeRuntime(): boolean {
  return (
    typeof window === "undefined" &&
    typeof process !== "undefined" &&
    Boolean(process.versions?.node)
  );
}

async function readFontBase64(): Promise<string> {
  if (isNodeRuntime()) {
    // Testy i skrypty uruchamiają te same moduły; czytamy TTF prosto z repo.
    //
    // `new Function("return import(...)")` było obejściem, żeby Rollup nie
    // próbował rozwiązać `node:fs` w buildzie przeglądarki. Ma dwie wady:
    // jest blokowane przez CSP (a tę właśnie włączyliśmy) i nie działa
    // w runnerach modułów (Vitest zgłasza „A dynamic import callback was not
    // specified”). Zamiast tego ścieżka jest w zmiennej, więc bundler nie
    // potrafi jej statycznie rozwiązać, a `import()` zostaje dynamiczny.
    const specifier = "node:fs/promises";
    const urlSpecifier = "node:url";
    const fs = (await import(/* @vite-ignore */ specifier)) as typeof import("node:fs/promises");
    const url = (await import(/* @vite-ignore */ urlSpecifier)) as typeof import("node:url");
    const filePath = url.fileURLToPath(LATO_FONT_URL);
    const bytes = await fs.readFile(filePath);
    return bytesToBase64(new Uint8Array(bytes));
  }
  const response = await fetch(LATO_FONT_URL, { cache: "force-cache" });
  if (!response.ok) {
    throw new Error("Nie udało się wczytać fontu do eksportu PDF.");
  }
  return bytesToBase64(new Uint8Array(await response.arrayBuffer()));
}

/** Loads the subset once per session and returns it as base64 for jsPDF. */
export function loadLatoFontBase64(): Promise<string> {
  if (!fontBase64Promise) {
    fontBase64Promise = readFontBase64().catch((error) => {
      fontBase64Promise = null;
      throw error;
    });
  }
  return fontBase64Promise;
}
