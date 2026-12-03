/** Optional diagnostic: npx tsx scripts/test-real-schedule-inference.ts feed.zip positions.json */
import { readFileSync } from "node:fs";
import { parseArchiveBytesDirect } from "../src/lib/engine/gtfsArchiveParser";
import { inferScheduledDestination } from "../src/lib/engine/gtfsStore";
import type { LiveBusVehicle } from "../src/lib/types";

const [feedPath, positionsPath] = process.argv.slice(2);
if (!feedPath || !positionsPath) throw new Error("Podaj GTFS ZIP i JSON pozycji GPS");
const base = await parseArchiveBytesDirect(new Uint8Array(readFileSync(feedPath)), "diagnostic", {
  cooperative: false,
});
const data = JSON.parse(readFileSync(positionsPath, "utf8"));
// Potwierdzone etykiety ze zrzutu użytkownika, a nie składanie linii z surowym sygnałem.
const knownDuties: Record<string, string> = {
  "322": "12/01",
  "340": "2/04",
  "302": "5/03",
  "352": "5/04",
  "350": "5/06",
  "5": "5/10",
};
for (const [id, duty] of Object.entries(knownDuties)) {
  const p = data.positions.find((row: { vehicle?: { id?: string } }) => row.vehicle?.id === id);
  if (!p) continue;
  const bus = {
    vehicleId: id,
    routeName: p.routeName,
    dutyCode: duty,
    dutyStatus: "confirmed",
    headsign: p.headsign,
    upcomingStops: p.upcomingStops ?? [],
    lat: p.location[1],
    lon: p.location[0],
    timestamp: p.timestamp,
    delaySeconds: (p.delay ?? 0) / 1000,
  } as LiveBusVehicle;
  console.log(
    `::notice title=Schedule inference ${id}::${JSON.stringify({ duty, route: bus.routeName, inferred: inferScheduledDestination(base, bus), headsign: bus.headsign, stops: bus.upcomingStops.length })}`,
  );
}
