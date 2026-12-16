// Wydruk mapy do PDF — port ze starej wersji (2f961fc: src/lib/pdf.ts).
// Mapa rysowana na canvasie (kafle OSM + trasa + punkty), strony wstawiane do
// jspdf importowanego leniwie. Treść dostosowana do danych obecnego planera:
// punkty bez nazw (etykiety „Punkt n"), bez brygady i profilu floty.
import {
  APP_NAME,
  brandedHeading,
  PRINT_TITLE_TEMPLATE,
  resolveBrandPlaceholders,
  routeFilename,
} from "../config/branding";
import { formatDistance, formatDuration } from "./engine/geo";
import { createMapProjection, getPdfLayout, type PdfOptions } from "./printLayout";
import { loadLatoFontBase64 } from "./latoFont";
import type { RouteData } from "./types";

export interface MapPdfPoint {
  id: string;
  label: string;
  short: string;
  lat: number;
  lon: number;
}

interface MapPdfInput {
  route: RouteData;
  points: MapPdfPoint[];
  options: PdfOptions;
  brandName?: string;
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

interface PdfMetrics {
  distance: number;
  duration: number;
}

// Znaki sterujące psują PDF i potrafią rozciąć tekst w jsPDF, więc są
// zamieniane na spacje (jak w starej wersji).
// eslint-disable-next-line no-control-regex
const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 2000);

const checkAbort = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
};

/**
 * Podkład mapy do wydruku. Kolejkaźródeł per kafelek: **ciemny CartoDB**
 * (styl jak mapa w aplikacji; `Access-Control-Allow-Origin: *`, więc
 * `fetch(..., { mode: "cors" })` przechodzi i mapa nie jest pusta), a gdy
 * CartoDB nie odpowie — zwykłe kafle OSM.
 */
const PRINT_TILES = {
  darkBase: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
  base: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: "© OpenStreetMap contributors",
  darkAttribution: "© OpenStreetMap contributors © CARTO",
  printAttribution: "Mapa i dane: © OpenStreetMap contributors. openstreetmap.org/copyright",
  darkPrintAttribution: "Mapa i dane: © OpenStreetMap contributors © CARTO",
  maxZoom: 19,
};

/** Lista URL-i kafelka: CartoDB dark → OSM. `{s}` = subdomena round-robin. */
function tileUrls(z: number, x: number, y: number): string[] {
  const fill = (raw: string): string =>
    raw
      .replace("{z}", String(z))
      .replace("{x}", String(x))
      .replace("{y}", String(y))
      .replace("{s}", (x + y) % 3 === 0 ? "a" : (x + y) % 3 === 1 ? "b" : "c");
  return [fill(PRINT_TILES.darkBase), fill(PRINT_TILES.base)];
}

/** Pobiera kafelek jako bitmapę: pierwszeźródło z CORS, które odpowie. */
async function fetchTileBitmap(
  z: number,
  x: number,
  y: number,
  signal: AbortSignal,
): Promise<ImageBitmap | null> {
  for (const url of tileUrls(z, x, y)) {
    try {
      const response = await fetch(url, { mode: "cors", signal });
      if (!response.ok) continue;
      return await createImageBitmap(await response.blob());
    } catch {
      /* następneźródło (np. gdy serwer nie wysyła nagłówka CORS) */
    }
  }
  return null;
}

async function renderMap(
  input: MapPdfInput,
  layout: ReturnType<typeof getPdfLayout>,
): Promise<{ canvas: HTMLCanvasElement; missingTiles: number }> {
  const { route, points, options, signal, onProgress } = input;
  const width = 1100;
  const height = Math.round((width * layout.map.height) / layout.map.width);
  const coords: [number, number][] = [
    ...route.coords,
    ...points.map((p) => [p.lat, p.lon] as [number, number]),
  ];
  const projection = createMapProjection(coords, width, height, 42);
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Ta przeglądarka nie obsługuje eksportu mapy.");
  ctx.scale(2, 2);
  // Ciemny podkład (jak mapa w aplikacji) — na nim kafelki dark i trasy.
  ctx.fillStyle = "#0b1220";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
  ctx.lineWidth = 0.5;
  for (let x = 0; x <= width; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += 44) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  let missingTiles = 0;
  if (options.background) {
    const tileScale = 2 ** (projection.zoom - projection.nativeZoom);
    const tileSize = 256 * tileScale;
    const x0 = Math.floor(projection.origin[0] / tileSize);
    const y0 = Math.floor(projection.origin[1] / tileSize);
    const x1 = Math.floor((projection.origin[0] + width) / tileSize);
    const y1 = Math.floor((projection.origin[1] + height) / tileSize);
    const count = 2 ** projection.nativeZoom;
    const tiles: { x: number; y: number }[] = [];
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (y >= 0 && y < count) tiles.push({ x, y });
      }
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(cancel, 16000);
    let completed = 0;
    try {
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          let next = 0;
          while (next < tiles.length) {
            checkAbort(signal);
            const tile = tiles[next++];
            const x = ((tile.x % count) + count) % count;
            try {
              const image = await fetchTileBitmap(
                projection.nativeZoom,
                x,
                tile.y,
                controller.signal,
              );
              if (image) {
                ctx.drawImage(
                  image,
                  tile.x * tileSize - projection.origin[0],
                  tile.y * tileSize - projection.origin[1],
                  tileSize + 0.5,
                  tileSize + 0.5,
                );
                image.close();
              } else {
                checkAbort(signal);
                missingTiles += 1;
              }
            } catch {
              checkAbort(signal);
              missingTiles += 1;
            }
            completed += 1;
            onProgress?.(`Przygotowuję podkład mapy (${completed}/${tiles.length})...`);
          }
        }),
      );
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
    }
  }

  checkAbort(signal);
  onProgress?.("Rysuję całą trasę i wszystkie punkty...");
  const line = (color: string, weight: number) => {
    ctx.beginPath();
    route.coords.forEach((coord, index) => {
      const [x, y] = projection.toPoint(coord);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
  };
  line("#ffffff", 9);
  line("#0d4f3b", 4.5);
  points.forEach((point, index) => {
    const [x, y] = projection.toPoint([point.lat, point.lon]);
    const end = index === points.length - 1;
    const start = index === 0;
    ctx.beginPath();
    ctx.arc(x, y, start || end ? 13 : 10, 0, Math.PI * 2);
    ctx.fillStyle = start ? "#d7f36e" : end ? "#0d4f3b" : "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#0d4f3b";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = end ? "#ffffff" : "#0d4f3b";
    ctx.fillText(start ? "A" : end ? "B" : String(index), x, y + 0.5);
  });
  return { canvas, missingTiles };
}

export interface BrigadeMapVariant {
  path: Array<[number, number]>;
  count: number;
}

/**
 * Mapka brygady do PDF: wszystkie warianty tras jej kursów. Warianty
 * powtarzające się często rysowane są z pełnym kryciem, unikatowe wyblakłe
 * (globalAlpha proporcjonalne do liczby kursów) — jak prosił użytkownik.
 */
export async function renderBrigadeMapCanvas(input: {
  variants: BrigadeMapVariant[];
  stops: Array<{ name: string; lat: number; lon: number }>;
  color?: string;
  background?: boolean;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
  /**
   * Legenda w lewym dolnym rogu. `undefined` = domyślna brygadowa,
   * `null` = bez legendy (np. wydruk nowej trasy), obiekt = własny tekst.
   */
  legend?: { title: string; subtitle: string } | null;
}): Promise<HTMLCanvasElement> {
  const { variants, stops, signal, onProgress } = input;
  const color = input.color ?? "#0d4f3b";
  const width = 1100;
  const height = 620;
  const allCoords: [number, number][] = [
    ...variants.flatMap((v) => v.path),
    ...stops.map((s) => [s.lat, s.lon] as [number, number]),
  ];
  if (allCoords.length < 2) throw new Error("Brak geometrii tras brygady.");
  const projection = createMapProjection(allCoords, width, height, 36);
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Ta przeglądarka nie obsługuje eksportu mapy.");
  ctx.scale(2, 2);
  // Ciemny podkład (jak mapa w aplikacji) — na nim kafelki dark i trasy.
  ctx.fillStyle = "#0b1220";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
  ctx.lineWidth = 0.5;
  for (let x = 0; x <= width; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += 44) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  if (input.background !== false) {
    const tileScale = 2 ** (projection.zoom - projection.nativeZoom);
    const tileSize = 256 * tileScale;
    const x0 = Math.floor(projection.origin[0] / tileSize);
    const y0 = Math.floor(projection.origin[1] / tileSize);
    const x1 = Math.floor((projection.origin[0] + width) / tileSize);
    const y1 = Math.floor((projection.origin[1] + height) / tileSize);
    const count = 2 ** projection.nativeZoom;
    const tiles: { x: number; y: number }[] = [];
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (y >= 0 && y < count) tiles.push({ x, y });
      }
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(cancel, 12000);
    let completed = 0;
    try {
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          let next = 0;
          while (next < tiles.length) {
            if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
            const tile = tiles[next++];
            const x = ((tile.x % count) + count) % count;
            try {
              const image = await fetchTileBitmap(
                projection.nativeZoom,
                x,
                tile.y,
                controller.signal,
              );
              if (image) {
                ctx.drawImage(
                  image,
                  tile.x * tileSize - projection.origin[0],
                  tile.y * tileSize - projection.origin[1],
                  tileSize + 0.5,
                  tileSize + 0.5,
                );
                image.close();
              } else if (controller.signal.aborted && signal?.aborted) {
                throw new DOMException("Aborted", "AbortError");
              }
            } catch (e) {
              if (controller.signal.aborted && signal?.aborted)
                throw new DOMException("Aborted", "AbortError");
              if (e instanceof DOMException && e.name === "AbortError") throw e;
            }
            completed += 1;
            onProgress?.(`Podkład mapy (${completed}/${tiles.length})...`);
          }
        }),
      );
    } catch (e) {
      if (signal?.aborted) throw e;
      // Brak kafli (offline) — zostaje siatka, trasy i tak są czytelne.
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
    }
  }

  // Warianty: im częstszy wariant, tym mniejsze rozmycie (ciemniejszy ślad).
  const maxCount = Math.max(1, ...variants.map((v) => v.count));
  const ordered = [...variants].sort((a, b) => a.count - b.count); // rzadkie najpierw
  onProgress?.("Rysuję warianty tras brygady...");
  for (const v of ordered) {
    if (v.path.length < 2) continue;
    const ratio = v.count / maxCount;
    ctx.beginPath();
    v.path.forEach((coord, index) => {
      const [x, y] = projection.toPoint(coord);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = "#ffffff";
    ctx.globalAlpha = 0.35 + 0.65 * ratio;
    ctx.lineWidth = 7;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.18 + 0.82 * ratio;
    ctx.lineWidth = 3.5;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Przystanki brygady (bezpiecznie na wierzchu).
  for (const st of stops) {
    const [x, y] = projection.toPoint([st.lat, st.lon]);
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.9;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Legenda: „ciemniej = częstszy wariant” (domyślnie) lub własna / brak.
  const legend =
    input.legend === undefined
      ? {
          title: "Warianty tras brygady",
          subtitle: "ciemniej = kursy powtarzają ten wariant częściej",
        }
      : input.legend;
  if (legend) {
    ctx.fillStyle = "rgba(255,255,255,0.88)";
    ctx.fillRect(12, height - 64, 300, 52);
    ctx.strokeStyle = "#cbd5e1";
    ctx.strokeRect(12, height - 64, 300, 52);
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText(legend.title.slice(0, 44), 24, height - 44);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#334155";
    ctx.fillText(legend.subtitle.slice(0, 52), 24, height - 26);
  }
  return canvas;
}

function printKilometres(metres: number | null): string {
  return metres === null
    ? "--"
    : `${(metres / 1000).toLocaleString("pl-PL", {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      })} km`;
}

/**
 * Progres od startu wzdłuż trasy: km i czas od punktu A przy każdym punkcie.
 * Podział proporcjonalny do dystansu (bez modelu ruchu — jak stary fallback).
 */
function waypointProgress(route: RouteData, points: MapPdfPoint[], metrics: PdfMetrics) {
  const legs = route.legs;
  const distanceTotal = legs?.reduce((sum, leg) => sum + leg.distance, 0) ?? 0;
  let distance = 0;
  return points.map((point, index) => {
    if (index === 0) return { point, distance: 0, duration: 0 };
    if (index === points.length - 1) {
      return { point, distance: metrics.distance, duration: metrics.duration };
    }
    if (!legs || distanceTotal === 0) {
      return { point, distance: null, duration: null };
    }
    distance += legs[index - 1].distance;
    const fraction = distance / distanceTotal;
    return {
      point,
      distance: fraction * metrics.distance,
      duration: Math.round(fraction * metrics.duration),
    };
  });
}

export async function createMapPdf(input: MapPdfInput) {
  const { route, points, options, signal, onProgress } = input;
  if (route.engine !== "osrm" || route.coords.length < 2) {
    throw new Error("Najpierw wyznacz trasę drogową.");
  }
  checkAbort(signal);
  const brandName = options.customBrandName?.trim() || input.brandName || APP_NAME;
  const allCoords: [number, number][] = [
    ...route.coords,
    ...points.map((p) => [p.lat, p.lon] as [number, number]),
  ];
  const layout = getPdfLayout(options, allCoords);
  const { width, height, margin, map } = layout;
  const contentWidth = width - margin * 2;
  onProgress?.("Przygotowuję dokument z marginesem 20 mm...");
  const { jsPDF } = await import("jspdf");
  checkAbort(signal);
  const doc = new jsPDF({
    orientation: layout.orientation,
    unit: "mm",
    format: options.format,
    compress: true,
    putOnlyUsedFonts: true,
  });
  doc.addFileToVFS("Lato-Regular.ttf", await loadLatoFontBase64());
  doc.addFont("Lato-Regular.ttf", "Lato", "normal");
  doc.setFont("Lato", "normal");
  doc.setProperties({
    title: resolveBrandPlaceholders(PRINT_TITLE_TEMPLATE, brandName),
    author: brandName,
    creator: brandName,
    subject: "Plan przejazdu",
  });

  const fitText = (text: string, x: number, y: number, maxWidth: number, fontSize = 11) => {
    doc.setFontSize(fontSize);
    let size = fontSize;
    while (doc.getTextWidth(text) > maxWidth && size > 6) {
      size -= 0.5;
      doc.setFontSize(size);
    }
    const lines = doc.splitTextToSize(clean(text), maxWidth) as string[];
    doc.text(lines[0] || "", x, y);
  };

  doc.setTextColor("#0d4f3b");
  fitText(brandedHeading("PLAN PODRÓŻY", brandName), margin, 26, contentWidth, 20);
  doc.setTextColor("#13221b");
  fitText(
    `${clean(points[0].label)} > ${clean(points[points.length - 1].label)}`,
    margin,
    34,
    contentWidth,
    12,
  );
  // RouteData.duration jest w sekundach (jak stary ProfileMetrics) — bez
  // przeliczeń, żeby formatDuration i progres punktów były spójne.
  const metrics: PdfMetrics = { distance: route.distance, duration: route.duration };
  fitText(
    `${formatDistance(route.distance)}  |  ${formatDuration(metrics.duration)}  |  czas orientacyjny  |  ${points.length} punktów`,
    margin,
    42,
    contentWidth,
    9,
  );

  const { canvas, missingTiles } = await renderMap(input, layout);
  checkAbort(signal);
  doc.addImage(
    canvas.toDataURL("image/jpeg", 0.94),
    "JPEG",
    map.x,
    map.y,
    map.width,
    map.height,
    undefined,
    "FAST",
  );
  doc.setDrawColor("#d2dccf");
  doc.setLineWidth(0.2);
  doc.rect(map.x, map.y, map.width, map.height);

  const warning =
    missingTiles > 0
      ? "Podkład mapy niepełny lub niedostępny. Cała geometria trasy i wszystkie punkty są zachowane."
      : !options.background
        ? "Schemat bez podkładu. Cała geometria trasy i wszystkie punkty są zachowane."
        : "Cała trasa na jednej mapie, niezależnie od widoku w aplikacji. A: start, B: meta, numery: punkty trasy.";
  doc.setTextColor(missingTiles ? "#946114" : "#586b60");
  fitText(warning, margin, map.y + map.height + 5, contentWidth, 7.5);

  let y = 0;
  const newSectionPage = (heading: string) => {
    doc.addPage(options.format, layout.orientation);
    doc.setTextColor("#0d4f3b");
    fitText(brandedHeading(heading, brandName), margin, 27, contentWidth, 17);
    doc.setDrawColor("#d2dccf");
    doc.line(margin, 31, width - margin, 31);
    y = 39;
  };
  const bottom = height - margin - 15;
  const row = (label: string, text: string, detail: string, heading: string) => {
    doc.setFontSize(9.5);
    const lines = doc.splitTextToSize(clean(text), contentWidth - 65) as string[];
    let offset = 0;
    do {
      if (bottom - y < 13) newSectionPage(`${heading} (cd.)`);
      const capacity = Math.max(1, Math.floor((bottom - y - 4) / 4.4));
      const part = lines.slice(offset, offset + capacity);
      const rowHeight = Math.max(13, part.length * 4.4 + 4);
      doc.setFontSize(9);
      doc.setTextColor("#0d4f3b");
      doc.text(offset === 0 ? label : "cd.", margin, y);
      doc.setTextColor("#13221b");
      doc.setFontSize(9.5);
      doc.text(part, margin + 12, y, { lineHeightFactor: 1.3 });
      if (offset === 0) {
        doc.setTextColor("#68776c");
        doc.setFontSize(8);
        const details = doc.splitTextToSize(detail, 48) as string[];
        doc.text(details, width - margin - 48, y, { lineHeightFactor: 1.3 });
      }
      y += rowHeight;
      doc.setDrawColor("#e3e9e0");
      doc.line(margin, y - 4, width - margin, y - 4);
      offset += part.length;
    } while (offset < lines.length);
  };

  if (options.includeWaypoints) {
    onProgress?.("Dodaję pełną listę punktów...");
    const endX = width - margin;
    const coordinatesX = endX - 109;
    const distanceRight = endX - 36;
    const addressX = margin + 10;
    const addressWidth = coordinatesX - addressX - 4;
    const progress = waypointProgress(route, points, metrics);
    const waypointPage = (continuation = false) => {
      newSectionPage(`Wszystkie punkty (${points.length})${continuation ? " (cd.)" : ""}`);
      doc.setFillColor("#edf1e9");
      doc.rect(margin, 35, contentWidth, 10, "F");
      doc.setTextColor("#4d6254");
      doc.setFontSize(8);
      doc.text("Punkt", margin + 1, 41);
      doc.text("Współrzędne", coordinatesX, 41);
      doc.text("Km od startu", distanceRight, 41, { align: "right" });
      doc.text("Czas od startu", endX - 1, 41, { align: "right" });
      y = 53;
    };
    waypointPage();
    progress.forEach((item, index) => {
      const { point } = item;
      const label = index === 0 ? "A" : index === points.length - 1 ? "B" : String(index);
      doc.setFontSize(9.5);
      const lines = doc.splitTextToSize(clean(point.label), addressWidth) as string[];
      let offset = 0;
      do {
        if (bottom - y < 14) waypointPage(true);
        const capacity = Math.max(1, Math.floor((bottom - y - 5) / 4.5));
        const part = lines.slice(offset, offset + capacity);
        const rowHeight = Math.max(14, part.length * 4.5 + 5);
        doc.setFontSize(9);
        doc.setTextColor("#0d4f3b");
        doc.text(offset === 0 ? label : "cd.", margin, y);
        doc.setTextColor("#13221b");
        doc.setFontSize(9.5);
        doc.text(part, addressX, y, { lineHeightFactor: 1.3 });
        if (offset === 0) {
          doc.setTextColor("#68776c");
          doc.setFontSize(8);
          doc.text(`${point.lat.toFixed(6)}, ${point.lon.toFixed(6)}`, coordinatesX, y);
          doc.setTextColor("#13221b");
          const distance = printKilometres(item.distance);
          doc.setFontSize(8.5);
          while (doc.getTextWidth(distance) > 29 && doc.getFontSize() > 6) {
            doc.setFontSize(doc.getFontSize() - 0.5);
          }
          doc.text(distance, distanceRight, y, { align: "right" });
          doc.setFontSize(8.5);
          const duration = item.duration === null ? "--" : formatDuration(item.duration);
          while (doc.getTextWidth(duration) > 33 && doc.getFontSize() > 6) {
            doc.setFontSize(doc.getFontSize() - 0.5);
          }
          doc.text(duration, endX - 1, y, { align: "right" });
        }
        y += rowHeight;
        doc.setDrawColor("#e3e9e0");
        doc.line(margin, y - 4, endX, y - 4);
        offset += part.length;
      } while (offset < lines.length);
    });
  }
  if (options.includeInstructions && route.steps.length) {
    onProgress?.("Dodaję instrukcje przejazdu...");
    newSectionPage("Instrukcje przejazdu");
    route.steps.forEach((step, index) =>
      row(
        String(index + 1),
        step.instruction,
        `${formatDistance(step.distance)}\n${formatDuration(step.duration)}`,
        "Instrukcje przejazdu",
      ),
    );
  }
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setTextColor("#68776c");
    if (page === 1) {
      const credit = options.background
        ? `${PRINT_TILES.darkAttribution} | basemaps.cartocdn.com`
        : PRINT_TILES.darkPrintAttribution;
      fitText(credit, margin, height - margin - 1, contentWidth - 16, 7.5);
    }
    doc.setFontSize(7);
    doc.text(`${page}/${pageCount}`, width - margin, height - margin - 1, { align: "right" });
  }
  checkAbort(signal);
  return { doc, missingTiles, pageCount, layout };
}

export async function exportMapPdf(input: MapPdfInput) {
  const result = await createMapPdf(input);
  checkAbort(input.signal);
  input.onProgress?.("Zapisuję plik PDF...");
  const brandName = input.options.customBrandName?.trim() || input.brandName || APP_NAME;
  await result.doc.save(
    routeFilename(
      input.points[0].label,
      input.points[input.points.length - 1].label,
      "pdf",
      brandName,
    ),
    { returnPromise: true },
  );
  return { missingTiles: result.missingTiles, pageCount: result.pageCount };
}
