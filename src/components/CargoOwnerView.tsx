import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkCheck,
  CheckCircle2,
  PackagePlus,
  QrCode,
  Send,
  Ship,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useNetworkData } from '../context/NetworkDataContext';
import { VesselTrackingCard } from './VesselTrackingCard';
import { BookingReceipt } from './BookingReceipt';
import { SHOW_COASTAL_CONSIGNMENTS } from '../shared/coastal';
import { evaluateCargoEligibility } from '../shared/optimizer';
import { formatSailingLeg, formatVoyageSchedule } from '../shared/voyageSchedule';
import {
  calculateFreightAmountInr,
  formatInr,
  isSafeRasterQrDataUrl,
  isValidUtrReference,
} from '../shared/payments';
import {
  COMMODITY_TYPES,
  type BookingLeg,
  type Voyage,
} from '../shared/types';

interface CargoOwnerViewProps {
  activeTab: string;
  onChangeTab: (tab: string) => void;
}

interface SailingLegRow {
  key: string;
  voyage: Voyage;
  leg: BookingLeg;
  fromPort: string;
  toPort: string;
  departureDate: string;
  arrivalDate: string;
  remainingTonnes: number;
  remainingVolumeM3: number;
}

interface CheckFeedback {
  legKey: string;
  vesselName: string;
  route: string;
  eligible: boolean;
  reasons: string[];
}

export function CargoOwnerView({ activeTab, onChangeTab }: CargoOwnerViewProps) {
  const { user } = useAuth();
  const { cargo, ports, vessels, voyages, bookings, paymentProfiles, refresh } = useNetworkData();

  const myCargo = useMemo(
    () => (user?.role === 'admin' ? cargo : cargo.filter((c) => c.ownerId === user?.id)),
    [cargo, user]
  );

  const myBookings = useMemo(
    () =>
      user?.role === 'admin' ? bookings : bookings.filter((b) => b.ownerId === user?.id),
    [bookings, user]
  );

  const applicableCargo = useMemo(
    () => myCargo.filter((c) => c.status === 'Registered' || c.status === 'Specialist Review'),
    [myCargo]
  );

  // Registration form state
  const [cargoName, setCargoName] = useState('');
  const [commodityType, setCommodityType] = useState<string>(COMMODITY_TYPES[0]);
  const [weightTonnes, setWeightTonnes] = useState('40');
  const [volumeM3, setVolumeM3] = useState('90');
  const [originPort, setOriginPort] = useState('New Mangalore Port');
  const [destinationPort, setDestinationPort] = useState('Cochin Port');
  const [readyDate, setReadyDate] = useState('');
  const [deliveryDeadline, setDeliveryDeadline] = useState('');
  const [temperatureReq, setTemperatureReq] = useState<'Ambient' | 'Chilled (2-8C)' | 'Frozen (-18C)'>('Ambient');
  const [isHazardous, setIsHazardous] = useState(false);
  const [specialHandling, setSpecialHandling] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Available Voyages cargo selector & apply state
  const [selectedCargoId, setSelectedCargoId] = useState('');
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<CheckFeedback | null>(null);
  const [deletingCargoId, setDeletingCargoId] = useState<string | null>(null);
  const [heldBookingIds, setHeldBookingIds] = useState<Record<string, boolean>>({});
  const [activePayBookingId, setActivePayBookingId] = useState<string | null>(null);
  const [utrInput, setUtrInput] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const registerQuote = useMemo(
    () =>
      calculateFreightAmountInr({
        weightTonnes: Number(weightTonnes) || 0,
        volumeM3: Number(volumeM3) || 0,
        commodityType,
        temperatureReq,
      }),
    [weightTonnes, volumeM3, commodityType, temperatureReq]
  );

  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (applicableCargo.length === 0) {
      setSelectedCargoId('');
      return;
    }
    if (!applicableCargo.some((c) => c.id === selectedCargoId)) {
      const preferred = applicableCargo.find((c) => c.status === 'Registered') || applicableCargo[0];
      setSelectedCargoId(preferred.id);
    }
  }, [applicableCargo, selectedCargoId]);

  const selectedCargo = useMemo(
    () => applicableCargo.find((c) => c.id === selectedCargoId) ?? null,
    [applicableCargo, selectedCargoId]
  );

  const portsByName = useMemo(() => new Map(ports.map((p) => [p.name, p])), [ports]);
  const vesselsById = useMemo(() => new Map(vessels.map((v) => [v.id, v])), [vessels]);

  const sailingLegs = useMemo<SailingLegRow[]>(() => {
    const rows: SailingLegRow[] = [];
    for (const v of voyages) {
      if (v.status === 'Cancelled' || v.status === 'Completed') continue;

      const buildLeg = (leg: BookingLeg): SailingLegRow => {
        const activeLegBookings = bookings.filter(
          (b) => b.voyageId === v.id && b.leg === leg && b.status !== 'Rejected'
        );
        const committedWeight = activeLegBookings.reduce((sum, b) => sum + b.weightTonnes, 0);
        const committedVolume = activeLegBookings.reduce((sum, b) => sum + b.volumeM3, 0);
        return {
          key: `${v.id}:${leg}`,
          voyage: v,
          leg,
          fromPort: leg === 'outbound' ? v.originPort : v.destinationPort,
          toPort: leg === 'outbound' ? v.destinationPort : v.originPort,
          departureDate: leg === 'outbound' ? v.departureDate : v.returnDepartureDate,
          arrivalDate: leg === 'outbound' ? v.arrivalDate : v.returnArrivalDate,
          remainingTonnes: Math.max(0, Math.round((v.availableCapacityTonnes - committedWeight) * 100) / 100),
          remainingVolumeM3: Math.max(0, Math.round((v.availableVolumeM3 - committedVolume) * 100) / 100),
        };
      };

      rows.push(buildLeg('outbound'));
      rows.push(buildLeg('return'));
    }
    return rows;
  }, [voyages, bookings]);

  const matchingLegs = useMemo(() => {
    if (!selectedCargo) return sailingLegs;
    return sailingLegs.filter(
      (row) =>
        row.fromPort === selectedCargo.originPort &&
        row.toPort === selectedCargo.destinationPort
    );
  }, [sailingLegs, selectedCargo]);

  function evaluateLegForSelectedCargo(row: SailingLegRow): { eligible: boolean; reasons: string[] } {
    if (!selectedCargo) {
      return {
        eligible: false,
        reasons: ['Select a registered cargo shipment above before running a compatibility check.'],
      };
    }

    const vessel = vesselsById.get(row.voyage.vesselId);
    if (!vessel) {
      return {
        eligible: false,
        reasons: ['Vessel specifications are still loading. Please try again.'],
      };
    }

    const baseCheck = evaluateCargoEligibility(selectedCargo, row.voyage, vessel, portsByName, row.leg);
    const reasons = [...baseCheck.reasons];
    if (myBookings.some((booking) => booking.cargoId === selectedCargo.id &&
      booking.voyageId === row.voyage.id && booking.status === 'Rejected')) {
      reasons.push('This shipment was previously declined for this voyage.');
    }

    if (selectedCargo.weightTonnes > row.remainingTonnes + 1e-9) {
      reasons.push(
        `Exceeds remaining ${row.leg} weight capacity (${selectedCargo.weightTonnes} t needed, ${row.remainingTonnes} t left)`
      );
    }
    if (selectedCargo.volumeM3 > row.remainingVolumeM3 + 1e-9) {
      reasons.push(
        `Exceeds remaining ${row.leg} volume capacity (${selectedCargo.volumeM3} m³ needed, ${row.remainingVolumeM3} m³ left)`
      );
    }

    return {
      eligible: reasons.length === 0,
      reasons,
    };
  }

  async function handleCheckAndApply(row: SailingLegRow) {
    setError(null);
    setFeedback(null);
    const result = evaluateLegForSelectedCargo(row);
    setCheckResult({
      legKey: row.key,
      vesselName: row.voyage.vesselName,
      route: `${row.fromPort} → ${row.toPort} (${row.leg})`,
      eligible: result.eligible,
      reasons: result.reasons,
    });

    if (!result.eligible || !selectedCargo) {
      return;
    }

    setApplyingKey(row.key);
    try {
      await apiRequest(`/api/voyages/${row.voyage.id}/apply`, {
        method: 'POST',
        body: JSON.stringify({ cargoId: selectedCargo.id, leg: row.leg }),
      });
      await refresh();
      setFeedback(
        `Booking request submitted for "${selectedCargo.cargoName}" on ${row.voyage.vesselName} (${row.fromPort} → ${row.toPort}). Awaiting Vessel Operator approval.`
      );
      setCheckResult(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit booking request.');
    } finally {
      setApplyingKey(null);
    }
  }

  async function handleRegisterCargo(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      await apiRequest('/api/cargo', {
        method: 'POST',
        body: JSON.stringify({
          cargoName,
          commodityType,
          weightTonnes: Number(weightTonnes),
          volumeM3: Number(volumeM3),
          originPort,
          destinationPort,
          readyDate,
          deliveryDeadline,
          temperatureReq,
          isHazardous,
          specialHandling,
        }),
      });
      await refresh();
      setCargoName('');
      setSpecialHandling('');
      setIsHazardous(false);
      setFeedback(
        isHazardous
          ? 'Cargo registered and flagged for Specialist Review (hazardous cargo is excluded from automatic allocation).'
          : 'Cargo registered and shared with eligible coastal vessel operators.'
      );
      onChangeTab('overview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register cargo.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleHoldRecord(bookingId: string, cargoName: string) {
    setError(null);
    setHeldBookingIds((prev) => ({ ...prev, [bookingId]: true }));
    setFeedback(`"${cargoName}" held in your records. You can still delete it later anytime.`);
  }

  async function handleDeleteCargoData(cargoId: string, cargoName: string) {
    setError(null);
    setFeedback(null);
    setDeletingCargoId(cargoId);
    try {
      await apiRequest(`/api/cargo/${cargoId}`, { method: 'DELETE' });
      await refresh();
      setFeedback(`Deleted "${cargoName}" from your shipment and booking records.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete shipment data.');
    } finally {
      setDeletingCargoId(null);
    }
  }

  function openPaymentPanel(bookingId: string) {
    if (activePayBookingId === bookingId) {
      setActivePayBookingId(null);
      return;
    }
    setPaymentError(null);
    setUtrInput('');
    setActivePayBookingId(bookingId);
  }

  async function handleSubmitPayment(bookingId: string, cargoName: string) {
    if (submittingPayment || !isValidUtrReference(utrInput)) return;
    setPaymentError(null);
    setFeedback(null);
    setSubmittingPayment(true);
    try {
      await apiRequest(`/api/bookings/${bookingId}/submit-payment`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod: 'UPI_QR',
          paymentReference: utrInput.trim(),
        }),
      });
      await refresh();
      setActivePayBookingId(null);
      setUtrInput('');
      setFeedback(
        `Payment reference submitted for "${cargoName}". Waiting for Vessel Operator confirmation.`
      );
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to submit payment proof.');
    } finally {
      setSubmittingPayment(false);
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

      {activeTab === 'register' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 max-w-3xl space-y-6">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900">Register New Cargo</h2>
            <p className="text-sm text-slate-600 mt-1">
              Submit shipment details to make your cargo visible to coastal vessel operators.
            </p>
          </div>

          <form onSubmit={handleRegisterCargo} className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label htmlFor="cargo-name" className="block text-sm font-medium text-slate-700 mb-1">
                Cargo Name
              </label>
              <input
                id="cargo-name"
                type="text"
                required
                value={cargoName}
                onChange={(e) => setCargoName(e.target.value)}
                placeholder="e.g., Cardamom & Pepper"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div>
              <label htmlFor="cargo-commodity" className="block text-sm font-medium text-slate-700 mb-1">
                Commodity Type
              </label>
              <select
                id="cargo-commodity"
                value={commodityType}
                onChange={(e) => setCommodityType(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
              >
                {COMMODITY_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="cargo-weight" className="block text-sm font-medium text-slate-700 mb-1">
                Weight (Tonnes)
              </label>
              <input
                id="cargo-weight"
                type="number"
                step="0.1"
                min="0.1"
                required
                value={weightTonnes}
                onChange={(e) => setWeightTonnes(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div>
              <label htmlFor="cargo-volume" className="block text-sm font-medium text-slate-700 mb-1">
                Volume (Cubic Metres)
              </label>
              <input
                id="cargo-volume"
                type="number"
                step="0.1"
                min="0.1"
                required
                value={volumeM3}
                onChange={(e) => setVolumeM3(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div>
              <label htmlFor="cargo-origin" className="block text-sm font-medium text-slate-700 mb-1">
                Origin Port
              </label>
              <select
                id="cargo-origin"
                value={originPort}
                onChange={(e) => setOriginPort(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
              >
                {ports.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name} ({p.operationalStatus})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="cargo-dest" className="block text-sm font-medium text-slate-700 mb-1">
                Destination Port
              </label>
              <select
                id="cargo-dest"
                value={destinationPort}
                onChange={(e) => setDestinationPort(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
              >
                {ports.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name} ({p.operationalStatus})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="cargo-ready" className="block text-sm font-medium text-slate-700 mb-1">
                Ready date and time (IST)
              </label>
              <input
                id="cargo-ready"
                type="datetime-local"
                required
                value={readyDate}
                onChange={(e) => setReadyDate(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div>
              <label htmlFor="cargo-deadline" className="block text-sm font-medium text-slate-700 mb-1">
                Delivery deadline date and time (IST)
              </label>
              <input
                id="cargo-deadline"
                type="datetime-local"
                required
                value={deliveryDeadline}
                onChange={(e) => setDeliveryDeadline(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div>
              <label htmlFor="cargo-temp" className="block text-sm font-medium text-slate-700 mb-1">
                Temperature Requirement
              </label>
              <select
                id="cargo-temp"
                value={temperatureReq}
                onChange={(e) =>
                  setTemperatureReq(
                    e.target.value as 'Ambient' | 'Chilled (2-8C)' | 'Frozen (-18C)'
                  )
                }
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
              >
                <option value="Ambient">Ambient</option>
                <option value="Chilled (2-8C)">Chilled (2–8°C)</option>
                <option value="Frozen (-18C)">Frozen (-18°C)</option>
              </select>
            </div>

            <div className="flex items-center pt-6">
              <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isHazardous}
                  onChange={(e) => setIsHazardous(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                />
                <span>Hazardous Cargo Declaration (requires specialist review)</span>
              </label>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="cargo-handling" className="block text-sm font-medium text-slate-700 mb-1">
                Special Handling Requirements
              </label>
              <input
                id="cargo-handling"
                type="text"
                value={specialHandling}
                onChange={(e) => setSpecialHandling(e.target.value)}
                placeholder="e.g., Keep dry, palletized loading"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div className="sm:col-span-2 p-4 bg-sky-50 border border-sky-200 rounded-xl space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#0B1F3A]">
                  Estimated Freight Total (Weight + Volume + 5% GST)
                </span>
                <span className="font-mono text-base font-bold text-[#0369A1] tabular-nums">
                  {formatInr(registerQuote.totalInr)}
                </span>
              </div>
              <p className="text-xs text-slate-600 font-mono tabular-nums">
                Weight: {registerQuote.weightTonnes} t × {formatInr(registerQuote.ratePerTonneInr)}/t (
                {formatInr(registerQuote.weightChargeInr)}) + Volume: {registerQuote.volumeM3} m³ ×{' '}
                {formatInr(registerQuote.ratePerM3Inr)}/m³ ({formatInr(registerQuote.volumeChargeInr)}) + 5%
                GST ({formatInr(registerQuote.gstInr)})
              </p>
            </div>

            <div className="sm:col-span-2 flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => onChangeTab('overview')}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                <PackagePlus className="w-4 h-4" aria-hidden="true" />
                <span>{submitting ? 'Saving...' : 'Submit Cargo Request'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {(activeTab === 'overview' || activeTab === 'cargo') && (
        <div className="space-y-6">
          {/* Quick Action Header */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
              <div>
                <p className="text-xs text-slate-500">My Shipments</p>
                <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {myCargo.length}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Pending Requests</p>
                <p className="font-mono text-2xl font-bold text-[#0369A1] tabular-nums">
                  {myBookings.filter((b) => b.status === 'Requested').length}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Booked / Confirmed</p>
                <p className="font-mono text-2xl font-bold text-teal-700 tabular-nums">
                  {
                    myBookings.filter((b) =>
                      ['Confirmed', 'Loading', 'Loaded', 'In Transit'].includes(b.status)
                    ).length
                  }
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Reached Destination</p>
                <p className="font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                  {myBookings.filter((b) => b.status === 'Delivered').length}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeTab('voyages')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#0369A1] border border-[#0369A1] hover:bg-sky-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Ship className="w-4 h-4" aria-hidden="true" />
                <span>Find &amp; Apply Voyages</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('register')}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PackagePlus className="w-4 h-4" aria-hidden="true" />
                <span>Register New Cargo</span>
              </button>
            </div>
          </div>

          {/* Booked & Applied Shipments */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              My Bookings &amp; Applications ({myBookings.length})
            </h2>
            {myBookings.length === 0 ? (
              <p className="text-sm text-slate-500 py-2">
                No confirmed bookings or applications yet. Open Available Voyages to apply for a
                sailing on your cargo&rsquo;s route.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {myBookings.map((b) => {
                  const bookedVoyage = voyages.find((voyage) => voyage.id === b.voyageId);
                  const sailingTimes = formatSailingLeg(bookedVoyage, b.leg);
                  const statusLabel =
                    b.status === 'Delivered'
                      ? 'Reached Destination'
                      : b.status === 'Confirmed'
                        ? 'Booked (Confirmed)'
                        : b.status === 'Requested'
                          ? 'Requested (Pending Vessel Confirmation)'
                          : b.status === 'Rejected'
                            ? 'Declined'
                            : b.status;
                  const isHeld = Boolean(heldBookingIds[b.id]);
                  const canSettlePayment = !['Requested', 'Proposed', 'Rejected'].includes(b.status);
                  const freightQuote = calculateFreightAmountInr({
                    weightTonnes: b.weightTonnes,
                    volumeM3: b.volumeM3,
                    commodityType: b.commodityType,
                  });
                  const freightInr =
                    b.freightAmountInr && b.freightAmountInr > 0
                      ? b.freightAmountInr
                      : freightQuote.totalInr;
                  const operatorProfile = paymentProfiles.find((p) => p.operatorId === b.operatorId);
                  const isPayOpen = activePayBookingId === b.id;
                  const uploadedQr = operatorProfile?.customQrDataUrl;

                  return (
                    <div key={b.id} className="py-4 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1">
                          <p className="text-sm font-semibold text-slate-900">
                            {b.cargoName} · <span className="font-mono">{b.weightTonnes} t</span> (
                            {b.leg} leg on {b.vesselName})
                          </p>
                          <p className="text-xs text-slate-600">
                            {b.originPort} → {b.destinationPort} · Deadline: {formatVoyageSchedule(b.deliveryDeadline)} ·
                            Status:{' '}
                            <strong
                              className={
                                b.status === 'Delivered'
                                  ? 'text-emerald-700'
                                  : b.status === 'Confirmed' ||
                                      b.status === 'Loading' ||
                                      b.status === 'Loaded' ||
                                      b.status === 'In Transit'
                                    ? 'text-teal-700'
                                    : b.status === 'Rejected'
                                      ? 'text-red-700'
                                      : 'text-amber-800'
                              }
                            >
                              {statusLabel}
                            </strong>
                            {canSettlePayment && (
                              <>
                                {' '}
                                · Freight:{' '}
                                <strong className="font-mono text-slate-900">
                                  {formatInr(freightInr)}
                                </strong>{' '}
                                (
                                <span
                                  className={
                                    b.paymentStatus === 'Paid'
                                      ? 'font-semibold text-emerald-700'
                                      : b.paymentStatus === 'Submitted'
                                        ? 'font-semibold text-amber-800'
                                        : 'font-semibold text-slate-700'
                                  }
                                >
                                  {b.paymentStatus === 'Paid'
                                    ? `Paid · ${b.paymentReference ?? ''}`
                                    : b.paymentStatus === 'Submitted'
                                      ? `UTR Submitted (${b.paymentReference ?? ''})`
                                      : 'Payment Unpaid'}
                                </span>
                                )
                              </>
                            )}
                          </p>
                          {sailingTimes && <p className="text-xs font-medium text-slate-700">{sailingTimes}</p>}
                          {b.status === 'Requested' && (
                            <p className="text-xs text-amber-800">
                              Application sent — waiting for {b.vesselName} operator to confirm.
                            </p>
                          )}
                          {b.status === 'Confirmed' && (
                            <p className="text-xs text-teal-700">
                              Booking confirmed on {b.vesselName} ({b.leg} leg).
                            </p>
                          )}
                          {b.status === 'Delivered' && !b.coastalRequired && (
                            <p className="text-xs text-emerald-700">
                              Goods reached {b.destinationPort} on {b.vesselName}. Choose Hold to keep
                              in records or Delete Data to remove.
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {SHOW_COASTAL_CONSIGNMENTS && b.coastalRequired && canSettlePayment && (
                            <button
                              type="button"
                              onClick={() => onChangeTab('coastal')}
                              className="rounded-lg border border-sky-200 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-50"
                            >
                              {b.status === 'Confirmed' ? 'Shipping instructions' : 'View coastal handoffs'}
                            </button>
                          )}
                          {canSettlePayment &&
                            (b.paymentStatus === 'Paid' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Paid</span>
                              </span>
                            ) : b.paymentStatus === 'Submitted' ? (
                              <span className="px-2.5 py-1 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg">
                                Payment Under Review
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={submittingPayment}
                                aria-expanded={isPayOpen}
                                onClick={() => openPaymentPanel(b.id)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] rounded-lg whitespace-nowrap cursor-pointer"
                              >
                                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{isPayOpen ? 'Hide UPI QR' : 'Pay by UPI QR'}</span>
                              </button>
                            ))}

                          {b.status === 'Delivered' && !b.coastalRequired ? (
                            <>
                              <span className="text-xs font-semibold text-emerald-700 mr-1">
                                Reached Destination
                              </span>
                              {isHeld ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg">
                                  <BookmarkCheck className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                                  <span>Held in records</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={deletingCargoId === b.cargoId}
                                  onClick={() => handleHoldRecord(b.id, b.cargoName ?? 'Shipment')}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                                >
                                  <BookmarkCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Hold</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={deletingCargoId === b.cargoId}
                                onClick={() => void handleDeleteCargoData(b.cargoId, b.cargoName ?? 'Shipment')}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{deletingCargoId === b.cargoId ? 'Deleting...' : 'Delete Data'}</span>
                              </button>
                            </>
                          ) : (
                            <span
                              className={`text-xs font-semibold shrink-0 ${
                                b.status === 'Confirmed' ||
                                b.status === 'Loading' ||
                                b.status === 'Loaded' ||
                                b.status === 'In Transit'
                                  ? 'text-teal-700'
                                  : b.status === 'Rejected'
                                    ? 'text-red-700'
                                    : 'text-amber-800'
                              }`}
                            >
                              {b.status === 'Confirmed' ? 'Booked · Confirmed' : b.status}
                            </span>
                          )}
                        </div>
                      </div>

                      {b.status === 'Confirmed' && <BookingReceipt bookingId={b.id} />}
                      <VesselTrackingCard booking={b} voyage={bookedVoyage} />

                      {isPayOpen && canSettlePayment && b.paymentStatus !== 'Paid' && b.paymentStatus !== 'Submitted' &&
                        (isSafeRasterQrDataUrl(uploadedQr) ? (
                          <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                            <img
                              src={uploadedQr}
                              alt="UPI payment QR code uploaded by the vessel operator"
                              className="w-52 h-52 max-w-full object-contain bg-white rounded-lg border border-slate-200"
                            />
                            <p className="text-sm text-slate-700">
                              Scan the QR code and confirm the recipient and amount of {formatInr(freightInr)} in your UPI app.
                            </p>
                            <form className="flex flex-col sm:flex-row gap-3 items-end" onSubmit={(event) => {
                              event.preventDefault();
                              void handleSubmitPayment(b.id, b.cargoName ?? 'Shipment');
                            }}>
                              <div className="flex-1 w-full">
                                <label
                                  htmlFor={`utr-input-${b.id}`}
                                  className="block text-xs font-medium text-slate-700 mb-1"
                                >
                                  UPI transaction reference ID
                                </label>
                                <input
                                  id={`utr-input-${b.id}`}
                                  type="text"
                                  disabled={submittingPayment}
                                  value={utrInput}
                                  onChange={(e) => setUtrInput(e.target.value)}
                                  autoComplete="off"
                                  aria-describedby={`utr-help-${b.id}`}
                                  className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                                />
                                <p id={`utr-help-${b.id}`} className="mt-1 text-xs text-slate-600">
                                  After paying, enter the 6–30 character reference from your receipt. Use letters, numbers or hyphens.
                                </p>
                              </div>
                              <button
                                type="submit"
                                disabled={submittingPayment || !isValidUtrReference(utrInput)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                                <span>
                                  {submittingPayment ? 'Submitting...' : 'Submit reference'}
                                </span>
                              </button>
                            </form>
                            <p className="text-xs text-slate-600">The vessel operator confirms receipt before the booking is marked paid.</p>
                            {paymentError && <p role="alert" className="text-sm font-medium text-red-700">{paymentError}</p>}
                          </div>
                        ) : (
                          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                            The vessel operator has not uploaded a UPI QR code for this booking.
                          </p>
                        ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* My Cargo Table */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Registered Cargo &amp; Status Tracking
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2.5 pr-4 font-medium">Cargo Name</th>
                    <th className="py-2.5 pr-4 font-medium">Commodity</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Weight / Volume</th>
                    <th className="py-2.5 pr-4 font-medium">Route</th>
                    <th className="py-2.5 pr-4 font-medium">Ready / Deadline</th>
                    <th className="py-2.5 pr-4 font-medium">Status</th>
                    <th className="py-2.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {myCargo.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-3 pr-4 font-semibold text-slate-900">{c.cargoName}</td>
                      <td className="py-3 pr-4 text-slate-600">{c.commodityType}</td>
                      <td className="py-3 pr-4 font-mono text-right tabular-nums">
                        {c.weightTonnes} t · {c.volumeM3} m³
                      </td>
                      <td className="py-3 pr-4 text-slate-600">
                        {c.originPort} → {c.destinationPort}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs text-slate-600 tabular-nums">
                        {formatVoyageSchedule(c.readyDate)} / {formatVoyageSchedule(c.deliveryDeadline)}
                      </td>
                      <td
                        className={`py-3 pr-4 font-medium ${
                          c.status === 'Delivered' ? 'text-emerald-700' : 'text-[#0369A1]'
                        }`}
                      >
                        {c.status === 'Delivered' ? 'Reached Destination' : c.status}
                      </td>
                      <td className="py-3 text-right">
                        {c.status === 'Delivered' && !myBookings.some((b) => b.cargoId === c.id && b.coastalRequired && b.status === 'Delivered') ? (
                          <button
                            type="button"
                            disabled={deletingCargoId === c.id}
                            onClick={() => void handleDeleteCargoData(c.id, c.cargoName)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{deletingCargoId === c.id ? 'Deleting...' : 'Delete Data'}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {myCargo.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        No cargo registered yet. Click &ldquo;Register New Cargo&rdquo; to add a
                        shipment.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'voyages' && (
        <div className="space-y-5">
          {/* Cargo Selection -> Matching Ships on That Port-to-Port Route */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Ship className="w-5 h-5 text-[#0369A1]" aria-hidden="true" />
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Available Coastal Sailings for Your Cargo
                </h2>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {selectedCargo
                  ? `${matchingLegs.length} ship(s) on ${selectedCargo.originPort} → ${selectedCargo.destinationPort}`
                  : `${matchingLegs.length} active sailing legs`}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              <div className="lg:col-span-7">
                <label htmlFor="apply-cargo-select" className="block text-xs font-semibold text-slate-700 mb-1">
                  Select Registered Cargo Item
                </label>
                <select
                  id="apply-cargo-select"
                  value={selectedCargoId}
                  onChange={(e) => {
                    setSelectedCargoId(e.target.value);
                    setCheckResult(null);
                  }}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                >
                  {applicableCargo.length === 0 ? (
                    <option value="">No unbooked cargo available</option>
                  ) : (
                    applicableCargo.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.cargoName} — {c.weightTonnes} t · {c.originPort} → {c.destinationPort}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="lg:col-span-5 flex items-center justify-start lg:justify-end">
                {selectedCargo ? (() => {
                  const selectedQuote = calculateFreightAmountInr({
                    weightTonnes: selectedCargo.weightTonnes,
                    volumeM3: selectedCargo.volumeM3,
                    commodityType: selectedCargo.commodityType,
                    temperatureReq: selectedCargo.temperatureReq,
                  });
                  return (
                    <div className="w-full p-3.5 bg-sky-50 border border-sky-200 rounded-lg text-xs text-[#0B1F3A] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">
                          Route Matched: {selectedCargo.originPort} → {selectedCargo.destinationPort}
                        </span>
                        <span className="font-mono text-sm font-bold text-[#0369A1] tabular-nums">
                          Total: {formatInr(selectedQuote.totalInr)}
                        </span>
                      </div>
                      <p className="text-slate-600 font-mono tabular-nums">
                        {selectedCargo.commodityType} · {selectedCargo.weightTonnes} t · {selectedCargo.volumeM3} m³
                      </p>
                      <p className="text-[11px] text-slate-600 font-mono tabular-nums">
                        Price: {selectedQuote.weightTonnes} t × {formatInr(selectedQuote.ratePerTonneInr)} +{' '}
                        {selectedQuote.volumeM3} m³ × {formatInr(selectedQuote.ratePerM3Inr)} + 5% GST ={' '}
                        <strong>{formatInr(selectedQuote.totalInr)}</strong>
                      </p>
                    </div>
                  );
                })() : (
                  <button
                    type="button"
                    onClick={() => onChangeTab('register')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] rounded-lg whitespace-nowrap cursor-pointer"
                  >
                    <PackagePlus className="w-4 h-4" aria-hidden="true" />
                    <span>Register Cargo to Apply</span>
                  </button>
                )}
              </div>
            </div>

            {checkResult && !checkResult.eligible && (
              <div
                role="status"
                className="p-4 rounded-xl border text-sm space-y-1.5 bg-amber-50 border-amber-200 text-amber-950"
              >
                <p className="font-semibold">
                  Cannot Apply to {checkResult.vesselName} ({checkResult.route})
                </p>
                <ul className="list-disc pl-5 text-xs space-y-0.5">
                  {checkResult.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2.5 pr-4 font-medium">Vessel</th>
                    <th className="py-2.5 pr-4 font-medium">Leg</th>
                    <th className="py-2.5 pr-4 font-medium">Route</th>
                    <th className="py-2.5 pr-4 font-medium">Sailing Dates</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Remaining Capacity</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Total Freight</th>
                    <th className="py-2.5 pr-4 font-medium">Compatibility</th>
                    <th className="py-2.5 font-medium text-right">Apply</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matchingLegs.map((row) => {
                    const isBusy = applyingKey === row.key;
                    const fit = selectedCargo ? evaluateLegForSelectedCargo(row) : null;
                    const rowQuote = selectedCargo
                      ? calculateFreightAmountInr({
                          weightTonnes: selectedCargo.weightTonnes,
                          volumeM3: selectedCargo.volumeM3,
                          commodityType: selectedCargo.commodityType,
                          temperatureReq: selectedCargo.temperatureReq,
                        })
                      : null;
                    return (
                      <tr key={row.key} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-semibold text-slate-900">
                          {row.voyage.vesselName}
                        </td>
                        <td className="py-3 pr-4 capitalize font-medium text-[#0369A1]">
                          {row.leg}
                        </td>
                        <td className="py-3 pr-4 text-slate-700">
                          {row.fromPort} → {row.toPort}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {formatVoyageSchedule(row.departureDate)} to {formatVoyageSchedule(row.arrivalDate)}
                        </td>
                        <td className="py-3 pr-4 font-mono text-right tabular-nums text-teal-700 font-semibold whitespace-nowrap">
                          {row.remainingTonnes.toFixed(1)} t · {row.remainingVolumeM3.toFixed(0)} m³
                        </td>
                        <td className="py-3 pr-4 font-mono text-right tabular-nums whitespace-nowrap">
                          {rowQuote ? (
                            <div>
                              <span className="font-bold text-slate-900">
                                {formatInr(rowQuote.totalInr)}
                              </span>
                              <span className="block text-[11px] text-slate-500">
                                incl. 5% GST
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-xs">
                          {fit ? (
                            fit.eligible ? (
                              <span className="font-semibold text-teal-700">Compatible</span>
                            ) : (
                              <span className="text-amber-800">{fit.reasons[0]}</span>
                            )
                          ) : (
                            <span className="text-slate-500">{row.voyage.status}</span>
                          )}
                        </td>
                        <td className="py-3 text-right">
                          <button
                            type="button"
                            disabled={!selectedCargo || isBusy}
                            onClick={() => void handleCheckAndApply(row)}
                            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isBusy ? 'Applying...' : 'Apply'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {matchingLegs.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        {selectedCargo
                          ? `No scheduled vessels are currently sailing from ${selectedCargo.originPort} to ${selectedCargo.destinationPort}.`
                          : 'No active coastal sailings available right now.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

