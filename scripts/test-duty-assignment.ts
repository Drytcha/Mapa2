import assert from "node:assert/strict";
import { dutyLabel } from "../src/lib/engine/brigadeVerification";
import { unambiguousDutyAssignments } from "../src/lib/engine/dutyAssignment";

type Candidate = { bus: string; duty: string; score: number };
const assign = (pairs: Candidate[]) =>
  unambiguousDutyAssignments(
    pairs,
    (p) => p.bus,
    (p) => p.duty,
    (p) => p.score,
  );
const a = { bus: "10", duty: "C/04", score: 100 };
const b = { bus: "18", duty: "C/04", score: 100 };
const second = { bus: "18", duty: "8/04", score: 90 };
assert.deepEqual(
  assign([a, b, second]),
  [],
  "remis nie może przypisywać brygady po numerze wozu ani drugiego wyboru",
);
assert.deepEqual(
  assign([{ ...a, score: 120 }, { ...b, score: 99 }, second]),
  [{ ...a, score: 120 }],
  "przegrany nie dostaje zastępczej brygady",
);
assert.deepEqual(
  assign([a, { ...second, bus: "10", score: 100 }]),
  [],
  "równie dobre brygady dla wozu pozostają nierozstrzygnięte",
);
assert.deepEqual(
  assign([a, { ...b, score: 99 }]),
  [],
  "niewielka różnica nie rozstrzyga konfliktu",
);
const independent = { bus: "16", duty: "2/08", score: 90 };
assert.deepEqual(assign([a, independent]), [a, independent]);
assert.deepEqual(
  assign([independent, b, a]),
  [independent],
  "kolejność danych nie rozstrzyga remisu",
);
console.log("OK: niejednoznaczne brygady i konflikty wozów nie dostają losowego przydziału");

assert.equal(dutyLabel({ dutyStatus: "confirmed", dutyCode: "03", brigade: "03" }).code, null);
assert.equal(
  dutyLabel({ dutyStatus: "confirmed", dutyCode: "18/03", brigade: "03" }).code,
  "18/03",
);
assert.equal(dutyLabel({ dutyStatus: "unresolved", dutyCode: "8/02", brigade: "02" }).code, null);
