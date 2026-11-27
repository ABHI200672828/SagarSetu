import { useEffect, useState } from 'react';
import { ChevronDown, Flag, MapPin, Navigation, Pause, Play, RotateCcw } from 'lucide-react';
import type { Booking, Voyage } from '../shared/types';
import { formatVoyageSchedule } from '../shared/voyageSchedule';
import { VesselLivePosition } from './VesselLivePosition';

interface VesselTrackingCardProps {
  booking: Booking;
  voyage?: Voyage;
}

const TRACKABLE_STATUSES = new Set(['Confirmed', 'Loading', 'Loaded', 'In Transit', 'Delivered']);
const REPLAY_MS = 24_000;

export function VesselTrackingCard({ booking, voyage }: VesselTrackingCardProps) {
  const [open, setOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const trackable = TRACKABLE_STATUSES.has(booking.status);
  const returning = booking.leg === 'return';
  const origin = (returning ? voyage?.destinationPort : voyage?.originPort) ?? booking.originPort ?? 'Origin port';
  const destination = (returning ? voyage?.originPort : voyage?.destinationPort) ?? booking.destinationPort ?? 'Destination port';
  const departure = returning ? voyage?.returnDepartureDate : voyage?.departureDate;
  const arrival = returning ? voyage?.returnArrivalDate : voyage?.arrivalDate;
  const progress = elapsed / REPLAY_MS;
  const percent = Math.floor(progress * 100);
  const finished = progress >= 1;
  const advancing = open && demoOpen && playing && !finished && trackable;
  // The marker follows the same quadratic curve as the route in the SVG.
  const remaining = 1 - progress;
  const shipX = 36 + 288 * progress;
  const shipY = remaining ** 2 * 95 + 2 * remaining * progress * 8 + progress ** 2 * 65;
  const bearing = Math.atan2(2 * (remaining * (8 - 95) + progress * (65 - 8)), 288) * 180 / Math.PI;

  useEffect(() => {
    if (!advancing) return;
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const current = performance.now();
      const delta = current - previous;
      previous = current;
      setElapsed((value) => Math.min(REPLAY_MS, value + delta));
    }, 100);
    return () => window.clearInterval(timer);
  }, [advancing]);

  if (!trackable) return null;

  function togglePlayback() {
    if (finished) {
      setElapsed(0);
      setPlaying(true);
    } else {
      setPlaying((value) => !value);
    }
  }

  return (
    <details onToggle={(event) => {
      const expanded = event.currentTarget.open;
      setOpen(expanded);
      if (!expanded) setPlaying(false);
    }} className="group overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 marker:hidden sm:px-5">
        <span className="inline-flex items-center gap-2 text-sm font-bold text-harbor">
          <Navigation className="size-4 text-tide" aria-hidden="true" />
          Track vessel location
        </span>
        <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
          <ChevronDown className="size-4 group-open:rotate-180" aria-hidden="true" />
        </span>
      </summary>

      <div className="space-y-4 border-t border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-bold text-harbor">{voyage?.vesselName ?? booking.vesselName ?? 'Assigned vessel'}</h3>
            <p className="text-sm text-slate-600">{returning ? 'Return sailing' : 'Outbound sailing'}</p>
          </div>
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
            Booking status · {booking.status}
          </p>
        </div>

        {booking.status === 'Delivered' ? (
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">GPS tracking ended when this booking was delivered.</p>
        ) : <VesselLivePosition key={booking.id} bookingId={booking.id} active={open} />}

        <details onToggle={(event) => {
          const expanded = event.currentTarget.open;
          setDemoOpen(expanded);
          if (!expanded) setPlaying(false);
        }} className="rounded-xl border border-slate-200">
          <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-slate-600">Optional route demo (simulation)</summary>
          <div className="rounded-b-xl bg-[#092e36] p-3 text-white sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-teal-100">
            <span>Route replay · Schematic</span>
            <span className="tabular-nums">{percent}% complete</span>
          </div>
          <svg viewBox="0 0 360 128" className="h-36 w-full sm:h-44" role="img" aria-label={`Simulated sailing from ${origin} to ${destination}`}>
            <path d="M0 32H360 M0 64H360 M0 96H360 M60 0V128 M120 0V128 M180 0V128 M240 0V128 M300 0V128" stroke="#30706e" opacity="0.35" />
            <path d="M36 95 Q180 8 324 65" fill="none" stroke="#74a6a3" strokeWidth="2" strokeDasharray="5 5" />
            {progress > 0 && (
              <path d={`M36 95 Q${36 + 144 * progress} ${95 - 87 * progress} ${shipX} ${shipY}`} fill="none" stroke="#cef186" strokeWidth="3" />
            )}
            <circle cx="36" cy="95" r="5" fill="#fff" />
            <circle cx="324" cy="65" r="5" fill="#fff" />
            <g transform={`translate(${shipX} ${shipY}) rotate(${bearing})`}>
              <circle r="13" fill="#cef186" opacity="0.25" />
              <path d="M8 0 -6 -5 -3 0 -6 5Z" fill="#cef186" stroke="#092e36" />
            </g>
            <text x="36" y="117" textAnchor="middle" fill="#e2f5f2" fontSize="10">Origin</text>
            <text x="324" y="87" textAnchor="middle" fill="#e2f5f2" fontSize="10">Destination</text>
          </svg>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={togglePlayback} className="inline-flex items-center gap-2 rounded-lg bg-buoy px-3 py-2 text-sm font-bold text-harbor hover:bg-lime-200">
              {advancing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
              {advancing ? 'Pause' : finished ? 'Replay route' : elapsed ? 'Resume' : 'Play route demo'}
            </button>
            <button type="button" disabled={!elapsed && !playing} onClick={() => { setPlaying(false); setElapsed(0); }}
              className="inline-flex items-center gap-2 rounded-lg border border-white/30 px-3 py-2 text-sm font-medium hover:bg-white/10 disabled:opacity-50">
              <RotateCcw className="size-4" aria-hidden="true" /> Reset
            </button>
            <span className="text-xs text-teal-100" role="status">
              {finished ? 'Demo vessel arrived' : advancing ? 'Simulating travel' : elapsed ? 'Replay paused' : 'Demo ready'}
            </span>
          </div>
          </div>
        </details>

        <dl className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="flex items-center gap-1.5 text-xs font-semibold text-tide"><MapPin className="size-3.5" aria-hidden="true" /> Scheduled departure</dt>
            <dd className="mt-1 font-bold text-harbor">{origin}</dd>
            <dd className="text-slate-600">{departure ? formatVoyageSchedule(departure) : 'Schedule unavailable'}</dd>
          </div>
          <div>
            <dt className="flex items-center gap-1.5 text-xs font-semibold text-tide"><Flag className="size-3.5" aria-hidden="true" /> Scheduled arrival</dt>
            <dd className="mt-1 font-bold text-harbor">{destination}</dd>
            <dd className="text-slate-600">{arrival ? formatVoyageSchedule(arrival) : 'Schedule unavailable'}</dd>
          </div>
        </dl>
      </div>
    </details>
  );
}
