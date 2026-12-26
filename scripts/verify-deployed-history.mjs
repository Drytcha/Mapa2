import { chromium } from "playwright";

// Rzeczywisty frontend musi pobrać oba API, a nie tylko mieć działający endpoint.
// Analityka jest dostępna dla Planisty, więc potrzebujemy prawdziwej sesji D1.
// Token podaje się wyłącznie przez środowisko; skrypt nie zawiera konta ani hasła.
const staffSessionToken = process.env.STAFF_SESSION_TOKEN?.trim();
if (!staffSessionToken) {
  throw new Error(
    "Ustaw STAFF_SESSION_TOKEN na ważny token sesji konta Planisty. " +
      "Sam lokalny zapis mapplaner.role nie wystarcza do testu wdrożenia.",
  );
}
const browser = await chromium.launch({ headless: true });

/**
 * Po co panel jest niewidoczny: wysokości, stan sidebaru i błąd podwidoku.
 * Bez tego komunikat „waitFor timeout” nie mówi nic o przyczynie.
 */
async function describeAnalyticsPanel(page, problems = []) {
  return page.evaluate((problems) => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      return {
        w: Math.round(r.width),
        h: Math.round(r.height),
        display: css.display,
        visibility: css.visibility,
        opacity: css.opacity,
      };
    };
    const sidebar = document.querySelector('[data-testid="map-info-sidebar"]');
    const error = document.querySelector('[data-testid="sidebar-view-error"]');
    return JSON.stringify({
      url: location.pathname,
      problems,
      open: sidebar?.dataset.open,
      view: sidebar?.dataset.view,
      mobileFull: sidebar?.dataset.mobileFull,
      sidebar: box(sidebar),
      panel: box(document.querySelector('[data-testid="analytics-panel"]')),
      tabs: box(document.querySelector('[data-testid="analytics-tabs"]')),
      scroll: box(document.querySelector('[data-testid="analytics-scroll"]')),
      historyEmpty:
        document.querySelector('[data-testid="analytics-history-empty"]')?.innerText ?? null,
      historyHourlyObservations:
        document.querySelector('[data-testid="analytics-history-empty"]')?.dataset
          .hourlyObservations ??
        document.querySelector('[data-testid="history-data-quality"]')?.innerText ??
        null,
      historyKpi:
        document.querySelector('[data-testid="analytics-history-kpi"]')?.innerText ?? null,
      hourlyChart: box(document.querySelector('[data-testid="history-hourly-chart"]')),
      hourlyChartPoints: document.querySelectorAll(
        '[data-testid="history-hourly-chart"] rect[role="button"]',
      ).length,
      error: error ? error.innerText.slice(0, 200) : null,
    });
  }, problems);
}

/**
 * Panel analityki po świeżym wejściu na `/analitycs`.
 *
 * Bezpośredni adres to jedyne wejście, które trafia w SPA-fallback Workera tuż
 * po wdrożeniu, więc pierwsze żądanie potrafi wrócić zanim nowa wersja jest
 * gotowa. Dlatego: czekamy, w razie potrzeby przeładowujemy raz i dopiero na
 * końcu otwieramy widok jak użytkownik (menu → „Analityka”). Jeśli nadal nic,
 * zgłaszamy stan panelu i błędy konsoli, a nie sam timeout.
 */
async function waitForAnalyticsPanel(page, problems = []) {
  const panel = page.getByTestId("analytics-panel");
  for (const attempt of [1, 2]) {
    try {
      await panel.waitFor({ state: "visible", timeout: 60_000 });
      return;
    } catch {
      problems.push(`próba ${attempt}: panel niewidoczny`);
      if (attempt === 1) await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
    }
  }
  try {
    await page.getByTestId("map-sidebar-toggle").click({ timeout: 15_000 });
    await page.getByTestId("sidebar-nav-analytics").click({ timeout: 15_000 });
    await panel.waitFor({ state: "visible", timeout: 30_000 });
    return;
  } catch {
    problems.push("menu → Analityka też nie otworzyło panelu");
  }
  throw new Error(
    `Panel analityki nie pojawił się: ${await describeAnalyticsPanel(page, problems)}`,
  );
}

/**
 * Czy panel analityki jest otwarty (`data-open="true"` na aside sidebaru).
 * Zamknięty aside dalej renderuje panel i jest „widoczny” dla Playwright —
 * różnica to tylko `inert`, przez który każde kliknięcie kończy się
 * „element is inert”. Sam `waitFor({state:"visible"})` tego nie wykrywa.
 */
async function analyticsSidebarOpened(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="map-info-sidebar"]');
    return Boolean(el) && el.dataset.open === "true";
  });
}

/**
 * Otwiera panel analityki z powrotem, gdy sidebar został przełączony na
 * zamknięty. Klik w aktywną pozycję raila zamyka panel (`handleRailSelect`
 * robi toggle), a po odświeżeniu na `/analitycs` `restore()` już go otwiera —
 * wtedy kolejny klik w rail tylko go zamyka. Ponowny klik przy `data-open=false`
 * trafia w gałąź otwierającą, więc panel wraca do stanu „inert-free”.
 */
async function ensureAnalyticsSidebarOpen(page) {
  if (await analyticsSidebarOpened(page)) return;
  await page.getByTestId("rail-analytics").click({ timeout: 15_000 });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="map-info-sidebar"]')?.dataset.open === "true",
    undefined,
    { timeout: 15_000 },
  );
}

async function openDesktopAnalytics(page, problems = []) {
  const rail = page.getByTestId("rail-analytics");
  const panel = page.getByTestId("analytics-panel");
  for (const attempt of [1, 2]) {
    try {
      // Po ponowieniu z odświeżeniem adres `/analitycs` przywraca panel przez
      // `restore()` — jest już otwarty, a klik w aktywny rail przełączyłby go
      // na zamknięty (inert), czego `waitFor visible` nie zauważa.
      if ((await analyticsSidebarOpened(page)) && (await panel.isVisible())) return;
      await rail.click({ timeout: 30_000 });
      await panel.waitFor({ state: "visible", timeout: 30_000 });
      await ensureAnalyticsSidebarOpen(page);
      return;
    } catch (error) {
      const detail = error instanceof Error ? error.message.slice(0, 180) : String(error);
      problems.push(`pasek analityki, próba ${attempt}: ${detail}`);
      if (attempt === 1) {
        try {
          await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
        } catch (reloadError) {
          const reloadDetail =
            reloadError instanceof Error ? reloadError.message.slice(0, 180) : String(reloadError);
          problems.push(`odświeżenie strony: ${reloadDetail}`);
        }
      }
    }
  }
  throw new Error(
    `Panel analityki nie pojawił się po kliknięciu paska: ${await describeAnalyticsPanel(page, problems)}`,
  );
}

/**
 * Wejście w menu mobilne po świeżym wdrożeniu.
 *
 * Po `deploy` pierwsze żądanie trafia w SPA-fallback Workera, zanim nowa wersja
 * jest gotowa — strona bywa pusta albo bez przycisku. Ten sam problem, który
 * `waitForAnalyticsPanel()` obchodzi na desktopie, dotyka też telefonu: dwa
 * nieudane runy na `main` (8.12.2026) padły dokładnie tutaj, na
 * `getByTestId('map-sidebar-toggle')`. Dlatego czekamy na przycisk, w razie
 * potrzeby raz przeładowujemy, a przy dalszej porażce zgłaszamy stan strony.
 */
async function openMobileMenu(page) {
  const toggle = page.getByTestId("map-sidebar-toggle");
  for (const attempt of [1, 2, 3]) {
    try {
      await toggle.waitFor({ state: "visible", timeout: 20_000 });
      await toggle.click({ timeout: 15_000 });
      return;
    } catch {
      if (attempt === 3) {
        const state = await page.evaluate(() => ({
          url: location.href,
          title: document.title,
          body: document.body?.innerText?.slice(0, 300) ?? "",
          root: Boolean(document.querySelector("#root")),
        }));
        throw new Error(
          `Przycisk menu nie pojawił się na telefonie (próba ${attempt}): ${JSON.stringify(state)}`,
        );
      }
      await page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
      await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
    }
  }
}

try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    timezoneId: "Europe/Warsaw",
  });
  const desktopProblems = [];
  page.on("pageerror", (error) =>
    desktopProblems.push(`pageerror: ${error.message.slice(0, 160)}`),
  );
  page.on("console", (message) => {
    if (message.type() === "error")
      desktopProblems.push(`console: ${message.text().slice(0, 160)}`);
  });
  page.on("requestfailed", (request) => {
    const url = new URL(request.url());
    if (
      url.origin === "https://mapa2.xdrytcha.workers.dev" &&
      /\.(?:m?js|css)$/.test(url.pathname)
    ) {
      desktopProblems.push(`asset requestfailed: ${url.pathname}`);
    }
  });
  // Token jest weryfikowany przez produkcyjny Worker. Rola z lokalnego zapisu
  // jest tylko placeholderem do czasu odpowiedzi /api/auth/verify.
  const useStaffSession = (token) => {
    if (location.hostname !== "mapa2.xdrytcha.workers.dev") return;
    localStorage.setItem(
      "mapplaner.auth.session",
      JSON.stringify({
        token,
        role: "uzytkownik",
        username: "verification-pending",
        displayName: "Verification pending",
        expiresAtMs: Date.now() + 7 * 24 * 60 * 60 * 1000,
      }),
    );
  };
  await page.addInitScript(useStaffSession, staffSessionToken);
  const responses = new Map();
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname === "/api/history/trips" || url.pathname === "/api/history/hours") {
      responses.set(url.pathname, response.status());
    }
  });
  await page.goto("https://mapa2.xdrytcha.workers.dev/", {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await openDesktopAnalytics(page, desktopProblems);
  await ensureAnalyticsSidebarOpen(page);
  const crash = await page.getByTestId("sidebar-view-error").count();
  if (crash) {
    const text = await page.getByTestId("sidebar-view-error").innerText();
    throw new Error(`Panel analityki nie wstał: ${text.slice(0, 200)}`);
  }
  const sidebar = await page.getByTestId("map-info-sidebar").boundingBox();
  if (!sidebar || sidebar.width < 1200) throw new Error("Analityka nie zajmuje ekranu komputera");
  const historyTab = page.getByRole("button", { name: /Historia \(do 30 dni\)/ });
  try {
    await historyTab.click({ timeout: 30_000 });
  } catch (error) {
    // Panel mógł zostać przełączony na zamknięty — przycisk jest wtedy `inert`
    // i click nie przechodzi mimo poprawnego dopasowania. Otwórz panel z
    // powrotem i ponów klik; druga porażka niech się wybroni sama.
    const detail = error instanceof Error ? error.message.slice(0, 180) : String(error);
    desktopProblems.push(`zakładka Historia, próba 1: ${detail}`);
    await ensureAnalyticsSidebarOpen(page);
    await historyTab.click({ timeout: 30_000 });
  }
  // Suwak godzin i dokładne daty są w zwijanej sekcji „Dokładne daty i godziny”.
  await page.getByTestId("analytics-filters-advanced").locator("summary").click();
  for (const days of [7, 30]) {
    await page.getByRole("button", { name: `${days} dni`, exact: true }).click();
    if (await page.getByLabel("Od daty").count())
      throw new Error("Daty widoczne poza własnym zakresem");
    await page.getByRole("button", { name: "Własny zakres" }).click();
    const from = await page.getByLabel("Od daty").inputValue();
    const to = await page.getByLabel("Do daty").inputValue();
    const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
    if (span !== days) throw new Error(`Zakres ${days} dni obejmuje ${span} dni`);
  }
  await page.getByLabel("Od daty").fill(await page.getByLabel("Do daty").inputValue());
  if (
    (await page.getByLabel("Od daty").inputValue()) !==
    (await page.getByLabel("Do daty").inputValue())
  )
    throw new Error("Nie można wybrać własnej daty");
  await page.getByRole("button", { name: "7 dni", exact: true }).click();
  const slider = page.getByRole("slider", { name: "Początek zakresu godzin" });
  // Daty, suwak i presety siedzą w jednej zwijanej sekcji — zostaje otwarta do końca
  // sprawdzania godzin.
  await page
    .getByTestId("history-hour-range")
    .getByRole("button", { name: /Szczyt poranny/ })
    .click();
  if ((await slider.getAttribute("aria-valuenow")) !== "6")
    throw new Error("Przycisk szczytu nie ustawił godzin");
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  if ((await slider.getAttribute("aria-valuenow")) !== "7")
    throw new Error("Suwak nie reaguje na klawiaturę");
  await page.getByTestId("history-hour-range").getByRole("button", { name: "Cały dzień" }).click();
  await page.waitForFunction(
    () => !document.body.innerText.includes("Ładowanie historii…"),
    undefined,
    { timeout: 60_000 },
  );
  for (const route of ["/api/history/trips", "/api/history/hours"]) {
    if (responses.get(route) !== 200)
      throw new Error(`${route}: ${responses.get(route) ?? "brak żądania"}`);
  }
  if (
    await page.getByText("Nie udało się pobrać pełnej historii z serwera", { exact: false }).count()
  ) {
    throw new Error("Panel analityki zgłasza brak historii");
  }
  const stopApi = await page.request.get(new URL("/api/history/stops?line=5", page.url()).href);
  const stopBody = await stopApi.json();
  if (!stopApi.ok() || stopBody.dbConfigured !== true || !Array.isArray(stopBody.records))
    throw new Error("API obserwacji przystanków nie działa");
  const stopPanel = page.getByTestId("history-stop-observations");
  await stopPanel.waitFor({ state: "visible", timeout: 30_000 });
  const lineFilter = page.getByLabel("Wybierz linię");
  if (await lineFilter.locator('option[value="5"]').count()) {
    const responsePromise = page.waitForResponse(
      (r) => r.url().includes("/api/history/stops?") && r.request().method() === "GET",
      { timeout: 30000 },
    );
    await lineFilter.selectOption("5");
    const lineResponse = await responsePromise;
    if (!lineResponse.ok()) throw new Error("Nie udało się pobrać danych przystanków dla linii");
    const lineData = await lineResponse.json();
    if (lineData.records?.length) {
      const stopList = page.getByTestId("history-stop-delay-list");
      await stopList.waitFor({ state: "visible", timeout: 30000 });
      if (!(await stopList.locator("li").count()))
        throw new Error("Brak przystanków w liście obserwacji");
    }
    await lineFilter.selectOption("all");
  }
  // Wybór autobusu jest tylko w „Historii pojazdu” — drugi, osobny filtr nad
  // wykresami dublował ten sam stan i mylił użytkownika.
  const vehicleFilter = page.getByLabel("Filtr autobusu w analityce");
  await vehicleFilter.waitFor({ state: "visible" });
  if ((await vehicleFilter.count()) !== 1)
    throw new Error("Wybór autobusu musi być dokładnie jeden");
  const vehicleOptions = await vehicleFilter.locator("option").count();
  if (vehicleOptions > 1) {
    const id = await vehicleFilter.locator("option").nth(1).getAttribute("value");
    await vehicleFilter.selectOption(id);
    if ((await vehicleFilter.inputValue()) !== id) throw new Error("Nie działa filtr autobusu");
    await vehicleFilter.selectOption("");
    if ((await vehicleFilter.inputValue()) !== "")
      throw new Error("Nie można wyczyścić filtra autobusu");
  }
  if ((await page.getByLabel("Wybierz pojazd do analizy").count()) !== 0)
    throw new Error("Zduplikowany wybór autobusu w analityce");
  // Wykres sprawdzamy dla całej retencji, a nie tylko ostatnich 7 dni: cron
  // może nie zapisać kursów w każdym tygodniu. Nadal wymagamy prawdziwej próbki.
  await page.getByRole("button", { name: "30 dni", exact: true }).click();
  const chartSection = page.getByTestId("history-hourly-chart");
  try {
    await chartSection.waitFor({ state: "visible", timeout: 10_000 });
  } catch {
    throw new Error(
      `Wykres godzinowy nie został wyrenderowany w zakresie 30 dni: ${await describeAnalyticsPanel(page, desktopProblems)}`,
    );
  }
  const chartSvg = chartSection.locator("svg");
  try {
    await chartSvg.waitFor({ state: "visible", timeout: 10_000 });
  } catch {
    throw new Error(
      `Sekcja wykresu nie zawiera widocznego SVG: ${await describeAnalyticsPanel(page, desktopProblems)}`,
    );
  }
  const chartBox = await chartSvg.boundingBox();
  if (!chartBox || chartBox.width < 1100 || chartBox.height > 285)
    throw new Error(`Nieprawidłowy rozmiar wykresu: ${JSON.stringify(chartBox)}`);
  const hourLabels = await chartSvg.locator("text").allTextContents();
  for (let hour = 0; hour < 24; hour++)
    if (!hourLabels.includes(`${String(hour).padStart(2, "0")}:00`))
      throw new Error(`Brak etykiety godziny ${hour}`);
  const hourlyPoints = chartSection.locator('rect[role="button"]');
  if (!(await hourlyPoints.count())) {
    throw new Error(
      `Wykres godzinowy nie zawiera obserwacji w zakresie 30 dni: ${await describeAnalyticsPanel(page, desktopProblems)}`,
    );
  }
  const hourlyPoint = hourlyPoints.first();
  await hourlyPoint.hover();
  const detail = page.getByTestId("history-hour-details");
  await detail.waitFor({ state: "visible", timeout: 10_000 });
  const text = await detail.innerText();
  for (const part of ["Średnia:", "90% w granicach:", "Punktualnie:", "Obserwacje:"])
    if (!text.includes(part)) throw new Error(`Brak danych na wykresie: ${part}`);
  if (await page.getByTestId("analytics-history-kpi").count()) {
    const bars = page.locator('[data-testid="history-lines-table"] [role="img"]');
    if (!(await bars.count())) throw new Error("Brak pasków opóźnienia linii");
  }
  console.log("OK: wykres pokazuje szczegóły godziny i dostępne paski opóźnień");
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    timezoneId: "Europe/Warsaw",
  });
  await mobile.addInitScript(useStaffSession, staffSessionToken);
  await mobile.goto("https://mapa2.xdrytcha.workers.dev/", {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await openMobileMenu(mobile);
  await mobile.getByTestId("sidebar-nav-analytics").click({ timeout: 20_000 });
  await mobile.getByRole("button", { name: /Historia \(do 30 dni\)/ }).click();
  await mobile.getByTestId("analytics-filters-advanced").locator("summary").click();
  await mobile
    .getByTestId("history-hour-range")
    .getByRole("button", { name: /Szczyt poranny/ })
    .click();
  if (
    (await mobile
      .getByRole("slider", { name: "Początek zakresu godzin" })
      .getAttribute("aria-valuenow")) !== "6"
  )
    throw new Error("Mobilny wybór godzin nie działa");
  await mobile
    .getByTestId("history-hour-range")
    .getByRole("button", { name: "Cały dzień" })
    .click();
  await mobile.waitForFunction(
    () => !document.body.innerText.includes("Ładowanie historii…"),
    undefined,
    { timeout: 60_000 },
  );
  const historyPanel = mobile.getByTestId("analytics-panel");
  if (!(await historyPanel.evaluate((el) => el.classList.contains("analytics-history"))))
    throw new Error("Brak stylu historii");
  const heatmap = mobile.getByTestId("history-observation-heatmap");
  if (await heatmap.count()) {
    const cell = heatmap.getByRole("button").first();
    const label = await cell.getAttribute("aria-label");
    await cell.click();
    if ((await heatmap.getByRole("status").innerText()) !== label)
      throw new Error("Szczegóły pola nie działają na telefonie");
  }
  await mobile.getByRole("button", { name: "30 dni", exact: true }).click();
  if (new URL(mobile.url()).pathname.replace(/\/$/, "") !== "/analitycs")
    throw new Error("Brak adresu /analitycs po wejściu do analityki");
  await mobile.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
  try {
    await mobile.getByTestId("analytics-panel").waitFor({ state: "visible", timeout: 30_000 });
  } catch {
    throw new Error(
      `Panel analityki nie wrócił po odświeżeniu: ${await describeAnalyticsPanel(mobile)}`,
    );
  }
  if (
    (await mobile
      .getByRole("button", { name: "30 dni", exact: true })
      .getAttribute("aria-pressed")) !== "true"
  )
    throw new Error("Odświeżenie nie przywróciło zakładki i zakresu analityki");
  const direct = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  await direct.addInitScript(useStaffSession, staffSessionToken);
  const directProblems = [];
  direct.on("pageerror", (error) =>
    directProblems.push(`pageerror: ${error.message.slice(0, 160)}`),
  );
  direct.on("console", (message) => {
    if (message.type() === "error") directProblems.push(`console: ${message.text().slice(0, 160)}`);
  });
  const directResponse = await direct.goto("https://mapa2.xdrytcha.workers.dev/analitycs", {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  if (directResponse && !directResponse.ok())
    directProblems.push(`wejście na /analitycs: HTTP ${directResponse.status()}`);
  await waitForAnalyticsPanel(direct, directProblems);
  await direct.close();
  await mobile.close();
  console.log("OK: przeglądarka na Cloudflare pobrała historię kursów i godzin bez ostrzeżenia");
} catch (error) {
  console.error(
    `::error::Test analityki: ${error instanceof Error ? error.message.replace(/\n/g, " ").slice(0, 1500) : String(error)}`,
  );
  throw error;
} finally {
  await browser.close();
}
