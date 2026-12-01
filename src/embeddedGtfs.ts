/**
 * Wbudowana, oficjalna paczka GTFS Wałbrzycha — wariant "GTFS (full).zip".
 *
 * Wariant publiczny (`GTFS/ST/GTFS.zip`) NIE zawiera linii 30 (brygady 30/01 i 30/02
 * od 1 grudnia) ani linii planistycznych S1–S4. Dlatego do aplikacji trafia
 * wyłącznie paczka "full".
 *
 * Wcześniej ten moduł podmieniał globalny `window.fetch` regexem na adres
 * `data/walbrzych-gtfs.zip`. Każdy inny kod, który przypadkiem pobierał ten sam
 * adres, dostawał wtedy cicho inne bajty, a podmiana żyła do końca sesji.
 * Teraz rejestrujemy adres w jednym, jawnym miejscu (`bundledArchive`), a
 * `gtfsStore` pyta o niego wprost.
 */
import { setBundledGtfsUrl } from "./lib/engine/bundledArchive";

// The deployment workflow supplies this archive. A local checkout may not have it;
// in that case the regular GTFS fallback and the saved stop snapshot still work.
const embeddedArchives = import.meta.glob<string>("./assets/walbrzych-gtfs.zip", {
  eager: true,
  query: "?url",
  import: "default",
});
const embeddedGtfsUrl = embeddedArchives["./assets/walbrzych-gtfs.zip"];

export function installEmbeddedGtfs(): void {
  if (embeddedGtfsUrl) setBundledGtfsUrl(embeddedGtfsUrl);
}
