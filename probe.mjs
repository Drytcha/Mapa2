import { chromium as pw } from "playwright-core";
import sparticuz from "@sparticuz/chromium";
const exe = await sparticuz.executablePath();
const browser = await pw.launch({ executablePath: exe, args: [...sparticuz.args, "--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message.slice(0, 300)));
page.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE:", m.text().slice(0, 300)); });
await page.addInitScript(() => localStorage.setItem("mapplaner.role", "planner"));
await page.goto("http://localhost:4173/analitycs", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForTimeout(6000);
const info = await page.evaluate(() => {
  const panel = document.querySelector('[data-testid="analytics-panel"]');
  const sidebar = document.querySelector('[data-testid="map-info-sidebar"]');
  const err = document.querySelector('[data-testid="sidebar-view-error"]');
  const box = (el) => (el ? { w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height), display: getComputedStyle(el).display, vis: getComputedStyle(el).visibility } : null);
  return {
    url: location.pathname,
    panel: box(panel),
    sidebar: box(sidebar),
    sidebarOpen: sidebar?.dataset.open,
    sidebarView: sidebar?.dataset.view,
    error: err ? err.innerText.slice(0, 300) : null,
    bodyText: document.body.innerText.slice(0, 200),
  };
});
console.log(JSON.stringify(info, null, 2));
await page.screenshot({ path: "/tmp/analitycs-mobile.png" });
await browser.close();
