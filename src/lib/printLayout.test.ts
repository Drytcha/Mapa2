import { describe, it, expect } from "vitest";
import { createMapProjection, DEFAULT_PDF_OPTIONS, getPdfLayout } from "./printLayout";
import { brandedHeading, resolveBrandPlaceholders, routeFilename } from "../config/branding";
import { formatDistance, formatDuration } from "./engine/geo";

describe("printLayout — jak stara wersja (2f961fc)", () => {
  const eastWest: [number, number][] = [
    [50.74, 16.25],
    [50.74, 16.4],
  ];
  const northSouth: [number, number][] = [
    [50.7, 16.3],
    [50.85, 16.3],
  ];

  it("orientacja auto: trasa na wschód-zachód = pozioma, północ-południe = pionowa", () => {
    expect(
      getPdfLayout({ ...DEFAULT_PDF_OPTIONS, orientation: "auto" }, eastWest).orientation,
    ).toBe("landscape");
    expect(
      getPdfLayout({ ...DEFAULT_PDF_OPTIONS, orientation: "auto" }, northSouth).orientation,
    ).toBe("portrait");
  });

  it("wymuszona orientacja jest respektowana", () => {
    expect(
      getPdfLayout({ ...DEFAULT_PDF_OPTIONS, orientation: "portrait" }, eastWest).orientation,
    ).toBe("portrait");
  });

  it("format A4/A3 i margines 20 mm, mapa nie dotyka krawędzi", () => {
    const a4 = getPdfLayout(DEFAULT_PDF_OPTIONS, northSouth);
    expect(a4.width).toBe(210);
    expect(a4.height).toBe(297);
    expect(a4.margin).toBe(20);
    expect(a4.map.x).toBe(20);
    expect(a4.map.y + a4.map.height).toBeLessThan(a4.height);
    const a3 = getPdfLayout({ ...DEFAULT_PDF_OPTIONS, format: "a3" }, northSouth);
    expect(a3.width).toBe(297);
    expect(a3.height).toBe(420);
  });

  it("projekcja mapy mieści punkty w kanwie", () => {
    const p = createMapProjection(eastWest, 1000, 700, 40);
    for (const coord of eastWest) {
      const [x, y] = p.toPoint(coord);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1000);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(700);
    }
  });
});

describe("branding wydruku — jak stara wersja", () => {
  it("brandedHeading wstawia nazwę i sekcję", () => {
    expect(brandedHeading("PLAN PODRÓŻY", "MPK")).toBe("MPK / PLAN PODRÓŻY");
    expect(resolveBrandPlaceholders("{{APP_NAME}} - cała trasa", "MPK")).toBe("MPK - cała trasa");
  });

  it("routeFilename czyści polskie znaki i ogonki", () => {
    expect(routeFilename("Pętla", "Rynek", "pdf", "Mapa2")).toBe("Mapa2-Petla-Rynek.pdf");
    expect(routeFilename("a", "b", "csv", " Łąka ")).toBe("Laka-a-b.csv");
  });
});

describe("formaty dystansu i czasu w PDF", () => {
  it("formatDistance po polsku", () => {
    expect(formatDistance(850)).toBe("850 m");
    expect(formatDistance(2450)).toBe("2,450 km");
    expect(formatDistance(-1)).toBe("—");
  });

  it("formatDuration hh:mm:ss", () => {
    expect(formatDuration(366)).toBe("00h 06m 06s");
    expect(formatDuration(0)).toBe("00h 00m 00s");
  });
});
