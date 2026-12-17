import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { SIDEBAR_PATHS } from "../src/lib/sidebarRoutes";

const output = process.argv[2];
if (!output) throw new Error("Brak katalogu wynikowego GitHub Pages");
for (const slug of Object.values(SIDEBAR_PATHS)) {
  const directory = join(output, slug);
  mkdirSync(directory, { recursive: true });
  copyFileSync(join(output, "index.html"), join(directory, "index.html"));
}
