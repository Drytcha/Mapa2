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
import { classifyVehicleNumber, inferVehicleModel } from "../src/lib/engine/fleetOperators.ts";

// Model z feedu ma zawsze pierwszeństwo — nawet sprzeczny z tabelą.
assert.equal(inferVehicleModel("999", "Solaris Urbino 18"), "Solaris Urbino 18");
assert.equal(inferVehicleModel("1", "  "), "Solaris Urbino 12 Hydrogen");

// Tabela floty: przedziały i pojedyncze wyjątki w 301–352.
assert.equal(inferVehicleModel("07"), "Solaris Urbino 12 Hydrogen");
assert.equal(inferVehicleModel("20"), "Solaris Urbino 12 Hydrogen");
// Od 21 wzwyż to Mercedes-Benz eCitaro fuel cell, nie Solaris Urbino hydrogen.
for (const id of ["21", "22", "24", "30", "34", "45"]) {
  assert.equal(
    inferVehicleModel(id),
    "Mercedes-Benz eCitaro Fuel Cell",
    `wóz ${id} to Mercedes, nie Solaris`,
  );
}
assert.equal(inferVehicleModel("46"), null);
assert.equal(inferVehicleModel("201"), "Solaris Urbino 12");
assert.equal(inferVehicleModel("204"), "Mercedes-Benz Conecto LF");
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
for (let id = 21; id <= 45; id += 1) {
  assert.doesNotMatch(
    String(inferVehicleModel(String(id))),
    /Solaris/,
    `wóz ${id} nie jest Solarisem`,
  );
}
// Klasyfikacja przewoźnika: oba wodorowe typy to MZUK, także bez słowa „hydrogen”.
assert.equal(classifyVehicleNumber("24", "Mercedes-Benz eCitaro Fuel Cell"), "mzuk");
assert.equal(classifyVehicleNumber("24"), "mzuk");

console.log("OK: model wozu z numeru taborowego, priorytet feedu i wyjątki tabeli floty");
