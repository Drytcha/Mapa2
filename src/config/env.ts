// Wszystkie zmienne środowiskowe czytane WYŁĄCZNIE tutaj (dosłownie import.meta.env.VITE_*).
export const ENV = {
  staticPages: import.meta.env.VITE_STATIC_PAGES !== "0",
  osrmUrl: import.meta.env.VITE_OSRM_URL || "https://router.project-osrm.org",
  osrmProfile: sanitizeProfile(import.meta.env.VITE_OSRM_PROFILE || "driving"),
  osrmBusUrl:
    import.meta.env.VITE_OSRM_BUS_URL ||
    import.meta.env.VITE_OSRM_URL ||
    "https://router.project-osrm.org",
  walkingOsrmUrl:
    import.meta.env.VITE_WALKING_OSRM_URL || "https://routing.openstreetmap.de/routed-foot",
  nominatimUrl: import.meta.env.VITE_NOMINATIM_URL || "https://nominatim.openstreetmap.org",
  overpassUrl: import.meta.env.VITE_OVERPASS_URL || "https://overpass-api.de/api/interpreter",
  historyApiUrl: import.meta.env.VITE_HISTORY_API_URL || "",
  appName: import.meta.env.VITE_APP_NAME || "MapPlaner",
  basePath: import.meta.env.BASE_PATH || import.meta.env.NEXT_PUBLIC_BASE_PATH || "/",
} as const;

function sanitizeProfile(v: string): string {
  return /^[a-z0-9_-]+$/i.test(v) ? v : "driving";
}

export const POSITIONS_URL =
  "https://api.zbiorkom.live/api6-open/walbrzych/positions/16.00,50.55,16.60,50.95";
export const GTFS_RT_URL =
  "https://api.zbiorkom.live/api6-open/walbrzych/gtfsRealtime/default/vehiclePositions,tripUpdates";
export const STOPS_FEED_URL = "https://api.zbiorkom.live/api6-open/walbrzych/stops";
export const GTFS_PRIMARY_URL = "https://gtfs.walbrzych.eu/GTFS/ST/GTFS%20(full).zip";
export const GTFS_FALLBACK_URL = "https://api.zbiorkom.live/api6-open/walbrzych/gtfs/default";
export const FLEET_BBOX = "16.00,50.55,16.60,50.95";
export const MAP_CENTER: [number, number] = [50.7714, 16.2843];
export const MAP_BOUNDS: [[number, number], [number, number]] = [
  [50.6, 16.07],
  [50.88, 16.44],
];
