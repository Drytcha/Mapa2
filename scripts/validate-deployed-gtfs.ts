/** Waliduje rzeczywistą paczkę wdrożeniową, nie wymyślając brygad w innych wydaniach. */
import { readFileSync } from "node:fs";
import { parseArchiveBytesDirect } from "../src/lib/engine/gtfsArchiveParser";
import snapshot from "../src/data/live-duty-snapshot.json";

export async function validateGtfsArchive(bytes: Uint8Array): Promise<string[]> {
  const base = await parseArchiveBytesDirect(bytes, "build-validation", { cooperative: false });
  if (!base.routes.length || !base.rawTrips.length || !base.stops.length)
    throw new Error("GTFS nie zawiera poprawnych tras, kursów i przystanków.");
  const verified: string[] = [];
  for (const pattern of snapshot.patterns) {
    const duties = ["30-01", "30-02"].filter((code) => code in pattern.duties);
    if (!duties.length) continue;
    for (const date of pattern.dates) {
      const active = base.serviceIdsByDate.get(Number(date));
      if (!active?.has(pattern.id)) continue;
      for (const duty of duties) {
        const code = duty.replace("-", "/");
        const found = base.rawTrips.some(
          (trip) =>
            active.has(trip.serviceId) && trip.kursowkaCode === code && trip.routeShort === "30",
        );
        if (!found)
          throw new Error(
            `GTFS nie zawiera kursów linii 30 przypisanych do ${code} dla ${date} (${pattern.id}); wdrożenie zatrzymane.`,
          );
      }
      verified.push(`${date}: ${duties.join(", ")}`);
    }
  }
  return verified;
}

if (process.argv[1]?.endsWith("validate-deployed-gtfs.ts")) {
  const path = process.argv[2];
  if (!path) throw new Error("Podaj ścieżkę do archiwum GTFS.");
  const checked = await validateGtfsArchive(new Uint8Array(readFileSync(path)));
  if (checked.length)
    console.log(`Zweryfikowano kursówki 30 w ${checked.length} dniach: ${checked[0]}`);
  else
    console.warn(
      "Nie znaleziono dat zgodnych ze snapshotem 388_RS; kompletności brygad 30 nie da się potwierdzić automatycznie.",
    );
}
