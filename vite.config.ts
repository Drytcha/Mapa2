import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { jspdfLitePlugin } from "./scripts/vite-plugin-jspdf-lite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LARGE_DATA_FILES = [
  "live-duty-snapshot.json",
  "walbrzych-official-stops.json",
  "walbrzych-signals.json",
  "walbrzych-turnarounds.json",
];

const OVERRIDES_FILE = path.resolve(__dirname, "src/data/line-route-overrides.json");
const MAX_OVERRIDES_BODY_BYTES = 12 * 1024 * 1024;

function lineRouteOverridesDevApi(): Plugin {
  return {
    name: "line-route-overrides-dev-api",
    configureServer(server) {
      server.middlewares.use("/api/line-route-overrides", (req, res, next) => {
        if (req.method === "GET") {
          try {
            const raw = fs.existsSync(OVERRIDES_FILE)
              ? fs.readFileSync(OVERRIDES_FILE, "utf8")
              : JSON.stringify({ version: 1, updatedAt: new Date(0).toISOString(), overrides: {} });
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.setHeader("Cache-Control", "no-store");
            res.end(raw);
          } catch (error) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ error: String(error) }));
          }
          return;
        }

        if (req.method === "PUT") {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          req.on("data", (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes <= MAX_OVERRIDES_BODY_BYTES) {
              chunks.push(chunk);
            }
          });
          req.on("end", () => {
            if (totalBytes > MAX_OVERRIDES_BODY_BYTES) {
              res.statusCode = 413;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ error: "Payload too large" }));
              return;
            }
            try {
              const rawText = Buffer.concat(chunks).toString("utf8");
              const parsed = JSON.parse(rawText) as {
                version?: unknown;
                updatedAt?: unknown;
                overrides?: unknown;
              };
              if (
                !parsed ||
                typeof parsed !== "object" ||
                !parsed.overrides ||
                typeof parsed.overrides !== "object" ||
                Array.isArray(parsed.overrides)
              ) {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json; charset=utf-8");
                res.end(JSON.stringify({ error: "Invalid overrides payload" }));
                return;
              }
              const formatted = `${JSON.stringify(
                {
                  version: 1,
                  updatedAt:
                    typeof parsed.updatedAt === "string"
                      ? parsed.updatedAt
                      : new Date().toISOString(),
                  overrides: parsed.overrides,
                },
                null,
                2,
              )}\n`;
              fs.mkdirSync(path.dirname(OVERRIDES_FILE), { recursive: true });
              const tmpFile = `${OVERRIDES_FILE}.tmp`;
              fs.writeFileSync(tmpFile, formatted, "utf8");
              fs.renameSync(tmpFile, OVERRIDES_FILE);
              res.statusCode = 200;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ ok: true }));
            } catch (error) {
              res.statusCode = 400;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ error: String(error) }));
            }
          });
          return;
        }

        next();
      });
    },
  };
}

// GitHub Pages serwuje repo pod /Mapa2/, więc assets muszą mieć ten prefiks.
// Kolejność: NEXT_PUBLIC_BASE_PATH (starsze pipeline'y) -> BASE_PATH -> "/".
// Lokalnie (bez env) używamy "/", żeby `npm run dev` działał pod localhost:5173/.
const rawBasePath = process.env.NEXT_PUBLIC_BASE_PATH || process.env.BASE_PATH;
const basePath = rawBasePath ? `${rawBasePath.replace(/\/+$/, "")}/` : "/";
const isStaticBuild =
  process.env.VITE_STATIC_PAGES === "1" || process.env.NEXT_PUBLIC_STATIC_EXPORT === "1";

// Domyślnie budujemy rozbite, cache'owalne paczki JS/CSS + leniwe chunki Planisty.
// Pojedynczy plik HTML można nadal wymusić przez SINGLE_FILE=1.
const useSingleFile = process.env.SINGLE_FILE === "1";

// https://vite.dev/config/
export default defineConfig({
  base: basePath,
  server: {
    host: "0.0.0.0",
    allowedHosts: [".e2b.app"],
  },
  // `?url` na archiwum GTFS/PDF-owym foncie nie może zamienić się w data-URL:
  // pliki muszą wylądować w `dist/assets` (albo zostać wbudowane dopiero przez
  // wtyczkę single-file, która sama podejmuje decyzję).
  assetsInclude: ["**/*.woff2"],
  plugins: [
    lineRouteOverridesDevApi(),
    jspdfLitePlugin(),
    react(),
    tailwindcss(),
    ...(useSingleFile ? [viteSingleFile()] : []),
  ],
  worker: {
    format: "es",
  },
  // Eksponujemy konfigurację jako `import.meta.env` (patrz `src/config/env.ts`).
  // `define` jest tu tylko dla starszych ścieżek czytających `process.env`
  // w kodzie zależności — aplikacja sama nie czyta już `process`.
  define: {
    __APP_STATIC_PAGES__: JSON.stringify(isStaticBuild),
  },
  optimizeDeps: {
    // jsPDF jest ładowany dopiero przy eksporcie PDF; niech esbuild przygotuje
    // go z wyprzedzeniem, żeby pierwszy eksport nie czekał na analizę paczki.
    include: ["jspdf", "leaflet", "luxon", "fflate"],
  },
  build: useSingleFile
    ? undefined
    : {
        target: "es2022",
        cssCodeSplit: true,
        rollupOptions: {
          output: {
            manualChunks(id) {
              // Tylko duże migawki trafiają do osobnego, leniwego chunku.
              // Małe pliki (`live-duty-lines.json` ~110 B, `live-duty-operators.json`
              // ~7 kB) muszą zostać w chunku głównym — wspólny `transit-data`
              // powodował, że przeglądarka preloadowała razem z nimi ~170 kB migawek.
              if (
                id.includes("/src/data/") &&
                LARGE_DATA_FILES.some((file) => id.endsWith(`/${file}`))
              ) {
                return "transit-data";
              }
              // The Worker imports the same override module as the main thread.
              // Without a shared chunk Rollup emitted the 219 kB JSON twice.
              if (id.includes("line-route-overrides.json")) {
                return "route-overrides";
              }
              if (id.includes("/node_modules/lucide-react/")) {
                return "vendor-icons";
              }
              if (!id.includes("node_modules")) return undefined;
              if (
                id.includes("/react/") ||
                id.includes("/react-dom/") ||
                id.includes("/scheduler/")
              ) {
                return "vendor-react";
              }
              if (id.includes("/leaflet/")) {
                return "vendor-leaflet";
              }
              if (id.includes("/jspdf/")) {
                return "vendor-pdf";
              }
              // `@babel/runtime` helpers used by jsPDF belong with it; on their
              // own they would form a tiny chunk that the entry preloads eagerly.
              if (id.includes("/@babel/runtime/")) {
                return "vendor-pdf";
              }
              // Core-js is imported by `canvg`, which we stub out (see
              // scripts/vite-plugin-jspdf-lite.ts). Keep it off the entry chunk.
              if (id.includes("/core-js/")) {
                return "vendor-polyfills";
              }
              if (id.includes("/luxon/")) {
                return "vendor-luxon";
              }
              return undefined;
            },
          },
        },
      },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
