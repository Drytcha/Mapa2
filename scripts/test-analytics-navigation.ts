import assert from "node:assert/strict";
import { analyticsPath, analyticsUrl, isAnalyticsPath } from "../src/lib/analyticsNavigation";
import {
  readAnalyticsPreferences,
  saveAnalyticsPreferences,
  type AnalyticsPreferences,
} from "../src/lib/analyticsPreferences";

assert.equal(analyticsPath("/"), "/analitycs");
assert.equal(analyticsPath("/Mapa2/"), "/Mapa2/analitycs");
assert.ok(isAnalyticsPath("/Mapa2/analitycs/", "/Mapa2/"));
assert.ok(!isAnalyticsPath("/Mapa2/analitycs-other", "/Mapa2/"));
assert.equal(
  analyticsUrl("https://example.test/Mapa2/?x=1#hash", "/Mapa2/", true),
  "/Mapa2/analitycs?x=1#hash",
);
assert.equal(
  analyticsUrl("https://example.test/Mapa2/analitycs?x=1#hash", "/Mapa2/", false),
  "/Mapa2/?x=1#hash",
);
let item = "";
const storage = {
  getItem: () => item,
  setItem: (_key: string, value: string) => {
    item = value;
  },
};
const prefs: AnalyticsPreferences = {
  tab: "history",
  daysRange: 7,
  fromDate: "2026-11-20",
  toDate: "2026-11-26",
  fromHour: 6,
  toHour: 9,
  hourPreset: "morning",
  selectedLine: "18",
  selectedHistoryVehicle: "13",
  selectedHour: 7,
};
saveAnalyticsPreferences(storage, prefs);
const restored = readAnalyticsPreferences(storage, Date.parse("2026-12-02T12:00:00Z"));
assert.deepEqual(restored, { ...prefs, fromDate: "2026-11-26", toDate: "2026-12-02" });
saveAnalyticsPreferences(storage, {
  ...prefs,
  daysRange: null,
  fromDate: "2026-11-20",
  toDate: "2026-11-26",
});
assert.equal(
  readAnalyticsPreferences(storage, Date.parse("2026-12-02T12:00:00Z"))?.fromDate,
  "2026-11-20",
);
item = "{invalid";
assert.equal(readAnalyticsPreferences(storage), null);
assert.equal(
  readAnalyticsPreferences({
    getItem: () => {
      throw new Error("blocked");
    },
  }),
  null,
);
console.log("OK: adres analityki i przywracanie filtrów");

const { SIDEBAR_PATHS, sidebarViewFromPath, sidebarPath, sidebarUrl, canOpenSidebarView, mapPath } =
  await import("../src/lib/sidebarRoutes");
for (const [view, slug] of Object.entries(SIDEBAR_PATHS)) {
  assert.equal(sidebarViewFromPath(`/Mapa2/${slug}/`, "/Mapa2/"), view);
  assert.equal(sidebarViewFromPath(`/${slug}`, "/"), view);
}
assert.equal(sidebarViewFromPath("/Mapa2/historia-inna", "/Mapa2/"), null);
assert.equal(sidebarPath("/Mapa2/", "history"), "/Mapa2/historia");
assert.equal(
  sidebarUrl("https://example.test/Mapa2/?x=1#hash", "/Mapa2/", "history"),
  "/Mapa2/historia?x=1#hash",
);
// Zamknięcie panelu musi wrócić do czystej mapy. Widok jest w adresie, więc bez
// tego `/historia` zostawało po F5 i nie dało się wyjść z historii do mapy.
assert.equal(
  mapPath("https://example.test/Mapa2/historia?x=1#hash", "/Mapa2/", "#hash"),
  "/Mapa2/?x=1#hash",
);
assert.equal(mapPath("https://example.test/Mapa2/historia", "/Mapa2"), "/Mapa2");
assert.equal(mapPath("https://example.test/historia?planista=1", "/"), "/?planista=1");
assert.equal(
  sidebarUrl("https://example.test/Mapa2/historia?x=1#foo", "/Mapa2/", "home"),
  "/Mapa2/?x=1",
  "powrót do mapy czyści też kotwicę widoku",
);
assert.equal(
  sidebarViewFromPath(
    new URL(
      mapPath("https://example.test/Mapa2/historia#x", "/Mapa2/", "#x"),
      "https://example.test",
    ).pathname,
    "/Mapa2/",
  ),
  null,
  "po zamknięciu panelu adres nie wskazuje już widoku",
);
const { sidebarLocation } = await import("../src/lib/sidebarRoutes");
// Po zamknięciu panelu (krzyżyk) adres wraca do mapy, a nie zostaje `/historia`.
assert.deepEqual(
  sidebarLocation("https://example.test/Mapa2/historia?x=1", "/Mapa2/", {
    open: false,
    view: "history",
  }),
  { path: "/Mapa2/?x=1", mode: "replace" },
  "zamknięcie panelu zdejmuje widok z adresu",
);
// Escape schodzi do widoku domowego — to też jest wyjście z `/historia`.
assert.deepEqual(
  sidebarLocation("https://example.test/Mapa2/historia", "/Mapa2/", { open: true, view: "home" }),
  { path: "/Mapa2/", mode: "replace" },
  "powrót do widoku domowego czyści adres",
);
// Wejście w widok dodaje wpis, żeby działał przycisk „wstecz”.
assert.deepEqual(
  sidebarLocation("https://example.test/Mapa2/", "/Mapa2/", { open: true, view: "history" }),
  { path: "/Mapa2/historia", mode: "push" },
);
// Ten sam widok nie może dokładać wpisów przy każdym odświeżeniu stanu.
assert.deepEqual(
  sidebarLocation("https://example.test/Mapa2/historia", "/Mapa2/", {
    open: true,
    view: "history",
  }),
  { path: null, mode: "push" },
);
// Przystanek/autobus/kurs nie mają adresu — panel zostaje, adres czyścimy.
assert.deepEqual(
  sidebarLocation("https://example.test/Mapa2/historia", "/Mapa2/", { open: true, view: "bus" }),
  { path: "/Mapa2/", mode: "replace" },
);
assert.deepEqual(
  sidebarLocation("https://example.test/Mapa2/", "/Mapa2/", { open: true, view: "bus" }),
  { path: null, mode: "replace" },
);
// Na czystej mapie zamknięcie panelu nie rusza adresu i nie gubi parametrów.
assert.deepEqual(
  sidebarLocation("https://example.test/Mapa2/?dyspozytor=1#/walbrzych/brigades/30", "/Mapa2/", {
    open: false,
    view: "home",
  }),
  { path: null, mode: "replace" },
);
// Wybór autobusu musi być w jednym miejscu. Wcześniej nad wykresami był filtr
// „Autobus”, a w „Historii pojazdu” drugi select sterujący tym samym stanem.
const { readFileSync } = await import("node:fs");
const analyticsSource = readFileSync("src/components/AnalyticsPanel.tsx", "utf8");
const vehicleHistorySource = readFileSync("src/components/VehicleHistory.tsx", "utf8");
assert.equal(
  (analyticsSource.match(/aria-label="Filtr autobusu w analityce"/g) ?? []).length,
  0,
  "zakładka analityki nie ma własnego selecta autobusu",
);
assert.equal(
  (vehicleHistorySource.match(/aria-label="Filtr autobusu w analityce"/g) ?? []).length,
  1,
  "jeden select autobusu w Historii pojazdu",
);
assert.doesNotMatch(analyticsSource, /analytics-vehicle-hint/);
// Zakładki muszą stać w miejscu: `sticky` z ujemnymi marginesami w panelu
// przewijanym w obu osiach drgał, więc klik w „Historia” na wdrożeniu kończył
// się „element is not stable” i timeoutem. Pasek zakładek jest teraz na stałe
// w kolumnie, a przewija się tylko treść.
assert.doesNotMatch(analyticsSource, /sticky top-0 z-10 -mx-3/);
assert.match(analyticsSource, /data-testid="analytics-tabs"/);
assert.match(analyticsSource, /data-testid="analytics-scroll"/);
// Suwak godzin jest w zwijanej sekcji filtrów — test na wdrożeniu otwiera ją
// przed użyciem, więc sekcja musi mieć ten identyfikator.
assert.match(analyticsSource, /data-testid="analytics-filters-advanced"/);
const verifySource = readFileSync("scripts/verify-deployed-history.mjs", "utf8");
assert.match(verifySource, /analytics-filters-advanced/);
// Panel analityki jest kolumną flex i dostaje wysokość z sidebara. Dodatkowa
// owijka w `MapInfoSidebar` zmieniała drzewo na telefonie i po odświeżeniu
// `/analitycs` panel nie był widoczny — test na wdrożeniu łapał timeout.
const sidebarSource = readFileSync("src/components/MapInfoSidebar.tsx", "utf8");
assert.ok(
  sidebarSource.includes('<SidebarViewBoundary scope="analytics"'),
  "panel analityki owinięty strażnikiem błędów",
);
assert.ok(
  !/overflow-hidden">\s*<SidebarViewBoundary scope="analytics"/.test(sidebarSource),
  "panel analityki bez dodatkowej owijki",
);
// Test na wdrożeniu musi umieć ponowić wejście w widok, bo świeży adres
// `/analitycs` trafia w SPA-fallback zaraz po wdrożeniu.
assert.match(verifySource, /async function waitForAnalyticsPanel/);
assert.match(verifySource, /describeAnalyticsPanel\(page, problems\)/);
assert.match(
  verifySource,
  /page\.evaluate\(\(problems\) => \{[\s\S]*?\}, problems\);/,
  "diagnostyka przekazuje problemy jawnie do kontekstu strony Playwright",
);
assert.match(verifySource, /async function openDesktopAnalytics/);
// Klik w aktywny element raila przełącza panel na zamknięty (`inert`), a
// `waitFor visible` tego nie widzi — skrypt musi sprawdzać `data-open` i
// otwierać panel z powrotem, inaczej zakładka „Historia” kończy się
// „element is inert” (czerwony run na main, 21.12.2026).
assert.match(verifySource, /async function analyticsSidebarOpened/);
assert.match(verifySource, /async function ensureAnalyticsSidebarOpen/);
assert.match(
  verifySource,
  /await ensureAnalyticsSidebarOpen\(page\);[\s\S]*?await historyTab\.click/,
  "przed kliknięciem zakładki Historia panel musi być otwarty z powrotem",
);
assert.match(verifySource, /await openDesktopAnalytics\(page, desktopProblems\)/);
assert.match(verifySource, /30 dni/);
assert.match(verifySource, /timezoneId: "Europe\/Warsaw"/);
assert.match(verifySource, /Wykres godzinowy nie zawiera obserwacji w zakresie 30 dni/);
assert.match(verifySource, /if \(!\(await hourlyPoints\.count\(\)\)\)/);
assert.match(verifySource, /desktopProblems\.push\(`pageerror:/);
// Ta sama pułapka dotyczy telefonu: po wdrożeniu przycisk menu potrafi nie
// pojawić się w 30 s (dwa nieudane runy na `main`, 8.12.2026), więc ścieżka
// mobilna musi mieć własne ponowienie i diagnostykę, a nie goły `click()`.
assert.match(verifySource, /async function openMobileMenu/);
assert.match(verifySource, /await openMobileMenu\(mobile\)/);
assert.doesNotMatch(
  verifySource,
  /mobile\.getByTestId\("map-sidebar-toggle"\)\.click\(\)/,
  "mobilne wejście w menu nie może być jednorazowym klikiem bez ponowienia",
);
assert.equal((analyticsSource.match(/<VehicleHistory/g) ?? []).length, 1);
assert.equal(canOpenSidebarView("analytics", false, true), false);
assert.equal(canOpenSidebarView("analytics", true, true), true);
assert.equal(canOpenSidebarView("mileage", false, false), false);
assert.equal(canOpenSidebarView("mileage", false, true), true);
