/**
 * Publiczne wejście do kart i paneli nad mapą.
 *
 * Ten plik **nie zawiera już kodu komponentów** — jest cienką warstwą
 * kompatybilności, która trzyma dotychczasowe importy w miejscu:
 *
 * - karty zależne od kliknięcia (`LiveBusCard`, `BusStopCard`, `NavigationHud`,
 *   `QuickComparison`…) są leniwe i mieszkają w `LazyOverlays`,
 * - `MapControls` wisi na mapie od pierwszej klatki, więc został importowany
 *   wprost z `MapControls.tsx` (bez `Suspense`).
 *
 * Powód rozbicia: `MapOverlays` miało 2,5 k linii i 113 kB w wejściowym
 * chunku, a większość tego kodu wykonuje się dopiero po interakcji.
 */
export {
  BusStopCard,
  LiveBusCard,
  LiveFleetControl,
  MapContextMenu,
  MapDrawingBanner,
  MapQuickBar,
  MapRouteCard,
  NavigationHud,
  PickBanner,
  QuickComparison,
  ShapeOverlayControl,
} from "./LazyOverlays";
export { MapControls } from "./MapControls";
export type { StopDisplayMode } from "@/lib/visibility";
