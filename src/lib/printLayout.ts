export interface PdfOptions {
  format: "a4" | "a3";
  orientation: "auto" | "portrait" | "landscape";
  includeWaypoints: boolean;
  includeInstructions: boolean;
  background: boolean;
  customBrandName?: string;
}

export const PDF_MARGIN_MM = 20;
export const DEFAULT_PDF_OPTIONS: PdfOptions = {
  format: "a4",
  orientation: "auto",
  includeWaypoints: true,
  includeInstructions: false,
  background: true,
  customBrandName: "",
};

export interface PdfLayoutOptions {
  /** Reserve no title area above the map when the first page is map-only. */
  compactMapHeader?: boolean;
}

export const PDF_STOP_LIST_MAX_FONT_SIZE = 24;

export interface PdfStopListLayout {
  columnCount: 1 | 2;
  rowsPerColumn: number;
  rowHeight: number;
  fontSize: number;
}

export interface PdfStopListLayoutOptions {
  /** Space reserved at the bottom of the second column, for example for a QR code. */
  secondColumnReserve?: number;
}

/** Fits the stop list on one portrait A4 page, increasing its type up to 24 pt when possible. */
export function getPdfStopListLayout(
  stopCount: number,
  availableHeight: number,
  options: PdfStopListLayoutOptions = {},
): PdfStopListLayout {
  if (!Number.isInteger(stopCount) || stopCount <= 0) {
    throw new Error("Lista przystanków musi zawierać co najmniej jeden wpis.");
  }
  if (!Number.isFinite(availableHeight) || availableHeight <= 0.1) {
    throw new Error("Nieprawidłowa wysokość listy przystanków.");
  }
  const secondColumnReserve = options.secondColumnReserve ?? 0;
  if (
    !Number.isFinite(secondColumnReserve) ||
    secondColumnReserve < 0 ||
    secondColumnReserve >= availableHeight - 0.1
  ) {
    throw new Error("Nieprawidłowa rezerwa miejsca w drugiej kolumnie.");
  }

  const pointsToMillimetres = 25.4 / 72;
  const baselineGap = 0.73 - 0.32;
  const leadingFactor = 1.15;
  const maxRowHeight =
    (PDF_STOP_LIST_MAX_FONT_SIZE * pointsToMillimetres * leadingFactor) / baselineGap;
  const fontSizeForHeight = (rowHeight: number) =>
    Math.min(
      PDF_STOP_LIST_MAX_FONT_SIZE,
      (rowHeight * baselineGap) / (pointsToMillimetres * leadingFactor),
    );

  if (secondColumnReserve > 0) {
    // The QR code belongs only to the second column. Choose the split which
    // allows the largest readable rows while respecting both column heights.
    const secondColumnHeight = availableHeight - secondColumnReserve;
    let best: { leftCount: number; rightCount: number; rowHeight: number } | null = null;
    const lastLeftCount = stopCount === 1 ? 1 : stopCount - 1;
    for (let leftCount = 1; leftCount <= lastLeftCount; leftCount += 1) {
      const rightCount = stopCount - leftCount;
      const rowHeight = Math.min(
        maxRowHeight,
        (availableHeight - 0.1) / leftCount,
        rightCount > 0 ? (secondColumnHeight - 0.1) / rightCount : Infinity,
      );
      if (
        !best ||
        rowHeight > best.rowHeight + 1e-9 ||
        (Math.abs(rowHeight - best.rowHeight) <= 1e-9 &&
          Math.abs(leftCount - rightCount) < Math.abs(best.leftCount - best.rightCount))
      ) {
        best = { leftCount, rightCount, rowHeight };
      }
    }
    if (!best) throw new Error("Lista przystanków nie mieści się w dwóch kolumnach.");
    return {
      columnCount: 2,
      rowsPerColumn: Math.max(best.leftCount, best.rightCount),
      rowHeight: best.rowHeight,
      fontSize: fontSizeForHeight(best.rowHeight),
    };
  }

  const oneColumnRowHeight = Math.min(maxRowHeight, (availableHeight - 0.1) / stopCount);
  const columnCount: 1 | 2 = fontSizeForHeight(oneColumnRowHeight) >= 18 ? 1 : 2;
  const rowsPerColumn = Math.ceil(stopCount / columnCount);
  const rowHeight = Math.min(maxRowHeight, (availableHeight - 0.1) / rowsPerColumn);
  return { columnCount, rowsPerColumn, rowHeight, fontSize: fontSizeForHeight(rowHeight) };
}

export interface PdfStopCell<T> {
  value: T;
  height: number;
}

/** Splits the ordered stop list into balanced columns while preserving reading order. */
export function splitPdfStopColumns<T>(
  stops: readonly PdfStopCell<T>[],
  maxColumnHeight: number,
  secondColumnMaxHeight = maxColumnHeight,
): [PdfStopCell<T>[], PdfStopCell<T>[]] {
  if (
    !Number.isFinite(maxColumnHeight) ||
    maxColumnHeight <= 0 ||
    !Number.isFinite(secondColumnMaxHeight) ||
    secondColumnMaxHeight <= 0
  ) {
    throw new Error("Nieprawidłowa wysokość listy przystanków.");
  }
  const heights = stops.map(({ height }) => {
    if (
      !Number.isFinite(height) ||
      height <= 0 ||
      height > Math.max(maxColumnHeight, secondColumnMaxHeight)
    ) {
      throw new Error("Przystanek nie mieści się w kolumnie wydruku.");
    }
    return height;
  });
  const totalHeight = heights.reduce((total, height) => total + height, 0);
  if (totalHeight > maxColumnHeight + secondColumnMaxHeight) {
    throw new Error("Lista przystanków nie mieści się na jednej stronie.");
  }

  let bestCut = 0;
  let bestImbalance = Infinity;
  let leftHeight = 0;
  for (let cut = 0; cut <= stops.length; cut += 1) {
    const rightHeight = totalHeight - leftHeight;
    if (leftHeight <= maxColumnHeight && rightHeight <= secondColumnMaxHeight) {
      const imbalance = Math.abs(leftHeight - rightHeight);
      if (imbalance < bestImbalance || (imbalance === bestImbalance && cut > bestCut)) {
        bestCut = cut;
        bestImbalance = imbalance;
      }
    }
    leftHeight += heights[cut] ?? 0;
  }
  if (!Number.isFinite(bestImbalance)) {
    throw new Error("Lista przystanków nie mieści się w kolumnach wydruku.");
  }
  return [stops.slice(0, bestCut), stops.slice(bestCut)];
}

type Coordinate = [number, number];

function worldPoint([lat, lon]: Coordinate, anchor: number): Coordinate {
  let x = (lon + 180) / 360;
  while (x - anchor > 0.5) x -= 1;
  while (x - anchor < -0.5) x += 1;
  const sine = Math.sin((Math.max(-85.051128, Math.min(85.051128, lat)) * Math.PI) / 180);
  return [x, 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)];
}

export function createMapProjection(
  coords: Coordinate[],
  width: number,
  height: number,
  padding = 32,
) {
  if (!coords.length || width <= padding * 2 || height <= padding * 2)
    throw new Error("Nieprawidłowy obszar mapy.");
  const anchor = (coords[0][1] + 180) / 360;
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const coord of coords) {
    if (!coord.every(Number.isFinite)) throw new Error("Nieprawidłowe współrzędne trasy.");
    const [x, y] = worldPoint(coord, anchor);
    bounds.minX = Math.min(bounds.minX, x);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxY = Math.max(bounds.maxY, y);
  }
  const spanX = Math.max(1e-8, bounds.maxX - bounds.minX);
  const spanY = Math.max(1e-8, bounds.maxY - bounds.minY);
  const zoom = Math.min(
    16,
    Math.log2(
      Math.min((width - padding * 2) / (spanX * 256), (height - padding * 2) / (spanY * 256)),
    ),
  );
  const worldSize = 256 * 2 ** zoom;
  const origin: Coordinate = [
    ((bounds.minX + bounds.maxX) / 2) * worldSize - width / 2,
    ((bounds.minY + bounds.maxY) / 2) * worldSize - height / 2,
  ];
  return {
    bounds,
    zoom,
    nativeZoom: Math.max(0, Math.floor(zoom)),
    origin,
    width,
    height,
    toPoint: (coord: Coordinate): Coordinate => {
      const [x, y] = worldPoint(coord, anchor);
      return [x * worldSize - origin[0], y * worldSize - origin[1]];
    },
  };
}

export function getPdfLayout(
  options: PdfOptions,
  coords: Coordinate[],
  layoutOptions: PdfLayoutOptions = {},
) {
  const projection = createMapProjection(coords, 1000, 1000);
  const { bounds } = projection;
  const orientation: "portrait" | "landscape" =
    options.orientation === "auto"
      ? bounds.maxX - bounds.minX > (bounds.maxY - bounds.minY) * 1.15
        ? "landscape"
        : "portrait"
      : options.orientation;
  const short = options.format === "a3" ? 297 : 210;
  const long = options.format === "a3" ? 420 : 297;
  const width = orientation === "landscape" ? long : short;
  const height = orientation === "landscape" ? short : long;
  const mapTop = layoutOptions.compactMapHeader ? PDF_MARGIN_MM : 49;
  return {
    orientation,
    width,
    height,
    margin: PDF_MARGIN_MM,
    map: {
      x: PDF_MARGIN_MM,
      y: mapTop,
      width: width - PDF_MARGIN_MM * 2,
      height: height - mapTop - PDF_MARGIN_MM - 16,
    },
  };
}
