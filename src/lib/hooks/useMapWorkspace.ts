import { useState } from "react";
import type { RouteData, TrafficSignalIntersection } from "../types";
import { MAX_WAYPOINTS } from "../types";

// Stan workspace mapy: trasa, waypointy edytora, wybór na mapie, sygnalizacja.
export function useMapWorkspace() {
  const [route, setRoute] = useState<RouteData | null>(null);
  const [routeCoords, setRouteCoords] = useState<Array<[number, number]>>([]);
  const [pickTarget, setPickTarget] = useState<"from" | "to" | null>(null);
  const [picked, setPicked] = useState<{
    target: "from" | "to";
    lat: number;
    lon: number;
    label?: string;
  } | null>(null);
  const [waypoints, setWaypoints] = useState<Array<[number, number]>>([]);
  const [routePick, setRoutePick] = useState(false);
  const [signals, setSignals] = useState<TrafficSignalIntersection[]>([]);

  const showRoute = (r: RouteData) => {
    setRoute(r);
    setRouteCoords(r.coords);
  };
  const clearRoute = () => {
    setRoute(null);
    setRouteCoords([]);
  };
  const addWaypoint = (lat: number, lon: number): boolean => {
    if (waypoints.length >= MAX_WAYPOINTS) return false;
    setWaypoints((w) => [...w, [lat, lon]]);
    return true;
  };
  const moveWaypoint = (index: number, lat: number, lon: number) => {
    setWaypoints((w) => w.map((p, i) => (i === index ? ([lat, lon] as [number, number]) : p)));
  };
  const removeWaypoint = (index: number) => {
    setWaypoints((w) => w.filter((_, i) => i !== index));
  };
  const clearWaypoints = () => setWaypoints([]);

  return {
    route,
    routeCoords,
    showRoute,
    clearRoute,
    pickTarget,
    setPickTarget,
    picked,
    setPicked,
    waypoints,
    setWaypoints,
    addWaypoint,
    moveWaypoint,
    removeWaypoint,
    clearWaypoints,
    routePick,
    setRoutePick,
    signals,
    setSignals,
  };
}
