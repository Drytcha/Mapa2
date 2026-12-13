import { ENV } from "./env";

export const APP_NAME = ENV.appName;
export const APP_TAGLINE = "Wałbrzych · kursówki & GPS";
export const APP_VERSION = "1.0.0";

/** Szablony wydruku — jak w starej wersji (2f961fc, config/branding.ts). */
export const PRINT_BRAND_PLACEHOLDER = "{{APP_NAME}}";
export const PRINT_HEADER_TEMPLATE = "{{APP_NAME}} / {{SECTION}}";
export const PRINT_TITLE_TEMPLATE = "{{APP_NAME}} - cała trasa";

export function resolveBrandPlaceholders(
  template: string,
  brandName: string = APP_NAME,
  extras: Record<string, string> = {},
): string {
  const resolvedBrand = brandName.trim() || APP_NAME;
  let result = template
    .replace(/\{\{APP_NAME\}\}/g, resolvedBrand)
    .replace(/\{\{BRAND\}\}/g, resolvedBrand);
  for (const [key, value] of Object.entries(extras)) {
    result = result.split(`{{${key}}}`).join(value);
  }
  return result;
}

export function brandedHeading(section: string, brandName: string = APP_NAME): string {
  return resolveBrandPlaceholders(PRINT_HEADER_TEMPLATE, brandName, { SECTION: section });
}

function filenamePart(value: string, fallback: string): string {
  return (
    value
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/ł/g, "l")
      .replace(/Ł/g, "L")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || fallback
  );
}

export function routeFilename(
  start: string,
  destination: string,
  extension: "pdf" | "csv",
  brandName: string = APP_NAME,
): string {
  const brandPart = filenamePart(brandName, "planer");
  return `${brandPart}-${filenamePart(start, "start")}-${filenamePart(destination, "meta")}.${extension}`;
}
