/**
 * Model wozu z numeru taborowego, gdy feed go nie podaje.
 *
 * Klik w autobus pokazuje model każdego wozu: najpierw ten z feedu (GTFS-RT /
 * zbiorkom), a gdy go brak — numer taborowy z tabeli floty zweryfikowanej na
 * fototrans i komunikatach MZUK (stan 2026). Numery spoza listy zwracają
 * `null` — wtedy etykieta modelu zostaje ukryta zamiast zgadywanki. Regresja:
 * bez inferencji karta większości wozów nie miała modelu, bo feed rzadko go podaje.
 *
 * Druga regresja (12/2026): cała pula 01–45 była opisana jako Solaris Urbino 12
 * hydrogen, choć wodorowych Solarisów jest 20 (01–20), a od 21 wzwyż jeżdżą
 * Mercedes-Benz eCitaro fuel cell — pierwsze dwa wyjechały na linię 30 1.12.2026.
 */
import assert from "node:assert/strict";
import {
  classifyVehicleNumber,
  correctVehicleId,
  inferVehicleModel,
} from "../src/lib/engine/fleetOperators.ts";

// Model z feedu ma zawsze pierwszeństwo — nawet sprzeczny z tabelą.
assert.equal(inferVehicleModel("999", "Solaris Urbino 18"), "Solaris Urbino 18");
assert.equal(inferVehicleModel("1", "  "), "Solaris Urbino 12 Hydrogen");

// Tabela floty: przedziały i pojedyncze wyjątki w 301–352.
assert.equal(inferVehicleModel("07"), "Solaris Urbino 12 Hydrogen");
assert.equal(inferVehicleModel("20"), "Solaris Urbino 12 Hydrogen");
// Od 21 wzwyż to Mercedes-Benz eCitaro fuel cell, nie Solaris Urbino hydrogen.
for (const id of ["21", "22", "24", "30", "34"]) {
  assert.equal(
    inferVehicleModel(id),
    "Mercedes-Benz eCitaro Fuel Cell",
    `wóz ${id} to Mercedes, nie Solaris`,
  );
}
assert.equal(inferVehicleModel("46"), null);
// Flota MZUK kończy się na 34 (20 wodorowych + 14 eCitaro) — dalej nie ma eCitaro.
assert.equal(inferVehicleModel("35"), null);
assert.equal(classifyVehicleNumber("34"), "mzuk");
assert.equal(classifyVehicleNumber("35"), "other");
assert.equal(inferVehicleModel("201"), "Solaris Urbino 12");
assert.equal(inferVehicleModel("204"), "Mercedes-Benz Conecto LF");
// Diesle 201–206 to MZUK (2026-12-29); 205/206 bez widoczności w feedzie i bez
// zweryfikowanego modelu w tabeli — nie zgadujemy modelu, ale przewoźnik to MZUK.
for (let id = 201; id <= 206; id += 1) {
  assert.equal(classifyVehicleNumber(String(id)), "mzuk", `wóz ${id} to diesel MZUK`);
}
assert.equal(inferVehicleModel("205"), null);
assert.equal(inferVehicleModel("206"), null);
assert.equal(inferVehicleModel("301"), "Solaris Urbino 12");
assert.equal(inferVehicleModel("344"), "Mercedes-Benz Conecto");
assert.equal(inferVehicleModel("346"), "Mercedes-Benz eCitaro");
assert.equal(inferVehicleModel("351"), "Güleryüz Ecoline 12LF");
assert.equal(inferVehicleModel("352"), "Solaris Urbino 12");
assert.equal(inferVehicleModel("407"), "Mercedes-Benz O530G C2");
assert.equal(inferVehicleModel("503"), "Solaris Urbino 8.9 LE");

// Nienumerowe i nieznane identyfikatory nie dają modelu.
assert.equal(inferVehicleModel("bus-1"), null);
assert.equal(inferVehicleModel("9999"), null);

// Żaden numer 21+ nie może już wrócić jako Solaris wodorowy.
for (let id = 21; id <= 34; id += 1) {
  assert.doesNotMatch(
    String(inferVehicleModel(String(id))),
    /Solaris/,
    `wóz ${id} nie jest Solarisem`,
  );
}
// Klasyfikacja przewoźnika: oba wodorowe typy to MZUK, także bez słowa „hydrogen”.
assert.equal(classifyVehicleNumber("24", "Mercedes-Benz eCitaro Fuel Cell"), "mzuk");
assert.equal(classifyVehicleNumber("24"), "mzuk");

// Zamienione nadajniki GPS #26/#414 (2026-12-29): feed raportuje fizyczne
// wozy numerami pary zamienionymi miejscami, więc ingestia zamienia je z
// powrotem. Po korekcie model i przewoźnik muszą odpowiadać numerowi
// fizycznemu, nie numerowi z feedu ani modelowi z rejestru nadajnika.
assert.equal(correctVehicleId("414"), "26", "nadajnik 414 jedzie w fizycznym wozie 26");
assert.equal(correctVehicleId("26"), "414", "nadajnik 26 jedzie w fizycznym wozie 414");
assert.equal(correctVehicleId("202"), "202", "wozy spoza pary bez zmian");
assert.equal(correctVehicleId(" 414 "), "26", "korekta przycina białe znaki jak reszta ingestii");
assert.equal(
  inferVehicleModel(correctVehicleId("414")),
  "Mercedes-Benz eCitaro Fuel Cell",
  "fizyczny #26 to eCitaro, nie Citaro G z rejestru nadajnika",
);
assert.equal(inferVehicleModel(correctVehicleId("26")), "Mercedes-Benz O530G C2");
assert.equal(classifyVehicleNumber(correctVehicleId("414")), "mzuk");
assert.equal(classifyVehicleNumber(correctVehicleId("26")), "ska");

// Druga zamieniona para (2026-12-29): fizyczna #27 (MZUK eCitaro) nie
// wyjeżdża z bazy, a jej nadajnik jeździ w ŚKA #352 na brygadzie 20-01 —
// bez korekty aplikacja pokazywałaby „27" (MZUK) na kursówce ŚKA.
assert.equal(correctVehicleId("27"), "352", "nadajnik 27 jedzie w fizycznym wozie 352");
assert.equal(correctVehicleId("352"), "27", "nadajnik 352 siedzi w fizycznej 27 w bazie");
assert.equal(
  inferVehicleModel(correctVehicleId("27")),
  "Solaris Urbino 12",
  "fizyczny #352 to Solaris, nie eCitaro z nadajnika",
);
assert.equal(inferVehicleModel(correctVehicleId("352")), "Mercedes-Benz eCitaro Fuel Cell");
assert.equal(classifyVehicleNumber(correctVehicleId("27")), "ska");
assert.equal(classifyVehicleNumber(correctVehicleId("352")), "mzuk");

console.log(
  "OK: model wozu z numeru taborowego, priorytet feedu, wyjątki tabeli floty i korekty zamienionych nadajników 26/414 oraz 27/352",
);
