// Skrypt diagnostyczny: otwiera aplikację w headless Chromium, zbiera błędy konsoli i robi zrzuty.
const fs = require("fs");
const { chromium: pw } = require("playwright-core");
const chromium = require("@sparticuz/chromium").default;

(async () => {
  const execPath = await chromium.executablePath();
  const browser = await pw.launch({
    executablePath: execPath,
    args: chromium.args,
    headless: true,
    env: {
      ...process.env,
      // Sandbox bez bibliotek NSS/NSPR: @sparticuz/chromium bundle'uje je w al2023.tar.br.
      LD_LIBRARY_PATH: fs.existsSync("/tmp/al2023/lib")
        ? "/tmp/al2023/lib"
        : (process.env.LD_LIBRARY_PATH ?? ""),
    },
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const logs = [];
  page.on("console", (m) => logs.push(`[console.${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("requestfailed", (r) =>
    logs.push(`[reqfail] ${r.url().slice(0, 140)} :: ${r.failure()?.errorText}`),
  );
  page.on("response", (r) => {
    if (r.status() >= 400) logs.push(`[http${r.status()}] ${r.url().slice(0, 140)}`);
  });

  await page
    .goto("http://localhost:5173/", { waitUntil: "load", timeout: 45000 })
    .catch((e) => logs.push(`[goto] ${e.message}`));
  await page.waitForTimeout(6000);

  const info = await page.evaluate(() => {
    const el = document.querySelector(".leaflet-container");
    const r = el ? el.getBoundingClientRect() : null;
    const tiles = [...document.querySelectorAll("img.leaflet-tile")];
    return {
      hasLeaflet: !!el,
      rect: r ? { w: Math.round(r.width), h: Math.round(r.height), top: r.top, left: r.left } : null,
      canvasCount: document.querySelectorAll("canvas").length,
      tileTotal: tiles.length,
      tileLoaded: tiles.filter((t) => t.complete && t.naturalWidth > 0).length,
      railButtons: document.querySelectorAll('nav[aria-label="Pasek nawigacji"] button').length,
      errorText: document.body.innerText.slice(0, 400),
    };
  });
  console.log("=== INFO ===");
  console.log(JSON.stringify(info, null, 2));
  console.log("=== LOGS ===");
  console.log(logs.slice(0, 80).join("\n"));

  await page.screenshot({ path: "shot-desktop.png" });

  // Widok mobilny
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "shot-mobile.png" });

  await browser.close();
})().catch((e) => {
  console.error("FATAL", e);
  process.exit(1);
});
