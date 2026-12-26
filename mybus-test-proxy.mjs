// Lokalny serwer testowy MYBUS — uruchom:  node mybus-test-proxy.mjs
// Potem otwórz: http://localhost:8787
//
// Serwer robi to, czego przeglądarka nie potrafi sama: łączy się z serwisem
// MYBUS operatora Wałbrzycha (http://rozklad.walbrzych.eu/...SchedulesService.svc)
// z Twojego komputera, wykonuje handshake PingService -> GetVehicles
// (nagłówek Age) i zwraca pozycje pojazdów jako JSON do strony testowej.
// Endpoint /api/diag sprawdza samo połączenie (DNS, TCP 80/443, HTTP/HTTPS)
// i wypisuje dokładną przyczynę błędu. Wymaga Node.js 18+. Zero zależności.
import { createServer } from "node:http";
import * as http from "node:http";
import * as https from "node:https";
import * as net from "node:net";
import * as dns from "node:dns/promises";
import { readFile } from "node:fs/promises";

const HOST = "rozklad.walbrzych.eu";
const BASE = `http://${HOST}/myBusServices/SchedulesService.svc`;
const AGE_OFFSET = [..."WALBR"].reduce((sum, ch) => sum + ch.codePointAt(0), 0); // 376
let cachedToken = null;

/** Czytelny opis błędu sieci: nazwa, kod (ETIMEDOUT…) i przyczyna z `cause`. */
function describeError(error) {
  const parts = [];
  if (error?.name) parts.push(error.name);
  const code = error?.code || error?.cause?.code;
  if (code) parts.push(String(code));
  if (error?.cause?.message && error.cause.message !== error.message) parts.push(error.cause.message);
  if (error?.message) parts.push(error.message);
  const address = error?.address || error?.cause?.address;
  const port = error?.port || error?.cause?.port;
  if (address) parts.push(`adres=${address}:${port ?? "?"}`);
  return parts.join(" | ") || String(error);
}

/** GET przez node:http/https z twardym timeoutem i wymuszonym IPv4. */
function httpGet(urlString, { headers = {}, timeoutMs = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.get(
      url,
      { headers, family: 4, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timeout po ${timeoutMs} ms (brak połączenia)`)));
    req.on("error", reject);
  });
}

/** Czyste połączenie TCP — odróżnia „brak odpowiedzi na SYN” od błędów HTTP. */
function tcpProbe(host, port, timeoutMs = 8_000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.createConnection({ host, port, family: 4 });
    const done = (ok, detail) => {
      socket.destroy();
      resolve({ ok, ms: Date.now() - started, detail });
    };
    socket.setTimeout(timeoutMs, () => done(false, `timeout po ${timeoutMs} ms`));
    socket.once("connect", () => done(true, "połączono"));
    socket.once("error", (error) => done(false, describeError(error)));
  });
}

async function mybusGet(path, token) {
  return httpGet(`${BASE}${path}`, {
    headers: { "User-Agent": "myBusOnline", Age: String(token + AGE_OFFSET) },
  });
}

async function ping() {
  if (cachedToken !== null) return cachedToken;
  const { status, body } = await mybusGet("/PingService", 60);
  const match = /<int>\s*(\d+)\s*<\/int>/.exec(body);
  if (status !== 200 || !match) {
    throw new Error(`PingService: HTTP ${status}, odpowiedź: ${body.slice(0, 120)}`);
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
      odchylenieSek:
        attrs.o !== undefined && Number.isFinite(Number(attrs.o)) ? Number(attrs.o) : null,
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
  const vehicles = parseVehicles(res.body);
  console.log(`GetVehicles -> ${vehicles.length} pojazdów`);
  return vehicles;
}

/** Diagnostyka połączenia krok po kroku; każdy krok raportuje osobno. */
async function diagnose() {
  const steps = [];
  const step = async (name, fn) => {
    try {
      const detail = await fn();
      steps.push({ name, ok: true, detail: String(detail) });
    } catch (error) {
      steps.push({ name, ok: false, detail: describeError(error) });
    }
  };

  let ip = null;
  await step("DNS", async () => {
    const records = await dns.lookup(HOST, { all: true });
    ip = records[0]?.address ?? null;
    return records.map((r) => `${r.address} (IPv${r.family})`).join(", ");
  });
  for (const port of [80, 443]) {
    await step(`TCP ${HOST}:${port}`, async () => {
      const r = await tcpProbe(HOST, port);
      if (!r.ok) throw new Error(r.detail);
      return `${r.detail} w ${r.ms} ms`;
    });
  }
  await step("HTTP PingService (MYBUS)", async () => {
    const { status, body } = await mybusGet("/PingService", 60);
    return `HTTP ${status} ${body.slice(0, 80)}`;
  });
  await step("HTTPS portal operatora", async () => {
    const { status, body } = await httpGet(`https://${HOST}/Home/GetTimetableInformation`);
    return `HTTP ${status} ${body.slice(0, 80)}`;
  });
  if (ip) {
    await step("HTTP bezpośrednio po IP", async () => {
      const { status, body } = await httpGet(
        `http://${ip}/myBusServices/SchedulesService.svc/PingService`,
        { headers: { "User-Agent": "myBusOnline", Age: "436", Host: HOST } },
      );
      return `HTTP ${status} ${body.slice(0, 80)}`;
    });
  }
  return steps;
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
      res.end(
        JSON.stringify({ ok: true, fetchedAt: new Date().toISOString(), count: vehicles.length, vehicles }),
      );
    } else if (req.url === "/api/diag") {
      const steps = await diagnose();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, host: HOST, steps }));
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
    console.error("BŁĄD:", describeError(error));
    res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: describeError(error) }));
  }
});

server.listen(8787, "127.0.0.1", () => {
  console.log("Test MYBUS działa: http://localhost:8787  (Ctrl+C kończy)");
});
