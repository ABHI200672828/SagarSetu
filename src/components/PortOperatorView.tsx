import React, { useEffect, useState } from 'react';
import { Anchor, CheckCircle2, Info, Save } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useNetworkData } from '../context/NetworkDataContext';
import { SHOW_COASTAL_CONSIGNMENTS } from '../shared/coastal';
import { formatSailingLeg, formatVoyageSchedule } from '../shared/voyageSchedule';
import { COMMODITY_TYPES, HANDLING_CAPABILITIES, type Port } from '../shared/types';

interface PortOperatorViewProps {
  activeTab: string;
}

function PortConfigCard({
  port,
  onSave,
}: {
  port: Port;
  onSave: (portId: string, payload: Partial<Port>) => Promise<void>;
}) {
  const [operationalStatus, setOperationalStatus] = useState(port.operationalStatus);
  const [loadingReadiness, setLoadingReadiness] = useState(port.loadingReadiness);
  const [berthsAvailable, setBerthsAvailable] = useState(port.berthsAvailable);
  const [supportedCategories, setSupportedCategories] = useState<string[]>(port.supportedCategories);
  const [handlingEquipment, setHandlingEquipment] = useState<string[]>(port.handlingEquipment);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setOperationalStatus(port.operationalStatus);
    setLoadingReadiness(port.loadingReadiness);
    setBerthsAvailable(port.berthsAvailable);
    setSupportedCategories(port.supportedCategories);
    setHandlingEquipment(port.handlingEquipment);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [port.id, port.updatedAt]);

  function toggleItem(list: string[], item: string, setter: (v: string[]) => void) {
    if (list.includes(item)) {
      if (list.length > 1) setter(list.filter((i) => i !== item));
    } else {
      setter([...list, item]);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(port.id, {
        operationalStatus,
        loadingReadiness,
        berthsAvailable,
        supportedCategories,
        handlingEquipment,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSave}
      className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Anchor className="w-4 h-4 text-[#0369A1]" aria-hidden="true" />
            <h3 className="font-display text-lg font-bold text-slate-900">{port.name}</h3>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {port.code} · {port.state}
          </p>
        </div>
        <span
          className={`text-xs font-semibold ${
            operationalStatus === 'Open'
              ? 'text-emerald-700'
              : operationalStatus === 'Restricted'
                ? 'text-amber-700'
                : 'text-red-700'
          }`}
        >
          {operationalStatus}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label
            htmlFor={`port-status-${port.id}`}
            className="block text-xs font-medium text-slate-600 mb-1"
          >
            Operational Status
          </label>
          <select
            id={`port-status-${port.id}`}
            value={operationalStatus}
            onChange={(e) =>
              setOperationalStatus(e.target.value as Port['operationalStatus'])
            }
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="Open">Open</option>
            <option value="Restricted">Restricted</option>
            <option value="Closed">Closed</option>
          </select>
        </div>

        <div>
          <label
            htmlFor={`port-readiness-${port.id}`}
            className="block text-xs font-medium text-slate-600 mb-1"
          >
            Loading Readiness
          </label>
          <select
            id={`port-readiness-${port.id}`}
            value={loadingReadiness}
            onChange={(e) =>
              setLoadingReadiness(e.target.value as Port['loadingReadiness'])
            }
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="Ready">Ready</option>
            <option value="Limited">Limited</option>
            <option value="Halted">Halted</option>
          </select>
        </div>

        <div>
          <label
            htmlFor={`port-berths-${port.id}`}
            className="block text-xs font-medium text-slate-600 mb-1"
          >
            Berths Available (of {port.totalBerths})
          </label>
          <input
            id={`port-berths-${port.id}`}
            type="number"
            min={0}
            max={port.totalBerths}
            value={berthsAvailable}
            onChange={(e) => setBerthsAvailable(Number(e.target.value))}
            className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-slate-600 mb-2">Supported Cargo Categories</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs">
          {COMMODITY_TYPES.map((cat) => (
            <label key={cat} className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={supportedCategories.includes(cat)}
                onChange={() =>
                  toggleItem(supportedCategories, cat, setSupportedCategories)
                }
              />
              <span>{cat}</span>
            </label>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-slate-600 mb-2">Handling Equipment Available</p>
        <div className="grid grid-cols-2 gap-1.5 text-xs">
          {HANDLING_CAPABILITIES.map((eq) => (
            <label key={eq} className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={handlingEquipment.includes(eq)}
                onChange={() => toggleItem(handlingEquipment, eq, setHandlingEquipment)}
              />
              <span>{eq}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
        >
          <Save className="w-4 h-4" aria-hidden="true" />
          <span>{saving ? 'Updating...' : `Save ${port.name} Rules`}</span>
        </button>
      </div>
    </form>
  );
}

export function PortOperatorView({ activeTab }: PortOperatorViewProps) {
  const { ports, voyages, bookings, refresh, assignedPortIds } = useNetworkData();
  const assignedPorts = ports.filter((port) => assignedPortIds.includes(port.id));
  const assignedPortNames = new Set(assignedPorts.map((port) => port.name));
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  async function handleSavePort(portId: string, payload: Partial<Port>) {
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/ports/${portId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await refresh();
      setFeedback('Port availability and handling rules updated across the network.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update port rules.');
    }
  }

  async function handleUpdateBookingStatus(
    bookingId: string,
    status: 'Loading' | 'Loaded' | 'In Transit' | 'Delivered'
  ) {
    setUpdatingId(bookingId);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/bookings/${bookingId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await refresh();
      setFeedback(`Cargo manifest status updated to ${status}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div className="space-y-6">
      {activeTab === 'ports' && (
        <p className="flex items-start gap-2 text-sm text-slate-600">
          <Info className="mt-0.5 size-4 shrink-0 text-tide" aria-hidden="true" />
          Port readiness is recorded in this workspace. Confirm berth availability and clearances with the terminal.
        </p>
      )}

      {error && (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
          {error}
        </div>
      )}
      {feedback && (
        <div role="status" className="p-4 bg-teal-50 border border-teal-200 rounded-xl text-sm text-teal-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-teal-700" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}

      {activeTab === 'ports' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {!assignedPorts.length && (
            <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
              Ask an administrator to assign your port under Port staff access.
            </p>
          )}
          {assignedPorts.map((port) => (
            <PortConfigCard key={port.id} port={port} onSave={handleSavePort} />
          ))}
        </div>
      )}

      {activeTab === 'vessels' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-900">
            Arriving & Departing Vessels ({voyages.length})
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Vessel</th>
                  <th className="py-2.5 pr-4 font-medium">Outbound Route</th>
                  <th className="py-2.5 pr-4 font-medium">Departure / Arrival</th>
                  <th className="py-2.5 pr-4 font-medium">Return Window</th>
                  <th className="py-2.5 pr-4 font-medium text-right">Confirmed Load</th>
                  <th className="py-2.5 font-medium">Voyage Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {voyages.map((v) => (
                  <tr key={v.id}>
                    <td className="py-3 pr-4 font-semibold text-slate-900">{v.vesselName}</td>
                    <td className="py-3 pr-4 text-slate-700">
                      {v.originPort} → {v.destinationPort}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-600 tabular-nums">
                      {formatVoyageSchedule(v.departureDate)} → {formatVoyageSchedule(v.arrivalDate)}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-600 tabular-nums">
                      {formatVoyageSchedule(v.returnDepartureDate)} → {formatVoyageSchedule(v.returnArrivalDate)}
                    </td>
                    <td className="py-3 pr-4 font-mono text-right tabular-nums">
                      {v.allocatedTonnes} t out · {v.returnAllocatedTonnes} t ret
                    </td>
                    <td className="py-3 font-medium text-[#0369A1]">{v.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'manifests' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-900">
            Port Cargo Manifests & Loading Readiness
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Vessel</th>
                  <th className="py-2.5 pr-4 font-medium">Cargo & Owner</th>
                  <th className="py-2.5 pr-4 font-medium">Route</th>
                  <th className="py-2.5 pr-4 font-medium text-right">Weight</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 font-medium">Update Readiness</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bookings
                  .filter((b) => b.status !== 'Proposed' && b.status !== 'Rejected')
                  .map((b) => (
                    <tr key={b.id}>
                      <td className="py-3 pr-4 font-semibold text-slate-900">
                        {b.vesselName}
                        <span className="block text-xs font-normal text-slate-600">
                          {formatSailingLeg(voyages.find((voyage) => voyage.id === b.voyageId), b.leg)}
                        </span>
                      </td>
                      <td className="py-3 pr-4">
                        <span className="font-medium text-slate-900">{b.cargoName}</span>
                        <span className="block text-xs text-slate-500">{b.ownerName}</span>
                      </td>
                      <td className="py-3 pr-4 text-slate-600">
                        {b.originPort} → {b.destinationPort} ({b.leg})
                      </td>
                      <td className="py-3 pr-4 font-mono text-right tabular-nums">
                        {b.weightTonnes} t
                      </td>
                      <td className="py-3 pr-4 font-medium text-[#0369A1]">
                        {b.status === 'Delivered' ? 'Reached Destination' : b.status}
                      </td>
                      <td className="py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {SHOW_COASTAL_CONSIGNMENTS && b.coastalRequired && b.status !== 'Delivered' && (
                            <span className="text-xs font-semibold text-sky-800">Record in Coastal Consignments</span>
                          )}
                          {!b.coastalRequired && b.originPort && assignedPortNames.has(b.originPort) && b.status === 'Confirmed' && (
                            <button
                              type="button"
                              disabled={updatingId === b.id}
                              onClick={() => void handleUpdateBookingStatus(b.id, 'Loading')}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] rounded cursor-pointer"
                            >
                              Start Loading
                            </button>
                          )}
                          {!b.coastalRequired && b.originPort && assignedPortNames.has(b.originPort) && b.status === 'Loading' && (
                            <button
                              type="button"
                              disabled={updatingId === b.id}
                              onClick={() => void handleUpdateBookingStatus(b.id, 'Loaded')}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded cursor-pointer"
                            >
                              Mark Loaded
                            </button>
                          )}
                          {!b.coastalRequired && b.originPort && assignedPortNames.has(b.originPort) && b.status === 'Loaded' && (
                            <button
                              type="button"
                              disabled={updatingId === b.id}
                              onClick={() => void handleUpdateBookingStatus(b.id, 'In Transit')}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-slate-800 rounded cursor-pointer"
                            >
                              Sail / In Transit
                            </button>
                          )}
                          {!b.coastalRequired && b.destinationPort && assignedPortNames.has(b.destinationPort) && b.status === 'In Transit' && (
                            <button
                              type="button"
                              disabled={updatingId === b.id}
                              onClick={() => void handleUpdateBookingStatus(b.id, 'Delivered')}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                            >
                              Goods Reached
                            </button>
                          )}
                          {b.status === 'Delivered' && (
                            <span className="text-xs font-medium text-emerald-700">
                              Reached Destination
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                {bookings.filter((b) => b.status !== 'Proposed' && b.status !== 'Rejected')
                  .length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No confirmed cargo manifests yet. Manifests appear here as soon as bookings
                      are confirmed.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
