// Legenda wariantów linii (oficjalne litery).
const LEGENDS: Record<string, Record<string, string>> = {
  "2": { b: "Stary Lesieniec", k: "Kuźnice", v: "przez Galerię Victoria" },
  "5": { "*": "Głuszyca Górna", "^": "przez Jedlinę-Zdrój" },
  "8": { s: "Struga" },
  "18": { q: "ul. Ratuszowa / Aqua Zdrój" },
};
export function lineLegend(line: string): Record<string, string> {
  return LEGENDS[line] ?? {};
}
export function legendText(line: string, code: string | undefined): string | undefined {
  if (!code) return undefined;
  return LEGENDS[line]?.[code];
}
