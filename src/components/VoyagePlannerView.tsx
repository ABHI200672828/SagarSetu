import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Anchor, ArrowRight, CheckCircle2, Play, Ship, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useNetworkData } from '../context/NetworkDataContext';
import type { VoyageOptimizationResult } from '../shared/types';
import { formatVoyageSchedule } from '../shared/voyageSchedule';
import { CapacityVisualizer, RoundTripUtilizationChart } from './CapacityVisualizer';

export function VoyagePlannerView({ initialVoyageId = '' }: { initialVoyageId?: string }) {
  const { user } = useAuth();
  const { voyages: networkVoyages, vessels, ports, cargo, bookings, refresh } = useNetworkData();
  const voyages = useMemo(() => networkVoyages.filter((voyage) => user?.role === 'admin' || voyage.operatorId === user?.id), [networkVoyages, user?.id, user?.role]);
  const [selectedVoyageId, setSelectedVoyageId] = useState(initialVoyageId);
  const [optimization, setOptimization] = useState<VoyageOptimizationResult | null>(null);
  const [optimizing, setOptimizing] = useState(false);
  const [approvingLeg, setApprovingLeg] = useState<'outbound' | 'return' | null>(null);
  const [bookingBusyId, setBookingBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (voyages.length > 0 && !voyages.some((v) => v.id === selectedVoyageId)) {
      const preferred = voyages.find((voyage) => voyage.operatorId === user?.id && voyage.status === 'Planned');
      setSelectedVoyageId((preferred ?? voyages[0]).id);
      setOptimization(null);
    }
  }, [voyages, selectedVoyageId, user?.id]);

  const selectedVoyage = useMemo(
    () => voyages.find((v) => v.id === selectedVoyageId) ?? null,
    [voyages, selectedVoyageId]
  );

  const selectedVessel = useMemo(
    () => (selectedVoyage ? vessels.find((vs) => vs.id === selectedVoyage.vesselId) ?? null : null),
    [vessels, selectedVoyage]
  );

  const voyageBookings = useMemo(
    () => bookings.filter((b) => b.voyageId === selectedVoyageId && b.status !== 'Rejected'),
    [bookings, selectedVoyageId]
  );

  const originPortObj = useMemo(
    () => (selectedVoyage ? ports.find((p) => p.name === selectedVoyage.originPort) : undefined),
    [ports, selectedVoyage]
  );
  const destPortObj = useMemo(
    () => (selectedVoyage ? ports.find((p) => p.name === selectedVoyage.destinationPort) : undefined),
    [ports, selectedVoyage]
  );

  // Re-run optimization automatically if an optimization view is open and underlying data changed
  useEffect(() => {
    if (!optimization || !selectedVoyageId || optimization.voyageId !== selectedVoyageId) return;
    let active = true;
    apiRequest<{ optimization: VoyageOptimizationResult }>(
      `/api/voyages/${selectedVoyageId}/optimize`,
      { method: 'POST' }
    )
      .then((res) => {
        if (active) setOptimization(res.optimization);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ports, cargo, bookings, voyages]);

  async function handleOptimize() {
    if (!selectedVoyageId) return;
    setOptimizing(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ optimization: VoyageOptimizationResult }>(
        `/api/voyages/${selectedVoyageId}/optimize`,
        { method: 'POST' }
      );
      setOptimization(res.optimization);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run cargo optimisation.');
    } finally {
      setOptimizing(false);
    }
  }

  async function handleApprove(leg: 'outbound' | 'return') {
    if (!optimization || !selectedVoyage) return;
    const legResult = leg === 'outbound' ? optimization.outbound : optimization.returnLeg;
    const cargoIds = legResult.recommendedCargo.map((c) => c.id);
    if (cargoIds.length === 0) return;

    setApprovingLeg(leg);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ approvedCount: number; status: string }>(
        `/api/voyages/${selectedVoyage.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ cargoIds, leg, mode: 'confirm' }),
        }
      );
      await refresh();
      const updatedOpt = await apiRequest<{ optimization: VoyageOptimizationResult }>(
        `/api/voyages/${selectedVoyage.id}/optimize`,
        { method: 'POST' }
      );
      setOptimization(updatedOpt.optimization);
      setMessage(
        `Approved and booked ${res.approvedCount} ${leg} shipment(s) on ${selectedVoyage.vesselName}. Cargo Owner and Bookings views updated.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setApprovingLeg(null);
    }
  }

  async function handleBookingRespond(bookingId: string, action: 'approve' | 'reject') {
    if (!selectedVoyage) return;
    setBookingBusyId(bookingId);
    setError(null);
    setMessage(null);
    try {
      await apiRequest(`/api/bookings/${bookingId}/operator-respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await refresh();
      if (optimization) {
        const updatedOpt = await apiRequest<{ optimization: VoyageOptimizationResult }>(
          `/api/voyages/${selectedVoyage.id}/optimize`,
          { method: 'POST' }
        );
        setOptimization(updatedOpt.optimization);
      }
      setMessage(
        action === 'approve'
          ? `Booking confirmed on ${selectedVoyage.vesselName}. Cargo Owner and Port Manifest updated.`
          : 'Booking request declined and cargo returned to Registered pool.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update booking.');
    } finally {
      setBookingBusyId(null);
    }
  }

  const canApprove =
    user?.role === 'admin' ||
    (user?.role === 'vessel_operator' && selectedVoyage?.operatorId === user.id);

  if (voyages.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
        <Ship className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
        <h2 className="font-display text-lg font-bold text-slate-900">No Active Voyages Found</h2>
        <p className="text-sm text-slate-600">
          Create a scheduled voyage in the Voyages tab to start optimising coastal cargo capacity.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="workspace-panel overflow-hidden rounded-2xl" aria-label="Selected voyage">
        <div className="flex flex-wrap items-end justify-between gap-4 p-4 sm:p-6">
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="planner-voyage-select" className="mb-1.5 block text-sm font-bold text-harbor">Select a sailing</label>
            <select
              id="planner-voyage-select"
              value={selectedVoyageId}
              disabled={optimizing || approvingLeg !== null || bookingBusyId !== null}
              onChange={(event) => {
                setSelectedVoyageId(event.target.value);
                setOptimization(null);
                setMessage(null);
                setError(null);
              }}
              className="w-full max-w-2xl rounded-xl border border-harbor/20 bg-white px-3.5 py-2.5 text-sm font-semibold focus:outline-2 focus:outline-tide"
            >
              {voyages.map((voyage) => (
                <option key={voyage.id} value={voyage.id}>
                  {voyage.vesselName} · {voyage.originPort} → {voyage.destinationPort} ({formatVoyageSchedule(voyage.departureDate)})
                </option>
              ))}
            </select>
          </div>
          <button
            type="button" disabled={optimizing || approvingLeg !== null || bookingBusyId !== null || !selectedVoyage} onClick={() => void handleOptimize()}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-tide px-4 py-2.5 text-sm font-bold text-white hover:bg-harbor disabled:opacity-50"
          >
            <Play className="size-4" aria-hidden="true" /> {optimizing ? 'Finding cargo matches?' : 'Optimise cargo'}
          </button>
        </div>

        {selectedVoyage && (
          <div className="border-t border-harbor/10 bg-sail px-4 py-5 sm:px-6">
            <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-3 sm:gap-5">
              {[{ name: selectedVoyage.originPort, port: originPortObj }, { name: selectedVoyage.destinationPort, port: destPortObj }].map(({ name, port }, index) => (
                <React.Fragment key={name}>
                  {index === 1 && (
                    <div className="flex items-center gap-2 pt-2 text-tide sm:min-w-24 sm:pt-3" aria-hidden="true">
                      <span className="hidden h-px flex-1 bg-tide/30 sm:block" /><ArrowRight className="size-4 shrink-0" />
                    </div>
                  )}
                  <div className={index === 1 ? 'min-w-0 text-right' : 'min-w-0'}>
                    <p className="text-xs font-semibold text-slate-600">{index === 0 ? 'Origin' : 'Destination'}</p>
                    <p className="mt-1 font-display text-sm font-extrabold leading-snug text-harbor sm:text-lg">{name}</p>
                    {port && (
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                        <span className={port.operationalStatus === 'Open' ? 'font-bold text-tide' : 'font-bold text-amber-900'}>{port.operationalStatus}</span>
                        {' ? '}{port.berthsAvailable}/{port.totalBerths} berths ? {port.loadingReadiness}
                      </p>
                    )}
                  </div>
                </React.Fragment>
              ))}
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-harbor/10 pt-4 text-xs sm:grid-cols-4">
              <div>
                <dt className="flex items-center gap-1.5 text-slate-600"><Anchor className="size-3.5 text-tide" aria-hidden="true" /> Vessel</dt>
                <dd className="mt-1 font-bold text-harbor">{selectedVoyage.vesselName}</dd>
                {selectedVessel && <dd className="mt-0.5 text-slate-600">{selectedVessel.refrigerated ? 'Refrigerated' : 'Ambient cargo'}</dd>}
              </div>
              <div>
                <dt className="text-slate-600">Capacity per leg</dt>
                <dd className="mt-1 font-bold text-harbor tabular-nums">{selectedVoyage.availableCapacityTonnes} t ? {selectedVoyage.availableVolumeM3} m?</dd>
              </div>
              <div>
                <dt className="text-slate-600">Outbound window</dt>
                <dd className="mt-1 font-bold text-harbor tabular-nums">{formatVoyageSchedule(selectedVoyage.departureDate)} to {formatVoyageSchedule(selectedVoyage.arrivalDate)}</dd>
              </div>
              <div>
                <dt className="text-slate-600">Return window</dt>
                <dd className="mt-1 font-bold text-harbor tabular-nums">{formatVoyageSchedule(selectedVoyage.returnDepartureDate)} to {formatVoyageSchedule(selectedVoyage.returnArrivalDate)}</dd>
              </div>
            </dl>
          </div>
        )}
      </section>

      {error && (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {message && (
        <div role="status" className="p-4 bg-teal-50 border border-teal-200 rounded-xl text-sm text-teal-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-teal-700" aria-hidden="true" />
          <span>{message}</span>
        </div>
      )}

      {/* Pre-Optimization Overview & Selected Voyage Booked Details */}
      {!optimization && selectedVoyage && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Booked &amp; Pending Cargo for {selectedVoyage.vesselName}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedVoyage.originPort} ↔ {selectedVoyage.destinationPort} · Showing active
                  bookings and pending cargo requests for this voyage.
                </p>
              </div>
              <div className="flex flex-wrap gap-4 font-mono text-xs text-slate-700 tabular-nums shrink-0">
                <span>
                  Outbound Booked: {selectedVoyage.allocatedTonnes.toFixed(1)} /{' '}
                  {selectedVoyage.availableCapacityTonnes} t
                </span>
                <span>
                  Return Booked: {selectedVoyage.returnAllocatedTonnes.toFixed(1)} /{' '}
                  {selectedVoyage.availableCapacityTonnes} t
                </span>
              </div>
            </div>

            {voyageBookings.length === 0 ? (
              <p className="text-sm text-slate-500 py-2">
                No cargo booked or requested on this voyage yet. Click <strong>Optimise Cargo</strong>{' '}
                above to find and book compatible shipments.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2.5 pr-4 font-medium">Cargo</th>
                      <th className="py-2.5 pr-4 font-medium">Owner</th>
                      <th className="py-2.5 pr-4 font-medium">Leg &amp; Route</th>
                      <th className="py-2.5 pr-4 font-medium text-right">Weight / Volume</th>
                      <th className="py-2.5 pr-4 font-medium">Deadline</th>
                      <th className="py-2.5 pr-4 font-medium">Status</th>
                      <th className="py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {voyageBookings.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-semibold text-slate-900">{b.cargoName}</td>
                        <td className="py-3 pr-4 text-slate-700">{b.ownerName}</td>
                        <td className="py-3 pr-4 text-slate-600">
                          <span className="capitalize font-medium text-slate-800">{b.leg}</span> ·{' '}
                          {b.originPort} → {b.destinationPort}
                        </td>
                        <td className="py-3 pr-4 font-mono text-right tabular-nums">
                          {b.weightTonnes} t · {b.volumeM3} m³
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs text-slate-600 tabular-nums">
                          {formatVoyageSchedule(b.deliveryDeadline)}
                        </td>
                        <td className="py-3 pr-4 font-semibold text-[#0369A1]">
                          {b.status === 'Confirmed'
                            ? 'Booked · Confirmed'
                            : b.status === 'Delivered'
                              ? 'Reached Destination'
                              : b.status}
                        </td>
                        <td className="py-3 text-right">
                          {canApprove && b.status === 'Requested' ? (
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={bookingBusyId === b.id}
                                onClick={() => void handleBookingRespond(b.id, 'approve')}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>
                                  {bookingBusyId === b.id ? 'Confirming...' : 'Confirm Booking'}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={bookingBusyId === b.id}
                                onClick={() => void handleBookingRespond(b.id, 'reject')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Decline</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs font-medium text-teal-700">
                              {b.status === 'Confirmed'
                                ? 'Booked on Manifest'
                                : b.status === 'Delivered'
                                  ? 'Reached Destination'
                                  : b.status}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Ready to Optimise {selectedVoyage.vesselName}
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Click <strong>Optimise Cargo</strong> to calculate the highest-utilisation
                  combination of registered outbound and return cargo across weight, volume,
                  temperature, deadline, and port facility constraints.
                </p>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold text-slate-800 mb-3">
                Registered Cargo Pool ({cargo.filter((c) => c.status === 'Registered').length} available)
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2 pr-4 font-medium">Owner</th>
                      <th className="py-2 pr-4 font-medium">Cargo</th>
                      <th className="py-2 pr-4 font-medium">Category</th>
                      <th className="py-2 pr-4 font-medium text-right">Weight</th>
                      <th className="py-2 pr-4 font-medium">Route</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cargo.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-4 text-slate-700">{c.ownerName}</td>
                        <td className="py-2.5 pr-4 font-medium text-slate-900">{c.cargoName}</td>
                        <td className="py-2.5 pr-4 text-slate-600">{c.commodityType}</td>
                        <td className="py-2.5 pr-4 font-mono text-right tabular-nums">
                          {c.weightTonnes} t
                        </td>
                        <td className="py-2.5 pr-4 text-slate-600">
                          {c.originPort} → {c.destinationPort}
                        </td>
                        <td className="py-2.5 text-slate-700">
                          {c.isHazardous
                            ? 'Hazardous (Specialist Review)'
                            : c.status === 'Delivered'
                              ? 'Reached Destination'
                              : c.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Optimization Results */}
      {optimization && selectedVoyage && (
        <div className="space-y-6">
          {/* Outbound Capacity Bar & Summary */}
          <CapacityVisualizer
            title="Outbound Cargo Capacity Allocation"
            legResult={optimization.outbound}
            activeBookings={voyageBookings}
            allCargo={cargo}
          />

          {/* Outbound Cargo Manifest & Approval */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  Outbound Cargo Manifest
                </h3>
                <p className="text-xs text-slate-500">
                  Includes active bookings and newly recommended compatible cargo for{' '}
                  {optimization.outbound.originPort} → {optimization.outbound.destinationPort}.
                </p>
              </div>
              {canApprove && optimization.outbound.recommendedCargo.length > 0 && (
                <button
                  type="button"
                  disabled={approvingLeg !== null}
                  onClick={() => void handleApprove('outbound')}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {approvingLeg === 'outbound'
                      ? 'Confirming...'
                      : `Approve & Confirm Booking (${optimization.outbound.recommendedCargo.length})`}
                  </span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2.5 pr-4 font-medium">Cargo Owner</th>
                    <th className="py-2.5 pr-4 font-medium">Cargo Name</th>
                    <th className="py-2.5 pr-4 font-medium">Cargo Type</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Weight / Volume</th>
                    <th className="py-2.5 pr-4 font-medium">Origin & Destination</th>
                    <th className="py-2.5 pr-4 font-medium">Delivery Deadline</th>
                    <th className="py-2.5 pr-4 font-medium">Booking Status</th>
                    <th className="py-2.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {voyageBookings
                    .filter((b) => b.leg === 'outbound')
                    .map((b) => (
                      <tr key={b.id} className="bg-sky-50/40">
                        <td className="py-3 pr-4 text-slate-700">{b.ownerName}</td>
                        <td className="py-3 pr-4 font-semibold text-slate-900">{b.cargoName}</td>
                        <td className="py-3 pr-4 text-slate-600">{b.commodityType}</td>
                        <td className="py-3 pr-4 font-mono text-right tabular-nums">
                          {b.weightTonnes} t · {b.volumeM3} m³
                        </td>
                        <td className="py-3 pr-4 text-slate-600">
                          {b.originPort} → {b.destinationPort}
                        </td>
                        <td className="py-3 pr-4 font-mono text-slate-600 tabular-nums">
                          {formatVoyageSchedule(b.deliveryDeadline)}
                        </td>
                        <td className="py-3 pr-4 font-semibold text-[#0369A1]">
                          {b.status === 'Confirmed'
                            ? 'Booked · Confirmed'
                            : b.status === 'Delivered'
                              ? 'Reached Destination'
                              : b.status}
                        </td>
                        <td className="py-3 text-right">
                          {canApprove && b.status === 'Requested' ? (
                            <button
                              type="button"
                              disabled={bookingBusyId === b.id}
                              onClick={() => void handleBookingRespond(b.id, 'approve')}
                              className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Confirm Booking</span>
                            </button>
                          ) : (
                            <span className="text-xs text-teal-700 font-medium">
                              {b.status === 'Confirmed'
                                ? 'Booked'
                                : b.status === 'Delivered'
                                  ? 'Reached Destination'
                                  : b.status}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}

                  {optimization.outbound.recommendedCargo.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-3 pr-4 text-slate-700">{c.ownerName}</td>
                      <td className="py-3 pr-4 font-semibold text-slate-900">{c.cargoName}</td>
                      <td className="py-3 pr-4 text-slate-600">{c.commodityType}</td>
                      <td className="py-3 pr-4 font-mono text-right tabular-nums">
                        {c.weightTonnes} t · {c.volumeM3} m³
                      </td>
                      <td className="py-3 pr-4 text-slate-600">
                        {c.originPort} → {c.destinationPort}
                      </td>
                      <td className="py-3 pr-4 font-mono text-slate-600 tabular-nums">
                        {formatVoyageSchedule(c.deliveryDeadline)}
                      </td>
                      <td className="py-3 pr-4 font-medium text-teal-700">Recommended</td>
                      <td className="py-3 text-right text-xs text-slate-500">Ready to book</td>
                    </tr>
                  ))}

                  {voyageBookings.filter((b) => b.leg === 'outbound').length === 0 &&
                    optimization.outbound.recommendedCargo.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-slate-500">
                          No compatible outbound cargo could be allocated under current port and
                          vessel constraints.
                        </td>
                      </tr>
                    )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Rejected Outbound Cargo with Explicit Reasons */}
          {optimization.outbound.rejectedCargo.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                Excluded or Incompatible Outbound Cargo ({optimization.outbound.rejectedCargo.length})
              </h3>
              <p className="text-xs text-slate-500">
                Clear explanation of why each remaining cargo request was not selected for this
                outbound sailing.
              </p>
              <div className="divide-y divide-slate-100">
                {optimization.outbound.rejectedCargo.map(({ cargo: rc, reasons }) => (
                  <div
                    key={rc.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {rc.cargoName}{' '}
                        <span className="font-normal text-slate-500">
                          · {rc.ownerName} · {rc.weightTonnes} t ({rc.commodityType})
                        </span>
                      </p>
                      <p className="text-xs text-amber-800 mt-0.5">
                        Reason: {reasons.join(' · ')}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-slate-500 shrink-0">
                      {rc.isHazardous ? 'Specialist Review' : 'Not Allocated'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Return Cargo Matching & Round-Trip Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 space-y-6">
              <CapacityVisualizer
                title="Return Cargo Matching"
                legResult={optimization.returnLeg}
                activeBookings={voyageBookings}
                allCargo={cargo}
              />

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h3 className="font-display text-lg font-bold text-slate-900">
                      Return Leg Manifest ({optimization.returnLeg.originPort} →{' '}
                      {optimization.returnLeg.destinationPort})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Matched automatically for return window {formatVoyageSchedule(selectedVoyage.returnDepartureDate)}{' '}
                      to {formatVoyageSchedule(selectedVoyage.returnArrivalDate)}.
                    </p>
                  </div>
                  {canApprove && optimization.returnLeg.recommendedCargo.length > 0 && (
                    <button
                      type="button"
                      disabled={approvingLeg !== null}
                      onClick={() => void handleApprove('return')}
                      className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {approvingLeg === 'return'
                          ? 'Confirming...'
                          : `Approve & Confirm Return (${optimization.returnLeg.recommendedCargo.length})`}
                      </span>
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2 pr-4 font-medium">Cargo Owner</th>
                        <th className="py-2 pr-4 font-medium">Cargo</th>
                        <th className="py-2 pr-4 font-medium text-right">Weight</th>
                        <th className="py-2 pr-4 font-medium">Deadline</th>
                        <th className="py-2 pr-4 font-medium">Status</th>
                        <th className="py-2 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {voyageBookings
                        .filter((b) => b.leg === 'return')
                        .map((b) => (
                          <tr key={b.id} className="bg-sky-50/40">
                            <td className="py-2.5 pr-4 text-slate-700">{b.ownerName}</td>
                            <td className="py-2.5 pr-4 font-semibold text-slate-900">
                              {b.cargoName}
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-right tabular-nums">
                              {b.weightTonnes} t
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-slate-600 tabular-nums">
                              {formatVoyageSchedule(b.deliveryDeadline)}
                            </td>
                            <td className="py-2.5 pr-4 font-semibold text-[#0369A1]">
                              {b.status === 'Confirmed'
                                ? 'Booked · Confirmed'
                                : b.status === 'Delivered'
                                  ? 'Reached Destination'
                                  : b.status}
                            </td>
                            <td className="py-2.5 text-right">
                              {canApprove && b.status === 'Requested' ? (
                                <button
                                  type="button"
                                  disabled={bookingBusyId === b.id}
                                  onClick={() => void handleBookingRespond(b.id, 'approve')}
                                  className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Confirm Booking</span>
                                </button>
                              ) : (
                                <span className="text-xs text-teal-700 font-medium">
                                  {b.status === 'Confirmed'
                                    ? 'Booked'
                                    : b.status === 'Delivered'
                                      ? 'Reached Destination'
                                      : b.status}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}

                      {optimization.returnLeg.recommendedCargo.map((c) => (
                        <tr key={c.id}>
                          <td className="py-2.5 pr-4 text-slate-700">{c.ownerName}</td>
                          <td className="py-2.5 pr-4 font-semibold text-slate-900">
                            {c.cargoName}
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-right tabular-nums">
                            {c.weightTonnes} t
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-slate-600 tabular-nums">
                            {formatVoyageSchedule(c.deliveryDeadline)}
                          </td>
                          <td className="py-2.5 pr-4 font-medium text-teal-700">Recommended</td>
                          <td className="py-2.5 text-right text-xs text-slate-500">Ready to book</td>
                        </tr>
                      ))}

                      {voyageBookings.filter((b) => b.leg === 'return').length === 0 &&
                        optimization.returnLeg.recommendedCargo.length === 0 && (
                          <tr>
                            <td colSpan={6} className="py-5 text-center text-slate-500">
                              No compatible return cargo available for this schedule.
                            </td>
                          </tr>
                        )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="lg:col-span-4">
              <RoundTripUtilizationChart
                outboundPct={optimization.outbound.utilizationPct}
                returnPct={optimization.returnLeg.utilizationPct}
                roundTripPct={optimization.roundTripUtilizationPct}
                outboundTonnes={optimization.outbound.totalAllocatedTonnes}
                returnTonnes={optimization.returnLeg.totalAllocatedTonnes}
                legCapacityTonnes={selectedVoyage.availableCapacityTonnes}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
