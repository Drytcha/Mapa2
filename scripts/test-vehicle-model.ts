/**
 * Model wozu z numeru taborowego, gdy feed go nie podaje.
 *
 * Klik w autobus pokazuje model każdego wozu: najpierw ten z feedu (GTFS-RT /
 * zbiorkom), a gdy go brak — numer taborowy z tabeli floty zweryfikowanej na
 * fototrans (stan 2026). Numery spoza listy (np. nieopublikowane eCitaro Fuel
 * Cell linii 30) zwracają `null` — wtedy etykieta modelu zostaje ukryta
 * zamiast zgadywanki. Regresja: bez inferencji karta większości wozów nie
 * miała modelu, bo feed rzadko go podaje.
 */
import assert from "node:assert/strict";
import { inferVehicleModel } from "../src/lib/engine/fleetOperators.ts";

// Model z feedu ma zawsze pierwszeństwo — nawet sprzeczny z tabelą.
assert.equal(inferVehicleModel("999", "Solaris Urbino 18"), "Solaris Urbino 18");
assert.equal(inferVehicleModel("1", "  "), "Solaris Urbino 12 Hydrogen");

// Tabela floty: przedziały i pojedyncze wyjątki w 301–352.
assert.equal(inferVehicleModel("07"), "Solaris Urbino 12 Hydrogen");
assert.equal(inferVehicleModel("45"), "Solaris Urbino 12 Hydrogen");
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

console.log("OK: model wozu z numeru taborowego, priorytet feedu i wyjątki tabeli floty");
