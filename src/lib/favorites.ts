import type { LiveBusVehicle } from "./types";
import { readStorageJson, writeStorageJson } from "./core/time";

export interface FavoriteBusItem {
  vehicleId: string;
  routeName: string;
  operatorName: string;
  lat: number;
  lon: number;
  lastSeen: number;
}

export interface FavoriteLineItem {
  shortName: string;
  longName: string;
  color: string;
  textColor?: string;
}

const FAVORITE_BUSES_KEY = "mapplaner.favorite-buses.v1";
const FAVORITE_LINES_KEY = "mapplaner.favorite-lines.v1";

export function favoriteBusFromLive(bus: LiveBusVehicle): FavoriteBusItem {
  return {
    vehicleId: bus.vehicleId,
    routeName: bus.routeName,
    operatorName: bus.operatorName,
    lat: bus.lat,
    lon: bus.lon,
    lastSeen: bus.timestamp,
  };
}

export function loadFavoriteBuses(): FavoriteBusItem[] {
  const value = readStorageJson<unknown>(FAVORITE_BUSES_KEY);
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is FavoriteBusItem => {
    if (!entry || typeof entry !== "object") return false;
    const item = entry as Partial<FavoriteBusItem>;
    return typeof item.vehicleId === "string" &&
      typeof item.routeName === "string" &&
      typeof item.operatorName === "string" &&
      Number.isFinite(item.lat) &&
      Number.isFinite(item.lon) &&
      Number.isFinite(item.lastSeen);
  }).slice(0, 100);
}

export function saveFavoriteBuses(items: FavoriteBusItem[]): boolean {
  return writeStorageJson(FAVORITE_BUSES_KEY, items.slice(-100));
}

export function loadFavoriteLines(): FavoriteLineItem[] {
  const value = readStorageJson<unknown>(FAVORITE_LINES_KEY);
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is FavoriteLineItem => {
    if (!entry || typeof entry !== "object") return false;
    const item = entry as Partial<FavoriteLineItem>;
    return typeof item.shortName === "string" &&
      typeof item.longName === "string" &&
      typeof item.color === "string";
  }).slice(0, 100);
}

export function saveFavoriteLines(items: FavoriteLineItem[]): boolean {
  return writeStorageJson(FAVORITE_LINES_KEY, items.slice(-100));
}
