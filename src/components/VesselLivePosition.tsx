import { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { LOCATION_STALE_MS, locationTime, type VesselLocationPoint } from '../shared/vesselLocation';

function PositionTrail({ points }: { points: VesselLocationPoint[] }) {
  const newest = points[points.length - 1];
  const longitudeScale = Math.max(0.01, Math.cos(newest.latitude * Math.PI / 180));
  const offsets = points.map(({ latitude, longitude }) => ({
    x: ((longitude - newest.longitude + 540) % 360 - 180) * longitudeScale,
    y: latitude - newest.latitude,
  }));
  const minX = Math.min(...offsets.map(({ x }) => x));
  const maxX = Math.max(...offsets.map(({ x }) => x));
  const minY = Math.min(...offsets.map(({ y }) => y));
  const maxY = Math.max(...offsets.map(({ y }) => y));
  const scale = Math.min(312 / Math.max(maxX - minX, 0.0001), 128 / Math.max(maxY - minY, 0.0001));
  const project = ({ x, y }: { x: number; y: number }) => [
    180 + (x - (minX + maxX) / 2) * scale, 88 - (y - (minY + maxY) / 2) * scale,
  ];
  const [markerX, markerY] = project({ x: 0, y: 0 });

  return (
    <svg viewBox="0 0 360 176" className="mx-auto h-40 w-full" role="img" aria-label="Trail of recent positions reported by the operator’s phone">
      <path d="M0 44H360 M0 88H360 M0 132H360 M60 0V176 M120 0V176 M180 0V176 M240 0V176 M300 0V176" stroke="#30706e" opacity=".5" />
      <polyline points={offsets.map((point) => project(point).join(',')).join(' ')} fill="none" stroke="#a0e0d7" strokeWidth="2" />
      <circle cx={markerX} cy={markerY} r="12" fill="#cef186" opacity=".25" />
      <circle cx={markerX} cy={markerY} r="5" fill="#cef186" stroke="#fff" />
      <text x="338" y="20" textAnchor="middle" fill="#d2f0ed" fontSize="11">↑ N</text>
    </svg>
  );
}

export function VesselLivePosition({ bookingId, active }: { bookingId: string; active: boolean }) {
  const [points, setPoints] = useState<VesselLocationPoint[]>([]);
  const [error, setError] = useState(false);
  const [checked, setChecked] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [clockOffset, setClockOffset] = useState(0);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let poll: number | undefined;
    async function refresh() {
      try {
        const data = await apiRequest<{ points: VesselLocationPoint[]; serverTime: number }>(
          `/api/bookings/${encodeURIComponent(bookingId)}/location`, { signal: controller.signal, cache: 'no-store' },
        );
        if (controller.signal.aborted) return;
        const current = Date.now();
        setNow(current);
        setClockOffset(data.serverTime - current);
        setPoints(data.points);
        setError(false);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (!(error instanceof TypeError)) setPoints([]);
        setError(true);
      } finally {
        if (!controller.signal.aborted) {
          setChecked(true);
          poll = window.setTimeout(refresh, 5_000);
        }
      }
    }
    void refresh();
    const clock = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => {
      controller.abort();
      window.clearTimeout(poll);
      window.clearInterval(clock);
      setChecked(false);
    };
  }, [active, bookingId]);

  const latest = points[points.length - 1];
  if (!latest) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm">
        <p className="font-bold text-harbor">{error ? 'Location temporarily unavailable' : checked ? 'Waiting for first GPS update' : 'Checking for a GPS report…'}</p>
        {!error && <p className="mt-1 text-slate-600">A position appears here when the vessel operator shares GPS for this sailing leg.</p>}
      </div>
    );
  }

  const age = Math.max(0, now + clockOffset - latest.capturedAt);
  const recent = !error && age < LOCATION_STALE_MS;
  const ageLabel = age < 60_000 ? `${Math.floor(age / 1_000)}s ago` : `${Math.floor(age / 60_000)}m ago`;
  const mapUrl = `https://www.openstreetmap.org/?mlat=${latest.latitude}&mlon=${latest.longitude}#map=13/${latest.latitude}/${latest.longitude}`;

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200">
      <div className="bg-[#092e36] p-3 text-white sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
          <span className={recent ? 'text-lime-200' : 'text-amber-200'}>{recent ? 'Recent GPS report' : 'Last reported position'}</span>
          <span>{ageLabel}</span>
        </div>
        <PositionTrail points={points} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
        <div>
          <p className="font-bold text-harbor">{latest.latitude.toFixed(5)}°, {latest.longitude.toFixed(5)}° <span className="font-normal text-slate-600">±{Math.ceil(latest.accuracy)} m</span></p>
          <p className="text-xs text-slate-600">Reported {locationTime.format(latest.capturedAt)} IST · Operator’s phone</p>
        </div>
        <a href={mapUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-teal-200 px-3 py-2 text-sm font-bold text-tide">
          <MapPin className="size-4" aria-hidden="true" /> Open street map
        </a>
      </div>
    </section>
  );
}
