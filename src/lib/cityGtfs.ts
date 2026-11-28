import catalog from "@/data/poland-gtfs-catalog.json";
import type { Bounds } from "./busStops";

export interface PolandGtfsFeed {
  id: string;
  city: string;
  name: string;
  agencies: string[];
  lat: number;
  lon: number;
  bounds: Bounds | null;
  serviceStart: string | null;
  serviceEnd: string | null;
  routeCount: number;
  stopCount: number;
  sourceUrl: string;
  licenseUrl: string | null;
  source: string | null;
  bundledFile: string | null;
}

export interface CityProfile {
  id: string;
  name: string;
  lat: number;
  lon: number;
  zoom: number;
  bounds: Bounds;
  feedUrl?: string;
  bundledFile?: string;
  agency?: string;
  serviceStart?: string | null;
  serviceEnd?: string | null;
  routeCount?: number;
  stopCount?: number;
  licenseUrl?: string | null;
  sourceUrl?: string | null;
}

const rawCatalog = catalog as {
  generatedAt: string;
  attribution: string;
  feeds: PolandGtfsFeed[];
};

function inferCityName(feed: PolandGtfsFeed): string {
  const cityNames: Record<string, string> = {
    "f-014985b430": "Białystok",
    "f-1912e9fd29": "Żyrardów · Grodzisk Mazowiecki",
    "f-c707267ada": "Jarosław",
    "f-35d9628105": "Kutno",
    "f-ee5c0c3e3e": "Trójmiasto · SKM",
    "f-98a337ecba": "Małopolska · Limanowa",
    "f-8c93dc6606": "Łódź · region",
    "f-4981b0c718": "Poznań · aglomeracja",
    "f-5b88437cfc": "Warszawa · WKD",
    "f-59bbd5befe": "Przemyśl",
    "f-e36bddb78f": "Rzeszów · PKS",
    "f-c4b7d4d286": "Lublin · region",
    "f-13c8b46238": "Wejherowo",
    "f-a311eaed6b": "Elbląg",
    "f-a0e27aeede": "Ełk",
    "f-c17ac539cf": "Gdańsk",
    "f-0410919a93": "Gdynia",
    "f-587e4a5229": "Gliwice · Rudziniec",
    "f-2a239bbb8d": "Kielce",
    "f-b69ade930f": "Kraków · Koleje Małopolskie",
    "f-1f01ac67e0": "Krosno",
    "f-5e40b50941": "Radom",
    "f-c466ae18c8": "Rzeszów",
    "f-61f309ecea": "Szczecin",
    "f-b411d91473": "Toruń",
    "f-275bc2d6b1": "Warszawa",
    "f-e9380a9ca9": "Bydgoszcz",
  };
  return cityNames[feed.id] ?? feed.city.replace(/ County$/i, "");
}

function defaultBounds(lat: number, lon: number): Bounds {
  return { south: lat - 0.28, west: lon - 0.38, north: lat + 0.28, east: lon + 0.38 };
}

export const WALBRZYCH_CITY: CityProfile = {
  id: "walbrzych",
  name: "Wałbrzych",
  lat: 50.7714,
  lon: 16.2843,
  zoom: 14,
  bounds: { south: 50.6, west: 16.07, north: 50.88, east: 16.44 },
};

export const POLAND_GTFS_FEEDS: CityProfile[] = rawCatalog.feeds.map((feed) => ({
  id: feed.id,
  name: inferCityName(feed),
  lat: feed.lat,
  lon: feed.lon,
  zoom: 13,
  bounds: feed.bounds ?? defaultBounds(feed.lat, feed.lon),
  feedUrl: feed.sourceUrl,
  bundledFile: feed.bundledFile ?? undefined,
  agency: feed.agencies.join(", ") || feed.name,
  serviceStart: feed.serviceStart,
  serviceEnd: feed.serviceEnd,
  routeCount: feed.routeCount,
  stopCount: feed.stopCount,
  licenseUrl: feed.licenseUrl,
  sourceUrl: feed.sourceUrl,
}));

export const CITY_GTFS_CATALOG_INFO = {
  generatedAt: rawCatalog.generatedAt,
  attribution: rawCatalog.attribution,
  count: POLAND_GTFS_FEEDS.length,
};

export function cityBounds(city: CityProfile): Bounds {
  return city.bounds;
}

export function isWalbrzychCity(cityId: string): boolean {
  return cityId === WALBRZYCH_CITY.id;
}
