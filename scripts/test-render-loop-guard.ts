/**
 * Strażnik pętli React #185 + ogon działań w raporcie błędu.
 *
 * React przerywa pętlę anonimowym „Maximum update depth exceeded”, a stack
 * pokazuje tylko komponent, nie efekt. `guardEffect` zbiera dowód, który
 * efekt odpala się zbyt często, i zapisuje nazwę do diagnostyki — dzięki temu
 * kolejny raport mówi „Pętla aktualizacji w efekcie: <nazwa>”, a nie sam #185.
 */
import assert from "node:assert/strict";
import {
  clearDiagnostics,
  guardEffect,
  readActionTrace,
  readDiagnostics,
  traceAction,
} from "../src/lib/core/diagnostics";

// 1. Pojedyncze wywołania nie alarmują (normalna praca efektów).
{
  clearDiagnostics();
  for (let i = 0; i < 5; i += 1) guardEffect("Map/test-efekt");
  assert.equal(
    readDiagnostics().length,
    0,
    "kilka odpaleń efektu to normalna praca — bez fałszywego alarmu",
  );
}

// 2. Lawina wywołań (pętla) zostawia wpis z nazwą efektu.
{
  clearDiagnostics();
  for (let i = 0; i < 60; i += 1) guardEffect("Map/trasa-autobusu-po-zamknieciu");
  const entries = readDiagnostics();
  assert.ok(entries.length >= 1, "pętla zostawia wpis w diagnostyce (przeżyje przeładowanie)");
  const loopEntry = entries.find((entry) => entry.scope === "render-loop");
  assert.ok(loopEntry, "wpis ma własny scope `render-loop`");
  assert.match(
    loopEntry!.message,
    /Map\/trasa-autobusu-po-zamknieciu/,
    "raport wskazuje konkretny efekt, a nie sam numer #185",
  );
}

// 3. Zalew setek wywołań zostawia **jeden** wpis, nie setkę.
//    (Pętla generuje ~100 wywołań/s; bez ograniczenia bufor diagnostyki
//    zostałby wypchnięty przez identyczne komunikaty.)
{
  clearDiagnostics();
  for (let i = 0; i < 500; i += 1) guardEffect("Map/efekt-B");
  const loopEntries = readDiagnostics().filter((entry) => entry.scope === "render-loop");
  assert.equal(loopEntries.length, 1, "jeden wpis na wykrytą pętlę, nie 500");
}

// 4. Ogon działań: ostatnie akcje trafiają do raportu, w kolejności, bez zalewu.
{
  for (let i = 0; i < 40; i += 1) traceAction(`akcja-${i}`);
  const trace = readActionTrace();
  assert.equal(trace.length, 24, "ogon trzyma maksymalnie 24 akcje (bufor pierścieniowy)");
  assert.equal(trace[trace.length - 1].action, "akcja-39", "najnowsza akcja jest ostatnia");
  assert.equal(trace[0].action, "akcja-16", "najstarsze akcje wypadają z bufora");
}

console.log("OK: strażnik pętli #185 nazywa efekt, ogon działań przeżywa awarię");
