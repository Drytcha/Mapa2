import { chromium } from "playwright";

// Rzeczywisty frontend musi pobrać oba API, a nie tylko mieć działający endpoint.
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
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
  await page.getByTestId("rail-analytics").click({ timeout: 30_000 });
  await page.getByRole("button", { name: /Historia \(do 90 dni\)/ }).click({ timeout: 30_000 });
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
  console.log("OK: przeglądarka na Cloudflare pobrała historię kursów i godzin bez ostrzeżenia");
} finally {
  await browser.close();
}
