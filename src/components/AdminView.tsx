import React, { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useNetworkData } from '../context/NetworkDataContext';
import type { AuditLog, UserProfile, UserRole } from '../shared/types';

interface AdminViewProps {
  activeTab: string;
}

export function AdminView({ activeTab }: AdminViewProps) {
  const { cargo, vessels, voyages, bookings, refresh } = useNetworkData();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAdminOverview = useCallback(async () => {
    try {
      const data = await apiRequest<{ users: UserProfile[]; logs: AuditLog[] }>(
        '/api/admin/overview'
      );
      setUsers(data.users);
      setLogs(data.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin overview.');
    }
  }, []);

  useEffect(() => {
    void loadAdminOverview();
  }, [loadAdminOverview]);

  async function handleRoleChange(userId: string, role: UserRole) {
    setError(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      await loadAdminOverview();
      setFeedback('User role updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed.');
    }
  }

  async function handleResetDemo() {
    setBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/admin/reset-demo', { method: 'POST' });
      await Promise.all([refresh(), loadAdminOverview()]);
      setFeedback(
        'Demonstration dataset restored: 5 matched cargo examples, 3 coastal vessels, 5 scheduled voyages, and 4 open ports.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.');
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

      {activeTab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-900">
            Platform Users & Stakeholder Roles ({users.length})
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Name</th>
                  <th className="py-2.5 pr-4 font-medium">Organization</th>
                  <th className="py-2.5 pr-4 font-medium">Email</th>
                  <th className="py-2.5 font-medium">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 pr-4 font-medium text-slate-900">{u.name}</td>
                    <td className="py-3 pr-4 text-slate-700">{u.organization}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-600">{u.email}</td>
                    <td className="py-3">
                      <select
                        aria-label={`Role for ${u.name}`}
                        value={u.role}
                        onChange={(e) => void handleRoleChange(u.id, e.target.value as UserRole)}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="cargo_owner">Cargo Owner</option>
                        <option value="vessel_operator">Vessel Operator</option>
                        <option value="port_operator">Port Operator</option>
                        <option value="admin">Administrator</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'activity' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-xs text-slate-500">Registered Cargo</p>
              <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {cargo.length}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Vessels</p>
              <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {vessels.length}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Voyages</p>
              <p className="font-mono text-2xl font-bold text-[#0369A1] tabular-nums">
                {voyages.length}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Bookings</p>
              <p className="font-mono text-2xl font-bold text-teal-700 tabular-nums">
                {bookings.length}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Platform Activity Log
            </h2>
            <div className="divide-y divide-slate-100">
              {logs.map((log) => (
                <div key={log.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-slate-900">{log.details}</p>
                    <p className="text-xs text-slate-500">
                      {log.actorName} ({log.actorRole}) · {log.action}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-400 shrink-0">
                    {log.createdAt.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'demo' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-900">
            Demonstration Dataset Controls
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Restore the clean 5-example coastal network dataset: 4 open West Coast ports (New
            Mangalore, Cochin, Mumbai, Mormugao), 3 coastal vessels (MV Coastal Express, MV
            Sahyadri Reefer, MV Konkan Star), 5 scheduled voyages, and 5 matched cargo shipments.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResetDemo()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0369A1] hover:bg-[#0B1F3A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>{busy ? 'Resetting...' : 'Reset Demo Dataset'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
