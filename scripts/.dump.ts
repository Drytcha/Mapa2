import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const zip = "src/assets/walbrzych-gtfs.zip";
execSync(`bash scripts/fetch-gtfs.sh ${zip} data/fallback/walbrzych-gtfs.zip`, { stdio: "inherit" });
const stops = execSync(`unzip -p ${zip} stops.txt`, { encoding: "utf8" });
console.log(stops.split("\n").slice(0, 3).join("\n"));
writeFileSync("/tmp/stops.txt", stops);
