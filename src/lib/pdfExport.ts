// Eksport PDF: treść rysowana na canvasie (fonty self-host → poprawne polskie znaki),
// strony wstawiane do jspdf importowanego leniwie (nie obciąża startu aplikacji).
import { ENV } from "../config/env";

export interface PdfSection {
  title?: string;
  rows: string[];
}

export interface PdfDocument {
  filename: string;
  heading: string;
  meta: string[];
  sections: PdfSection[];
  note?: string;
  /** Mapka (np. warianty tras brygady) rysowana pod nagłówkiem. */
  coverImage?: HTMLCanvasElement;
  coverCaption?: string;
}

const PAGE_W = 794; // A4 przy 96 dpi
const PAGE_H = 1123;
const MARGIN = 56;
const CONTENT_W = PAGE_W - MARGIN * 2;
const LINE_H = 20;
const FONT_STACK = '"Manrope Variable", system-ui, sans-serif';

interface PageState {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  y: number;
}

function newPage(): PageState {
  const canvas = document.createElement("canvas");
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas niedostępny — nie mogę wygenerować PDF.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  ctx.fillStyle = "#0f172a";
  return { canvas, ctx, y: MARGIN };
}

function drawWrapped(
  page: PageState,
  text: string,
  opts: { size?: number; color?: string; weight?: number; x?: number; maxWidth?: number } = {},
): void {
  const { ctx } = page;
  const size = opts.size ?? 13;
  const weight = opts.weight ?? 400;
  const x = opts.x ?? MARGIN;
  const maxWidth = opts.maxWidth ?? CONTENT_W;
  ctx.font = `${weight} ${size}px ${FONT_STACK}`;
  ctx.fillStyle = opts.color ?? "#0f172a";
  const words = text.split(/\s+/).filter(Boolean);
  let line = "";
  const flush = (): void => {
    ctx.fillText(line, x, page.y);
    page.y += LINE_H * (size / 13);
    line = "";
  };
  for (const w of words) {
    const probe = line ? `${line} ${w}` : w;
    if (ctx.measureText(probe).width > maxWidth && line) flush();
    line = probe;
  }
  if (line) flush();
}

function plDateTime(ms: number): string {
  return new Intl.DateTimeFormat("pl-PL", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Warsaw",
  }).format(ms);
}

export async function exportPdf(doc: PdfDocument): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const pages: PageState[] = [];
  let page = newPage();
  pages.push(page);

  const pageBreak = (): void => {
    page = newPage();
    pages.push(page);
  };
  const ensureSpace = (needed: number): void => {
    if (page.y + needed > PAGE_H - MARGIN - 28) pageBreak();
  };

  // Nagłówek dokumentu (branding).
  page.y += 6;
  page.ctx.fillStyle = "#0d4f3b";
  page.ctx.fillRect(MARGIN, page.y - 12, CONTENT_W, 3);
  drawWrapped(page, doc.heading, { size: 22, weight: 700 });
  page.y += 4;
  for (const m of doc.meta) {
    ensureSpace(LINE_H);
    drawWrapped(page, m, { size: 12, color: "#475569" });
  }
  page.y += 10;

  if (doc.coverImage) {
    const imgW = CONTENT_W;
    const imgH = Math.round((doc.coverImage.height / Math.max(1, doc.coverImage.width)) * imgW);
    ensureSpace(imgH + (doc.coverCaption ? LINE_H + 8 : 8));
    page.ctx.drawImage(doc.coverImage, MARGIN, page.y - 8, imgW, imgH);
    page.y += imgH + 4;
    if (doc.coverCaption) {
      drawWrapped(page, doc.coverCaption, { size: 10, color: "#64748b" });
      page.y += 6;
    }
    page.y += 6;
  }

  for (const section of doc.sections) {
    ensureSpace(LINE_H * 2);
    if (section.title) {
      drawWrapped(page, section.title, { size: 15, weight: 700, color: "#0d4f3b" });
      page.y += 4;
    }
    for (const row of section.rows) {
      ensureSpace(LINE_H);
      drawWrapped(page, row, { size: 13 });
    }
    page.y += 12;
  }

  if (doc.note) {
    ensureSpace(LINE_H * 2);
    drawWrapped(page, doc.note, { size: 11, color: "#64748b" });
  }

  // Stopka na każdej stronie.
  const stamp = plDateTime(Date.now());
  pages.forEach((p, i) => {
    p.ctx.font = `400 10px ${FONT_STACK}`;
    p.ctx.fillStyle = "#94a3b8";
    p.ctx.fillText(
      `${ENV.appName} · ${stamp} · strona ${i + 1}/${pages.length}`,
      MARGIN,
      PAGE_H - 28,
    );
  });

  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "px",
    format: [PAGE_W, PAGE_H],
    compress: true,
  });
  pages.forEach((p, i) => {
    if (i > 0) pdf.addPage([PAGE_W, PAGE_H], "portrait");
    pdf.addImage(p.canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, PAGE_W, PAGE_H);
  });
  pdf.save(doc.filename);
}
