// Detektor przejazdów przystanków: next_advanced / dwell / jumped / coarse (sekcja 5.12).
import { distanceCoords } from "../core/geo";

export const MAX_GAP_MS = 180000;
export const NEAR_STOP_M = 25;
export const LEFT_STOP_M = 40;
export const MIN_MOVE_M = 30;
export const MAX_DWELL_MS = 15 * 60000;

export interface PassageInput {
  prevSequence: number | null;
  nextSequence: number;
  prevLat: number | null;
  prevLon: number | null;
  lat: number;
  lon: number;
  stopLat: number;
  stopLon: number;
  prevMs: number | null;
  nowMs: number;
  nearSinceMs: number | null;
}

export interface PassageResult {
  method: "next_advanced" | "dwell" | "jumped" | "coarse" | null;
  arrivedMs: number | null;
  departedMs: number | null;
  dwellS: number | null;
  nearSinceMs: number | null;
}

export function detectStopVisit(input: PassageInput): PassageResult {
  const gap = input.prevMs !== null ? input.nowMs - input.prevMs : 0;
  if (gap > 3 * 60000) {
    return {
      method: "coarse",
      arrivedMs: null,
      departedMs: input.nowMs,
      dwellS: null,
      nearSinceMs: null,
    };
  }
  const distToStop = distanceCoords(input.lat, input.lon, input.stopLat, input.stopLon);
  const near = distToStop <= NEAR_STOP_M;
  const nearSinceMs = near ? (input.nearSinceMs ?? input.nowMs) : null;
  if (input.prevSequence !== null && input.nextSequence === input.prevSequence + 1) {
    // interpolacja czasu z odległości
    const arrived =
      input.prevMs !== null
        ? input.prevMs + Math.round(gap * Math.min(1, distToStop / LEFT_STOP_M))
        : input.nowMs;
    return {
      method: "next_advanced",
      arrivedMs: arrived,
      departedMs: input.nowMs,
      dwellS: nearSinceMs ? Math.round((input.nowMs - nearSinceMs) / 1000) : null,
      nearSinceMs,
    };
  }
  if (input.prevSequence !== null && input.nextSequence > input.prevSequence + 1) {
    return {
      method: "jumped",
      arrivedMs: input.nowMs,
      departedMs: input.nowMs,
      dwellS: null,
      nearSinceMs,
    };
  }
  if (near && input.prevLat !== null && input.prevLon !== null) {
    const moved = distanceCoords(input.prevLat, input.prevLon, input.lat, input.lon);
    if (moved < NEAR_STOP_M && input.prevMs !== null && input.nowMs - input.prevMs < MAX_DWELL_MS) {
      return {
        method: "dwell",
        arrivedMs: nearSinceMs,
        departedMs: input.nowMs,
        dwellS: nearSinceMs ? Math.round((input.nowMs - nearSinceMs) / 1000) : null,
        nearSinceMs,
      };
    }
  }
  if (near && input.prevSequence === null) {
    return { method: "dwell", arrivedMs: nearSinceMs, departedMs: null, dwellS: null, nearSinceMs };
  }
  return { method: null, arrivedMs: null, departedMs: null, dwellS: null, nearSinceMs };
}
