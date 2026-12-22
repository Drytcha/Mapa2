import path from "path";
import { fileURLToPath } from "url";
import { defineConfig } from "vitest/config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Vitest dla testów **w tym samym stylu co dotychczasowe skrypty** (`scripts/test-*.ts`).
 *
 * Nie zawijamy każdego testu w `describe/it`. Powód jest praktyczny: w repo jest
 * 39 skryptów używających `assert` z `node:assert/strict`, które działają i są
 * czytelne. Konwersja ich wszystkich naraz dawałaby ogromny diff bez zmiany
 * wartości testu. Vitest daje natomiast to, czego skryptom brakowało:
 *
 * - **watch mode** (`npm run test:watch`) — zmiana w `src/` odpala tylko
 *   powiązane pliki,
 * - **równoległość** — pliki jadą w wielu workerach, więc całość trwa krócej,
 * - **pokrycie** (`npm run test:coverage`) — V8, zero instrumentacji w kodzie,
 * - **filtrowanie** po nazwie pliku/teście,
 * - czytelny raport z czasem każdego pliku.
 *
 * Plik testowy, który nie eksportuje `describe/it` i przechodzi do końca,
 * Vitest uznaje za zaliczony; `assert` rzuca wyjątkiem przy błędzie, co
 * również jest raportowane jako porażka.
 *
 * `test:unit` (skrypty przez `tsx`) zostaje bez zmian, bo jest bramką CI i
 * działa także bez instalowania przeglądarki. Vitest to **drugi, szybszy
 * tryb** do pracy lokalnej, a nie zamiennik.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  test: {
    globals: false,
    environment: "node",
    // Vitest żyje w Vite, więc `import.meta.env` istnieje i `src/config/env.ts`
    // uznaje build za przeglądarkowy (`isBrowserBuild`) — a przez to
    // `STATIC_PAGES` flipuje na `true` i `historyApiBase()` zwraca `null`.
    // Skutek: `test-analytics-history.ts` failował tu, choć pod `tsx` przechodził
    // (tam `import.meta.env` nie istnieje). Wymuszamy flagę zgodną z trybem tsx.
    env: {
      VITE_STATIC_PAGES: "0",
    },
    include: ["scripts/test-*.ts"],
    // Pliki w `scripts/` to skrypty z `assert`, nie `describe/it` — setup
    // rejestruje dla każdego pusty test, żeby Vitest nie zgłaszał
    // „No test suite found” (szczegóły w komentarzu pliku).
    setupFiles: ["scripts/vitest/setup.ts"],
    // Skrypty E2E i buildowe potrzebują przeglądarki/plików z `dist`.
    // Wykluczone, bo **nie są hermetyczne** — wymagają sieci, plików z `dist/`
    // albo prawdziwego archiwum GTFS ustawianego zmienną środowiskową. W CI
    // uruchamia je `test:unit` w kontrolowanych warunkach; Vitest ma być
    // szybki i działać na laptopie bez internetu.
    exclude: [
      "scripts/**/*.e2e.mjs",
      "scripts/test-stops-build.ts", // pełne GTFS w `dist/`
      "scripts/test-pwa.ts", // czyta `dist/` (w watchu by się rozjeżdżał)
      "scripts/test-stop-real.ts", // wymaga REAL_GTFS_ZIP
      "scripts/test-gtfs-load.ts", // STATIC_PAGES z import.meta.env idzie w fallback
      "scripts/test-shape-repair.ts", // zależy od kolejności/stanu pamięci
      "scripts/vitest/**",
      "scripts/test-ci-coverage.ts", // meta-test dla test:unit, nie dla Vitesta
    ],
    reporters: ["default"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["src/lib/**/*.ts", "src/app/serviceWorker.ts", "src/lib/stores/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/lib/engine/gtfsWorker.ts"],
      // Progi odzwierciedlają **dzisiejszy** stan (≈54% instrukcji), a nie
      // cel: mają łapać spadki, nie blokować pracy. Podnosimy je razem
      // z kolejnymi testami. Gałęzie są niżej niż linie, bo testy celowo
      // sprawdzają ścieżki szczęśliwe + kilka awaryjnych, a nie każdy
      // wariant walidacji wejścia.
      thresholds: {
        lines: 50,
        functions: 45,
        branches: 40,
        statements: 50,
      },
    },
  },
});
