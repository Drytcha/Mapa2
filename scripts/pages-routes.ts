import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { SIDEBAR_PATHS } from "../src/lib/sidebarRoutes";

/** Generate the static routes that GitHub Pages can serve directly. */
export function generatePagesRoutes(output: string): void {
  if (!output) throw new Error("Brak katalogu wynikowego GitHub Pages");

  const index = join(output, "index.html");
  for (const slug of Object.values(SIDEBAR_PATHS)) {
    const directory = join(output, slug);
    mkdirSync(directory, { recursive: true });
    copyFileSync(index, join(directory, "index.html"));
  }

  // GitHub Pages returns this file for arbitrary deep links such as older
  // `/nowe-trasy/<slug>` URLs. The SPA reads the original browser URL and
  // opens the requested route; new links use the static `/nowe-trasy/?slug=` URL.
  copyFileSync(index, join(output, "404.html"));
}

const output = process.argv[2];
if (output) generatePagesRoutes(output);
