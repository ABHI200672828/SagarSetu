import { useEffect, useState } from 'react';
import { Radio } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { BookingLeg, Voyage } from '../shared/types';
import { LOCATION_REPORT_INTERVAL_MS, locationTime } from '../shared/vesselLocation';

export function VesselGpsSharing({ voyages }: { voyages: Voyage[] }) {
  const [selection, setSelection] = useState('');
  const [leg, setLeg] = useState<BookingLeg>('outbound');
  const [sharing, setSharing] = useState(false);
  const [message, setMessage] = useState('');
  const [lastSent, setLastSent] = useState<number | null>(null);
  const eligible = voyages.filter((voyage) => ['Planned', 'Loading', 'In Transit'].includes(voyage.status));
  const selectedId = eligible.find((voyage) => voyage.id === selection)?.id ?? eligible[0]?.id;
  const target = sharing && selectedId === selection ? selection : undefined;

  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    let timer: number | undefined;
    const scheduleNext = () => {
      if (!controller.signal.aborted) timer = window.setTimeout(sample, LOCATION_REPORT_INTERVAL_MS);
    };
    function sample() {
      navigator.geolocation.getCurrentPosition(async ({ coords, timestamp }) => {
        if (controller.signal.aborted) return;
        try {
          const { receivedAt } = await apiRequest<{ receivedAt: number }>(`/api/voyages/${encodeURIComponent(target!)}/location`, {
            method: 'POST', signal: controller.signal,
            body: JSON.stringify({ leg, latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy, capturedAt: timestamp }),
          });
          if (!controller.signal.aborted) {
            setLastSent(receivedAt);
            setMessage('Sharing GPS with this sailing’s bookings.');
          }
        } catch (error) {
          if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'Could not send location. Retrying.');
        } finally {
          scheduleNext();
        }
      }, ({ code }) => {
        if (controller.signal.aborted) return;
        if (code === 1) {
          setSharing(false);
          setMessage('Location permission denied. Allow it in your browser settings and try again.');
        } else {
          setMessage('Waiting for a GPS fix. Check that location services are on.');
          scheduleNext();
        }
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 12_000 });
    }
    sample();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [target, leg]);

  function startSharing() {
    if (!selectedId) return;
    if (!window.isSecureContext || !navigator.geolocation) {
      setMessage('Open Sagar Setu over HTTPS on your phone to share GPS.');
      return;
    }
    setSelection(selectedId);
    setLastSent(null);
    setMessage('Waiting for your phone’s first GPS fix…');
    setSharing(true);
  }

  return (
    <section className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm">
      <h3 className="flex items-center gap-2 font-bold text-harbor"><Radio className="size-4" aria-hidden="true" /> Share phone GPS</h3>
      <p className="mt-1 text-slate-700">Start sharing while onboard and keep this page open. The location is visible to booked cargo owners on the selected leg.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <select aria-label="Voyage for GPS sharing" value={selectedId ?? ''} disabled={Boolean(target) || !eligible.length}
          onChange={(event) => setSelection(event.target.value)} className="min-w-0 rounded-lg border border-teal-200 bg-white px-2 py-2">
          {!eligible.length && <option value="">No voyage available</option>}
          {eligible.map((voyage) => <option key={voyage.id} value={voyage.id}>
            {voyage.vesselName} · {voyage.originPort} → {voyage.destinationPort}
          </option>)}
        </select>
        <select aria-label="Sailing leg for GPS sharing" value={leg} disabled={Boolean(target)}
          onChange={(event) => setLeg(event.target.value as BookingLeg)} className="rounded-lg border border-teal-200 bg-white px-2 py-2">
          <option value="outbound">Outbound</option>
          <option value="return">Return</option>
        </select>
      </div>
      <button type="button" disabled={!selectedId} onClick={() => {
        if (target) {
          setSharing(false);
          setMessage('GPS sharing stopped. Cargo owners can still see the last report.');
        } else startSharing();
      }} className="mt-3 rounded-lg bg-harbor px-3 py-2 font-bold text-white disabled:opacity-50">
        {target ? 'Stop sharing GPS' : 'Start sharing GPS'}
      </button>
      <p role="status" className="mt-2 text-xs text-slate-700">
        {sharing && !target ? 'The selected voyage is no longer available for sharing.' : message}
        {lastSent && ` Last sent ${locationTime.format(lastSent)} IST.`}
      </p>
    </section>
  );
}
