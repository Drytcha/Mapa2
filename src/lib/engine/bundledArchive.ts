/**
 * Adres paczki GTFS zapakowanej w bundle (patrz `src/embeddedGtfs.ts`).
 *
 * Trzymamy go w osobnym, bezstanowym module, żeby `gtfsStore` mógł po niego
 * sięgnąć bez importu `import.meta.glob` (ten nie istnieje w Node, a testy
 * `tsx` importują `gtfsStore` bezpośrednio).
 */
let bundledGtfsUrl: string | null = null;

export function setBundledGtfsUrl(url: string | null): void {
  bundledGtfsUrl = url;
}

export function getBundledGtfsUrl(): string | null {
  return bundledGtfsUrl;
}
