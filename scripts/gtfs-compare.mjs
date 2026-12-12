#!/usr/bin/env node
/**
 * gtfs-compare — porównuje dwie paczki GTFS (np. dwie aktualizacje z
 * gtfs-updates/) i raportuje, co się zmieniło: liczby wierszy, dodane/usunięte
 * linie, przystanki, kursy, usługi (calendar) oraz kursy o zmienionej liczbie
 * przystanków.
 *
 * Użycie:
 *   node scripts/gtfs-compare.mjs gtfs-updates/walbrzych-full/A.zip gtfs-updates/walbrzych-full/B.zip
 *   npm run gtfs:compare -- A.zip B.zip
 */
import { readFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import { unzipSync } from "fflate";

/** Prosty parser CSV GTFS (cudzysłowy, przecinki, nowe linie w polu). */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function loadGtfs(path) {
  const buf = readFileSync(path);
  const files = unzipSync(buf, { filter: (f) => f.name.endsWith(".txt") });
  const out = {};
  for (const [name, data] of Object.entries(files)) {
    out[name] = new TextDecoder().decode(data);
  }
  return out;
}

function table(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { header: [], rows: [] };
  const header = rows[0];
  const body = rows.slice(1).filter((r) => r.some((c) => c !== ""));
  return { header, rows: body };
}

function keyed(text, keyName) {
  const { header, rows } = table(text);
  const ki = header.indexOf(keyName);
  if (ki < 0) return new Map();
  const map = new Map();
  for (const r of rows) map.set(r[ki], r);
  return { header, map };
}

function rowStr(header, row) {
  return header.map((h, i) => `${h}=${row[i] ?? ""}`).join(" | ");
}

function diffKeys(aMap, bMap) {
  const added = [...bMap.keys()].filter((k) => !aMap.has(k));
  const removed = [...aMap.keys()].filter((k) => !bMap.has(k));
  const changed = [...bMap.keys()].filter(
    (k) => aMap.has(k) && aMap.get(k).join("\u0001") !== bMap.get(k).join("\u0001"),
  );
  return { added, removed, changed };
}

function firstField(line) {
  // Pole pierwsze (trip_id) z obsługą cudzysłowów — do stop_times bez pełnego parsowania.
  if (line.startsWith('"')) {
    let i = 1;
    let out = "";
    while (i < line.length) {
      if (line[i] === '"') {
        if (line[i + 1] === '"') { out += '"'; i += 2; continue; }
        break;
      }
      out += line[i]; i++;
    }
    return out;
  }
  const c = line.indexOf(",");
  return c < 0 ? line : line.slice(0, c);
}

function stopTimesProfile(text) {
  const lines = text.split("\n");
  const perTrip = new Map();
  let total = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    total++;
    const trip = firstField(line);
    perTrip.set(trip, (perTrip.get(trip) ?? 0) + 1);
  }
  return { total, perTrip };
}

const SAMPLE = 10;
function printSample(label, keys, wrapA, wrapB) {
  if (!keys.length) return;
  const mapA = wrapA?.map;
  const mapB = wrapB?.map;
  const header = wrapA?.header ?? wrapB?.header ?? [];
  console.log(`  ${label} (${keys.length}${keys.length > SAMPLE ? `, pokazuję ${SAMPLE}` : ""}):`);
  for (const k of keys.slice(0, SAMPLE)) {
    const row = mapA?.get(k) ?? mapB?.get(k);
    const which = mapA?.has(k) ? "A:" : "B:";
    console.log(`    ${which} ${k}${row ? ` — ${rowStr(header, row)}` : ""}`);
  }
}

function main() {
  const [aPath, bPath] = process.argv.slice(2);
  if (!aPath || !bPath) {
    console.error("Użycie: node scripts/gtfs-compare.mjs <paczkA.zip> <paczkB.zip>");
    process.exit(2);
  }
  const A = loadGtfs(resolve(aPath));
  const B = loadGtfs(resolve(bPath));

  console.log(`PORÓWNANIE PACZEK GTFS`);
  console.log(`  A: ${basename(aPath)}`);
  console.log(`  B: ${basename(bPath)}\n`);

  //1. Tabela liczności.
  console.log(`PLIK                WIERSZE A → B (Δ)`);
  const names = [...new Set([...Object.keys(A), ...Object.keys(B)])].sort();
  for (const name of names) {
    const ca = A[name] ? table(A[name]).rows.length : null;
    const cb = B[name] ? table(B[name]).rows.length : null;
    const d = ca !== null && cb !== null ? cb - ca : null;
    console.log(`  ${name.padEnd(20)} ${String(ca ?? "—").padStart(7)} → ${String(cb ?? "—").padStart(7)}${d ? ` (${d > 0 ? "+" : ""}${d})` : ""}`);
  }

  //2. Kluczowe encje.
  const sections = [
    ["routes.txt", "route_id", "LINIE"],
    ["stops.txt", "stop_id", "PRZYSTANKI"],
    ["trips.txt", "trip_id", "KURSY"],
    ["calendar.txt", "service_id", "USŁUGI (dni)"],
    ["agency.txt", "agency_id", "OPERATORZY"],
  ];
  for (const [file, key, label] of sections) {
    if (!A[file] && !B[file]) continue;
    const a = A[file] ? keyed(A[file], key) : { header: [], map: new Map() };
    const b = B[file] ? keyed(B[file], key) : { header: [], map: new Map() };
    const { added, removed, changed } = diffKeys(a.map, b.map);
    if (!added.length && !removed.length && !changed.length) {
      console.log(`\n${label}: bez zmian (${a.map.size} poz.)`);
      continue;
    }
    console.log(`\n${label}: +${added.length} nowych, -${removed.length} usuniętych, ~${changed.length} zmodyfikowanych (A=${a.map.size}, B=${b.map.size})`);
    printSample("dodane", added, a, b);
    printSample("usunięte", removed, a, b);
    printSample("zmienione", changed, a, b);
  }

  //3. stop_times: które kursy zmieniły liczbę przystanków.
  if (A["stop_times.txt"] && B["stop_times.txt"]) {
    const pa = stopTimesProfile(A["stop_times.txt"]);
    const pb = stopTimesProfile(B["stop_times.txt"]);
    const trips = new Set([...pa.perTrip.keys(), ...pb.perTrip.keys()]);
    const changedTrips = [...trips].filter((t) => (pa.perTrip.get(t) ?? 0) !== (pb.perTrip.get(t) ?? 0));
    console.log(
      `\nPRZEBIEGI (stop_times): ${pa.total} → ${pb.total} wierszy (${pb.total - pa.total >= 0 ? "+" : ""}${pb.total - pa.total}); kursy o zmienionej liczbie przystanków: ${changedTrips.length}`,
    );
    for (const t of changedTrips.slice(0, SAMPLE)) {
      console.log(`    ${t}: ${pa.perTrip.get(t) ?? 0} → ${pb.perTrip.get(t) ?? 0} przystanków`);
    }
  }

  console.log(`\nKoniec porównania.`);
}

main();
