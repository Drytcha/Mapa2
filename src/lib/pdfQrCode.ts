import type { QrCode } from "./qrCode";

/** Wymiary bloku QR na stronie listy przystanków PDF (milimetry). */
export const PDF_QR_CODE_SIZE_MM = 32;
export const PDF_QR_CAPTION_GAP_MM = 4;
export const PDF_QR_BOTTOM_PADDING_MM = 4;
export const PDF_QR_RESERVE_MM =
  PDF_QR_CODE_SIZE_MM + PDF_QR_CAPTION_GAP_MM + PDF_QR_BOTTOM_PADDING_MM;
export const PDF_QR_QUIET_ZONE_MODULES = 4;

export interface PdfQrPlacement {
  x: number;
  y: number;
  size: number;
  captionBaseline: number;
}

/**
 * QR stoi poniżej listy. Domyślnie jest wyrównany do prawej krawędzi;
 * `align: "left"` pozwala umieścić go w lewej krawędzi drugiej kolumny.
 * `bottomEdge` jest dolną krawędzią zarezerwowanego bloku QR, a nie dolnym
 * marginesem strony — dzięki temu kod nie może nachodzić na stopkę.
 */
export function getPdfQrPlacement(
  edge: number,
  bottomEdge: number,
  align: "left" | "right" = "right",
): PdfQrPlacement {
  return {
    x: align === "left" ? edge : edge - PDF_QR_CODE_SIZE_MM,
    y: bottomEdge - PDF_QR_RESERVE_MM,
    size: PDF_QR_CODE_SIZE_MM,
    captionBaseline: bottomEdge - PDF_QR_BOTTOM_PADDING_MM,
  };
}

/** Minimalny interfejs jsPDF potrzebny do narysowania modułów QR. */
export interface PdfQrDocument {
  setFillColor(color: string): void;
  setDrawColor(color: string): void;
  setLineWidth(width: number): void;
  rect(x: number, y: number, width: number, height: number, style?: string): void;
}

/** Rysuje QR z wymaganym odstępem ciszy; nie używa rastrowego obrazu. */
export function drawPdfQrCode(doc: PdfQrDocument, code: QrCode, placement: PdfQrPlacement): void {
  const moduleSize = placement.size / (code.size + PDF_QR_QUIET_ZONE_MODULES * 2);
  doc.setFillColor("#ffffff");
  doc.rect(placement.x, placement.y, placement.size, placement.size, "F");
  doc.setFillColor("#000000");
  for (let row = 0; row < code.size; row += 1) {
    for (let col = 0; col < code.size; col += 1) {
      if (!code.modules[row][col]) continue;
      doc.rect(
        placement.x + (col + PDF_QR_QUIET_ZONE_MODULES) * moduleSize,
        placement.y + (row + PDF_QR_QUIET_ZONE_MODULES) * moduleSize,
        moduleSize,
        moduleSize,
        "F",
      );
    }
  }
  doc.setDrawColor("#d2dccf");
  doc.setLineWidth(0.2);
  doc.rect(placement.x, placement.y, placement.size, placement.size, "S");
}
