// Eksport mapy do PDF — dialog jak w starej wersji (2f961fc: PdfExportDialog),
// przepisany na obecny system klas (ciemny styl, kompakt).
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, FileDown, Loader2, X } from "lucide-react";
import { APP_NAME, brandedHeading } from "../config/branding";
import { formatDistance, formatDuration } from "../lib/engine/geo";
import {
  createMapProjection,
  DEFAULT_PDF_OPTIONS,
  getPdfLayout,
  type PdfOptions,
} from "../lib/printLayout";
import { Button, FieldLabel } from "./UI";
import type { RouteData } from "../lib/types";

const PRINT_BRAND_KEY = "mapa2.print-brand.v1";

function loadCustomBrand(): string {
  try {
    return localStorage.getItem(PRINT_BRAND_KEY) ?? "";
  } catch {
    return "";
  }
}

interface Props {
  open: boolean;
  onClose: () => void;
  route: RouteData;
  points: Array<[number, number]>;
  routeReady: boolean;
}

export default function PdfExportDialog({ open, onClose, route, points, routeReady }: Props) {
  const [options, setOptions] = useState<PdfOptions>(() => ({
    ...DEFAULT_PDF_OPTIONS,
    customBrandName: loadCustomBrand(),
  }));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (open) {
      setError("");
      setSuccess("");
      setProgress("");
    } else {
      controllerRef.current?.abort();
      setBusy(false);
    }
    return () => controllerRef.current?.abort();
  }, [open]);

  const mappedPoints = useMemo(
    () =>
      points.map(([lat, lon], index) => ({
        id: String(index + 1),
        label: `Punkt ${index + 1}`,
        short: String(index + 1),
        lat,
        lon,
      })),
    [points],
  );

  const layout = useMemo(() => {
    const coords = [
      ...route.coords,
      ...mappedPoints.map((p) => [p.lat, p.lon] as [number, number]),
    ];
    return getPdfLayout(
      options,
      coords.length
        ? coords
        : [
            [50.74, 16.29],
            [50.76, 16.31],
          ],
    );
  }, [options, mappedPoints, route.coords]);

  const preview = useMemo(() => {
    const h = (230 * layout.map.height) / layout.map.width;
    const coords = [
      ...route.coords,
      ...mappedPoints.map((p) => [p.lat, p.lon] as [number, number]),
    ];
    const p = createMapProjection(
      coords.length
        ? coords
        : [
            [50.74, 16.29],
            [50.76, 16.31],
          ],
      230,
      Math.max(90, h),
      18,
    );
    return {
      height: Math.max(90, h),
      projection: p,
      points: route.coords.map((coord) => p.toPoint(coord).join(",")).join(" "),
    };
  }, [layout, mappedPoints, route.coords]);

  const patch = (next: Partial<PdfOptions>) => {
    setOptions((current) => {
      const updated = { ...current, ...next };
      if ("customBrandName" in next) {
        try {
          localStorage.setItem(PRINT_BRAND_KEY, updated.customBrandName ?? "");
        } catch {
          /* noop */
        }
      }
      return updated;
    });
    setSuccess("");
  };
  const close = () => {
    controllerRef.current?.abort();
    onClose();
  };

  const activeBrand = options.customBrandName?.trim() || APP_NAME;

  const download = async () => {
    if (busy || !routeReady || mappedPoints.length < 2) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError("");
    setSuccess("");
    setProgress("Przygotowuję PDF...");
    try {
      const { exportMapPdf } = await import("../lib/pdfMap");
      const result = await exportMapPdf({
        route,
        points: mappedPoints,
        options,
        signal: controller.signal,
        onProgress: setProgress,
      });
      if (!controller.signal.aborted) {
        setSuccess(
          result.missingTiles
            ? `PDF zapisany (${result.pageCount} str.). Podkład mapy jest niepełny, ale cała trasa i wszystkie punkty są zachowane. Możesz spróbować ponownie.`
            : `PDF zapisany (${result.pageCount} str.). Pełna trasa i marginesy 2 cm są gotowe do wydruku.`,
        );
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(
          reason instanceof Error
            ? reason.message
            : "Nie udało się utworzyć PDF. Spróbuj ponownie.",
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        setProgress("");
      }
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2"
      role="dialog"
      aria-modal="true"
      aria-label="Eksport mapy do PDF"
    >
      <div
        className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
        onClick={close}
        aria-hidden="true"
      />
      <div className="relative flex max-h-[94dvh] w-full max-w-[720px] flex-col overflow-hidden rounded-[14px] border border-white/10 bg-slate-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <FileDown className="h-4 w-4 text-emerald-400" />
            <div>
              <p className="text-sm2 font-bold">Eksport mapy do PDF</p>
              <p className="text-mini text-slate-400">
                Cała trasa na kartce — nie zrzut ekranu. Marginesy 2 cm.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Zamknij"
            onClick={close}
            className="grid h-7 w-7 place-items-center rounded-md text-slate-300 hover:bg-white/10"
          >
            <X size={15} />
          </button>
        </div>

        <div className="scroll-area min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-4 p-4 sm:grid-cols-[0.95fr_1fr]">
            <div className="flex flex-col items-center justify-center gap-3 rounded-[10px] bg-white/5 p-3">
              <div
                className="relative w-full max-w-[235px] border border-white/10 bg-white p-[15px]"
                style={{ aspectRatio: `${layout.width} / ${layout.height}` }}
              >
                <div className="flex h-full flex-col border border-dashed border-slate-300">
                  <span
                    className="truncate px-2 pb-0.5 pt-2 text-mini font-extrabold text-[#0d4f3b]"
                    title={brandedHeading("PLAN PODRÓŻY", activeBrand)}
                  >
                    {brandedHeading("PLAN PODRÓŻY", activeBrand)}
                  </span>
                  <span className="truncate px-2 text-2xs font-bold text-slate-700">
                    {route.distance > 0
                      ? `${formatDistance(route.distance)} · ${formatDuration(route.duration)}`
                      : "Trasa"}
                  </span>
                  <svg
                    viewBox={`0 0 230 ${preview.height}`}
                    className="my-2 min-h-0 flex-1 bg-[#edf1e9]"
                    role="img"
                    aria-label="Podgląd całej trasy do PDF"
                    preserveAspectRatio="xMidYMid meet"
                  >
                    <polyline
                      points={preview.points}
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth="4"
                      strokeLinejoin="round"
                    />
                    <polyline
                      points={preview.points}
                      fill="none"
                      stroke="#0d4f3b"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    {mappedPoints.map((point, index) => {
                      const [x, y] = preview.projection.toPoint([point.lat, point.lon]);
                      return (
                        <circle
                          key={point.id}
                          cx={x}
                          cy={y}
                          r={index === 0 || index === mappedPoints.length - 1 ? 4 : 2.5}
                          fill={index === 0 ? "#d7f36e" : "#0d4f3b"}
                          stroke="white"
                          strokeWidth="1"
                        />
                      );
                    })}
                  </svg>
                  <span className="px-2 pb-2 text-2xs text-slate-500">
                    Pełna trasa · {mappedPoints.length} punktów · OSM
                  </span>
                </div>
              </div>
              <p className="text-center text-mini leading-relaxed text-slate-400">
                Automatyczne dopasowanie do kartki.
                <br />
                Aktualny zoom mapy nie wpływa na PDF.
              </p>
            </div>

            <fieldset disabled={busy} className="min-w-0 space-y-3 disabled:opacity-60">
              <label className="block">
                <FieldLabel>Nazwa na wydruku (placeholder)</FieldLabel>
                <input
                  type="text"
                  aria-label="Nazwa na wydruku PDF"
                  value={options.customBrandName ?? ""}
                  onChange={(e) => patch({ customBrandName: e.target.value.slice(0, 48) })}
                  placeholder={`${APP_NAME} (zmień na własną nazwę)`}
                  className="mt-1.5 h-8 w-full rounded-lg border border-white/10 bg-white/5 px-2.5 text-sm font-bold text-slate-100 outline-none placeholder:font-medium placeholder:text-slate-500 focus:border-emerald-500"
                />
                <span className="mt-1 block text-mini leading-snug text-slate-500">
                  Zastępuje placeholder „{APP_NAME}” w nagłówku każdej strony PDF, metadanych i
                  nazwie pliku.
                </span>
              </label>
              <label className="block">
                <FieldLabel>Format papieru</FieldLabel>
                <select
                  aria-label="Format papieru PDF"
                  value={options.format}
                  onChange={(e) => patch({ format: e.target.value as PdfOptions["format"] })}
                  className="mt-1.5 h-8 w-full rounded-lg border border-white/10 bg-white/5 px-2 text-sm font-bold text-slate-100 outline-none focus:border-emerald-500"
                >
                  <option value="a4">A4 (210 × 297 mm)</option>
                  <option value="a3">A3 (297 × 420 mm)</option>
                </select>
              </label>
              <label className="block">
                <FieldLabel>Orientacja</FieldLabel>
                <select
                  aria-label="Orientacja PDF"
                  value={options.orientation}
                  onChange={(e) =>
                    patch({ orientation: e.target.value as PdfOptions["orientation"] })
                  }
                  className="mt-1.5 h-8 w-full rounded-lg border border-white/10 bg-white/5 px-2 text-sm font-bold text-slate-100 outline-none focus:border-emerald-500"
                >
                  <option value="auto">Auto (dopasuj do trasy)</option>
                  <option value="portrait">Pionowa</option>
                  <option value="landscape">Pozioma</option>
                </select>
              </label>
              <div className="space-y-2 border-t border-white/10 pt-3">
                {[
                  {
                    key: "includeWaypoints" as const,
                    label: "Pełna lista punktów",
                    detail: "Współrzędne, kilometry i czas od startu przy każdym punkcie.",
                  },
                  {
                    key: "includeInstructions" as const,
                    label: "Instrukcje krok po kroku",
                    detail: "Wszystkie manewry trasy.",
                  },
                  {
                    key: "background" as const,
                    label: "Podkład mapy",
                    detail: "Jasny i czytelny do wydruku.",
                  },
                ].map((item) => (
                  <label key={item.key} className="flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      checked={options[item.key]}
                      onChange={(e) => patch({ [item.key]: e.target.checked })}
                      className="mt-0.5 h-3.5 w-3.5 accent-emerald-500"
                    />
                    <span>
                      <span className="block text-sm font-bold text-slate-100">{item.label}</span>
                      <span className="block text-mini text-slate-400">{item.detail}</span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="text-mini leading-relaxed text-slate-400">
                Margines: <strong className="text-slate-200">20 mm z każdej strony</strong>. Przy
                drukowaniu wybierz skalę 100%, bez dodatkowego dopasowania.
              </p>
            </fieldset>
          </div>
        </div>

        <div className="border-t border-white/10 bg-white/5 px-4 py-3">
          {!routeReady && (
            <p role="alert" className="mb-2 text-mini text-amber-300">
              Najpierw wyznacz trasę (przycisk „Wyznacz trasę”).
            </p>
          )}
          {error && (
            <p role="alert" className="mb-2 text-mini text-red-400">
              {error}
            </p>
          )}
          {success && (
            <p role="status" className="mb-3 flex items-start gap-2 text-mini text-emerald-400">
              <Check className="mt-0.5 h-3 w-3 shrink-0" />
              {success}
            </p>
          )}
          {busy && (
            <p
              role="status"
              aria-live="polite"
              className="mb-2 flex items-center gap-1.5 text-mini text-emerald-400"
            >
              <Loader2 className="h-3 w-3 animate-spin" />
              {progress}
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <Button variant="secondary" onClick={close}>
              {busy ? "Anuluj eksport" : "Zamknij"}
            </Button>
            <Button
              onClick={() => void download()}
              loading={busy}
              disabled={busy || !routeReady || mappedPoints.length < 2}
            >
              {!busy && <Download className="h-3.5 w-3.5" />}
              {busy ? "Tworzę PDF..." : "Pobierz PDF"}
            </Button>
          </div>
          <p className="mt-2 text-center text-2xs text-slate-500">
            Plik generowany w przeglądarce. Bez konta, kluczy API i płatnych usług.
          </p>
        </div>
      </div>
    </div>
  );
}
