/** Full clickable stop markers only when sufficiently zoomed in. */
export const MIN_STOP_ZOOM = 14.5;
export function stopsVisibleAtZoom(zoom: number): boolean {
  return Number.isFinite(zoom) && zoom >= MIN_STOP_ZOOM;
}
