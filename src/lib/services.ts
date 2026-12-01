import {
  BASE_PATH,
  NOMINATIM_URL,
  OSRM_BUS_URL,
  OSRM_PROFILE,
  OSRM_URL,
  OVERPASS_URL as OVERPASS_API_URL,
  WALKING_OSRM_URL,
} from "../config/env";

/** Strip a trailing slash so callers can append `"/route/…"` safely. */
const stripTrailingSlash = (value: string) => value.replace(/\/+$/, "");

export const ROUTING_URL = stripTrailingSlash(OSRM_URL);
export const ROUTING_PROFILE = OSRM_PROFILE;
export const BUS_ROUTING_URL = stripTrailingSlash(OSRM_BUS_URL);
// This must point to an OSRM instance built with a pedestrian profile.
export const WALKING_ROUTING_URL = stripTrailingSlash(WALKING_OSRM_URL);
export const GEOCODING_URL = stripTrailingSlash(NOMINATIM_URL);
export const OVERPASS_URL = stripTrailingSlash(OVERPASS_API_URL);

export function assetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, "");
  if (typeof document !== "undefined" && document.baseURI) {
    return new URL(clean, document.baseURI).toString();
  }
  return `${BASE_PATH}/`.replace(/\/{2,}/g, "/") + clean;
}

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";

export interface TileSource {
  base: string;
  labels?: string;
  attribution: string;
  printAttribution: string;
  maxZoom: number;
}

const OSM_LIGHT: TileSource = {
  base: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  printAttribution: "Mapa i dane: © OpenStreetMap contributors. openstreetmap.org/copyright",
  maxZoom: 19,
};

export const TILES: Record<"osm" | "light" | "dark" | "satellite", TileSource> = {
  /** Legacy id kept for stored preferences; renders the same tiles as "light". */
  osm: OSM_LIGHT,
  light: OSM_LIGHT,
  dark: {
    base: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    printAttribution: "Mapa i dane: © OpenStreetMap contributors. openstreetmap.org/copyright",
    maxZoom: 19,
  },
  satellite: {
    base: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
    labels: `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`,
    attribution: "Tiles &copy; Esri, Maxar, Earthstar Geographics, GIS User Community",
    printAttribution: "Mapa: Esri, Maxar, Earthstar Geographics, GIS User Community.",
    maxZoom: 18,
  },
};
