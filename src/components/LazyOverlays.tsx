/**
 * Karty i panele nad mapą, pobierane **dopiero gdy się pojawią**.
 *
 * `MapOverlays` miał 2,5 k linii i 113 kB w wejściowym chunku — płacili za
 * niego wszyscy, choć `LiveBusCard`, `BusStopCard`, `NavigationHud` i reszta
 * renderują się tylko po kliknięciu w autobus/przystanek albo po wyznaczeniu
 * trasy. Tutaj każdy z nich jest `React.lazy` + własne `Suspense`, więc:
 *
 * - kod jedzie osobnym chunkiem, po pierwszym rysowaniu mapy (fallback `null`
 *   nic nie zasłania — karty i tak nie mają czego pokazać przed kliknięciem),
 * - miejsca użycia importują **te same nazwy co wcześniej** z `MapOverlays`,
 *   więc w `MapPlanerApp` nie trzeba owijać niczego w `Suspense`.
 *
 * `MapControls` celowo został na zewnątrz (`MapControls.tsx`): on wisi na
 * mapie zawsze, więc ładowanie go leniwie tylko opóźniałoby pierwsze piksele.
 */
import { Suspense, lazy, type ComponentType, type ComponentProps } from "react";
import type {
  BusStopCard as BusStopCardType,
  LiveBusCard as LiveBusCardType,
  LiveFleetControl as LiveFleetControlType,
  MapContextMenu as MapContextMenuType,
  MapDrawingBanner as MapDrawingBannerType,
  MapQuickBar as MapQuickBarType,
  MapRouteCard as MapRouteCardType,
  NavigationHud as NavigationHudType,
  PickBanner as PickBannerType,
  QuickComparison as QuickComparisonType,
  ShapeOverlayControl as ShapeOverlayControlType,
} from "./MapOverlaysLazy";

/**
 * `lazy()` na eksporcie nazwanym. `React.lazy` oczekuje modułu z `default`,
 * a `MapOverlaysLazy` eksportuje komponenty po nazwie — mapujemy to raz, tutaj.
 */
function lazyOverlay(name: string) {
  return lazy(async () => {
    const module = await import("./MapOverlaysLazy");
    const component = (module as unknown as Record<string, ComponentType<Record<string, unknown>>>)[
      name
    ];
    return { default: component as ComponentType<Record<string, unknown>> };
  });
}

/**
 * Owija leniwy komponent w `Suspense` i zachowuje typ propsów oryginału.
 * Dzięki temu kompilator dalej sprawdza argumenty w miejscach użycia — bez
 * tego `lazy()` zamieniłby props na `any` i literówka w nazwie propa
 * przeszłaby przez `tsc`.
 */
function withSuspense<P extends object>(Component: ComponentType<P>): ComponentType<P> {
  const Wrapped = (props: P) => {
    const Inner = Component as unknown as ComponentType<Record<string, unknown>>;
    return (
      <Suspense fallback={null}>
        <Inner {...(props as unknown as Record<string, unknown>)} />
      </Suspense>
    );
  };
  Wrapped.displayName = `Lazy(${Component.displayName ?? "overlay"})`;
  return Wrapped;
}

export const MapRouteCard = withSuspense<ComponentProps<typeof MapRouteCardType>>(
  lazyOverlay("MapRouteCard") as ComponentType<ComponentProps<typeof MapRouteCardType>>,
);
export const MapQuickBar = withSuspense<ComponentProps<typeof MapQuickBarType>>(
  lazyOverlay("MapQuickBar") as ComponentType<ComponentProps<typeof MapQuickBarType>>,
);
export const LiveFleetControl = withSuspense<ComponentProps<typeof LiveFleetControlType>>(
  lazyOverlay("LiveFleetControl") as ComponentType<ComponentProps<typeof LiveFleetControlType>>,
);
export const ShapeOverlayControl = withSuspense<ComponentProps<typeof ShapeOverlayControlType>>(
  lazyOverlay("ShapeOverlayControl") as ComponentType<
    ComponentProps<typeof ShapeOverlayControlType>
  >,
);
export const LiveBusCard = withSuspense<ComponentProps<typeof LiveBusCardType>>(
  lazyOverlay("LiveBusCard") as ComponentType<ComponentProps<typeof LiveBusCardType>>,
);
// `MapContextMenu` przyjmuje `ref` — w React 19 `ref` jest zwykłym propsem,
// więc wrapper przekazuje go dalej razem z resztą; rzutowanie tylko odzyskuje
// typ `ForwardRefExoticComponent` zgubiony przez `lazy()`.
export const MapContextMenu = withSuspense(
  lazyOverlay("MapContextMenu") as ComponentType<Record<string, unknown>>,
) as unknown as typeof MapContextMenuType;
export const PickBanner = withSuspense<ComponentProps<typeof PickBannerType>>(
  lazyOverlay("PickBanner") as ComponentType<ComponentProps<typeof PickBannerType>>,
);
export const MapDrawingBanner = withSuspense<ComponentProps<typeof MapDrawingBannerType>>(
  lazyOverlay("MapDrawingBanner") as ComponentType<ComponentProps<typeof MapDrawingBannerType>>,
);
export const NavigationHud = withSuspense<ComponentProps<typeof NavigationHudType>>(
  lazyOverlay("NavigationHud") as ComponentType<ComponentProps<typeof NavigationHudType>>,
);
export const QuickComparison = withSuspense<ComponentProps<typeof QuickComparisonType>>(
  lazyOverlay("QuickComparison") as ComponentType<ComponentProps<typeof QuickComparisonType>>,
);
export const BusStopCard = withSuspense<ComponentProps<typeof BusStopCardType>>(
  lazyOverlay("BusStopCard") as ComponentType<ComponentProps<typeof BusStopCardType>>,
);
