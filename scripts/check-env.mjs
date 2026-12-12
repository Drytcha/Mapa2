// check:env — brak process.env w src/ poza env.ts, dosłowne import.meta.env.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

let errors = 0;
for (const file of walk("src")) {
  const text = readFileSync(file, "utf-8");
  if (file.endsWith("config/env.ts")) continue;
  if (text.includes("process.env")) {
    console.error(`process.env w ${file} — dozwolony tylko w src/config/env.ts`);
    errors++;
  }
  // Livetransport: własny roster obowiązuje (zakazane w rosterze/brygadach),
  // ale pozycje GPS na żywo z tego źródła (WebSocket) są dozwolone —
  // to jedyne żywe źródło lokalizacji i prędkości autobusów.
  if (text.includes("livetransport") && !file.endsWith("engine/liveTransport.ts")) {
    console.error(`livetransport w ${file} — zakazane (własny roster; wyjątek: GPS na żywo)`);
    errors++;
  }
}
if (errors) process.exit(1);
console.log("check:env OK");
