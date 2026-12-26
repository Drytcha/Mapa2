import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

/**
 * ESLint dla aplikacji i testów.
 *
 * Cel pierwszej konfiguracji to wyłapywanie realnych błędów (nieużywane
 * zmienne, brakujące `await`, hooki Reacta w złej kolejności, `any` w API
 * publicznym), a nie formatowanie — od tego jest Prettier. Reguły typowane
 * (`recommendedTypeChecked`) są świadomie pominięte: na 63 k linii dałyby
 * tysiące zgłoszeń, które zagłuszyłyby te naprawdę groźne.
 */
export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "build/**",
      "node_modules/**",
      "coverage/**",
      "public/**",
      "*.min.js",
      "scripts/fixtures/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2023,
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Hooki muszą być wołane w tej samej kolejności w każdym renderze —
      // to najczęstsza klasa błędów Reacta, której TypeScript nie widzi.
      // `exhaustive-deps` zostaje ostrzeżeniem, a nie błędem: celowe
      // pominięcia (efekty Leafleta, depy na polach obiektów z odświeżania
      // floty) mają lokalne `eslint-disable` z uzasadnieniem przy regule.
      // Budżet to `--max-warnings 0` — każde nowe ostrzeżenie jest błędem CI.
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      // `any` jest legalne, ale musi być widoczne w review jako świadoma decyzja.
      "@typescript-eslint/no-explicit-any": "warn",
      // Puste bloki `catch {}` są w tym projekcie celowe (offline, prywatny tryb).
      "no-empty": ["error", { allowEmptyCatch: true }],
      eqeqeq: ["error", "smart"],
      "no-var": "error",
      "prefer-const": ["error", { destructuring: "all" }],
      "no-throw-literal": "error",
      "no-unmodified-loop-condition": "error",
      "no-self-compare": "error",
      "no-unreachable-loop": "error",
      "require-atomic-updates": "off",
    },
  },
  {
    // Komponenty w `src/components` mogą eksportować tylko komponenty —
    // inaczej HMR przeładowuje całe moduły zamiast jednego ekranu.
    files: ["src/**/*.tsx"],
    rules: {
      "react-refresh/only-export-components": [
        "warn",
        {
          allowConstantExport: true,
          // Czyste funkcje/logika eksportowane z plików komponentów, z których
          // korzystają testy (`scripts/test-*`) lub inne moduły. Przeniesienie
          // ich do osobnych plików zmieniłoby ścieżki importów w testach
          // bez wartości dla HMR — dlatego są to jawnie dozwolone nazwy.
          allowExportNames: [
            "authenticateStaffCredentials",
            "printComparison",
            "pairTripVisits",
            "visitDelayMinutes",
            "pairTripStops",
            "roundedGpsMinutes",
            "STEP_GLYPHS",
            "textSizeStepLabel",
            "placeStop",
            "useRoadEditor",
          ],
        },
      ],
    },
  },
  {
    files: ["scripts/**/*.{ts,tsx,mjs}", "*.config.{ts,js}", "vite.config.ts"],
    // Skrypty E2E (`*.e2e.mjs`) przekazują kod do `page.evaluate()` — ten kod
    // wykonuje się w przeglądarce, więc `window`/`document`/`localStorage` są
    // tu legalne. Bez tej deklaracji ESLint zgłasza 121 fałszywych błędów.
    languageOptions: { globals: { ...globals.node } },
    rules: {
      // Skrypty testowe często budują dane „na kolanie” — to nie produkcja.
      "@typescript-eslint/no-explicit-any": "off",
      "no-console": "off",
    },
  },
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    // Szablon Service Workera wykonuje się w kontekście workera, nie okna:
    // `self`/`caches`/`Response` istnieją tam, ale nie ma ich w `globals.browser`.
    // Plik jest tylko tekstem wsuwanym do builda (nie modułem), więc nie ma tu
    // typów z `lib.webworker` — wystarczy deklaracja globali.
    files: ["src/app/sw.template.js"],
    languageOptions: {
      globals: {
        self: "readonly",
        caches: "readonly",
        Request: "readonly",
        Response: "readonly",
        fetch: "readonly",
        URL: "readonly",
      },
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: { "no-console": ["warn", { allow: ["warn", "error"] }] },
  },
);
