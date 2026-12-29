import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { historyCspPlugin } from "./scripts/vite-plugin-history-csp";
import { jspdfLitePlugin } from "./scripts/vite-plugin-jspdf-lite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LARGE_DATA_FILES = [
  "live-duty-snapshot.json",
  "walbrzych-official-stops.json",
  "walbrzych-signals.json",
  "walbrzych-turnarounds.json",
];

/**
 * `preload` dla łacińskich wariantów fontów.
 *
 * `@font-face` siedzi w CSS, więc przeglądarka odkrywa plik fontu dopiero po
 * sparsowaniu arkusza — czyli po pierwszym renderze. Dla nagłówków i tekstu
 * interfejsu (latin + latin-ext) oznacza to jednoopóźnienie widoczne jako
 * mignięcie zamiennika. `preload` startuje pobieranie równolegle z JS/CSS.
 *
 * Preloadujemy wyłącznie `latin` (bez `-ext`): polskie znaki są w latin-ext,
 * więc oba trafiają do pobrania, ale tylko pierwszy musi być w `<head>`.
 */
/**
 * Emituje skrypt motywu jako osobny plik (nie inline).
 *
 * `index.html` nie może załadować `src/app/themeBoot.ts` przez zwykły
 * `<script src>`: Vite nie bundluje plików bez `type="module"`, a `module`
 * jest odroczony (wykonałby się po pierwszym malowaniu i mignięcie jasnego
 * tła wróciłoby). Dlatego `themeBoot.ts` jest punktem wejścia Rollupa:
 * wychodzi jako `assets/themeBoot-<hash>.js`, a do `<head>` wstawiamy
 * zwykły, synchroniczny `<script src>`.
 *
 * Efekt dla CSP: brak skryptów inline w HTML, więc `script-src 'self'`
 * wystarcza (hashe/nonce nie są potrzebne).
 */
function themeBootPlugin(): Plugin {
  const ENTRY = "src/app/themeBoot.ts";
  let emittedFile: string | null = null;
  return {
    name: "theme-boot",
    apply: "build",
    buildStart() {
      emittedFile = null;
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk" || !file.isEntry) continue;
        if (!file.facadeModuleId?.endsWith(ENTRY)) continue;
        emittedFile = file.fileName;
        break;
      }
    },
    transformIndexHtml: {
      order: "post",
      handler(html) {
        if (!emittedFile) return html;
        return html.replace(
          "</head>",
          `    <script src="${basePath}${emittedFile}"></script>\n  </head>`,
        );
      },
    },
  };
}

/**
 * Emituje `sw.js` z szablonu `src/app/sw.template.js`.
 *
 * Wersja cache'u jest skrótem **nazw plików z tego builda** (`assets/*-<hash>`),
 * a nie ręcznym numerem: każde wdrożenie automatycznie unieważnia stare
 * cache, więc nikt nie zapomni podbić `VERSION`. Service Worker trafia do
 * katalogu głównego (nie `assets/`), bo musi kontrolować nawigację na `/`.
 *
 * W buildzie jednoplikowym (`SINGLE_FILE=1`) nie ma assetów do cache'owania,
 * więc SW i tak nie jest rejestrowany — wtedy pomijamy emisję.
 */
function serviceWorkerPlugin(): Plugin {
  return {
    name: "service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const hashes = Object.keys(bundle)
        .filter((file) => file.startsWith("assets/"))
        .sort()
        .map((file) => file.replace(/^assets\//, ""))
        .join(",");
      const version = createHash("sha256").update(hashes).digest("hex").slice(0, 12);
      const allAssets = Object.keys(bundle)
        .filter((file) => file.startsWith("assets/") && /\.(?:js|css)$/.test(file))
        .sort();

      // Faza 1 precache (instalacja SW): wyłącznie graf wejścia — entry
      // (index + themeBoot), jego importy statyczne i CSS. Reszta (~3 MB
      // leniwych chunków: vendor-pdf, route-overrides, panele…) pobierana jest
      // dopiero po wiadomości `PRECACHE_REST` (patrz `serviceWorker.ts`),
      // żeby nie konkurować z pierwszym rysowaniem strony o pasmo.
      const critical = new Set<string>();
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk" || !file.isEntry) continue;
        critical.add(file.fileName);
        for (const imported of file.imports) critical.add(imported);
        for (const css of file.viteMetadata?.importedCss ?? []) critical.add(css);
      }
      const criticalAssets = allAssets.filter((file) => critical.has(file));

      const template = fs.readFileSync(path.resolve(__dirname, "src/app/sw.template.js"), "utf8");
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        // Podmieniamy wszystkie wystąpienia: słowo jest też w komentarzu szablonu.
        source: template
          .split("__SW_VERSION__")
          .join(version)
          .split("__CRITICAL_ASSETS__")
          .join(JSON.stringify(criticalAssets))
          .replace("__PRECACHE_ASSETS__", JSON.stringify(allAssets)),
      });
    },
  };
}

function fontPreloadPlugin(): Plugin {
  return {
    name: "font-preload",
    apply: "build",
    transformIndexHtml(html, ctx) {
      const seen = new Set<string>();
      const tags: string[] = [];
      for (const file of Object.keys(ctx.bundle ?? {})) {
        const match = /^assets\/(manrope|jetbrains-mono)-latin-wght-normal-[\w-]+\.woff2$/.exec(
          file,
        );
        if (!match) continue;
        if (seen.has(match[1])) continue;
        seen.add(match[1]);
        tags.push(
          `<link rel="preload" href="${basePath}${file}" as="font" type="font/woff2" crossorigin>`,
        );
      }
      if (!tags.length) return html;
      return html.replace("</head>", `${tags.join("\n    ")}\n  </head>`);
    },
  };
}

const OVERRIDES_FILE = path.resolve(__dirname, "src/data/line-route-overrides.json");

/**
 * Worker nie potrzebuje kopii pliku z korektami tras (219 kB JSON-a).
 *
 * Wątek główny wysyła gotowy, scalony widok w `overridesOverlay.base`
 * (patrz `exportOverridesOverlay`), więc import w Workerze nigdy się nie
 * wykonuje — ale Rollup i tak emitowałby drugą, 219-kilobajtową kopię chunku
 * w passie produkującym `gtfsWorker.js`. Podmieniamy sam import na pusty
 * moduł, żeby ten plik nie trafił do `dist`. Ścieżka awaryjna (brak
 * `overlay.base`) kończy się wtedy pustym zestawem korekt — tak samo, jak
 * przy uszkodzonym pliku.
 */
function workerOverridesStub(): Plugin {
  const STUB_ID = "\0worker-line-route-overrides-stub";
  return {
    name: "worker-line-route-overrides-stub",
    enforce: "pre",
    resolveId(source) {
      if (source.includes("line-route-overrides.json")) return STUB_ID;
      if (source === STUB_ID) return STUB_ID;
      return undefined;
    },
    load(id) {
      if (id !== STUB_ID) return undefined;
      return "export default { version: 1, updatedAt: 0, overrides: {} };\n";
    },
  };
}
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
    fontPreloadPlugin(),
    themeBootPlugin(),
    serviceWorkerPlugin(),
    historyCspPlugin(),
    jspdfLitePlugin(),
    react(),
    tailwindcss(),
    ...(useSingleFile ? [viteSingleFile()] : []),
  ],
  worker: {
    format: "es",
    plugins: () => [workerOverridesStub()],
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
    include: ["jspdf", "leaflet", "fflate"],
  },
  build: useSingleFile
    ? undefined
    : {
        target: "es2022",
        cssCodeSplit: true,
        rollupOptions: {
          // Dwa wejścia: aplikacja i skrypt motywu (patrz `themeBootPlugin`).
          // Skrypt motywu musi być osobnym, małym plikiem ładowanym synchronicznie
          // w `<head>` — bez tego CSP wymagałoby `unsafe-inline` lub hasha.
          input: {
            index: path.resolve(__dirname, "index.html"),
            themeBoot: path.resolve(__dirname, "src/app/themeBoot.ts"),
          },
          output: {
            // `themeBoot` trafia do assets bez prefiksu chunków aplikacji.
            entryFileNames: (chunk) =>
              chunk.name === "themeBoot" ? "assets/themeBoot-[hash].js" : "assets/[name]-[hash].js",
            manualChunks(id) {
              // The Vite preload helper is shared by the entry and every lazy
              // chunk. Rollup parks it inside the first chunk that imports it
              // (`vendor-pdf`), which made the entry pull 384 kB of jsPDF on
              // load. Pin it to its own 1 kB chunk instead.
              if (id.includes("preload-helper")) {
                return "vite-helpers";
              }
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
              // Dawniej istniał tu chunk `cards-support` grupujący moduły
              // „tylko dla kart nad mapą” (delay, lineLegend, routeProgress…).
              // Fałszywe dziś: `gtfsStore`, `transit`, `liveBusProgress`,
              // `courseRoute` i `stopBoard` importują je statycznie z entry,
              // więc wymuszona grupa preloadowała na starcie cały chunk
              // (44 kB raw / 16 kB gzip), także moduły czysto leniwe
              // (`dutyWindowMileage`, `lotsForecast`, `dutyPdfDays`).
              // Bez reguły Rollup sam odkłada moduły używane wyłącznie przez
              // leniwe panele do ich chunków, a współdzielone — do chunków
              // ładowanych dopiero z potrzebą.
              //
              // Świadomie **nie** ruszamy `gtfsStore` ani `brigadeVerification`:
              // `MapPlanerApp` importuje je statycznie, więc wydzielenie ich
              // dałoby cykliczne chunki („Circular chunk”), a nie mniejszy start.
              // `schedule.ts` jest importowany **statycznie** przez
              // `usePlannerRouting` (entry), a także przez leniwe panele.
              // Osobny chunk trzyma w entry tylko logikę planera (3,7 kB gzip)
              // zamiast całej dawnej grupy `cards-support`.
              if (/\/src\/lib\/schedule\.ts$/.test(id)) {
                return "schedule-core";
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
              // fflate współdzielą parsowanie GTFS (wątek główny + Worker)
              // i leniwe moduły archiwum; bez osobnego chunku Rollup trzymał
              // jego kopie w kilku chunkach naraz.
              if (id.includes("/fflate/")) {
                return "vendor-zip";
              }
              if (id.includes("/jspdf/")) {
                return "vendor-pdf";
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
