import { useState } from "react";
export function useLocalRoutes<T>(kind: string, valid: (value: T) => boolean) {
  const prefix = `mapa2:local-routes:v1:${kind}:`;
  const [routes, set] = useState<{ id: string; value: T }[]>(() => {
    const rows: { id: string; value: T }[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(prefix)) continue;
        try {
          const value = JSON.parse(localStorage.getItem(key) ?? "null");
          if (valid(value)) rows.push({ id: key.slice(prefix.length), value });
        } catch {
          /* Ignore malformed entries. */
        }
      }
    } catch {
      /* Browser storage unavailable. */
    }
    return rows;
  });
  function save(id: string, value: T) {
    try {
      localStorage.setItem(prefix + id, JSON.stringify(value));
      set((rows) => [{ id, value }, ...rows.filter((r) => r.id !== id)]);
      return true;
    } catch {
      return false;
    }
  }
  function remove(id: string) {
    if (!confirm("Usunąć zapis z tego urządzenia?")) return;
    try {
      localStorage.removeItem(prefix + id);
      set((rows) => rows.filter((r) => r.id !== id));
    } catch {
      alert("Nie udało się usunąć zapisu.");
    }
  }
  return { routes, save, remove };
}
