// Skrypt diagnostyczny: otwiera aplikację w headless Chromium, zbiera błędy konsoli,
// weryfikuje flotę/live-status/mapę i robi zrzuty (desktop + mobile + historia).
const fs = require("fs");
const { chromium: pw } = require("playwright-core");
const chromium = require("@sparticuz/chromium").default;

const T0 = Date.now();
const step = (m) => {
  const line = `[+${((Date.now() - T0) / 1000).toFixed(1)}s] ${m}\n`;
  process.stderr.write(line);
  try {
    fs.appendFileSync("diag-progress.log", line);
  } catch {
    /* ignore */
  }
};
// Watchdog: po180s zapisz stan i wyjdź, żeby nigdy nie wisieć bezterminowo.
setTimeout(() => {
  step("WATCHDOG — przekroczono180s, kończę");
  process.exit(2);
}, 180000).unref?.();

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
  step("INFO");
  console.log("=== INFO ===");
  console.log(JSON.stringify(info, null, 2));

  await page.screenshot({ path: "shot-desktop.png", timeout: 20000 }).catch((e) => step("shot-desktop FAIL " + e.message));
  step("shot-desktop done");

  // --- FLOTA: czekaj na HUD statusu (Pill "GPS: N wozów" / "Rozkład: N kursów") ---
  const hudStatus = () =>
    page
      .getByText(/GPS: \d+ wozów|Rozkład: \d+ kursów|Pobieranie GPS…/)
      .first()
      .innerText({ timeout: 3000 })
      .catch(() => "");
  let fleetOk = false;
  for (let i = 0; i < 20; i++) {
    const text = await hudStatus();
    if (text) {
      console.log("=== HUD status ===");
      console.log(text);
      fleetOk = /GPS:|Rozkład:/.test(text);
      if (fleetOk) break;
    }
    await page.waitForTimeout(2000);
  }
  step(`fleetOk=${fleetOk}`);
  if (!fleetOk) console.log("HUD: brak statusu floty po ~100s");
  await page.waitForTimeout(2000);

  // --- MAPA: kontenery + kafle ---
  const mapInfo = await page.evaluate(() => {
    const el = document.querySelector(".leaflet-container");
    const r = el ? el.getBoundingClientRect() : null;
    const tiles = [...document.querySelectorAll("img.leaflet-tile")];
    const layers = [...document.querySelectorAll(".leaflet-overlay-pane svg, .leaflet-overlay-pane canvas")];
    return {
      hasLeaflet: !!el,
      rect: r ? { w: Math.round(r.width), h: Math.round(r.height), top: r.top, left: r.left } : null,
      tileTotal: tiles.length,
      tileLoaded: tiles.filter((t) => t.complete && t.naturalWidth > 0).length,
      tileFailed: tiles.filter((t) => t.complete && t.naturalWidth === 0).length,
      tileSrcs: tiles.slice(0, 3).map((t) => t.src.slice(0, 120)),
      tileStyleSrc: getComputedStyle(document.querySelector(".leaflet-tile-pane") || document.body)
        .backgroundImage.slice(0, 120),
      paneBg: getComputedStyle(document.querySelector(".leaflet-container") || document.body).backgroundColor,
      overlayLayers: layers.length,
      svgMarkers: document.querySelectorAll(".leaflet-overlay-pane svg path").length,
      busCount: document.querySelectorAll(".leaflet-overlay-pane svg path").length,
      canvasOverlay: !!document.querySelector(".leaflet-overlay-pane canvas"),
      bodyTextSample: document.body.innerText.replace(/\s+/g, " ").slice(0, 200),
    };
  });
  step("MAP");
  console.log("=== MAP ===");
  console.log(JSON.stringify(mapInfo, null, 2));

  await page
    .getByText(/GPS: \d+ wozów|Rozkład: \d+ kursów|Pobieranie GPS…/)
    .first()
    .screenshot({ path: "diag-status.png", timeout: 15000 })
    .catch((e) => step("status FAIL " + e.message));
  step("diag-status done");

  // --- Historia: zasiej rekordy (symulacja dni pracy) i zrób zrzut wykresów ---
  step("HISTORY seed start");
  const seeded = await page.evaluate(async () => {
    const openDb = () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("mapplaner_history_v1", 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("trip_observations"))
            db.createObjectStore("trip_observations", { keyPath: "id" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const db = await openDb();
    const now = Date.now();
    const lines = ["5", "8", "9", "10", "11", "15", "21", "24"];
    const items = [];
    for (let d = 0; d < 14; d++) {
      const day = new Date(now - d * 86400000);
      const dateId = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(
        day.getDate(),
      ).padStart(2, "0")}`;
      const trips = 4 + ((d * 7) % 5);
      for (let t = 0; t < trips; t++) {
        const hour = 5 + ((d * 3 + t * 5) % 17);
        const delay = (d + t) % 3 === 0 ? (d * 3 + t) % 14 : (d + t) % 4;
        items.push({
          id: `diag-${dateId}-${t}`,
          tripId: `t${d}-${t}`,
          brigadeKey: `b-${lines[t % lines.length]}-${t}`,
          operator: "other",
          line: lines[t % lines.length],
          vehicleId: `woz-${400 + ((d * 13 + t) % 60)}`,
          destination: t % 2 ? "Wałbrzych Dworzec" : "Sobięcin",
          startTs: day.getTime() + hour * 3600000,
          observedTs: day.getTime() + hour * 3600000 + delay * 60000,
          delayMin: delay,
          maxDelayMin: delay,
          lat: 50.77 + ((d + t) % 5) * 0.01,
          lon: 16.22 + ((d * 2 + t) % 6) * 0.013,
          confidence: "confirmed",
          hour,
          dateId,
        });
      }
    }
    const tx = db.transaction("trip_observations", "readwrite");
    const store = tx.objectStore("trip_observations");
    for (const it of items) store.put(it);
    await new Promise((res, rej) => {
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    db.close();
    return items.length;
  });
  step("seed done: " + seeded);
  console.log("=== HISTORY SEED ===");
  console.log("zasiano:", seeded);

  await page.getByRole("button", { name: "Historia" }).click({ timeout: 10000 });
  step("klik Historia");
  await page.waitForTimeout(1200);
  await page.screenshot({ path: "diag-historia.png", fullPage: true, timeout: 20000 }).catch((e) => step("historia FAIL " + e.message));
  step("shot historia done");
  const stats = await page
    .locator('[data-testid="history-stats"]')
    .innerText()
    .catch(() => "brak stats");
  step("stats: " + stats.replace(/\n/g, " | ").slice(0, 200));
  console.log("history stats:", JSON.stringify(stats));
  const heat = await page.locator('[data-testid="history-heatmap"]').count();
  const dayChart = await page.locator('[data-testid="history-day-chart"]').count();
  const hourFilter = await page.locator('[data-testid="history-hour-filter"]').count();
  console.log("heatmap:", heat, "dayChart:", dayChart, "hourFilter:", hourFilter);
  await page.locator('[data-testid="history-list"]').screenshot({ path: "diag-historia-lista.png" }).catch(() => {});

  console.log("=== LOGS (pierwsze 80) ===");
  console.log(logs.slice(0, 80).join("\n"));

  // Widok mobilny
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "shot-mobile.png", timeout: 20000 }).catch((e) => step("mobile FAIL " + e.message));
  step("mobile done");

  step("ALL DONE");
  await browser.close();
})().catch((e) => {
  step("FATAL " + e.message);
  console.error("FATAL", e);
  process.exit(1);
});
