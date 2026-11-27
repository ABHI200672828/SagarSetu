import { useEffect, useState, type FormEvent } from 'react';
import { useNetworkData } from '../context/NetworkDataContext';
import { apiRequest } from '../lib/api';

interface PortStaffData {
  staff: Array<{ id: string; name: string; email: string; organization: string }>;
  grants: Array<{ userId: string; portId: string }>;
}

export function CoastalPortStaff() {
  const { ports } = useNetworkData();
  const [data, setData] = useState<PortStaffData | null>(null);
  const [userId, setUserId] = useState('');
  const [portId, setPortId] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<PortStaffData>('/api/coastal/port-staff', { signal: controller.signal })
      .then(setData)
      .catch((err) => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Unable to load assignments.'); });
    return () => controller.abort();
  }, []);

  async function update(staffId: string, assignedPortId: string, granted: boolean) {
    setPending(true);
    setError(null);
    try {
      await apiRequest('/api/coastal/port-staff', {
        method: 'PUT', body: JSON.stringify({ userId: staffId, portId: assignedPortId, granted }),
      });
      setData(await apiRequest<PortStaffData>('/api/coastal/port-staff'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the port assignment.');
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void update(userId, portId, true);
  }

  const alreadyAssigned = data?.grants.some((grant) => grant.userId === userId && grant.portId === portId);
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
      <div>
        <h2 className="text-xl font-bold text-[#0B1F3A]">Coastal port assignments</h2>
        <p className="mt-2 max-w-2xl text-sm text-slate-700">Confirm each port operator’s identity and authority with the terminal before assigning access. Assigned operators can record gate and terminal handoffs for that port.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-56 text-sm font-semibold text-slate-900">Port operator
          <select required value={userId} disabled={pending} onChange={(event) => setUserId(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="">Choose an operator</option>
            {data?.staff.map((staff) => <option key={staff.id} value={staff.id}>{staff.name} ({staff.email})</option>)}
          </select>
        </label>
        <label className="min-w-0 flex-1 basis-44 text-sm font-semibold text-slate-900">Authorised port
          <select required value={portId} disabled={pending} onChange={(event) => setPortId(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="">Choose a port</option>
            {ports.map((port) => <option key={port.id} value={port.id}>{port.name}</option>)}
          </select>
        </label>
        <button type="submit" disabled={pending || !userId || !portId || alreadyAssigned} className="rounded-lg bg-[#0B1F3A] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
          Assign port
        </button>
      </form>
      <div aria-live="polite">
        <h3 className="font-bold text-slate-900">Current assignments</h3>
        {data?.grants.length ? (
          <ul className="mt-2 divide-y divide-slate-200">
            {data.grants.map((grant) => {
              const staff = data.staff.find((entry) => entry.id === grant.userId);
              if (!staff) return null;
              return (
                <li key={grant.userId + ':' + grant.portId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-semibold text-slate-900">{staff.name} · {ports.find((port) => port.id === grant.portId)?.name ?? grant.portId}</p>
                    <p className="text-slate-600">{staff.organization} · {staff.email}</p>
                  </div>
                  <button type="button" disabled={pending} onClick={() => void update(grant.userId, grant.portId, false)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">
                    Revoke assignment
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <p className="mt-2 text-sm text-slate-600">{data ? 'No port staff assigned yet.' : 'Loading assignments…'}</p>}
      </div>
    </section>
  );
}
