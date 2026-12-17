export type LineStop = { id: string; name: string; time: string; sometimes: boolean };
export type PrivateLine = {
  id: string;
  line: string;
  variant: string;
  source: string;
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
    Array.isArray(p.stops) &&
    p.stops.length >= 2 &&
    p.stops.length <= 300 &&
    p.stops.every(
      (s) =>
        s &&
        text(s.id) &&
        text(s.name) &&
        typeof s.sometimes === "boolean" &&
        typeof s.time === "string" &&
        (!s.time || /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)),
    )
  );
}
