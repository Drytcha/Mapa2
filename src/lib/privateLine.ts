import { validPath, type Coord } from "./routeDrag";
export type LineStop = {
  lat?: number;
  lon?: number;
  id: string;
  name: string;
  time: string;
  sometimes: boolean;
};
export type PrivateLine = {
  id: string;
  line: string;
  variant: string;
  source: string;
  path?: Coord[];
  stops: LineStop[];
};
export function validLine(p: PrivateLine) {
  const text = (v: string) => typeof v === "string" && v.trim().length > 0 && v.length <= 300;
  return (
    p &&
    typeof p.id === "string" &&
    /^[a-f0-9-]{36}$/.test(p.id) &&
    text(p.line) &&
    text(p.variant) &&
    text(p.source) &&
    (p.path === undefined || validPath(p.path)) &&
    Array.isArray(p.stops) &&
    p.stops.length >= 2 &&
    p.stops.length <= 300 &&
    p.stops.every(
      (s) =>
        s &&
        text(s.id) &&
        ((s.lat === undefined && s.lon === undefined) ||
          (typeof s.lat === "number" &&
            typeof s.lon === "number" &&
            Math.abs(s.lat) <= 90 &&
            Math.abs(s.lon) <= 180)) &&
        text(s.name) &&
        typeof s.sometimes === "boolean" &&
        typeof s.time === "string" &&
        (!s.time || /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)),
    )
  );
}
