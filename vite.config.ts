import { defineConfig, loadEnv, type Plugin } from "vite";
import { createReadStream, existsSync, statSync } from "node:fs";
import { join, normalize } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { jspdfLitePlugin } from "./scripts/vite-plugin-jspdf-lite";

/** Dopisuje host historii (VITE_HISTORY_API_URL, tylko https) do connect-src w CSP. */
function historyCspPlugin(historyApiUrl: string): Plugin {
  let host = "";
  if (/^https:\/\//.test(historyApiUrl)) {
    try {
      host = new URL(historyApiUrl).origin;
    } catch {
      host = "";
    }
  }
  return {
    name: "history-csp",
    transformIndexHtml(html) {
      if (!host || html.includes(host)) return html;
      return html.replace("connect-src 'self'", `connect-src 'self' ${host}`);
    },
  };
}

/**
 * Dev: /gtfs-updates/* prosto z dysku repo — historia wersji GTFS dostępna
 * lokalnie bez pusha do main (prod: Worker /api/gtfs-history → raw.githubusercontent).
 */
function gtfsHistoryPlugin(rootDir: string): Plugin {
  return {
    name: "gtfs-history-dev",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url || "";
        if (!url.startsWith("/gtfs-updates/")) return next();
        const rel = normalize(decodeURIComponent(url.slice("/gtfs-updates/".length)));
        if (rel.startsWith("..") || rel.includes("\0")) {
          res.statusCode = 403;
          res.end();
          return;
        }
        const file = join(rootDir, "gtfs-updates", rel);
        if (!existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
        res.setHeader(
          "Content-Type",
          file.endsWith(".zip") ? "application/zip" : "application/json; charset=utf-8",
        );
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const historyUrl = env.VITE_HISTORY_API_URL || process.env.VITE_HISTORY_API_URL || "";
  return {
    plugins: [
      historyCspPlugin(historyUrl),
      gtfsHistoryPlugin(fileURLToPath(new URL(".", import.meta.url))),
      jspdfLitePlugin(),
      react(),
      tailwindcss(),
    ],
    base: process.env.BASE_PATH || "/",
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    define: {
      __APP_STATIC_PAGES__: JSON.stringify(true),
    },
    server: {
      host: "0.0.0.0",
      port: 5173,
      allowedHosts: [".e2b.app", "localhost"],
      proxy: {
        // mybus: /api/* z dev serwera trafia do naszego Workera (Worker API).
        "/api": { target: "https://mapa2.xdrytcha.workers.dev", changeOrigin: true },
      },
    },
    preview: {
      host: "0.0.0.0",
      port: 5173,
      allowedHosts: [".e2b.app", "localhost"],
    },
    build: {
      // Bez linków modulepreload: helper dynamicznych importów trafia do chunku
      // vendor-pdf i wymusiłby wsteczne wstadowanie go na starcie (380 kB).
      modulePreload: false,
      rollupOptions: {
        output: {
          manualChunks: {
            "vendor-react": ["react", "react-dom"],
            "vendor-leaflet": ["leaflet"],
            // fflate wspólne dla startu (GTFS) i jspdf — osobny chunk, żeby
            // vendor-pdf był ładowany wyłącznie przy eksporcie PDF.
            "vendor-fflate": ["fflate"],
            "vendor-pdf": ["jspdf"],
          },
        },
      },
    },
    worker: {
      format: "es",
    },
  };
});
