import { hasUsableDelay } from "./delayQuality";

type WireValue = number | Uint8Array;
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0n;
  let shift = 0n;
  while (pos < buf.length && shift < 70n) {
    const byte = buf[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if (!(byte & 0x80)) {
      // Negative int32 values are sign-extended to 64 bits in protobuf.
      return [
        result > BigInt(Number.MAX_SAFE_INTEGER)
          ? Number(BigInt.asIntN(32, result))
          : Number(result),
        pos,
      ];
    }
    shift += 7n;
  }
  throw new Error("GTFS-RT: truncated or oversized varint");
}

function wireFields(buf: Uint8Array): Array<[number, WireValue]> {
  const fields: Array<[number, WireValue]> = [];
  let pos = 0;
  while (pos < buf.length) {
    const [tag, afterTag] = readVarint(buf, pos);
    pos = afterTag;
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (field === 0) throw new Error("GTFS-RT: invalid field");
    if (wire === 0) {
      const [value, next] = readVarint(buf, pos);
      pos = next;
      fields.push([field, value]);
    } else if (wire === 1 || wire === 5) {
      const size = wire === 1 ? 8 : 4;
      if (pos + size > buf.length) throw new Error("GTFS-RT: truncated");
      fields.push([field, buf.subarray(pos, pos + size)]);
      pos += size;
    } else if (wire === 2) {
      const [length, next] = readVarint(buf, pos);
      pos = next;
      if (pos + length > buf.length) throw new Error("GTFS-RT: truncated");
      fields.push([field, buf.subarray(pos, pos + length)]);
      pos += length;
    } else {
      throw new Error("GTFS-RT: unsupported wire type");
    }
  }
  return fields;
}

const asText = (value: WireValue): string =>
  value instanceof Uint8Array ? utf8Decoder.decode(value) : "";

function decodeDescriptor(bytes: Uint8Array): {
  tripId: string;
  routeId: string;
  startDate: string;
  relationship: number;
} {
  const result = { tripId: "", routeId: "", startDate: "", relationship: 0 };
  for (const [field, value] of wireFields(bytes)) {
    if (field === 1) result.tripId = asText(value);
    else if (field === 3) result.startDate = asText(value);
    else if (field === 5) result.routeId = asText(value);
    else if (field === 4 && typeof value === "number") result.relationship = value;
  }
  return result;
}

/** A source-provided stop prediction; not a confirmed passage. */
export interface RtStopUpdate {
  sequence: number | null;
  stopId: string | null;
  arrivalTimeMs: number | null;
  departureTimeMs: number | null;
  arrivalDelaySeconds: number | null;
  departureDelaySeconds: number | null;
  relationship: number;
}

function decodeStopEvent(bytes: Uint8Array): { time: number | null; delay: number | null } {
  let time: number | null = null;
  let delay: number | null = null;
  for (const [field, value] of wireFields(bytes)) {
    if (typeof value !== "number") continue;
    if (field === 1) delay = value | 0;
    else if (field === 2 && value > 0 && value < 10_000_000_000) time = value * 1000;
  }
  return { time, delay };
}

function decodeStopUpdate(bytes: Uint8Array): RtStopUpdate {
  const result: RtStopUpdate = {
    sequence: null,
    stopId: null,
    arrivalTimeMs: null,
    departureTimeMs: null,
    arrivalDelaySeconds: null,
    departureDelaySeconds: null,
    relationship: 0,
  };
  for (const [field, value] of wireFields(bytes)) {
    if (field === 1 && typeof value === "number") result.sequence = value;
    else if (field === 4) result.stopId = asText(value) || null;
    else if (field === 5 && typeof value === "number") result.relationship = value;
    else if ((field === 2 || field === 3) && value instanceof Uint8Array) {
      const event = decodeStopEvent(value);
      if (field === 2) {
        result.arrivalTimeMs = event.time;
        result.arrivalDelaySeconds = event.delay;
      } else {
        result.departureTimeMs = event.time;
        result.departureDelaySeconds = event.delay;
      }
    }
  }
  return result;
}

export interface RtEvidence {
  tripId: string;
  tripUpdateBase64: string | null;
  sourceMs: number | null;
  updateMs: number | null;
  reportedDelaySeconds: number | null;
  routeId: string;
  startDate: string;
  relationship: number;
  stopUpdates?: RtStopUpdate[];
}

function decodeVehicleLabel(bytes: Uint8Array): string {
  let id = "";
  let label = "";
  for (const [field, value] of wireFields(bytes)) {
    if (field === 1) id = asText(value);
    else if (field === 2) label = asText(value);
  }
  return (label || id.split(":").pop() || "").trim();
}

/** Surowe TripUpdate zachowujemy jako protobuf: prognoza nie jest dowodem przyjazdu. */
export function decodeGtfsRtEvidence(buf: Uint8Array): Map<string, RtEvidence> {
  const updates = new Map<string, RtEvidence>();
  const positions = new Map<string, { tripId: string; sourceMs: number | null }>();
  const ambiguous = new Set<string>();
  for (const [field, entity] of wireFields(buf)) {
    if (field !== 2 || !(entity instanceof Uint8Array)) continue;
    try {
      const fields = wireFields(entity);
      const entityId = asText(fields.find(([key]) => key === 1)?.[1] ?? 0);
      // zbiorkom publishes future trips for the same vehicle as propagation entries.
      if (/\/propagation\d*$/i.test(entityId)) continue;
      for (const [kind, body] of fields) {
        if ((kind !== 3 && kind !== 4) || !(body instanceof Uint8Array)) continue;
        let tripId = "";
        let label = "";
        let sourceMs: number | null = null;
        let reportedDelaySeconds: number | null = null;
        let routeId = "";
        let startDate = "";
        let relationship = 0;
        const stopUpdates: RtStopUpdate[] = [];
        for (const [inner, value] of wireFields(body)) {
          if (inner === (kind === 3 ? 4 : 5) && typeof value === "number" && value > 0)
            sourceMs = value * 1000;
          if (kind === 3 && inner === 5 && typeof value === "number")
            reportedDelaySeconds = value | 0;
          if (!(value instanceof Uint8Array)) continue;
          if (kind === 3 && inner === 2 && stopUpdates.length < 300)
            stopUpdates.push(decodeStopUpdate(value));
          if (inner === 1) ({ tripId, routeId, startDate, relationship } = decodeDescriptor(value));
          else if ((kind === 4 && inner === 8) || (kind === 3 && inner === 3))
            label = decodeVehicleLabel(value);
        }
        if (!label || !tripId) continue;
        if (kind === 4) {
          if (positions.has(label) && positions.get(label)?.tripId !== tripId) ambiguous.add(label);
          else positions.set(label, { tripId, sourceMs });
        } else {
          const previous = updates.get(label);
          if (
            previous &&
            (previous.tripId !== tripId ||
              previous.routeId !== routeId ||
              previous.startDate !== startDate ||
              previous.relationship !== relationship)
          )
            ambiguous.add(label);
          else
            updates.set(label, {
              tripId,
              sourceMs,
              updateMs: sourceMs,
              reportedDelaySeconds,
              routeId,
              startDate,
              relationship,
              stopUpdates,
              tripUpdateBase64: btoa(
                Array.from(body, (byte) => String.fromCharCode(byte)).join(""),
              ),
            });
        }
      }
    } catch {
      /* Skip malformed entity, retain other observations. */
    }
  }
  const result = new Map<string, RtEvidence>();
  for (const label of new Set([...positions.keys(), ...updates.keys()])) {
    if (ambiguous.has(label)) continue;
    const tripId = positions.get(label)?.tripId ?? updates.get(label)?.tripId;
    const update = updates.get(label);
    if (!tripId || (update && update.tripId !== tripId)) continue;
    result.set(label, {
      tripId,
      tripUpdateBase64: update?.tripUpdateBase64 ?? null,
      sourceMs: positions.get(label)?.sourceMs ?? update?.sourceMs ?? null,
      updateMs: update?.updateMs ?? null,
      reportedDelaySeconds: update?.reportedDelaySeconds ?? null,
      routeId: update?.routeId ?? "",
      startDate: update?.startDate ?? "",
      relationship: update?.relationship ?? 0,
      stopUpdates: update?.stopUpdates ?? [],
    });
  }
  return result;
}

/** Guard a trip assignment against stale, wrong-route and wrong-service-day data. */
export function isCurrentRtEvidence(
  evidence: RtEvidence | undefined,
  sample: {
    routeName?: string;
    timestamp?: number;
  },
  now: number,
): boolean {
  if (
    !evidence?.tripId ||
    evidence.relationship !== 0 ||
    typeof evidence.sourceMs !== "number" ||
    !Number.isFinite(evidence.sourceMs) ||
    evidence.sourceMs < now - 120_000 ||
    evidence.sourceMs > now + 30_000 ||
    typeof sample.timestamp !== "number" ||
    !Number.isFinite(sample.timestamp) ||
    sample.timestamp < now - 120_000 ||
    sample.timestamp > now + 30_000 ||
    Math.abs(evidence.sourceMs - sample.timestamp) > 120_000 ||
    (evidence.routeId &&
      evidence.routeId.trim().toUpperCase() !== (sample.routeName ?? "").trim().toUpperCase())
  )
    return false;
  if (evidence.startDate) {
    const days = [now, now - 86_400_000].map((ms) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Warsaw",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })
        .format(new Date(ms))
        .replace(/-/g, ""),
    );
    if (!days.includes(evidence.startDate)) return false;
  }
  return true;
}

/** An explicit feed-reported trip delay, not a confirmed stop event. */
export function usableRtDelay(
  evidence: RtEvidence | undefined,
  sample: {
    routeName?: string;
    timestamp?: number;
    headsign?: string | null;
    upcomingStops?: readonly { scheduledDeparture?: number; scheduledArrival?: number }[] | null;
  },
  now: number,
): number | null {
  if (
    !isCurrentRtEvidence(evidence, sample, now) ||
    !evidence ||
    evidence.reportedDelaySeconds === null ||
    !Number.isInteger(evidence.reportedDelaySeconds) ||
    Math.abs(evidence.reportedDelaySeconds) > 10_800 ||
    evidence.relationship !== 0 ||
    !evidence.routeId ||
    evidence.routeId.trim().toUpperCase() !==
      String(sample.routeName ?? "")
        .trim()
        .toUpperCase() ||
    typeof evidence.updateMs !== "number" ||
    !Number.isFinite(evidence.updateMs) ||
    evidence.updateMs < now - 120_000 ||
    evidence.updateMs > now + 30_000 ||
    typeof sample.timestamp !== "number" ||
    !Number.isFinite(sample.timestamp) ||
    sample.timestamp < now - 120_000 ||
    sample.timestamp > now + 30_000
  )
    return null;
  const serviceDays = [now, now - 86_400_000].map((ms) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Warsaw",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .format(new Date(ms))
      .replace(/-/g, ""),
  );
  if (!serviceDays.includes(evidence.startDate)) return null;
  // A zero is also common in generated TripUpdates when the vehicle is not on a trip.
  if (evidence.reportedDelaySeconds === 0 && !hasUsableDelay({ ...sample, delay: 0 })) return null;
  return evidence.reportedDelaySeconds;
}
