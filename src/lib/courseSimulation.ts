import type { CourseNavRoute } from "./courseNavigation";
export type SimMode = "fixed" | "schedule" | "stops";
export function simulationLeg(route: CourseNavRoute, meters: number, mode: SimMode) {
  const next = route.stops.findIndex((stop) => stop.alongMeters > meters + 0.001);
  const target = route.stops[next];
  const previous = route.stops[next - 1];
  let mps = 9.5;
  if (mode === "schedule" && previous && target) {
    const start = previous.departureMs ?? previous.arrivalMs;
    const end = target.arrivalMs ?? target.departureMs;
    if (start != null && end != null && end > start)
      mps = ((target.alongMeters - previous.alongMeters) * 1000) / (end - start);
  }
  return { end: Math.min(target?.alongMeters ?? route.totalMeters, route.totalMeters), mps };
}
