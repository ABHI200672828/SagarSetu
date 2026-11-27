export interface VesselLocationPoint {
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: number;
  receivedAt: number;
}

export const LOCATION_REPORT_INTERVAL_MS = 15_000;
export const LOCATION_STALE_MS = 60_000;
export const LOCATION_HISTORY_LIMIT = 30;

export const locationTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata',
});

export function parseLocationFix(value: unknown, now: number): Omit<VesselLocationPoint, 'receivedAt'> | null {
  if (!value || typeof value !== 'object') return null;
  const { latitude, longitude, accuracy, capturedAt } = value as Record<string, unknown>;
  const inRange = (number: unknown, min: number, max: number): number is number =>
    typeof number === 'number' && Number.isFinite(number) && number >= min && number <= max;
  if (!inRange(latitude, -90, 90) || !inRange(longitude, -180, 180) ||
      !inRange(accuracy, 0, 100_000) || !inRange(capturedAt, now - LOCATION_STALE_MS, now + 10_000)) return null;
  return { latitude, longitude, accuracy, capturedAt };
}
