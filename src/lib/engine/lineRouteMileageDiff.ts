/**
 * Porównanie długości tras linii przed poprawkami (surowy GTFS `originalPath`)
 * i po poprawkach Planisty (aktywna ścieżka `path` / `line-route-overrides.json`).
 *
 * Moduł jest czysty (brak zależności od DOM ani stanu globalnego), dzięki czemu
 * może być używany zarówno w panelu edytora linii, jak i w testach jednostkowych.
 */
import { polylineLengthMeters } from "../core/spatial";
import type { LineEntry } from "./lineRoutes";
import type { LineRouteOverride, OverrideScope } from "./lineRouteOverrides";

export interface LineVariantMileageDiff {
  lineShort: string;
  lineColor: string;
  lineTextColor: string;
  variantKey: string;
  directionId: number;
  firstStop: string;
  lastStop: string;
  scope: OverrideScope;
  /** true = brak kształtu GTFS (`shapes.txt`); „przed” jest łamaną po przystankach. */
  approximateOriginal: boolean;
  /** Długość oryginalnej trasy GTFS (przed zmianą), metry. */
  beforeMeters: number;
  /** Długość poprawionej trasy (po zmianie), metry. */
  afterMeters: number;
  /** `afterMeters - beforeMeters`, metry. */
  diffMeters: number;
  /** Różnica procentowa względem `beforeMeters` (`null`, gdy `beforeMeters === 0`). */
  diffPct: number | null;
  /** Liczba wszystkich kursów wariantu w feedzie. */
  tripCount: number;
  /** Liczba kursów wariantu w dniu odniesienia (dzień roboczy). */
  refCount: number;
  /** Dzienna różnica w metrach (`diffMeters * refCount`). */
  dailyBeforeMeters: number;
  dailyAfterMeters: number;
  dailyDiffMeters: number;
}

export interface LineMileageDiffSummary {
  lineShort: string;
  lineColor: string;
  lineTextColor: string;
  variantCount: number;
  beforeMeters: number;
  afterMeters: number;
  diffMeters: number;
  diffPct: number | null;
  refTrips: number;
  dailyBeforeMeters: number;
  dailyAfterMeters: number;
  dailyDiffMeters: number;
  approximateCount: number;
  variants: LineVariantMileageDiff[];
}

export interface UnmatchedOverrideMileage {
  override: LineRouteOverride;
  afterMeters: number;
}

export interface LineRouteMileageReport {
  variants: LineVariantMileageDiff[];
  lines: LineMileageDiffSummary[];
  unmatchedOverrides: UnmatchedOverrideMileage[];
  modifiedVariantCount: number;
  modifiedLineCount: number;
  approximateCount: number;
  totalBeforeMeters: number;
  totalAfterMeters: number;
  totalDiffMeters: number;
  totalDiffPct: number | null;
  totalRefTrips: number;
  totalDailyBeforeMeters: number;
  totalDailyAfterMeters: number;
  totalDailyDiffMeters: number;
}

function matchesStopCoords(
  path: readonly [number, number][],
  stops: readonly { lat: number; lon: number }[],
): boolean {
  if (path.length < 2 || path.length !== stops.length) return false;
  for (let i = 0; i < path.length; i++) {
    if (Math.abs(path[i][0] - stops[i].lat) > 1e-6 || Math.abs(path[i][1] - stops[i].lon) > 1e-6) {
      return false;
    }
  }
  return true;
}

function pct(diffMeters: number, beforeMeters: number): number | null {
  if (!Number.isFinite(beforeMeters) || beforeMeters <= 0) return null;
  return (diffMeters / beforeMeters) * 100;
}

/**
 * Buduje raport różnic kilometrów między surowym GTFS a aktywnymi korektami Planisty.
 *
 * Dla nadpisań kierunkowych (`__DIR_0__` / `__DIR_1__`) porównywany jest każdy
 * aktywny wariant w tym kierunku, który dziedziczy wspólną trasę — dzięki temu
 * widać dokładną zmianę każdego wariantu oraz łączny wpływ dzienny na liczbę kursów.
 */
export function buildLineRouteMileageReport(
  entries: readonly LineEntry[],
  allOverrides: readonly LineRouteOverride[],
): LineRouteMileageReport {
  const variants: LineVariantMileageDiff[] = [];
  const linesMap = new Map<string, LineMileageDiffSummary>();
  const matchedLineKeys = new Set<string>();
  const matchedExactOverrideKeys = new Set<string>();

  for (const entry of entries) {
    for (const variant of entry.variants) {
      if (!variant.customized) continue;
      // Jeśli `originalPath` i `path` to ta sama tablica (np. brak shapes i fallback),
      // porównanie nadal ma sens numerycznie (diff = 0), więc liczymy ją jawnie.
      const beforeMeters = polylineLengthMeters(variant.originalPath);
      const afterMeters = Number.isFinite(variant.lengthMeters)
        ? variant.lengthMeters
        : polylineLengthMeters(variant.path);
      const diffMeters = afterMeters - beforeMeters;
      const scope: OverrideScope = variant.customScope ?? "variant";
      const refCount = Math.max(0, variant.refCount || 0);
      const approximateOriginal = matchesStopCoords(
        variant.originalPath,
        variant.orderedStopCoords,
      );

      const row: LineVariantMileageDiff = {
        lineShort: entry.shortName,
        lineColor: entry.color,
        lineTextColor: entry.textColor,
        variantKey: variant.key,
        directionId: variant.directionId,
        firstStop: variant.firstStop,
        lastStop: variant.lastStop,
        scope,
        approximateOriginal,
        beforeMeters,
        afterMeters,
        diffMeters,
        diffPct: pct(diffMeters, beforeMeters),
        tripCount: variant.tripCount,
        refCount,
        dailyBeforeMeters: beforeMeters * refCount,
        dailyAfterMeters: afterMeters * refCount,
        dailyDiffMeters: diffMeters * refCount,
      };
      variants.push(row);

      const lineKey = entry.shortName.toUpperCase();
      matchedLineKeys.add(lineKey);
      matchedExactOverrideKeys.add(`${lineKey}::${variant.key}`);

      const existing = linesMap.get(lineKey);
      if (existing) {
        existing.variantCount += 1;
        existing.beforeMeters += beforeMeters;
        existing.afterMeters += afterMeters;
        existing.diffMeters += diffMeters;
        existing.diffPct = pct(existing.diffMeters, existing.beforeMeters);
        existing.refTrips += refCount;
        existing.dailyBeforeMeters += row.dailyBeforeMeters;
        existing.dailyAfterMeters += row.dailyAfterMeters;
        existing.dailyDiffMeters += row.dailyDiffMeters;
        existing.approximateCount += approximateOriginal ? 1 : 0;
        existing.variants.push(row);
      } else {
        linesMap.set(lineKey, {
          lineShort: entry.shortName,
          lineColor: entry.color,
          lineTextColor: entry.textColor,
          variantCount: 1,
          beforeMeters,
          afterMeters,
          diffMeters,
          diffPct: pct(diffMeters, beforeMeters),
          refTrips: refCount,
          dailyBeforeMeters: row.dailyBeforeMeters,
          dailyAfterMeters: row.dailyAfterMeters,
          dailyDiffMeters: row.dailyDiffMeters,
          approximateCount: approximateOriginal ? 1 : 0,
          variants: [row],
        });
      }
    }
  }

  // Zidentyfikuj zapisane korekty, które nie dopasowały się do żadnego aktywnego wariantu GTFS
  // (np. inny okres rozkładowy lub usunięty shape_id).
  const unmatchedOverrides: UnmatchedOverrideMileage[] = [];
  for (const ovr of allOverrides) {
    const lineKey = ovr.lineShort.toUpperCase();
    const isDir = ovr.variantKey.startsWith("__DIR_");
    const matched = isDir
      ? matchedLineKeys.has(lineKey) &&
        variants.some(
          (v) =>
            v.lineShort.toUpperCase() === lineKey &&
            v.scope === "direction" &&
            v.directionId === ovr.directionId,
        )
      : matchedExactOverrideKeys.has(`${lineKey}::${ovr.variantKey}`) ||
        variants.some(
          (v) =>
            v.lineShort.toUpperCase() === lineKey &&
            v.scope === "variant" &&
            v.directionId === ovr.directionId &&
            v.firstStop === ovr.firstStopName &&
            v.lastStop === ovr.lastStopName,
        );
    if (!matched) {
      unmatchedOverrides.push({
        override: ovr,
        afterMeters: polylineLengthMeters(ovr.path),
      });
    }
  }

  const lines = [...linesMap.values()].sort(
    (a, b) => Math.abs(b.diffMeters) - Math.abs(a.diffMeters),
  );
  variants.sort((a, b) => Math.abs(b.diffMeters) - Math.abs(a.diffMeters));

  const totalBeforeMeters = variants.reduce((sum, v) => sum + v.beforeMeters, 0);
  const totalAfterMeters = variants.reduce((sum, v) => sum + v.afterMeters, 0);
  const totalDiffMeters = totalAfterMeters - totalBeforeMeters;
  const totalRefTrips = variants.reduce((sum, v) => sum + v.refCount, 0);
  const totalDailyBeforeMeters = variants.reduce((sum, v) => sum + v.dailyBeforeMeters, 0);
  const totalDailyAfterMeters = variants.reduce((sum, v) => sum + v.dailyAfterMeters, 0);
  const totalDailyDiffMeters = totalDailyAfterMeters - totalDailyBeforeMeters;
  const approximateCount = variants.filter((v) => v.approximateOriginal).length;

  return {
    variants,
    lines,
    unmatchedOverrides,
    modifiedVariantCount: variants.length,
    modifiedLineCount: lines.length,
    approximateCount,
    totalBeforeMeters,
    totalAfterMeters,
    totalDiffMeters,
    totalDiffPct: pct(totalDiffMeters, totalBeforeMeters),
    totalRefTrips,
    totalDailyBeforeMeters,
    totalDailyAfterMeters,
    totalDailyDiffMeters,
  };
}

function formatPlNumber(value: number, digits = 2): string {
  return value.toLocaleString("pl-PL", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatSignedKm(meters: number, digits = 2): string {
  const sign = meters > 0 ? "+" : "";
  return `${sign}${formatPlNumber(meters / 1000, digits)} km`;
}

function formatSignedPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${formatPlNumber(value, 1)}%`;
}

function csvCell(value: string | number): string {
  const text = String(value);
  if (/[;"\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Generuje plik CSV (separator `;`, UTF-8 BOM — gotowy do otwarcia w polskim Excelu). */
export function formatLineRouteMileageCsv(report: LineRouteMileageReport): string {
  const header = [
    "Linia",
    "Wariant / shape_id",
    "Zakres",
    "Kierunek",
    "Początek",
    "Koniec",
    "Przed GTFS [km]",
    "Po poprawce [km]",
    "Różnica [km]",
    "Różnica [%]",
    "Kursy robocze",
    "Dzienna przed [km]",
    "Dzienna po [km]",
    "Dzienna różnica [km]",
    "Uwagi",
  ];
  const rows = report.variants.map((v) => [
    v.lineShort,
    v.variantKey,
    v.scope === "direction" ? "Kierunek" : "Wariant",
    v.directionId,
    v.firstStop,
    v.lastStop,
    formatPlNumber(v.beforeMeters / 1000, 3),
    formatPlNumber(v.afterMeters / 1000, 3),
    formatPlNumber(v.diffMeters / 1000, 3),
    v.diffPct === null ? "" : formatPlNumber(v.diffPct, 1),
    v.refCount,
    formatPlNumber(v.dailyBeforeMeters / 1000, 2),
    formatPlNumber(v.dailyAfterMeters / 1000, 2),
    formatPlNumber(v.dailyDiffMeters / 1000, 2),
    v.approximateOriginal ? "Brak shape GTFS (łamana po przystankach)" : "",
  ]);
  rows.push([
    "SUMA",
    `${report.modifiedVariantCount} wariantów`,
    `${report.modifiedLineCount} linii`,
    "",
    "",
    "",
    formatPlNumber(report.totalBeforeMeters / 1000, 3),
    formatPlNumber(report.totalAfterMeters / 1000, 3),
    formatPlNumber(report.totalDiffMeters / 1000, 3),
    report.totalDiffPct === null ? "" : formatPlNumber(report.totalDiffPct, 1),
    report.totalRefTrips,
    formatPlNumber(report.totalDailyBeforeMeters / 1000, 2),
    formatPlNumber(report.totalDailyAfterMeters / 1000, 2),
    formatPlNumber(report.totalDailyDiffMeters / 1000, 2),
    "",
  ]);
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(";"));
  return `\uFEFF${lines.join("\r\n")}`;
}

/** Generuje czytelne podsumowanie tekstowe do wklejenia np. w notatce lub wiadomości. */
export function formatLineRouteMileageText(report: LineRouteMileageReport): string {
  const out: string[] = [
    `Porównanie długości tras (przed GTFS → po poprawce)`,
    `Łącznie wariantów: ${report.modifiedVariantCount} (linie: ${report.modifiedLineCount})`,
    `Suma długości wariantów: ${formatPlNumber(report.totalBeforeMeters / 1000)} km → ${formatPlNumber(report.totalAfterMeters / 1000)} km (${formatSignedKm(report.totalDiffMeters)}, ${formatSignedPct(report.totalDiffPct)})`,
  ];
  if (report.totalRefTrips > 0) {
    out.push(
      `Wpływ dzienny (${report.totalRefTrips} kursów roboczych): ${formatPlNumber(report.totalDailyBeforeMeters / 1000)} km → ${formatPlNumber(report.totalDailyAfterMeters / 1000)} km (${formatSignedKm(report.totalDailyDiffMeters)})`,
    );
  }
  out.push("", "Podsumowanie wg linii:");
  for (const line of report.lines) {
    out.push(
      `- Linia ${line.lineShort} (${line.variantCount} war.): ${formatPlNumber(line.beforeMeters / 1000)} km → ${formatPlNumber(line.afterMeters / 1000)} km (${formatSignedKm(line.diffMeters)}, ${formatSignedPct(line.diffPct)})`,
    );
  }
  if (report.unmatchedOverrides.length > 0) {
    out.push(
      "",
      `Korekty bez aktywnego wariantu GTFS (${report.unmatchedOverrides.length}):`,
      ...report.unmatchedOverrides.map(
        (item) =>
          `- ${item.override.lineShort} (${item.override.firstStopName} → ${item.override.lastStopName}): ${formatPlNumber(item.afterMeters / 1000)} km po poprawce`,
      ),
    );
  }
  return out.join("\n");
}
