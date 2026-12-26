// Lokalny serwer testowy MYBUS — uruchom:  node mybus-test-proxy.mjs
// Potem otwórz: http://localhost:8787
//
// Serwer robi to, czego przeglądarka nie potrafi sama: łączy się z serwisem
// MYBUS operatora Wałbrzycha (http://rozklad.walbrzych.eu/...SchedulesService.svc)
// z Twojego komputera, wykonuje handshake PingService -> GetVehicles
// (nagłówek Age) i zwraca pozycje pojazdów jako JSON do strony testowej.
// Wymaga Node.js 18+. Zero zależności.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const BASE = "http://rozklad.walbrzych.eu/myBusServices/SchedulesService.svc";
const AGE_OFFSET = [..."WALBR"].reduce((sum, ch) => sum + ch.codePointAt(0), 0); // 376
let cachedToken = null;

async function mybusGet(path, token) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "User-Agent": "myBusOnline", Age: String(token + AGE_OFFSET) },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  return { status: res.status, text };
}

async function ping() {
  if (cachedToken !== null) return cachedToken;
  const { status, text } = await mybusGet("/PingService", 60);
  const match = /<int>\s*(\d+)\s*<\/int>/.exec(text);
  if (status !== 200 || !match) {
    throw new Error(`PingService: HTTP ${status}, odpowiedź: ${text.slice(0, 120)}`);
  }
  cachedToken = Number(match[1]);
  console.log(`PingService -> token sesji ${cachedToken}`);
  return cachedToken;
}

function parseVehicles(xml) {
  const vehicles = [];
  const tagRe = /<V\b([^>]*)>/g;
  let tag;
  while ((tag = tagRe.exec(xml)) !== null) {
    const attrs = {};
    const attrRe = /([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = attrRe.exec(tag[1])) !== null) attrs[m[1]] = m[2] ?? m[3] ?? "";
    const num = (v) => {
      const n = Number(String(v ?? "").trim().replace(",", "."));
      return Number.isFinite(n) ? n : null;
    };
    const lat = num(attrs.y);
    const lon = num(attrs.x);
    if (!attrs.nb || lat === null || lon === null) continue;
    vehicles.push({
      numerBoczny: attrs.nb,
      linia: attrs.nr ?? "",
      lat,
      lon,
      kierunek: attrs.op ?? "",
      status: attrs.s ?? "",
      odchylenieSek: attrs.o !== undefined && Number.isFinite(Number(attrs.o)) ? Number(attrs.o) : null,
      ik: attrs.ik ?? "",
    });
  }
  return vehicles;
}

async function fetchVehicles() {
  const query = "/GetVehicles?cNbLst=&cIdLst=&cRouteLst=&cTrackLst=&cDirLst=&cKrsLst=";
  let token = await ping();
  let res = await mybusGet(query, token);
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    cachedToken = null;
    token = await ping();
    res = await mybusGet(query, token);
  }
  if (res.status !== 200) throw new Error(`GetVehicles: HTTP ${res.status}`);
  const vehicles = parseVehicles(res.text);
  console.log(`GetVehicles -> ${vehicles.length} pojazdów`);
  return vehicles;
}

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  try {
    if (req.url === "/" || req.url === "/mybus-test.html") {
      const html = await readFile(new URL("./mybus-test.html", import.meta.url));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    } else if (req.url === "/api/vehicles") {
      const vehicles = await fetchVehicles();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, fetchedAt: new Date().toISOString(), count: vehicles.length, vehicles }));
    } else if (req.url === "/api/ping") {
      cachedToken = null;
      const token = await ping();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, token }));
    } else {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Nieznany adres" }));
    }
  } catch (error) {
    console.error("BŁĄD:", error.message);
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: String(error.message ?? error) }));
  }
});

server.listen(8787, "127.0.0.1", () => {
  console.log("Test MYBUS działa: http://localhost:8787  (Ctrl+C kończy)");
});
