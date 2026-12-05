/** Przejazdy techniczne wyłączone z historii i analityki, nie z mapy ani kursówek. */
export const HISTORY_EXCLUDED_ROUTES = ["PRZ", "WY", "ZJ"] as const;

export function isExcludedHistoryRoute(line: string | null | undefined): boolean {
  const normalized = (line ?? "").trim().toUpperCase();
  return HISTORY_EXCLUDED_ROUTES.some((code) => code === normalized);
}

/** Column must be a trusted literal from our SQL, never input from a request. */
export function historyRouteSql(column: "line" | "s.line"): string {
  return `UPPER(TRIM(${column})) NOT IN (${HISTORY_EXCLUDED_ROUTES.map((code) => `'${code}'`).join(", ")})`;
}
