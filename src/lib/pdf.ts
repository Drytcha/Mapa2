import { jsPDF } from "jspdf";
import {
  APP_NAME,
  brandedHeading,
  PRINT_TITLE_TEMPLATE,
  resolveBrandPlaceholders,
  routeFilename,
} from "../config/branding";
import { formatBrigadeTitle } from "./brigade";
import { formatDistance, formatDuration } from "./geo";
import {
  createMapProjection,
  getPdfLayout,
  getPdfStopListLayout,
  splitPdfStopColumns,
  type PdfOptions,
} from "./printLayout";
import {
  drawPdfQrCode,
  getPdfQrPlacement,
  PDF_QR_BOTTOM_PADDING_MM,
  PDF_QR_CODE_SIZE_MM,
  PDF_QR_RESERVE_MM,
} from "./pdfQrCode";
import { encodeQr } from "./qrCode";
import { TILES } from "./services";
import { routeArrowPoints } from "./routeArrows";
import {
  MAIN_ROUTE_COLOR,
  SOMETIMES_ROUTE_COLOR,
  SOMETIMES_ROUTE_OPACITY,
  VARIANT_ARROW_MIN_LENGTH_M,
  VARIANT_ROUTE_DASH_CANVAS,
  VARIANT_ROUTE_WEIGHT_PDF,
  deriveFallbackVariantBranches,
  polylineMeters,
} from "./sometimesRouteSegments";
import { SOMETIMES_STOP_LABEL } from "./types";
import type { BrigadeInfo, ProfileMetrics, RouteData, VehicleId, Waypoint } from "./types";
import { printKilometres, waypointProgress } from "./waypointProgress";
import { routeStops, routeVias } from "./routePointModel";

export interface PdfDocumentContext {
  heading?: string;
  routeHeadline?: string;
  summary?: string;
  documentTitle?: string;
  fileNameStart?: string;
  fileNameDestination?: string;
  stopListHeading?: string;
  stopListStyle?: "journey" | "stops";
  routeNote?: string;
  /** Link kodowany w QR na stronie listy przystanków. */
  qrCodeText?: string;
  allowNonRoadRoute?: boolean;
}

interface PdfInput {
  route: RouteData;
  waypoints: Waypoint[];
  metrics: ProfileMetrics;
  vehicle: VehicleId;
  brigade?: BrigadeInfo;
  options: PdfOptions;
  documentContext?: PdfDocumentContext;
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

// Znaki sterujące z rozkładów (np. znak NUL z uszkodzonego CSV) psują PDF i potrafią
// rozciąć tekst w jsPDF, więc są zamieniane na spacje. Reguła `no-control-regex`
// jest tu świadomie wyłączona — filtrujemy dokładnie te znaki, o które jej chodzi.
// eslint-disable-next-line no-control-regex
const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 2000);
const checkAbort = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
};

function loadMapTileImage(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    let settled = false;
    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      image.onload = null;
      image.onerror = null;
    };
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const onAbort = () => {
      finish(() => reject(new DOMException("Aborted", "AbortError")));
      image.removeAttribute("src");
    };
    image.onload = () => finish(() => resolve(image));
    image.onerror = () => finish(() => reject(new Error("Kafel mapy jest niedostępny.")));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    image.src = url;
  });
}

const MAP_QR_INSET_MM = 3;
const MAP_QR_CARD_PAD_MM = 2;
const MAP_QR_CARD_WIDTH_MM = PDF_QR_CODE_SIZE_MM + MAP_QR_CARD_PAD_MM * 2;
const MAP_QR_CARD_HEIGHT_MM = PDF_QR_RESERVE_MM + MAP_QR_CARD_PAD_MM;

function getMapQrPlacement(map: { x: number; y: number; width: number; height: number }) {
  const cardRight = map.x + map.width - MAP_QR_INSET_MM;
  const cardBottom = map.y + map.height - MAP_QR_INSET_MM;
  const cardX = cardRight - MAP_QR_CARD_WIDTH_MM;
  const cardY = cardBottom - MAP_QR_CARD_HEIGHT_MM;
  const qr = getPdfQrPlacement(
    cardRight - MAP_QR_CARD_PAD_MM,
    cardBottom - MAP_QR_CARD_PAD_MM,
    "right",
  );
  return {
    cardX,
    cardY,
    cardWidth: MAP_QR_CARD_WIDTH_MM,
    cardHeight: MAP_QR_CARD_HEIGHT_MM,
    qr,
    captionX: cardX + MAP_QR_CARD_WIDTH_MM / 2,
    captionBaseline: cardBottom - Math.max(1.5, PDF_QR_BOTTOM_PADDING_MM - 1.5),
  };
}

function createSafeMapProjection(
  coords: [number, number][],
  width: number,
  height: number,
  basePadding: number,
  qrReservePx?: { left: number; top: number },
) {
  const base = createMapProjection(coords, width, height, basePadding);
  if (!qrReservePx) return base;

  const overlapsQr = (proj: ReturnType<typeof createMapProjection>, markerPad = 18) =>
    coords.some((coord) => {
      const [x, y] = proj.toPoint(coord);
      return x + markerPad >= qrReservePx.left && y + markerPad >= qrReservePx.top;
    });

  if (!overlapsQr(base)) return base;

  // Try fitting the route either above the QR card or left of the QR card
  // (both anchored at (0, 0) so tile coordinates stay exact), picking the larger box.
  const candidates: Array<{ padW: number; padH: number }> = [
    {
      padW: width,
      padH: Math.max(basePadding * 2 + 20, qrReservePx.top - 10),
    },
    {
      padW: Math.max(basePadding * 2 + 20, qrReservePx.left - 10),
      padH: height,
    },
  ];
  let best = base;
  let bestArea = -1;
  for (const candidate of candidates) {
    const inner = createMapProjection(coords, candidate.padW, candidate.padH, basePadding);
    const area = candidate.padW * candidate.padH;
    if (!overlapsQr(inner) && area > bestArea) {
      best = inner;
      bestArea = area;
    }
  }
  if (bestArea >= 0) return best;

  for (let extra = 24; extra <= Math.min(width, height) * 0.45; extra += 24) {
    const padded = createMapProjection(coords, width, height, basePadding + extra);
    if (!overlapsQr(padded)) return padded;
  }
  return best;
}

async function renderMap(input: PdfInput, layout: ReturnType<typeof getPdfLayout>) {
  const { route, waypoints: allWaypoints, options, signal, onProgress } = input;
  const waypoints = routeStops(allWaypoints);
  const width = 1100;
  const height = Math.round((width * layout.map.height) / layout.map.width);
  const coords: [number, number][] = [
    ...route.coords,
    ...(route.variantBranches?.flatMap((branch) => (branch.overlapsMainOnly ? [] : branch.path)) ??
      []),
    ...allWaypoints.map((p) => [p.lat, p.lon] as [number, number]),
  ];
  const hasMapQr =
    input.documentContext?.stopListStyle === "stops" &&
    Boolean(input.documentContext?.qrCodeText?.trim());
  const pxPerMm = width / layout.map.width;
  const qrReservePx = hasMapQr
    ? {
        left: width - (MAP_QR_INSET_MM + MAP_QR_CARD_WIDTH_MM) * pxPerMm - 8,
        top: height - (MAP_QR_INSET_MM + MAP_QR_CARD_HEIGHT_MM) * pxPerMm - 8,
      }
    : undefined;
  const projection = createSafeMapProjection(coords, width, height, 42, qrReservePx);
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Ta przeglądarka nie obsługuje eksportu mapy.");
  ctx.scale(2, 2);
  ctx.fillStyle = "#eef1eb";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#dce3d7";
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
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(cancel, 16000);
    const layers = [TILES.light.base, ...(TILES.light.labels ? [TILES.light.labels] : [])];
    let completed = 0;
    const loadLayer = async (template: string) => {
      let next = 0;
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          while (next < tiles.length) {
            checkAbort(signal);
            const tile = tiles[next++];
            const x = ((tile.x % count) + count) % count;
            const url = template
              .replace("{z}", String(projection.nativeZoom))
              .replace("{x}", String(x))
              .replace("{y}", String(tile.y));
            try {
              const image = await loadMapTileImage(url, controller.signal);
              ctx.drawImage(
                image,
                tile.x * tileSize - projection.origin[0],
                tile.y * tileSize - projection.origin[1],
                tileSize + 0.5,
                tileSize + 0.5,
              );
            } catch {
              checkAbort(signal);
              missingTiles += 1;
            }
            completed += 1;
            onProgress?.(
              `Przygotowuję podkład mapy (${completed}/${tiles.length * layers.length})...`,
            );
          }
        }),
      );
    };
    try {
      for (const layer of layers) await loadLayer(layer);
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
    }
  }

  checkAbort(signal);
  onProgress?.("Rysuję całą trasę i wszystkie punkty...");
  const line = (
    coords: readonly [number, number][],
    color: string,
    weight: number,
    dash?: readonly number[],
  ) => {
    if (coords.length < 2) return;
    ctx.save();
    if (typeof ctx.setLineDash === "function") {
      ctx.setLineDash(dash ? [...dash] : []);
    }
    ctx.beginPath();
    coords.forEach((coord, index) => {
      const [x, y] = projection.toPoint(coord);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();
  };
  const explicitVariants = (route.variantBranches ?? []).filter(
    (branch) => !branch.overlapsMainOnly && branch.path.length >= 2,
  );
  const variantBranches =
    route.variantBranches !== undefined
      ? explicitVariants
      : route.coords.length >= 2 && waypoints.some((stop) => stop.sometimes === true)
        ? deriveFallbackVariantBranches(route.coords, waypoints, route.coords).filter(
            (branch) => !branch.overlapsMainOnly && branch.path.length >= 2,
          )
        : [];
  ctx.save();
  if (route.coords.length >= 2) {
    ctx.globalAlpha = 1;
    line(route.coords, "#ffffff", 9);
  }
  // Independent dashed variant branches (no thick white casing at junctions).
  for (const branch of variantBranches) {
    ctx.save();
    ctx.globalAlpha = SOMETIMES_ROUTE_OPACITY;
    line(branch.path, SOMETIMES_ROUTE_COLOR, VARIANT_ROUTE_WEIGHT_PDF, VARIANT_ROUTE_DASH_CANVAS);
    ctx.restore();
  }
  if (route.coords.length >= 2) {
    ctx.globalAlpha = 1;
    line(route.coords, MAIN_ROUTE_COLOR, 4.5);
  }
  ctx.restore();

  // Static direction chevrons matching the interactive map (`routeArrows`).
  if (typeof ctx.translate === "function" && typeof ctx.rotate === "function") {
    const drawArrow = (
      coord: readonly [number, number],
      bearingDeg: number,
      color: string,
      size: number,
    ) => {
      const [x, y] = projection.toPoint([coord[0], coord[1]]);
      const rad = (bearingDeg * Math.PI) / 180;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rad - Math.PI / 2);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (typeof ctx.setLineDash === "function") ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(-size * 0.55, -size * 0.55);
      ctx.lineTo(size * 0.45, 0);
      ctx.lineTo(-size * 0.55, size * 0.55);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = size * 0.52;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = size * 0.26;
      ctx.stroke();
      ctx.restore();
    };
    if (route.coords.length >= 2) {
      const mainArrows = routeArrowPoints(route.coords, route.steps ?? []);
      const stride = Math.max(1, Math.ceil(mainArrows.length / 60));
      for (let i = 0; i < mainArrows.length; i += stride) {
        const arrow = mainArrows[i];
        drawArrow([arrow.lat, arrow.lon], arrow.bearing, "#0d4f3b", 6.5);
      }
    }
    for (const branch of variantBranches) {
      if (polylineMeters(branch.path) < VARIANT_ARROW_MIN_LENGTH_M) continue;
      const variantArrows = routeArrowPoints(branch.path, [], {
        maxArrows: 10,
        straightMaxGapMeters: 350,
        minGapMeters: 160,
      });
      for (const arrow of variantArrows) {
        drawArrow([arrow.lat, arrow.lon], arrow.bearing, SOMETIMES_ROUTE_COLOR, 5.2);
      }
    }
  }
  waypoints.forEach((point, index) => {
    const [x, y] = projection.toPoint([point.lat, point.lon]);
    const end = index === waypoints.length - 1;
    const start = index === 0;
    // A white intermediate badge cuts the route into apparently separate
    // pieces. Fixed stops use the main line colour so the connection stays
    // continuous; sometimes stops remain a secondary, distinct variant.
    const fixedIntermediateStop = !point.sometimes && !start && !end;
    const markerFill = point.sometimes
      ? SOMETIMES_ROUTE_COLOR
      : start
        ? "#d7f36e"
        : end
          ? "#0d4f3b"
          : MAIN_ROUTE_COLOR;
    const markerStroke = point.sometimes
      ? "#ffffff"
      : fixedIntermediateStop
        ? MAIN_ROUTE_COLOR
        : "#0d4f3b";
    const labelColor = point.sometimes || fixedIntermediateStop || end ? "#ffffff" : "#0d4f3b";
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, start || end ? 13 : 10, 0, Math.PI * 2);
    ctx.fillStyle = markerFill;
    ctx.fill();
    ctx.strokeStyle = markerStroke;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = labelColor;
    ctx.fillText(
      input.documentContext?.stopListStyle === "stops"
        ? String(index + 1)
        : start
          ? "A"
          : end
            ? "B"
            : String(index),
      x,
      y + 0.5,
    );
    ctx.restore();
  });
  routeVias(allWaypoints).forEach((point) => {
    const [x, y] = projection.toPoint([point.lat, point.lon]);
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = "#7c3aed";
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  });

  // Compact legend matching the two-layer map styling whenever variant branches are shown.
  if (variantBranches.length > 0 || waypoints.some((stop) => stop.sometimes === true)) {
    const legendX = 18;
    const legendW = 248;
    const legendH = route.coords.length >= 2 ? 52 : 32;
    const legendY = height - legendH - 18;
    ctx.save();
    ctx.globalAlpha = 0.94;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(legendX, legendY, legendW, legendH);
    if (typeof ctx.strokeRect === "function") {
      ctx.strokeStyle = "#cbd8c5";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(legendX, legendY, legendW, legendH);
    }
    ctx.globalAlpha = 1;
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    let rowY = legendY + 17;
    if (route.coords.length >= 2) {
      if (typeof ctx.setLineDash === "function") ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(legendX + 12, rowY);
      ctx.lineTo(legendX + 44, rowY);
      ctx.strokeStyle = MAIN_ROUTE_COLOR;
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.fillStyle = "#13221b";
      ctx.fillText("Trasa główna (stała)", legendX + 54, rowY + 0.5);
      rowY += 20;
    }
    if (typeof ctx.setLineDash === "function") ctx.setLineDash([...VARIANT_ROUTE_DASH_CANVAS]);
    ctx.beginPath();
    ctx.moveTo(legendX + 12, rowY);
    ctx.lineTo(legendX + 44, rowY);
    ctx.strokeStyle = SOMETIMES_ROUTE_COLOR;
    ctx.lineWidth = VARIANT_ROUTE_WEIGHT_PDF;
    ctx.lineCap = "round";
    ctx.stroke();
    if (typeof ctx.setLineDash === "function") ctx.setLineDash([]);
    ctx.fillStyle = "#13221b";
    ctx.fillText(SOMETIMES_STOP_LABEL, legendX + 54, rowY + 0.5);
    ctx.restore();
  }
  return { canvas, missingTiles };
}

export async function createRoutePdf(input: PdfInput) {
  const {
    route,
    waypoints: allWaypoints,
    metrics,
    vehicle,
    brigade,
    options,
    signal,
    onProgress,
  } = input;
  const waypoints = routeStops(allWaypoints);
  const documentContext = input.documentContext;
  if (route.engine !== "osrm" && !documentContext?.allowNonRoadRoute) {
    throw new Error("Najpierw wyznacz trasę drogową.");
  }
  const hasDrawableVariant =
    route.variantBranches?.some((branch) => !branch.overlapsMainOnly && branch.path.length >= 2) ??
    false;
  if ((route.coords.length < 2 && !hasDrawableVariant) || waypoints.length < 2) {
    throw new Error("Trasa musi mieć co najmniej dwa punkty.");
  }
  checkAbort(signal);
  const brandName = options.customBrandName?.trim() || APP_NAME;
  const brigadeTitle = formatBrigadeTitle(brigade);
  const allCoords: [number, number][] = [
    ...route.coords,
    ...(route.variantBranches?.flatMap((branch) => (branch.overlapsMainOnly ? [] : branch.path)) ??
      []),
    ...allWaypoints.map((p) => [p.lat, p.lon] as [number, number]),
  ];
  const compactMapHeader = documentContext?.stopListStyle === "stops";
  const layout = getPdfLayout(options, allCoords, { compactMapHeader });
  const { width, height, margin, map } = layout;
  const contentWidth = width - margin * 2;
  onProgress?.("Przygotowuję dokument z marginesem 20 mm...");
  const { loadLatoFontBase64 } = await import("./latoFont");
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
    title: resolveBrandPlaceholders(
      clean(documentContext?.documentTitle ?? PRINT_TITLE_TEMPLATE),
      brandName,
    ),
    author: brandName,
    creator: brandName,
    subject: brigadeTitle || clean(documentContext?.routeHeadline ?? "Plan przejazdu"),
  });

  const fitText = (text: string, x: number, y: number, maxWidth: number, fontSize = 11) => {
    doc.setFontSize(fontSize);
    while (doc.getTextWidth(text) > maxWidth && fontSize > 6) {
      fontSize -= 0.5;
      doc.setFontSize(fontSize);
    }
    const lines = doc.splitTextToSize(clean(text), maxWidth) as string[];
    doc.text(lines[0] || "", x, y);
  };

  if (!compactMapHeader) {
    doc.setTextColor("#0d4f3b");
    fitText(
      brandedHeading(documentContext?.heading ?? "PLAN PODRÓŻY", brandName),
      margin,
      26,
      contentWidth,
      20,
    );
    doc.setTextColor("#13221b");
    const routeHeadline =
      documentContext?.routeHeadline ??
      (brigadeTitle
        ? `${brigadeTitle}  |  ${clean(waypoints[0].short)} > ${clean(waypoints[waypoints.length - 1].short)}`
        : `${clean(waypoints[0].short)} > ${clean(waypoints[waypoints.length - 1].short)}`);
    fitText(routeHeadline, margin, 34, contentWidth, 12);
    const profile = metrics.name ?? vehicle;
    const timeModel =
      metrics.customSpeed === undefined
        ? "czas orientacyjny"
        : `Własna prędkość: ${metrics.customSpeed.toLocaleString("pl-PL")} km/h`;
    const summary =
      documentContext?.summary ??
      `${profile}  |  ${formatDistance(metrics.distance)}  |  ${formatDuration(metrics.duration)}  |  ${timeModel}  |  ${waypoints.length} przystanków`;
    fitText(summary, margin, 42, contentWidth, 9);
  }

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

  // Place QR code safely in the bottom-right corner of the map (outside route bounds).
  const mapQrCode =
    documentContext?.stopListStyle === "stops" && documentContext.qrCodeText?.trim()
      ? encodeQr(documentContext.qrCodeText.trim())
      : null;
  if (mapQrCode) {
    const placement = getMapQrPlacement(map);
    doc.setFillColor("#ffffff");
    doc.rect(placement.cardX, placement.cardY, placement.cardWidth, placement.cardHeight, "F");
    doc.setDrawColor("#cbd8c5");
    doc.setLineWidth(0.25);
    doc.rect(placement.cardX, placement.cardY, placement.cardWidth, placement.cardHeight, "S");
    drawPdfQrCode(doc, mapQrCode, placement.qr);
    doc.setTextColor("#0d4f3b");
    doc.setFontSize(7);
    doc.text("Skanuj link do trasy", placement.captionX, placement.captionBaseline, {
      align: "center",
    });
  }

  const warning =
    missingTiles > 0
      ? "Podkład mapy niepełny lub niedostępny. Cała geometria trasy i wszystkie punkty są zachowane."
      : !options.background
        ? "Schemat bez podkładu. Cała geometria trasy i wszystkie punkty są zachowane."
        : documentContext?.stopListStyle === "stops"
          ? "Pełna geometria propozycji. Numery na mapie odpowiadają kolejności przystanków."
          : "Cała trasa na jednej mapie, niezależnie od widoku w aplikacji. A: start, B: meta, numery: przystanki.";
  doc.setTextColor(missingTiles ? "#946114" : "#586b60");
  fitText(warning, margin, map.y + map.height + 5, contentWidth, 7.5);

  let y = 0;
  const newSectionPage = (heading: string) => {
    doc.addPage(options.format, layout.orientation);
    doc.setTextColor("#0d4f3b");
    const pageHeading = brigadeTitle
      ? `${heading} · ${brigadeTitle}`
      : documentContext?.routeHeadline
        ? `${heading} · ${documentContext.routeHeadline}`
        : heading;
    fitText(brandedHeading(pageHeading, brandName), margin, 27, contentWidth, 17);
    doc.setDrawColor("#d2dccf");
    doc.line(margin, 31, width - margin, 31);
    y = 39;
  };
  const newStopListPage = (heading: string) => {
    const pageWidth = 210;
    const pageHeight = 297;
    const pageContentWidth = pageWidth - margin * 2;
    doc.addPage("a4", "portrait");
    doc.setTextColor("#0d4f3b");
    const pageHeading = documentContext?.routeHeadline
      ? `${heading} · ${documentContext.routeHeadline}`
      : heading;
    fitText(brandedHeading(pageHeading, brandName), margin, 27, pageContentWidth, 24);
    doc.setDrawColor("#d2dccf");
    doc.line(margin, 31, pageWidth - margin, 31);
    y = 39;
    return {
      width: pageWidth,
      height: pageHeight,
      contentWidth: pageContentWidth,
      bottom: pageHeight - margin - 15,
    };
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

  if (options.includeWaypoints || documentContext?.stopListStyle === "stops") {
    onProgress?.(
      documentContext?.stopListStyle === "stops"
        ? "Dodaję listę przystanków..."
        : "Dodaję listę przystanków...",
    );
    const endX = width - margin;
    if (documentContext?.stopListStyle === "stops") {
      const heading = documentContext.stopListHeading ?? `Przystanki (${waypoints.length})`;
      const stopPage = newStopListPage(heading);
      let stopY = 49;

      const note = documentContext.routeNote?.trim();
      if (note) {
        const allNoteLines = doc.splitTextToSize(
          clean(note),
          stopPage.contentWidth - 19,
        ) as string[];
        const noteLines = allNoteLines.slice(0, 2);
        if (allNoteLines.length > noteLines.length && noteLines.length > 0) {
          noteLines[noteLines.length - 1] = `${noteLines[noteLines.length - 1].trimEnd()}…`;
        }
        doc.setTextColor("#0d4f3b");
        doc.setFontSize(7.5);
        doc.text("Opis:", margin + 1, stopY + 3);
        doc.setTextColor("#13221b");
        doc.setFontSize(7.5);
        doc.text(noteLines, margin + 13, stopY + 3, { lineHeightFactor: 1.15 });
        stopY += noteLines.length * 3.3 + 2;
        doc.setDrawColor("#e3e9e0");
        doc.line(margin, stopY - 1, stopPage.width - margin, stopY - 1);
        stopY += 1;
      }

      const availableHeight = stopPage.bottom - stopY;
      // QR jest na mapie w prawym dolnym rogu, więc obie kolumny przystanków mają pełną wysokość.
      const stopListLayout = getPdfStopListLayout(waypoints.length, availableHeight);
      const columnCount = stopListLayout.columnCount;
      const gutter = columnCount === 2 ? 4 : 0;
      const columnWidth = (stopPage.contentWidth - gutter) / columnCount;
      const leftColumnX = margin;
      const rightColumnX = margin + columnWidth + gutter;
      doc.setFillColor("#edf1e9");
      doc.rect(margin, 35, stopPage.contentWidth, 10, "F");
      for (const x of columnCount === 2 ? [leftColumnX, rightColumnX] : [leftColumnX]) {
        doc.setTextColor("#4d6254");
        doc.setFontSize(10);
        doc.text("Nr. / przystanek", x + 1, 39);
        doc.setFontSize(7.5);
        doc.text("Współrzędne", x + 1, 43);
      }

      const rowHeight = stopListLayout.rowHeight;
      const stops = waypoints.map((point, index) => ({
        value: {
          point,
          index,
          label: point.sometimes ? `${point.label} · ${SOMETIMES_STOP_LABEL}` : point.label,
        },
        height: rowHeight,
      }));
      const [leftColumn, rightColumn] =
        columnCount === 2
          ? splitPdfStopColumns(stops, availableHeight, availableHeight)
          : [stops, [] as typeof stops];
      const stopFontSize = stopListLayout.fontSize;
      const detailFontSize = Math.min(13, stopFontSize * 0.72);
      const coordinateWidth = columnWidth - 2;
      const drawStopName = (label: string, x: number, baseline: number, maxWidth: number) => {
        const characters = Array.from(clean(label).trim());
        let display = characters.join("");
        let fontSize = stopFontSize;
        doc.setFontSize(fontSize);
        while (doc.getTextWidth(display) > maxWidth && fontSize > 4.5) {
          fontSize = Math.max(4.5, fontSize - 0.25);
          doc.setFontSize(fontSize);
        }
        if (doc.getTextWidth(display) > maxWidth) {
          while (characters.length > 0 && doc.getTextWidth(`${characters.join("")}…`) > maxWidth) {
            characters.pop();
          }
          display = `${characters.join("").trimEnd()}…`;
        }
        doc.text(display, x, baseline);
      };
      const drawColumn = (column: typeof stops, x: number) => {
        let rowY = stopY;
        for (const { value, height: itemHeight } of column) {
          const nameBaseline = rowY + itemHeight * 0.32;
          const detailBaseline = rowY + itemHeight * 0.73;
          const coordinate = `${value.point.lat.toFixed(6)}, ${value.point.lon.toFixed(6)}`;
          const nameX = x + 8;
          const nameWidth = columnWidth - 9;
          const coordinateX = x + 1;

          doc.setTextColor("#0d4f3b");
          doc.setFontSize(stopFontSize);
          doc.text(String(value.index + 1), x + 1, nameBaseline);
          doc.setTextColor("#13221b");
          drawStopName(value.label, nameX, nameBaseline, nameWidth);

          doc.setTextColor("#68776c");
          doc.setFontSize(detailFontSize);
          while (doc.getTextWidth(coordinate) > coordinateWidth && doc.getFontSize() > 1) {
            doc.setFontSize(Math.max(1, doc.getFontSize() - 0.25));
          }
          doc.text(coordinate, coordinateX, detailBaseline);

          doc.setDrawColor("#e3e9e0");
          doc.line(x, rowY + itemHeight - 0.2, x + columnWidth, rowY + itemHeight - 0.2);
          rowY += itemHeight;
        }
      };
      drawColumn(leftColumn, leftColumnX);
      if (columnCount === 2) drawColumn(rightColumn, rightColumnX);
    } else {
      const coordinatesX = endX - 109;
      const distanceRight = endX - 36;
      const addressX = margin + 10;
      const addressWidth = coordinatesX - addressX - 4;
      const progress = waypointProgress(route, allWaypoints, metrics);
      const waypointPage = (continuation = false) => {
        newSectionPage(`Przystanki (${waypoints.length})${continuation ? " (cd.)" : ""}`);
        doc.setFillColor("#edf1e9");
        doc.rect(margin, 35, contentWidth, 10, "F");
        doc.setTextColor("#4d6254");
        doc.setFontSize(8);
        doc.text("Punkt / adres", margin + 1, 41);
        doc.text("Współrzędne", coordinatesX, 41);
        doc.text("Km od startu", distanceRight, 41, { align: "right" });
        doc.text("Czas od startu", endX - 1, 41, { align: "right" });
        y = 53;
      };
      waypointPage();
      progress.forEach((item, index) => {
        const { point } = item;
        const label = index === 0 ? "A" : index === waypoints.length - 1 ? "B" : String(index);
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
          doc.text(offset === 0 ? label : "cd.", margin + 1, y);
          doc.setTextColor("#13221b");
          doc.setFontSize(9.5);
          doc.text(part, addressX, y, { lineHeightFactor: 1.3 });
          doc.setFontSize(8);
          doc.setTextColor("#68776c");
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
          y += rowHeight;
          doc.setDrawColor("#e3e9e0");
          doc.line(margin, y - 4, endX, y - 4);
          offset += part.length;
        } while (offset < lines.length);
      });
    }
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
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setTextColor("#68776c");
    if (page === 1) {
      const credit = options.background
        ? "© Esri, HERE, Garmin | © OpenStreetMap contributors | openstreetmap.org/copyright"
        : "© OpenStreetMap contributors | openstreetmap.org/copyright";
      fitText(credit, margin, pageHeight - margin - 1, pageWidth - margin * 2 - 16, 7.5);
    }
    doc.setFontSize(7);
    doc.text(`${page}/${pageCount}`, pageWidth - margin, pageHeight - margin - 1, {
      align: "right",
    });
  }
  checkAbort(signal);
  return { doc, missingTiles, pageCount, layout };
}

export async function exportRoutePdf(input: PdfInput) {
  const result = await createRoutePdf(input);
  checkAbort(input.signal);
  input.onProgress?.("Zapisuję plik PDF...");
  const brandName = input.options.customBrandName?.trim() || APP_NAME;
  const brigadeTitle = formatBrigadeTitle(input.brigade);
  const stopWaypoints = routeStops(input.waypoints);
  const fileName =
    input.documentContext?.fileNameStart && input.documentContext.fileNameDestination
      ? routeFilename(
          input.documentContext.fileNameStart,
          input.documentContext.fileNameDestination,
          "pdf",
          undefined,
          brandName,
        )
      : routeFilename(
          stopWaypoints[0]?.short ?? "start",
          stopWaypoints[stopWaypoints.length - 1]?.short ?? "meta",
          "pdf",
          brigadeTitle,
          brandName,
        );
  await result.doc.save(fileName, { returnPromise: true });
  return { missingTiles: result.missingTiles, pageCount: result.pageCount };
}
