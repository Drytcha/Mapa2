/** URLs are scoped to the deployment base (e.g. /Mapa2/ on Pages). */
export function analyticsPath(base: string): string {
  return `${base.replace(/\/+$/, "")}/analitycs`;
}

export function isAnalyticsPath(pathname: string, base: string): boolean {
  return pathname.replace(/\/+$/, "") === analyticsPath(base);
}

/** Keep unrelated query parameters and fragments intact when changing views. */
export function analyticsUrl(current: string, base: string, analytics: boolean): string {
  const url = new URL(current);
  url.pathname = analytics ? analyticsPath(base) : base;
  return url.pathname + url.search + url.hash;
}
