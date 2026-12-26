import { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Loader2,
  Route as RouteIcon,
} from "lucide-react";
import {
  formatLineRouteMileageCsv,
  formatLineRouteMileageText,
  type LineRouteMileageReport,
} from "@/lib/engine/lineRouteMileageDiff";
import type { LineEntry } from "@/lib/engine/lineRoutes";
import { isDirectionOverride, type LineRouteOverride } from "@/lib/engine/lineRouteOverrides";
import { cn } from "@/utils/cn";

function formatKm(meters: number): string {
  return `${(meters / 1000).toLocaleString("pl-PL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} km`;
}

function formatDiffKm(diffMeters: number): string {
  const sign = diffMeters > 0 ? "+" : "";
  return `${sign}${(diffMeters / 1000).toLocaleString("pl-PL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} km`;
}

function formatDiffPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toLocaleString("pl-PL", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

function diffToneClass(diffMeters: number, thresholdMeters = 15): string {
  if (Math.abs(diffMeters) < thresholdMeters) return "text-mute";
  return diffMeters > 0
    ? "text-amber-700 dark:text-amber-300"
    : "text-emerald-700 dark:text-emerald-300";
}

function diffPillClass(diffMeters: number, thresholdMeters = 15): string {
  if (Math.abs(diffMeters) < thresholdMeters) return "bg-surface text-mute";
  return diffMeters > 0
    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
}

export interface LineRouteMileageDiffSectionProps {
  report: LineRouteMileageReport;
  allOverridesCount: number;
  entries?: readonly LineEntry[];
  loading?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  title?: string;
  onSelectVariant?: (lineShort: string, variantKey: string, directionId: number) => void;
  onSelectUnmatchedOverride?: (override: LineRouteOverride) => void;
  onToast?: (message: string) => void;
  className?: string;
}

export default function LineRouteMileageDiffSection({
  report,
  allOverridesCount,
  entries = [],
  loading = false,
  open: controlledOpen,
  onOpenChange,
  defaultOpen = false,
  title = "Porównanie km i trasy",
  onSelectVariant,
  onSelectUnmatchedOverride,
  onToast,
  className,
}: LineRouteMileageDiffSectionProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };

  const [mileageView, setMileageView] = useState<"lines" | "variants">("lines");
  const [mileageSort, setMileageSort] = useState<"diff" | "line">("diff");
  const [copied, setCopied] = useState(false);

  const sortedLines = useMemo(() => {
    const items = [...report.lines];
    if (mileageSort === "line") {
      items.sort((a, b) => a.lineShort.localeCompare(b.lineShort, "pl", { numeric: true }));
    } else {
      items.sort((a, b) => Math.abs(b.diffMeters) - Math.abs(a.diffMeters));
    }
    return items;
  }, [report.lines, mileageSort]);

  const sortedVariants = useMemo(() => {
    const items = [...report.variants];
    if (mileageSort === "line") {
      items.sort(
        (a, b) =>
          a.lineShort.localeCompare(b.lineShort, "pl", { numeric: true }) ||
          a.directionId - b.directionId ||
          a.firstStop.localeCompare(b.firstStop, "pl"),
      );
    } else {
      items.sort((a, b) => Math.abs(b.diffMeters) - Math.abs(a.diffMeters));
    }
    return items;
  }, [report.variants, mileageSort]);

  const handleDownloadCsv = () => {
    const csv = formatLineRouteMileageCsv(report);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "porownanie-km-tras.csv";
    a.click();
    URL.revokeObjectURL(url);
    onToast?.("Pobrano raport CSV z porównaniem kilometrów przed i po poprawkach.");
  };

  const handleCopyReport = async () => {
    try {
      await navigator.clipboard.writeText(formatLineRouteMileageText(report));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      onToast?.("Skopiowano raport różnic kilometrów do schowka.");
    } catch {
      onToast?.("Nie udało się skopiować raportu do schowka.");
    }
  };

  return (
    <section className={cn("rounded-xl border border-line/80 bg-surface", className)}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
        data-testid="modified-routes-toggle"
      >
        <span className="flex min-w-0 items-center gap-1.5 text-sm2 font-extrabold text-ink">
          <RouteIcon className="h-3.5 w-3.5 shrink-0 text-brand-ink" />
          <span className="truncate">
            {title} (
            {report.modifiedVariantCount > 0
              ? `${report.modifiedVariantCount} war.`
              : allOverridesCount}
            )
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-mute" />}
          {report.modifiedVariantCount > 0 && (
            <span
              className={cn(
                "metric rounded-full px-2 py-0.5 text-tiny font-extrabold",
                diffPillClass(report.totalDiffMeters),
              )}
              data-testid="modified-routes-total-diff"
            >
              {formatDiffKm(report.totalDiffMeters)}
            </span>
          )}
          {open ? (
            <ChevronUp className="h-3.5 w-3.5 text-mute" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-mute" />
          )}
        </span>
      </button>

      {open && (
        <div className="space-y-2.5 border-t border-line px-3 pb-3 pt-2.5">
          {loading && report.modifiedVariantCount === 0 ? (
            <div className="flex items-center justify-center gap-2 py-3 text-2sm text-mute">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Wczytywanie katalogu linii GTFS…
            </div>
          ) : report.modifiedVariantCount === 0 && allOverridesCount === 0 ? (
            <p className="py-2 text-center text-2sm text-mute">
              Brak zapisanych korekt tras. Edytuj dowolną linię w edytorze tras i zapisz zmianę.
            </p>
          ) : (
            <>
              {report.modifiedVariantCount > 0 && (
                <>
                  {/* Łączne podsumowanie przed vs po */}
                  <div
                    className="space-y-1.5 rounded-[10px] border border-line bg-raised/60 p-2.5"
                    data-testid="mileage-report-summary"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-tiny font-bold uppercase text-mute">
                      <span>
                        Suma ({report.modifiedLineCount} linii · {report.modifiedVariantCount} war.)
                      </span>
                      <span
                        className={cn(
                          "metric font-extrabold",
                          diffToneClass(report.totalDiffMeters),
                        )}
                      >
                        {formatDiffKm(report.totalDiffMeters)} ({formatDiffPct(report.totalDiffPct)}
                        )
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-center">
                      <div className="rounded-md bg-surface px-2 py-1">
                        <div className="text-tiny font-semibold text-mute">Przed (GTFS)</div>
                        <div className="metric text-sm2 font-extrabold text-ink-soft">
                          {formatKm(report.totalBeforeMeters)}
                        </div>
                      </div>
                      <div className="rounded-md bg-surface px-2 py-1">
                        <div className="text-tiny font-semibold text-mute">Po poprawkach</div>
                        <div className="metric text-sm2 font-extrabold text-ink">
                          {formatKm(report.totalAfterMeters)}
                        </div>
                      </div>
                    </div>
                    {report.totalRefTrips > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-1 border-t border-line/70 pt-1.5 text-2sm">
                        <span className="text-mute">
                          Dzień roboczy ({report.totalRefTrips} kursów):
                        </span>
                        <span className="metric font-bold text-ink">
                          {formatKm(report.totalDailyBeforeMeters)} →{" "}
                          {formatKm(report.totalDailyAfterMeters)}{" "}
                          <span className={diffToneClass(report.totalDailyDiffMeters, 50)}>
                            ({formatDiffKm(report.totalDailyDiffMeters)})
                          </span>
                        </span>
                      </div>
                    )}
                    {report.approximateCount > 0 && (
                      <p className="text-mini leading-snug text-amber-700 dark:text-amber-300">
                        Uwaga: {report.approximateCount} war. nie miało kształtu w GTFS
                        (`shapes.txt`), więc „przed” jest łamaną po przystankach.
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyReport()}
                        className="flex ctl-h-7 items-center justify-center gap-1 rounded-md border border-line bg-surface text-tiny font-bold text-ink-soft hover:text-ink"
                      >
                        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copied ? "Skopiowano" : "Kopiuj raport"}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadCsv}
                        className="flex ctl-h-7 items-center justify-center gap-1 rounded-md border border-line bg-surface text-tiny font-bold text-ink-soft hover:text-ink"
                      >
                        <Download className="h-3 w-3" /> Pobierz CSV
                      </button>
                    </div>
                  </div>

                  {/* Przełącznik widoku i sortowania */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="inline-flex rounded-md border border-line bg-raised p-0.5 text-tiny font-bold">
                      <button
                        type="button"
                        onClick={() => setMileageView("lines")}
                        className={cn(
                          "rounded px-2 py-0.5 transition-colors",
                          mileageView === "lines"
                            ? "bg-surface text-ink shadow-sm"
                            : "text-mute hover:text-ink",
                        )}
                      >
                        Wg linii ({report.modifiedLineCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setMileageView("variants")}
                        className={cn(
                          "rounded px-2 py-0.5 transition-colors",
                          mileageView === "variants"
                            ? "bg-surface text-ink shadow-sm"
                            : "text-mute hover:text-ink",
                        )}
                      >
                        Wg wariantów ({report.modifiedVariantCount})
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMileageSort((prev) => (prev === "diff" ? "line" : "diff"))}
                      className="rounded-md border border-line bg-raised px-2 py-0.5 text-tiny font-bold text-ink-soft hover:text-ink"
                    >
                      Sort: {mileageSort === "diff" ? "|różnica|" : "nr linii"}
                    </button>
                  </div>

                  {mileageView === "lines" ? (
                    <ul
                      className="max-h-72 space-y-1.5 overflow-y-auto scroll-area"
                      data-testid="mileage-report-lines"
                    >
                      {sortedLines.map((line) => (
                        <li
                          key={line.lineShort}
                          className="rounded-[10px] border border-line bg-raised/50 px-2.5 py-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className="metric grid ctl-h-6 min-w-[28px] shrink-0 place-items-center rounded px-1 text-2sm font-extrabold"
                                style={{
                                  backgroundColor: line.lineColor,
                                  color: line.lineTextColor,
                                }}
                              >
                                {line.lineShort}
                              </span>
                              <span className="truncate text-2sm font-bold text-ink">
                                {line.variantCount}{" "}
                                {line.variantCount === 1
                                  ? "wariant"
                                  : line.variantCount < 5
                                    ? "warianty"
                                    : "wariantów"}
                                {line.refTrips > 0 ? ` · ${line.refTrips} kursów` : ""}
                              </span>
                            </span>
                            <span
                              className={cn(
                                "metric shrink-0 rounded px-1.5 py-0.5 text-tiny font-extrabold",
                                diffPillClass(line.diffMeters),
                              )}
                            >
                              {formatDiffKm(line.diffMeters)} ({formatDiffPct(line.diffPct)})
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-mini text-mute">
                            <span className="metric">
                              {formatKm(line.beforeMeters)} → {formatKm(line.afterMeters)}
                            </span>
                            {line.refTrips > 0 && (
                              <span className="metric">
                                dzień: {formatDiffKm(line.dailyDiffMeters)}
                              </span>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <ul
                      className="max-h-72 space-y-1.5 overflow-y-auto scroll-area"
                      data-testid="mileage-report-variants"
                    >
                      {sortedVariants.map((item) => {
                        const content = (
                          <>
                            <span
                              className="metric mt-0.5 grid ctl-h-6 min-w-[28px] shrink-0 place-items-center rounded px-1 text-2sm font-extrabold"
                              style={{
                                backgroundColor: item.lineColor,
                                color: item.lineTextColor,
                              }}
                            >
                              {item.lineShort}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-1">
                                <span className="break-words text-2sm font-bold leading-snug text-ink">
                                  {item.firstStop} → {item.lastStop}
                                </span>
                                <span
                                  className={cn(
                                    "shrink-0 rounded px-1.5 py-0.5 text-tiny font-extrabold",
                                    item.scope === "direction"
                                      ? "bg-brand/15 text-brand-ink"
                                      : "bg-surface text-mute",
                                  )}
                                >
                                  {item.scope === "direction" ? "Kierunek" : "Wariant"}
                                </span>
                              </span>
                              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-mini">
                                <span className="metric text-mute">
                                  {formatKm(item.beforeMeters)} → {formatKm(item.afterMeters)}
                                </span>
                                <span
                                  className={cn(
                                    "metric rounded px-1 py-0.5 font-extrabold",
                                    diffPillClass(item.diffMeters),
                                  )}
                                >
                                  {formatDiffKm(item.diffMeters)} ({formatDiffPct(item.diffPct)})
                                </span>
                              </span>
                              {(item.refCount > 0 || item.approximateOriginal) && (
                                <span className="mt-0.5 block text-mini text-mute">
                                  {item.refCount > 0
                                    ? `${item.refCount} kursów roboczych (${formatDiffKm(item.dailyDiffMeters)}/dzień)`
                                    : ""}
                                  {item.refCount > 0 && item.approximateOriginal ? " · " : ""}
                                  {item.approximateOriginal
                                    ? "brak shape GTFS (łamana po przystankach)"
                                    : ""}
                                </span>
                              )}
                            </span>
                          </>
                        );
                        return (
                          <li key={`${item.lineShort}::${item.variantKey}::${item.directionId}`}>
                            {onSelectVariant ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectVariant(item.lineShort, item.variantKey, item.directionId)
                                }
                                className="flex w-full items-start gap-2 rounded-[10px] border border-line bg-raised/50 px-2.5 py-2 text-left transition-colors hover:border-brand/50"
                              >
                                {content}
                              </button>
                            ) : (
                              <div className="flex w-full items-start gap-2 rounded-[10px] border border-line bg-raised/50 px-2.5 py-2 text-left">
                                {content}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}

              {report.unmatchedOverrides.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-tiny font-bold uppercase text-mute">
                    {report.modifiedVariantCount > 0
                      ? `Pozostałe zapisane korekty bez aktywnego wariantu GTFS (${report.unmatchedOverrides.length})`
                      : `Zapisane korekty (${report.unmatchedOverrides.length}) — oczekują na katalog GTFS`}
                  </div>
                  <ul className="space-y-1.5">
                    {report.unmatchedOverrides.map(({ override: ovr, afterMeters }) => {
                      const lineMeta = entries.find(
                        (e) => e.shortName.toUpperCase() === ovr.lineShort.toUpperCase(),
                      );
                      const isDir = isDirectionOverride(ovr);
                      const content = (
                        <>
                          <span
                            className="metric mt-0.5 grid ctl-h-6 min-w-[28px] shrink-0 place-items-center rounded px-1 text-2sm font-extrabold"
                            style={{
                              backgroundColor: lineMeta?.color ?? "#0d4f3b",
                              color: lineMeta?.textColor ?? "#ffffff",
                            }}
                          >
                            {ovr.lineShort}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-1">
                              <span className="break-words text-2sm font-bold leading-snug text-ink">
                                {ovr.firstStopName} → {ovr.lastStopName}
                              </span>
                              <span
                                className={cn(
                                  "shrink-0 rounded px-1.5 py-0.5 text-tiny font-extrabold",
                                  isDir ? "bg-brand/15 text-brand-ink" : "bg-surface text-mute",
                                )}
                              >
                                {isDir ? "Kierunek" : "Wariant"}
                              </span>
                            </span>
                            <span className="mt-0.5 block text-mini text-mute">
                              Po poprawce: {formatKm(afterMeters)} · brak aktywnego wariantu GTFS do
                              porównania
                            </span>
                            {ovr.note && (
                              <span className="mt-0.5 block break-words text-mini leading-snug text-mute">
                                {ovr.note}
                              </span>
                            )}
                          </span>
                        </>
                      );
                      return (
                        <li key={`${ovr.lineShort}::${ovr.variantKey}`}>
                          {onSelectUnmatchedOverride ? (
                            <button
                              type="button"
                              onClick={() => onSelectUnmatchedOverride(ovr)}
                              className="flex w-full items-start gap-2 rounded-[10px] border border-line bg-raised/50 px-2.5 py-2 text-left transition-colors hover:border-brand/50"
                            >
                              {content}
                            </button>
                          ) : (
                            <div className="flex w-full items-start gap-2 rounded-[10px] border border-line bg-raised/50 px-2.5 py-2 text-left">
                              {content}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
