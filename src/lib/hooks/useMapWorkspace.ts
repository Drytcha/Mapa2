import { useState } from "react";
import type { RouteData } from "../types";

// Stan workspace mapy: waypointy/pojazd/unikanie/prędkość (≤500 linii, osobny hook).
export function useMapWorkspace() {
  const [route, setRoute] = useState<RouteData | null>(null);
  const [routeCoords, setRouteCoords] = useState<Array<[number, number]>>([]);
  const [pickTarget, setPickTarget] = useState<"from" | "to" | null>(null);
  const [picked, setPicked] = useState<{ target: "from" | "to"; lat: number; lon: number } | null>(
    null,
  );

  const showRoute = (r: RouteData) => {
    setRoute(r);
    setRouteCoords(r.coords);
  };
  const clearRoute = () => {
    setRoute(null);
    setRouteCoords([]);
  };
  return {
    route,
    routeCoords,
    showRoute,
    clearRoute,
    pickTarget,
    setPickTarget,
    picked,
    setPicked,
  };
}
