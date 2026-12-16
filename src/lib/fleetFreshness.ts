import type { LiveBusVehicle } from "./types";
export const GPS_FADE_MS = 60_000;
export const GPS_EXPIRE_MS = 180_000;
export function mergePositions(
  previous: LiveBusVehicle[],
  incoming: LiveBusVehicle[],
  now: number,
) {
  const latest = new Map<string, LiveBusVehicle>();
  for (const batch of [previous, incoming])
    for (const vehicle of batch) {
      if (
        !vehicle.vehicleId ||
        !Number.isFinite(vehicle.lat) ||
        !Number.isFinite(vehicle.lon) ||
        !Number.isFinite(vehicle.timestamp) ||
        now - vehicle.timestamp >= GPS_EXPIRE_MS ||
        vehicle.timestamp > now + 30_000
      )
        continue;
      const old = latest.get(vehicle.vehicleId);
      if (!old || old.timestamp <= vehicle.timestamp) latest.set(vehicle.vehicleId, vehicle);
    }
  return Array.from(latest.values());
}
