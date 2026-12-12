const KEY = "mapplaner.favorites.v1";
export interface Favorites {
  stops: string[];
  lines: string[];
  buses: string[];
}
export function loadFavorites(): Favorites {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Favorites;
  } catch {
    /* ignore */
  }
  return { stops: [], lines: [], buses: [] };
}
export function saveFavorites(f: Favorites): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(f));
  } catch {
    /* ignore */
  }
}
export function toggleFavorite(kind: keyof Favorites, id: string): Favorites {
  const f = loadFavorites();
  const list = f[kind];
  f[kind] = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  saveFavorites(f);
  return f;
}
