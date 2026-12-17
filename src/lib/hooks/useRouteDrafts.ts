import { useLayoutEffect, useState } from "react";

type Snapshot<T> = { id: string; value: T; updated: number };
// One key per project: creating a second line must not overwrite the first one.
const memory = new Map<string, string>();
export function useRouteDrafts<T>(
  kind: "public" | "private",
  id: string,
  value: T | null,
  valid: (candidate: T) => boolean,
) {
  const prefix = `mapa2:route-draft:v1:${kind}:`;
  const [failed, setFailed] = useState(false);
  const [records, setRecords] = useState<Snapshot<T>[]>(() => {
    const entries = new Map<string, string>();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) entries.set(key, localStorage.getItem(key) ?? "");
      }
    } catch {
      /* storage blocked */
    }
    for (const [key, data] of memory) if (key.startsWith(prefix)) entries.set(key, data);
    const rows: Snapshot<T>[] = [];
    for (const [key, data] of entries) {
      try {
        const row = JSON.parse(data);
        if (typeof row.id === "string" && key === prefix + row.id && valid(row.value))
          rows.push(row);
      } catch {
        /* ignore corrupt entry only */
      }
    }
    return rows.sort((a, b) => b.updated - a.updated);
  });
  useLayoutEffect(() => {
    if (!id || !value) return;
    const key = prefix + id;
    const row = { id, value, updated: Date.now() };
    const data = JSON.stringify(row);
    try {
      localStorage.setItem(key, data);
      memory.delete(key);
      setFailed(false);
    } catch {
      memory.set(key, data);
      setFailed(true);
    }
    setRecords((old) => [row, ...old.filter((r) => r.id !== id)]);
  }, [id, value, prefix]);
  function discard(target: string, saved?: T) {
    const key = prefix + target;
    // A late server response must never discard a newer edit.
    if (saved) {
      try {
        const data = memory.get(key) ?? localStorage.getItem(key);
        if (data && JSON.stringify(JSON.parse(data).value) !== JSON.stringify(saved)) return false;
      } catch {
        return false;
      }
    }
    memory.delete(key);
    try {
      localStorage.removeItem(key);
    } catch {
      setFailed(true);
    }
    setRecords((old) => old.filter((row) => row.id !== target));
    return true;
  }
  return {
    records,
    discard,
    notice: failed
      ? "Brak miejsca lub dostępu do pamięci. Szkic tylko w bieżącej sesji — nie odświeżaj strony."
      : "Szkic zapisany na tym urządzeniu. Nie jest opublikowany.",
  };
}
