import type { BookingLeg, Voyage } from './types';

export function isScheduleDateTime(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return false;
  const date = value.slice(0, 10);
  return Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

export function formatVoyageSchedule(schedule: string | undefined): string {
  if (!schedule) return '—';
  if (!schedule.includes('T')) return schedule;
  return `${schedule.slice(0, 10)} · ${schedule.slice(11, 16)} IST`;
}
export function formatSailingLeg(voyage: Voyage | undefined, leg: BookingLeg): string | undefined {
  if (!voyage) return undefined;
  const departure = leg === 'return' ? voyage.returnDepartureDate : voyage.departureDate;
  const arrival = leg === 'return' ? voyage.returnArrivalDate : voyage.arrivalDate;
  return `Departs ${formatVoyageSchedule(departure)} · Arrives ${formatVoyageSchedule(arrival)}`;
}
