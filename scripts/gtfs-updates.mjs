#!/usr/bin/env node
/**
 * gtfs-updates — pobiera paczki GTFS ze źródeł urzędowych (i luster), zapisuje
 * KAŻDĄ nową aktualizację pod własną nazwą (czas pobrania + skrót treści) i
 * prowadzi manifest do porównywania wersji. Bez zmian treści (ten sam sha256)
 * — nic nie zapisujemy.
 *
 * Źródła: linki ze starej wersji programu (2f961fc: fetch-gtfs.sh,
 * duty-operators.yml, dutyOperatorSplit.ts) + lustra ODT i zbiorkom.
 *
 * Użycie:
 *   node scripts/gtfs-updates.mjs                 # zapisz nowe wersje
 *   node scripts/gtfs-updates.mjs --dry-run       # tylko pobierz i zaraportuj
 *   node scripts/gtfs-updates.mjs --only=walbrzych-full
 *   node scripts/gtfs-updates.mjs --keep=12 --out=/tmp/x --sources-file=s.json
 *
 * Wymaga: curl, node ≥18 (fflate do walidacji zip).
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, unlinkSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Źródła GTFS: stare linki urząd + lustra. `insecure`: certyfikat *.stpl.net.pl. */
const DEFAULT_SOURCES = [
  {
    id: "walbrzych-full",
    url: "https://gtfs.walbrzych.eu/GTFS/ST/GTFS%20(full).zip",
    origin: "Urząd — gtfs.walbrzych.eu, paczka pełna (główna w starej apce)",
    insecure: true,
  },
  {
    id: "walbrzych-st",
    url: "https://gtfs.walbrzych.eu/GTFS/ST/GTFS.zip",
    origin: "Urząd — gtfs.walbrzych.eu, wariant publiczny",
    insecure: true,
  },
  {
    id: "ska-full",
    url: "https://gtfs.walbrzych.eu/GTFS/ST/1%20-%20SKA/GTFS%20(full).zip",
    origin: "Urząd — Śląskie Konsorcjum Autobusowe (osobna paczka)",
    insecure: true,
  },
  {
    id: "mzuk-full",
    url: "https://gtfs.walbrzych.eu/GTFS/ST/2%20-%20MZUK/GTFS%20(full).zip",
    origin: "Urząd — MZUK (osobna paczka)",
    insecure: true,
  },
  {
    id: "odt-muzk",
    url: "https://api.odt.org.pl/feed/19/MUZK.zip",
    origin: "ODT — katalog otwartych danych (mirrUrząd MZUK)",
    insecure: false,
  },
  {
    id: "odt-ska",
    url: "https://api.odt.org.pl/feed/20/SKA.zip",
    origin: "ODT — katalog otwartych danych (mirror ŚKA)",
    insecure: false,
  },
  {
    id: "zbiorkom-default",
    url: "https://api.zbiorkom.live/api6-open/walbrzych/gtfs/default",
    origin: "zbiorkom.live — skompilowany rozkład (fallback apki)",
    insecure: false,
  },
  {
    id: "zbiorkom-ska",
    url: "https://api.zbiorkom.live/api6-open/walbrzych/gtfs/ska",
    origin: "zbiorkom.live — skompilowany rozkład ŚKA",
    insecure: false,
  },
];

const REQUIRED = ["routes.txt", "stops.txt", "trips.txt", "stop_times.txt"];

function parseArgs(argv) {
  const opts = { dryRun: false, keep: 8, out: join(ROOT, "gtfs-updates"), only: null, sourcesFile: null, strict: false };
  for (const a of argv) {
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--strict") opts.strict = true;
    else if (a.startsWith("--keep=")) opts.keep = Math.max(1, Number(a.slice(7)) || 8);
    else if (a.startsWith("--out=")) opts.out = resolve(ROOT, a.slice(6));
    else if (a.startsWith("--only=")) opts.only = a.slice(7);
    else if (a.startsWith("--sources-file=")) opts.sourcesFile = resolve(ROOT, a.slice(15));
    else {
      console.error(`Nieznana flaga: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

/** Walidacja zip + zliczenie kluczowych plików (bez wyciągania ogromnych). */
function inspectGtfs(buf) {
  const files = unzipSync(buf, {
    filter: (f) => REQUIRED.includes(f.name) || f.name === "calendar.txt",
  });
  for (const req of REQUIRED) {
    if (!files[req] || files[req].length === 0) throw new Error(`brak lub pusty ${req}`);
  }
  const countRows = (name) => {
    const data = files[name];
    if (!data) return null;
    const text = new TextDecoder().decode(data);
    let lines = 0;
    let last = "";
    for (const ch of text) if (ch === "\n") lines++;
    if (text.length && text[text.length - 1] !== "\n") lines++;
    void last;
    return Math.max(0, lines - 1); // bez nagłówka
  };
  return {
    routes: countRows("routes.txt"),
    stops: countRows("stops.txt"),
    trips: countRows("trips.txt"),
    stopTimes: countRows("stop_times.txt"),
    calendar: countRows("calendar.txt"),
  };
}

function curlDownload(url, { insecure }, dest, headerDest) {
  const args = ["-fsSL", "--retry", "2", "--retry-delay", "1", "--connect-timeout", "15", "--max-time", "180", "-D", headerDest, "-o", dest];
  if (insecure) args.push("-k");
  args.push(url);
  execFileSync("curl", args, { stdio: ["ignore", "ignore", "pipe"] });
}

function parseHeaders(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    if (key === "last-modified" || key === "etag") out[key] = line.slice(idx + 1).trim();
  }
  return out;
}

function loadManifest(outDir) {
  const p = join(outDir, "manifest.json");
  if (!existsSync(p)) return { updated: null, sources: {} };
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return { updated: null, sources: {} };
  }
}

function pruneOld(outDir, sourceId, keep) {
  const dir = join(outDir, sourceId);
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".zip"))
    .sort(); // nazwy rosnąco z czasem → najstarsze pierwsze
  const removed = [];
  while (files.length > keep) {
    const victim = files.shift();
    unlinkSync(join(dir, victim));
    removed.push(victim);
  }
  return removed;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  let sources = DEFAULT_SOURCES;
  if (opts.sourcesFile) {
    sources = JSON.parse(readFileSync(opts.sourcesFile, "utf8"));
  }
  if (opts.only) sources = sources.filter((s) => s.id === opts.only);

  const manifest = loadManifest(opts.out);
  mkdirSync(opts.out, { recursive: true });

  const summary = [];
  let failures = 0;

  for (const src of sources) {
    const tmp = join(opts.out, `.${src.id}.download`);
    const hdr = join(opts.out, `.${src.id}.headers`);
    try {
      curlDownload(src.url, src, tmp, hdr);
    } catch (e) {
      failures++;
      console.log(`✗ ${src.id}: pobranie nieudane (${String(e.message || e).slice(0, 120)})`);
      summary.push({ id: src.id, status: "error" });
      continue;
    }
    try {
      const buf = readFileSync(tmp);
      const sha = sha256(buf);
      const headers = parseHeaders(readFileSync(hdr, "utf8"));
      const prev = manifest.sources[src.id];
      const latest = prev?.versions?.[0];
      if (latest && latest.sha256 === sha) {
        const removedNow = opts.dryRun ? [] : pruneOld(opts.out, src.id, opts.keep);
        for (const r of removedNow) {
          const hit = (manifest.sources[src.id]?.versions ?? []).find((v) => v.name === r);
          if (hit) hit.pruned = true;
        }
        console.log(`= ${src.id}: bez zmian (ostatnia wersja ${latest.name})${removedNow.length ? `, przycięto starszych: ${removedNow.length}` : ""}`);
        summary.push({ id: src.id, status: "unchanged", version: latest.name });
        continue;
      }
      let stats;
      try {
        stats = inspectGtfs(buf);
      } catch (e) {
        failures++;
        console.log(`✗ ${src.id}: paczka nieprawidłowa — ${e.message}`);
        summary.push({ id: src.id, status: "invalid" });
        continue;
      }
      const fetchedAt = new Date().toISOString();
      const name = `${fetchedAt.replace(/[:.]/g, "-")}_${sha.slice(0, 8)}.zip`;
      const entry = {
        name,
        sha256: sha,
        bytes: buf.length,
        fetchedAt,
        lastModified: headers["last-modified"] ?? null,
        etag: headers.etag ?? null,
        url: src.url,
        origin: src.origin,
        stats,
        pruned: false,
      };
      if (opts.dryRun) {
        console.log(`~ ${src.id}: NOWA wersja ${name} (${(buf.length / 1024).toFixed(0)} kB) — dry-run, nie zapisuję`);
        summary.push({ id: src.id, status: "new-dry", version: name });
        continue;
      }
      const dir = join(opts.out, src.id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, name), buf);
      const versions = [entry, ...(prev?.versions ?? [])];
      const removed = pruneOld(opts.out, src.id, opts.keep);
      for (const r of removed) {
        const hit = versions.find((v) => v.name === r);
        if (hit) hit.pruned = true;
      }
      manifest.sources[src.id] = { url: src.url, origin: src.origin, versions };
      console.log(`+ ${src.id}: zapisano ${name} (routes=${stats.routes} trips=${stats.trips} stops=${stats.stops})${removed.length ? `, usunięto starszych: ${removed.length}` : ""}`);
      summary.push({ id: src.id, status: "new", version: name });
    } finally {
      try { unlinkSync(tmp); } catch { /* już usunięte */ }
      try { unlinkSync(hdr); } catch { /* już usunięte */ }
    }
  }

  if (!opts.dryRun) {
    manifest.updated = new Date().toISOString();
    writeFileSync(join(opts.out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  }

  const news = summary.filter((s) => s.status === "new").length;
  console.log(`\nPodsumowanie: ${news} nowych wersji, ${summary.filter((s) => s.status === "unchanged").length} bez zmian, ${failures} błędów.`);
  if (opts.strict && failures > 0) process.exit(1);
}

main();
