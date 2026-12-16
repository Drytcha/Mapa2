import { readFileSync } from "node:fs";
import path from "node:path";

const html = readFileSync("dist/index.html", "utf8");
const script = html.match(/<script\b[^>]*\bsrc="(\/assets\/index-[^"]+\.js)"/);
if (!script) throw new Error("Brak głównego modułu JS we wdrożeniu Workera");
const source = readFileSync(path.join("dist", script[1].slice(1)), "utf8");
if (!/\bVITE_HISTORY_API_URL\s*:\s*["']self["']/.test(source)) {
  throw new Error(
    "Build Workera nie zawiera VITE_HISTORY_API_URL=self; wspólna historia byłaby niedostępna",
  );
}
console.log("OK: build Workera korzysta z API historii na własnym originie");
