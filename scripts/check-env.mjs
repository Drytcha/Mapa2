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
  if (text.includes("livetransport")) {
    console.error(`livetransport w ${file} — zakazane (własny roster)`);
    errors++;
  }
}
if (errors) process.exit(1);
console.log("check:env OK");
