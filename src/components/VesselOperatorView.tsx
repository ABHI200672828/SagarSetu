import React, { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, CheckCircle2, QrCode, Ship, Trash2, Upload, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useNetworkData } from '../context/NetworkDataContext';
import { SHOW_COASTAL_CONSIGNMENTS } from '../shared/coastal';
import {
  formatInr,
  isSafeRasterQrDataUrl,
  MAX_QR_IMAGE_BYTES,
} from '../shared/payments';
import { COMMODITY_TYPES, HANDLING_CAPABILITIES, type Voyage } from '../shared/types';
import { VoyagePlannerView } from './VoyagePlannerView';
import { VesselGpsSharing } from './VesselGpsSharing';
import { formatSailingLeg, formatVoyageSchedule } from '../shared/voyageSchedule';

interface VesselOperatorViewProps {
  activeTab: string;
  onChangeTab: (tab: string) => void;
}

export function VesselOperatorView({ activeTab, onChangeTab }: VesselOperatorViewProps) {
  const { user } = useAuth();
  const { vessels: networkVessels, voyages: networkVoyages, ports, bookings: networkBookings, paymentProfiles, refresh } = useNetworkData();
  const vessels = useMemo(() => networkVessels.filter((item) => item.operatorId === user?.id), [networkVessels, user?.id]);
  const voyages = networkVoyages.filter((item) => item.operatorId === user?.id);
  const bookings = networkBookings.filter((item) => item.operatorId === user?.id);

  // Register Vessel state
  const [vesselName, setVesselName] = useState('');
  const [vesselType, setVesselType] = useState('Coastal Feeder Vessel');
  const [capacityTonnes, setCapacityTonnes] = useState('250');
  const [capacityVolumeM3, setCapacityVolumeM3] = useState('750');
  const [supportedCargoTypes, setSupportedCargoTypes] = useState<string[]>([
    'Rice & Grains',
    'Textiles',
    'Machinery',
    'Spices',
    'General Cargo',
  ]);
  const [refrigerated, setRefrigerated] = useState(false);
  const [handlingCapabilities, setHandlingCapabilities] = useState<string[]>([
    'Container Gantry',
    'Palletized Forklift',
  ]);
  const [homePort, setHomePort] = useState('New Mangalore Port');

  // Create Voyage state
  const [voyageVesselId, setVoyageVesselId] = useState('');
  const [plannerVoyageId, setPlannerVoyageId] = useState('');
  const [originPort, setOriginPort] = useState('New Mangalore Port');
  const [destinationPort, setDestinationPort] = useState('Cochin Port');
  const [departureDate, setDepartureDate] = useState('');
  const [arrivalDate, setArrivalDate] = useState('');
  const [returnDepartureDate, setReturnDepartureDate] = useState('');
  const [returnArrivalDate, setReturnArrivalDate] = useState('');
  const [availTonnes, setAvailTonnes] = useState('300');
  const [availVolume, setAvailVolume] = useState('900');
  const [bookingVoyageFilter, setBookingVoyageFilter] = useState<string>('all');

  useEffect(() => {
    if (vessels.some((vessel) => vessel.id === voyageVesselId)) return;
    const first = vessels[0];
    setVoyageVesselId(first?.id ?? '');
    if (first) {
      setAvailTonnes(String(first.capacityTonnes));
      setAvailVolume(String(first.capacityVolumeM3));
    }
  }, [vessels, voyageVesselId]);

  // Uploaded payment QR
  const myProfile =
    paymentProfiles.find((p) => p.operatorId === user?.id);
  const [customQrDataUrl, setCustomQrDataUrl] = useState<string | null>(
    myProfile?.customQrDataUrl ?? null
  );

  useEffect(() => {
    if (!myProfile) return;
    setCustomQrDataUrl(myProfile.customQrDataUrl ?? null);
  }, [myProfile?.operatorId, myProfile?.customQrDataUrl]);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (activeTab === 'planner') {
    return <VoyagePlannerView initialVoyageId={plannerVoyageId} />;
  }

  function toggleArrayItem(list: string[], item: string, setter: (next: string[]) => void) {
    if (list.includes(item)) {
      setter(list.filter((i) => i !== item));
    } else {
      setter([...list, item]);
    }
  }

  async function handleCreateVessel(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      await apiRequest('/api/vessels', {
        method: 'POST',
        body: JSON.stringify({
          vesselName,
          vesselType,
          capacityTonnes: Number(capacityTonnes),
          capacityVolumeM3: Number(capacityVolumeM3),
          supportedCargoTypes,
          refrigerated,
          handlingCapabilities,
          homePort,
          availabilityStatus: 'Available',
        }),
      });
      await refresh();
      setVesselName('');
      setFeedback('Vessel registered and ready for voyage scheduling.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register vessel.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateVoyage(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      const { voyage } = await apiRequest<{ voyage: Voyage }>('/api/voyages', {
        method: 'POST',
        body: JSON.stringify({
          vesselId: voyageVesselId,
          originPort,
          destinationPort,
          departureDate,
          arrivalDate,
          returnDepartureDate,
          returnArrivalDate,
          availableCapacityTonnes: Number(availTonnes),
          availableVolumeM3: Number(availVolume),
        }),
      });
      await refresh();
      setPlannerVoyageId(voyage.id);
      onChangeTab('planner');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create voyage.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOperatorRespond(bookingId: string, action: 'approve' | 'reject') {
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      await apiRequest(`/api/bookings/${bookingId}/operator-respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await refresh();
      setFeedback(
        action === 'approve'
          ? 'Booking confirmed! Vessel capacity updated and cargo marked as Booked on Cargo Owner & Port manifests.'
          : 'Cargo request declined. Cargo returned to the available pool.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process cargo request.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdvanceBookingStatus(bookingId: string, status: 'In Transit' | 'Delivered') {
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      await apiRequest(`/api/bookings/${bookingId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await refresh();
      setFeedback(
        status === 'Delivered'
          ? 'Goods marked as Reached Destination. Cargo Owner notified.'
          : `Shipment updated to ${status}. Cargo Owner dashboard updated.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update shipment status.');
    } finally {
      setBusy(false);
    }
  }

  function handleQrFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Please upload a PNG, JPEG, or WebP QR code image.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_QR_IMAGE_BYTES) {
      setError('QR code image must be smaller than 512 KB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!isSafeRasterQrDataUrl(result)) {
        setError('Invalid image format. Please choose a PNG, JPEG, or WebP file.');
        return;
      }
      setCustomQrDataUrl(result);
      setFeedback('QR image loaded. Click "Save Operator Payment QR" to publish it to Cargo Owners.');
    };
    reader.onerror = () => {
      setError('Could not read the selected QR image file.');
    };
    reader.readAsDataURL(file);
  }

  async function handleSavePaymentProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      await apiRequest('/api/operator/payment-profile', {
        method: 'PUT',
        body: JSON.stringify({ customQrDataUrl }),
      });
      await refresh();
      setFeedback(customQrDataUrl ? 'Your UPI QR is available on confirmed bookings.' : 'Your UPI QR was removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save payment profile.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyPayment(bookingId: string, action: 'confirm' | 'reject') {
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      await apiRequest(`/api/bookings/${bookingId}/verify-payment`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await refresh();
      setFeedback(
        action === 'confirm'
          ? 'Freight payment verified and marked as Paid. Cargo Owner notified.'
          : 'Submitted UTR rejected. Cargo Owner notified to re-submit valid reference.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify payment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
          {error}
        </div>
      )}
      {feedback && (
        <div role="status" className="p-4 bg-teal-50 border border-teal-200 rounded-xl text-sm text-teal-900">
          {feedback}
        </div>
      )}

      {activeTab === 'vessels' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <h2 className="font-display text-lg font-bold text-slate-900">Register Vessel</h2>
            <form onSubmit={handleCreateVessel} className="space-y-4">
              <div>
                <label htmlFor="v-name" className="block text-sm font-medium text-slate-700 mb-1">
                  Vessel Name
                </label>
                <input
                  id="v-name"
                  type="text"
                  required
                  value={vesselName}
                  onChange={(e) => setVesselName(e.target.value)}
                  placeholder="e.g., MV Konkan Link"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="v-type" className="block text-sm font-medium text-slate-700 mb-1">
                    Vessel Type
                  </label>
                  <input
                    id="v-type"
                    type="text"
                    required
                    value={vesselType}
                    onChange={(e) => setVesselType(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="v-port" className="block text-sm font-medium text-slate-700 mb-1">
                    Home Port
                  </label>
                  <select
                    id="v-port"
                    value={homePort}
                    onChange={(e) => setHomePort(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {ports.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="v-cap" className="block text-sm font-medium text-slate-700 mb-1">
                    Capacity (Tonnes)
                  </label>
                  <input
                    id="v-cap"
                    type="number"
                    min="1"
                    required
                    value={capacityTonnes}
                    onChange={(e) => setCapacityTonnes(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="v-vol" className="block text-sm font-medium text-slate-700 mb-1">
                    Volume (m³)
                  </label>
                  <input
                    id="v-vol"
                    type="number"
                    min="1"
                    required
                    value={capacityVolumeM3}
                    onChange={(e) => setCapacityVolumeM3(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <p className="text-sm font-medium text-slate-700 mb-1.5">Supported Cargo Types</p>
                <div className="grid grid-cols-2 gap-1.5 text-xs">
                  {COMMODITY_TYPES.map((type) => (
                    <label key={type} className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={supportedCargoTypes.includes(type)}
                        onChange={() =>
                          toggleArrayItem(supportedCargoTypes, type, setSupportedCargoTypes)
                        }
                      />
                      <span>{type}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-sm font-medium text-slate-700 mb-1.5">Handling Capabilities</p>
                <div className="grid grid-cols-2 gap-1.5 text-xs">
                  {HANDLING_CAPABILITIES.map((cap) => (
                    <label key={cap} className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={handlingCapabilities.includes(cap)}
                        onChange={() =>
                          toggleArrayItem(handlingCapabilities, cap, setHandlingCapabilities)
                        }
                      />
                      <span>{cap}</span>
                    </label>
                  ))}
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={refrigerated}
                  onChange={(e) => setRefrigerated(e.target.checked)}
                />
                <span>Refrigeration Available (Reefer Holds)</span>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] rounded-lg transition-colors cursor-pointer"
              >
                {busy ? 'Registering...' : 'Register Vessel'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Registered Coastal Fleet ({vessels.length})
            </h2>
            <div className="divide-y divide-slate-100">
              {vessels.map((vs) => (
                <div key={vs.id} className="py-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Ship className="w-4 h-4 text-[#0369A1]" aria-hidden="true" />
                      <span className="font-display font-bold text-slate-900">
                        {vs.vesselName}
                      </span>
                      <span className="text-xs text-slate-500">· {vs.vesselType}</span>
                    </div>
                    <span className="text-xs font-semibold text-teal-700">
                      {vs.availabilityStatus}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 font-mono tabular-nums">
                    Capacity: {vs.capacityTonnes} t · {vs.capacityVolumeM3} m³ · Home: {vs.homePort}{' '}
                    · {vs.refrigerated ? 'Refrigerated' : 'Ambient'}
                  </p>
                  <p className="text-xs text-slate-500">
                    Carries: {vs.supportedCargoTypes.join(', ')}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'voyages' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <h2 className="font-display text-lg font-bold text-slate-900">Create Round-Trip Voyage</h2>
            <form onSubmit={handleCreateVoyage} className="space-y-4">
              <div>
                <label htmlFor="voy-vessel" className="block text-sm font-medium text-slate-700 mb-1">
                  Select Vessel
                </label>
                <select
                  id="voy-vessel"
                  value={voyageVesselId}
                  required
                  onChange={(e) => {
                    const id = e.target.value;
                    setVoyageVesselId(id);
                    const found = vessels.find((v) => v.id === id);
                    if (found) {
                      setAvailTonnes(String(found.capacityTonnes));
                      setAvailVolume(String(found.capacityVolumeM3));
                    }
                  }}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {vessels.length === 0 && <option value="">Register a vessel first</option>}
                  {vessels.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.vesselName} ({v.capacityTonnes} t)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="voy-origin" className="block text-sm font-medium text-slate-700 mb-1">
                    Origin Port
                  </label>
                  <select
                    id="voy-origin"
                    value={originPort}
                    onChange={(e) => setOriginPort(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {ports.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="voy-dest" className="block text-sm font-medium text-slate-700 mb-1">
                    Destination Port
                  </label>
                  <select
                    id="voy-dest"
                    value={destinationPort}
                    onChange={(e) => setDestinationPort(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {ports.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <p className="text-xs text-slate-600">Enter the schedule in Indian Standard Time (IST).</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="voy-dep" className="block text-sm font-medium text-slate-700 mb-1">
                    Departure date and time
                  </label>
                  <input
                    id="voy-dep"
                    type="datetime-local"
                    required
                    value={departureDate}
                    onChange={(e) => setDepartureDate(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="voy-arr" className="block text-sm font-medium text-slate-700 mb-1">
                    Arrival date and time
                  </label>
                  <input
                    id="voy-arr"
                    type="datetime-local"
                    required
                    value={arrivalDate}
                    onChange={(e) => setArrivalDate(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="voy-ret-dep" className="block text-sm font-medium text-slate-700 mb-1">
                    Return departure date and time
                  </label>
                  <input
                    id="voy-ret-dep"
                    type="datetime-local"
                    required
                    value={returnDepartureDate}
                    onChange={(e) => setReturnDepartureDate(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="voy-ret-arr" className="block text-sm font-medium text-slate-700 mb-1">
                    Return arrival date and time
                  </label>
                  <input
                    id="voy-ret-arr"
                    type="datetime-local"
                    required
                    value={returnArrivalDate}
                    onChange={(e) => setReturnArrivalDate(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="voy-cap-t" className="block text-sm font-medium text-slate-700 mb-1">
                    Available Tonnes
                  </label>
                  <input
                    id="voy-cap-t"
                    type="number"
                    min="1"
                    required
                    value={availTonnes}
                    onChange={(e) => setAvailTonnes(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="voy-cap-v" className="block text-sm font-medium text-slate-700 mb-1">
                    Available Volume (m³)
                  </label>
                  <input
                    id="voy-cap-v"
                    type="number"
                    min="1"
                    required
                    value={availVolume}
                    onChange={(e) => setAvailVolume(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || !voyageVesselId}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] rounded-lg transition-colors cursor-pointer"
              >
                <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                <span>{busy ? 'Scheduling...' : 'Create Voyage'}</span>
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Scheduled Voyages ({voyages.length})
            </h2>
            <VesselGpsSharing voyages={voyages} />
            <div className="divide-y divide-slate-100">
              {voyages.map((v) => (
                <div key={v.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-display font-semibold text-slate-900">
                      {v.vesselName} · {v.originPort} → {v.destinationPort}
                    </p>
                    <p className="text-xs font-mono text-slate-600 tabular-nums">
                      Outbound: {formatVoyageSchedule(v.departureDate)} to {formatVoyageSchedule(v.arrivalDate)}
                      {' · '}Return: {formatVoyageSchedule(v.returnDepartureDate)} to {formatVoyageSchedule(v.returnArrivalDate)}
                    </p>
                    <p className="text-xs font-mono text-slate-700 tabular-nums">
                      Booked Outbound: {v.allocatedTonnes}/{v.availableCapacityTonnes} t · Return:{' '}
                      {v.returnAllocatedTonnes}/{v.availableCapacityTonnes} t
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPlannerVoyageId(v.id);
                      onChangeTab('planner');
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-[#0369A1] border border-[#0369A1] hover:bg-sky-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open in Planner
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'bookings' && (() => {
        const filteredBookings =
          bookingVoyageFilter === 'all'
            ? bookings
            : bookings.filter((b) => b.voyageId === bookingVoyageFilter);
        const selectedFilterVoyage =
          bookingVoyageFilter === 'all'
            ? null
            : voyages.find((v) => v.id === bookingVoyageFilter) ?? null;

        return (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Voyage Bookings &amp; Requests ({filteredBookings.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select a particular voyage to inspect its booked details or confirm pending cargo.
                </p>
              </div>
              <div className="w-full lg:w-96">
                <label
                  htmlFor="bookings-voyage-filter"
                  className="block text-xs font-medium text-slate-600 mb-1"
                >
                  Select Voyage
                </label>
                <select
                  id="bookings-voyage-filter"
                  value={bookingVoyageFilter}
                  onChange={(e) => setBookingVoyageFilter(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                >
                  <option value="all">All Voyages ({bookings.length} bookings)</option>
                  {voyages.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.vesselName} · {v.originPort} → {v.destinationPort} ({formatVoyageSchedule(v.departureDate)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedFilterVoyage && (
              <div className="p-3.5 bg-sky-50 border border-sky-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs text-[#0B1F3A]">
                <span className="font-semibold">
                  {selectedFilterVoyage.vesselName} · {selectedFilterVoyage.originPort} →{' '}
                  {selectedFilterVoyage.destinationPort}
                </span>
                <span className="font-mono tabular-nums">
                  Outbound Booked: {selectedFilterVoyage.allocatedTonnes}/
                  {selectedFilterVoyage.availableCapacityTonnes} t · Return Booked:{' '}
                  {selectedFilterVoyage.returnAllocatedTonnes}/
                  {selectedFilterVoyage.availableCapacityTonnes} t
                </span>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2.5 pr-4 font-medium">Vessel</th>
                    <th className="py-2.5 pr-4 font-medium">Cargo</th>
                    <th className="py-2.5 pr-4 font-medium">Owner</th>
                    <th className="py-2.5 pr-4 font-medium">Leg</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Weight</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Freight</th>
                    <th className="py-2.5 pr-4 font-medium">Payment</th>
                    <th className="py-2.5 pr-4 font-medium">Status</th>
                    <th className="py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredBookings.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="py-3 pr-4 font-medium text-slate-900">
                        {b.vesselName}
                        <span className="block text-xs font-normal text-slate-600">
                          {formatSailingLeg(voyages.find((voyage) => voyage.id === b.voyageId), b.leg)}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-slate-700">
                        <span className="font-medium text-slate-900">{b.cargoName}</span>
                        <span className="block text-xs text-slate-500">
                          {b.originPort} → {b.destinationPort}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-slate-600">{b.ownerName}</td>
                      <td className="py-3 pr-4 capitalize text-slate-600">{b.leg}</td>
                      <td className="py-3 pr-4 font-mono text-right tabular-nums">
                        {b.weightTonnes} t
                      </td>
                      <td className="py-3 pr-4 font-mono text-right tabular-nums text-slate-900">
                        {formatInr(b.freightAmountInr ?? 0)}
                      </td>
                      <td className="py-3 pr-4 text-xs">
                        {b.paymentStatus === 'Paid' ? (
                          <span className="font-semibold text-emerald-700">Paid</span>
                        ) : b.paymentStatus === 'Submitted' ? (
                          <button
                            type="button"
                            onClick={() => onChangeTab('payments')}
                            className="font-semibold text-amber-800 underline hover:text-amber-900 cursor-pointer"
                          >
                            Verify UTR
                          </button>
                        ) : (
                          <span className="text-slate-500">Unpaid</span>
                        )}
                      </td>
                      <td className="py-3 pr-4 font-semibold text-[#0369A1]">
                        {b.status === 'Confirmed'
                          ? 'Booked · Confirmed'
                          : b.status === 'Delivered'
                            ? 'Reached Destination'
                            : b.status}
                      </td>
                      <td className="py-3 text-right">
                        {b.status === 'Proposed' && <span className="text-xs font-semibold text-slate-600">Awaiting cargo owner</span>}
                        {b.status === 'Requested' && (
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleOperatorRespond(b.id, 'approve')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Confirm Booking</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleOperatorRespond(b.id, 'reject')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Decline</span>
                            </button>
                          </div>
                        )}
                        {SHOW_COASTAL_CONSIGNMENTS && b.coastalRequired && ['Confirmed', 'Loading', 'Loaded', 'In Transit'].includes(b.status) && (
                          <button
                            type="button"
                            onClick={() => onChangeTab('coastal')}
                            className="rounded-lg border border-sky-200 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-50"
                          >
                            Open coastal handoffs
                          </button>
                        )}
                        {!b.hasShippingInstructions && (b.status === 'Confirmed' ||
                          b.status === 'Loading' ||
                          b.status === 'Loaded' ||
                          b.status === 'In Transit') && (
                          <div className="inline-flex items-center justify-end gap-2">
                            {!b.coastalRequired && b.status === 'Loaded' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleAdvanceBookingStatus(b.id, 'In Transit')}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                              >
                                Mark In Transit
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAdvanceBookingStatus(b.id, 'Delivered')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Destination reached</span>
                            </button>
                          </div>
                        )}
                        {b.status === 'Delivered' && (
                          <span className="text-xs font-semibold text-teal-700">
                            Reached Destination
                          </span>
                        )}
                        {b.status === 'Rejected' && (
                          <span className="text-xs font-medium text-red-700">Declined</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredBookings.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-6 text-center text-slate-500">
                        No bookings for this selection yet. Run Optimise Cargo in the Voyage
                        Planner and click Approve &amp; Confirm Booking.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {activeTab === 'payments' && (() => {
        const settleableBookings = bookings.filter(
          (b) => b.operatorId === user?.id && !['Requested', 'Proposed', 'Rejected'].includes(b.status)
        );
        return (
          <div className="space-y-6">
            <div className="p-5 bg-sky-50 border border-sky-200 rounded-xl space-y-1.5">
              <div className="flex items-center gap-2">
                <QrCode className="w-5 h-5 text-[#0369A1]" aria-hidden="true" />
                <h2 className="font-display text-base font-bold text-[#0B1F3A]">
                  Freight payment and verification
                </h2>
              </div>
              <p className="text-sm text-slate-700">
                Cargo owners scan your uploaded UPI QR and submit their transaction reference.
                Match the submitted reference and amount against the funds received before confirming payment.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <form
                onSubmit={handleSavePaymentProfile}
                className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Vessel Operator UPI QR
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    This QR code appears on your confirmed bookings.
                  </p>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <label htmlFor="pay-qr-upload" className="block text-sm font-semibold text-slate-800">
                        Upload your UPI QR code
                      </label>
                      <p className="text-xs text-slate-500">
                        PNG, JPEG, or WebP up to 512 KB.
                      </p>
                    </div>
                    {customQrDataUrl && (
                      <button
                        type="button"
                        onClick={() => setCustomQrDataUrl(null)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Remove Uploaded QR</span>
                      </button>
                    )}
                  </div>
                  <label
                    htmlFor="pay-qr-upload"
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#0369A1] bg-white border border-[#0369A1] hover:bg-sky-50 rounded-lg cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{customQrDataUrl ? 'Replace Uploaded QR Image' : 'Upload QR Code Image'}</span>
                    <input
                      id="pay-qr-upload"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleQrFileSelected}
                      className="sr-only"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={busy || (!customQrDataUrl && !myProfile?.customQrDataUrl)}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  Save Operator Payment QR
                </button>
              </form>

              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col items-center text-center space-y-3">
                <h3 className="font-display text-base font-bold text-slate-900">
                  UPI QR preview
                </h3>
                {customQrDataUrl ? (
                  <img
                    src={customQrDataUrl}
                    alt="Your uploaded UPI QR code"
                    className="w-52 h-52 max-w-full object-contain rounded-lg border border-slate-200"
                  />
                ) : (
                  <p className="text-sm text-slate-600">Upload a QR code to preview it here.</p>
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900">
                Freight Settlements &amp; UTR Verification ({settleableBookings.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2.5 pr-4 font-medium">Cargo &amp; Vessel</th>
                      <th className="py-2.5 pr-4 font-medium">Cargo Owner</th>
                      <th className="py-2.5 pr-4 font-medium text-right">Freight (incl. 5% GST)</th>
                      <th className="py-2.5 pr-4 font-medium">Method / UTR Ref</th>
                      <th className="py-2.5 pr-4 font-medium">Payment Status</th>
                      <th className="py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {settleableBookings.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4">
                          <span className="font-semibold text-slate-900">{b.cargoName}</span>
                          <span className="block text-xs text-slate-500">
                            {b.vesselName} · {b.originPort} → {b.destinationPort}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-slate-700">{b.ownerName}</td>
                        <td className="py-3 pr-4 font-mono font-semibold text-right tabular-nums text-slate-900">
                          {formatInr(b.freightAmountInr ?? 0)}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-700">
                          {b.paymentReference ? (
                            <span>
                              {b.paymentMethod === 'NEFT_RTGS' ? 'NEFT/RTGS' : 'UPI QR'} ·{' '}
                              {b.paymentReference}
                            </span>
                          ) : (
                            <span className="text-slate-400">Awaiting owner payment</span>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-xs font-semibold">
                          {b.paymentStatus === 'Paid' ? (
                            <span className="text-emerald-700">Paid</span>
                          ) : b.paymentStatus === 'Submitted' ? (
                            <span className="text-amber-800">UTR Submitted (Verify)</span>
                          ) : (
                            <span className="text-slate-500">Unpaid</span>
                          )}
                        </td>
                        <td className="py-3 text-right">
                          {b.paymentStatus === 'Submitted' ? (
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleVerifyPayment(b.id, 'confirm')}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Confirm Paid</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleVerifyPayment(b.id, 'reject')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Reject UTR</span>
                              </button>
                            </div>
                          ) : b.paymentStatus === 'Paid' ? (
                            <span className="text-xs font-semibold text-emerald-700">Settled</span>
                          ) : (
                            <span className="text-xs text-slate-400">Pending Owner</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {settleableBookings.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-500">
                          Confirmed bookings will appear here with automatic freight totals and QR
                          settlement tracking.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
