/**
 * jsPDF 4.x opcjonalnie wspiera `doc.html()` i `doc.svg()`.
 *
 * Te funkcje istnieją tylko w pełnej paczce: `doc.html` ciągnie `html2canvas`,
 * a `addSvgAsImage` — `canvg` z `core-js`. Aplikacja nie używa żadnej z nich
 * (mapa do PDF rysowana jest na `<canvas>`, SVG nie jest eksportowane), a mimo
 * to Rollup emitował ~430 kB (html2canvas 201 kB, purify 30 kB, canvg/core-js
 * 159 kB, razem ~120 kB po gzipie), które nigdy się nie wykonywały.
 *
 * Wtyczka wskazuje te opcjonalne importy na małe atrapy, które rzucają
 * czytelny błąd tylko wtedy, gdy ktoś naprawdę wywoła nieobsługiwaną metodę.
 * Dzięki temu eksport tras i kursówek działa bez zmian i bez tego balastu.
 */
import type { Plugin } from "vite";

const STUB_ID = "\0jspdf-optional-stub";

const CANVG_STUB_SOURCE = `
const canvg = () =>
  Promise.reject(new Error("jsPDF: canvg nie jest dostępny w tym buildzie (doc.svg nieużywane w aplikacji)."));
export default canvg;
export { canvg };
`;

const STUB_SOURCE = `
const fail = (name) => () =>
  Promise.reject(new Error(\`jsPDF: \${name} nie jest dostępny w tym buildzie (funkcja nieużywana w aplikacji).\`));
const html2canvas = fail("html2canvas (doc.html)");
export default html2canvas;
`;

const PURIFY_STUB_SOURCE = `
const DOMPurify = {
  sanitize: (value) => value,
  addHook: () => undefined,
  removeHook: () => undefined,
  removeHooks: () => undefined,
  setConfig: () => undefined,
  clearConfig: () => undefined,
  isSupported: false,
};
export default DOMPurify;
export { DOMPurify };
`;

export function jspdfLitePlugin(): Plugin {
  return {
    name: "jspdf-optional-stubs",
    enforce: "pre",
    resolveId(source) {
      if (source === "html2canvas" || source === "dompurify" || source === "canvg") {
        return `${STUB_ID}:${source}`;
      }
      return null;
    },
    load(id) {
      if (id === `${STUB_ID}:html2canvas`) return STUB_SOURCE;
      if (id === `${STUB_ID}:dompurify`) return PURIFY_STUB_SOURCE;
      if (id === `${STUB_ID}:canvg`) return CANVG_STUB_SOURCE;
      return null;
    },
  };
}
