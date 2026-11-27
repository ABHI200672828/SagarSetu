import React, { useState } from 'react';
import { Bell, LogOut, Menu, RefreshCw, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useNetworkData } from '../context/NetworkDataContext';
import type { UserRole } from '../shared/types';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface DashboardLayoutProps {
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  pageTitle: string;
  children: React.ReactNode;
}

const ROLE_LABELS: Record<UserRole, string> = {
  cargo_owner: 'Cargo Owner',
  vessel_operator: 'Vessel Operator',
  port_operator: 'Port Operator',
  admin: 'Administrator',
};

export function DashboardLayout({
  navItems,
  activeTab,
  onSelectTab,
  pageTitle,
  children,
}: DashboardLayoutProps) {
  const { user, demoLogin, logout } = useAuth();
  const { notifications, markAllNotificationsRead, refresh } = useNetworkData();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [switching, setSwitching] = useState(false);

  const unreadCount = notifications.filter((n) => !n.read).length;

  async function handleRoleSwitch(nextRole: UserRole) {
    setSwitching(true);
    try {
      await demoLogin(nextRole);
    } finally {
      setSwitching(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar (260px) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-[#0B1F3A] text-white shrink-0">
        <div className="h-16 px-6 flex items-center border-b border-white/10">
          <span className="font-display text-lg font-bold tracking-tight text-white">
            SAGAR SETU
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-1" aria-label="Dashboard Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#0369A1] text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="space-y-1">
            <label htmlFor="quick-role-switch" className="block text-xs text-slate-400">
              Switch Demo Perspective
            </label>
            <select
              id="quick-role-switch"
              disabled={switching}
              value={user?.role ?? 'cargo_owner'}
              onChange={(e) => void handleRoleSwitch(e.target.value as UserRole)}
              className="w-full px-2.5 py-2 text-xs bg-[#08172C] text-slate-100 border border-white/15 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <option value="cargo_owner">Cargo Owner</option>
              <option value="vessel_operator">Vessel Operator</option>
              <option value="port_operator">Port Operator</option>
              <option value="admin">Administrator</option>
            </select>
          </div>

          <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">{user?.name}</p>
              <p className="text-xs text-slate-400 truncate">{user?.organization}</p>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              aria-label="Sign out"
              title="Sign out"
              className="p-2 text-slate-300 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0B1F3A] text-white flex flex-col h-full z-10">
            <div className="h-14 px-5 flex items-center justify-between border-b border-white/10">
              <span className="font-display text-base font-bold">SAGAR SETU</span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-slate-300 hover:text-white"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg ${
                      active ? 'bg-[#0369A1] text-white' : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/10 space-y-3">
              <label htmlFor="mobile-role-switch" className="block text-xs text-slate-400">
                Switch Demo Perspective
              </label>
              <select
                id="mobile-role-switch"
                value={user?.role ?? 'cargo_owner'}
                onChange={(e) => {
                  void handleRoleSwitch(e.target.value as UserRole);
                  setMobileMenuOpen(false);
                }}
                className="w-full px-2.5 py-2 text-xs bg-[#08172C] text-slate-100 border border-white/15 rounded-lg"
              >
                <option value="cargo_owner">Cargo Owner</option>
                <option value="vessel_operator">Vessel Operator</option>
                <option value="port_operator">Port Operator</option>
                <option value="admin">Administrator</option>
              </select>
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full py-2 px-3 text-xs font-semibold text-white bg-white/10 hover:bg-white/20 rounded-lg"
              >
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 lg:h-16 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base lg:text-lg font-bold text-slate-900 truncate">
                {pageTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 relative">
            <span className="hidden sm:inline text-xs font-medium text-slate-500">
              {user ? `${ROLE_LABELS[user.role]} · ${user.organization}` : ''}
            </span>

            <button
              type="button"
              onClick={() => void refresh()}
              aria-label="Refresh shared data"
              title="Refresh data"
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label={`Notifications (${unreadCount} unread)`}
              onClick={() => setNotifOpen((o) => !o)}
              className="relative p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 text-[11px] font-mono font-semibold bg-[#0369A1] text-white rounded-full flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 w-80 max-w-[90vw] bg-white border border-slate-200 rounded-xl shadow-lg p-4 z-40 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-bold text-slate-900">
                    Notifications
                  </span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void markAllNotificationsRead()}
                      className="text-xs font-medium text-[#0369A1] hover:underline cursor-pointer"
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">No notifications yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {notifications.slice(0, 8).map((n) => (
                      <li key={n.id} className="py-2.5 space-y-0.5">
                        <p className="text-xs font-semibold text-slate-900">
                          {n.title} {!n.read && <span className="text-[#0369A1]">· New</span>}
                        </p>
                        <p className="text-xs text-slate-600">{n.message}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
