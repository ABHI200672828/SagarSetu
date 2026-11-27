import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Anchor, Bell, ChevronRight, LogOut, Menu, RefreshCw, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useNetworkData } from '../context/NetworkDataContext';
import type { UserRole } from '../shared/types';

export interface NavItem {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  group?: 'Workspace' | 'Administration';
}

interface DashboardLayoutProps {
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  pageTitle: string;
  children: ReactNode;
}

const roleLabels: Record<UserRole, string> = {
  cargo_owner: 'Cargo owner',
  vessel_operator: 'Vessel operator',
  port_operator: 'Port operator',
  admin: 'Administrator',
};
const iconButton = 'relative grid size-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:border-tide/30 hover:text-tide disabled:opacity-50';

export function DashboardLayout({ navItems, activeTab, onSelectTab, pageTitle, children }: DashboardLayoutProps) {
  const { user, logout } = useAuth();
  const { notifications, markAllNotificationsRead, refresh, error: syncError } = useNetworkData();
  const [notifOpen, setNotifOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const mobileNav = useRef<HTMLDialogElement>(null);
  const notificationArea = useRef<HTMLDivElement>(null);
  const notificationButton = useRef<HTMLButtonElement>(null);

  const unreadCount = notifications.filter((notification) => !notification.read).length;
  const initials = user?.name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) mobileNav.current?.close();
    }
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  useEffect(() => {
    if (!notifOpen) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !notificationArea.current?.contains(event.target)) setNotifOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setNotifOpen(false);
        notificationButton.current?.focus();
      }
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [notifOpen]);

  async function refreshWorkspace() {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }

  async function markRead() {
    setMarkingRead(true);
    setNotificationError('');
    try {
      await markAllNotificationsRead();
    } catch {
      setNotificationError('Could not mark notifications as read. Try again.');
    } finally {
      setMarkingRead(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  }

  function selectTab(id: string) {
    mobileNav.current?.close();
    setNotifOpen(false);
    onSelectTab(id);
  }

  function sidebar(closeButton = false) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center gap-3 px-5 pb-6 pt-6">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-buoy text-harbor">
            <Anchor className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm font-extrabold tracking-[0.13em] text-white">SAGAR SETU</p>
            <p className="mt-1 truncate text-xs text-white/65">{user ? roleLabels[user.role] : 'Workspace'}</p>
          </div>
          {closeButton && (
            <button type="button" onClick={() => mobileNav.current?.close()} aria-label="Dismiss workspace menu" autoFocus className="grid size-9 place-items-center rounded-lg text-white/75 hover:bg-white/10">
              <X className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>
        <nav aria-label="Workspace navigation" className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3 pb-5">
          {(['Workspace', 'Administration'] as const).map((group) => {
            const entries = navItems.filter((item) => (item.group ?? 'Workspace') === group);
            if (!entries.length) return null;
            return (
              <div key={group}>
                <p className="mb-2 px-3 text-[11px] font-semibold tracking-[0.13em] text-white/55 uppercase">{group}</p>
                <ul className="space-y-1">
                  {entries.map(({ id, label, icon: Icon }) => (
                    <li key={id}>
                      <button
                        type="button" onClick={() => selectTab(id)}
                        aria-current={id === activeTab ? 'page' : undefined}
                        className="workspace-nav-item flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold"
                      >
                        <Icon className="size-[17px] shrink-0" aria-hidden="true" />
                        <span className="flex-1">{label}</span>
                        {id === activeTab && <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </nav>
        <div className="flex items-center gap-2.5 border-t border-white/12 px-4 py-4">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-white/12 text-xs font-bold text-buoy">{initials || 'SS'}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-bold text-white">{user?.name}</p>
            <p className="mt-0.5 truncate text-[11px] text-white/65" title={user?.organization}>{user?.organization}</p>
          </div>
          <button
            type="button" onClick={() => void signOut()} aria-label="Sign out" title="Sign out" disabled={signingOut}
            className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-white/75 hover:bg-white/12 hover:text-white disabled:opacity-50"
          >
            <LogOut className="size-[17px]" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="workspace-shell min-h-dvh text-harbor lg:grid lg:grid-cols-[230px_minmax(0,1fr)] xl:grid-cols-[246px_minmax(0,1fr)]">
      <a href="#workspace-content" onClick={(event) => {
        event.preventDefault();
        document.getElementById('workspace-content')?.focus();
      }} className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:m-3 focus:rounded-lg focus:bg-white focus:p-3">Skip to workspace content</a>
      <aside className="workspace-rail sticky top-0 hidden h-dvh min-h-0 self-start lg:flex">{sidebar()}</aside>
      <dialog
        ref={mobileNav} aria-label="Workspace menu"
        className="workspace-rail fixed inset-y-0 left-0 m-0 hidden h-dvh max-h-none w-72 max-w-[88vw] overflow-hidden border-0 p-0 open:flex backdrop:bg-slate-900/55 lg:open:hidden"
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
      >
        {sidebar(true)}
      </dialog>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 border-b border-harbor/10 bg-white">
          <div className="mx-auto flex min-h-16 max-w-[1500px] items-center justify-between gap-3 px-4 sm:px-6 xl:px-9">
            <div className="flex min-w-0 items-center gap-2.5">
              <button type="button" onClick={() => mobileNav.current?.showModal()} aria-label="Open workspace navigation" className={iconButton + ' lg:hidden'}>
                <Menu className="size-5" aria-hidden="true" />
              </button>
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <button type="button" onClick={() => selectTab('home')} className="hidden shrink-0 cursor-pointer rounded text-slate-600 hover:text-tide sm:block">Workspace</button>
                <ChevronRight aria-hidden="true" className="hidden size-3.5 shrink-0 text-slate-400 sm:block" />
                <span className="truncate font-bold text-harbor">{pageTitle}</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" disabled={refreshing} onClick={() => void refreshWorkspace()} aria-label="Refresh workspace data" title="Refresh workspace data" className={iconButton}>
                <RefreshCw className={`size-4 ${refreshing ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
              </button>
              <div ref={notificationArea} className="relative">
                <button
                  ref={notificationButton} type="button" aria-expanded={notifOpen} aria-controls="workspace-notifications"
                  aria-label={`Notifications (${unreadCount} unread)`}
                  onClick={() => { setNotifOpen((open) => !open); setNotificationError(''); }} className={iconButton}
                >
                  <Bell className="size-[18px]" aria-hidden="true" />
                  {unreadCount > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-tide px-1 text-center text-[10px] leading-4 font-bold text-white">{unreadCount > 9 ? '9+' : unreadCount}</span>}
                </button>
                {notifOpen && (
                  <section id="workspace-notifications" aria-label="Notifications" className="absolute right-0 top-12 w-[min(360px,calc(100vw-32px))] rounded-2xl border border-harbor/10 bg-white p-4 shadow-xl">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <h2 className="text-sm font-extrabold">Notifications</h2>
                      {unreadCount > 0 && (
                        <button type="button" disabled={markingRead} onClick={() => void markRead()} className="cursor-pointer text-xs font-bold text-tide hover:underline disabled:opacity-50">Mark all as read</button>
                      )}
                    </div>
                    {notificationError && <p role="alert" className="py-2 text-xs text-red-800">{notificationError}</p>}
                    {notifications.length ? (
                      <ul className="max-h-[50vh] divide-y divide-slate-100 overflow-auto">
                        {notifications.map((notification) => (
                          <li key={notification.id} className="flex items-start gap-2.5 py-3">
                            <span className={`mt-1.5 size-2 shrink-0 rounded-full ${notification.read ? 'bg-slate-200' : 'bg-tide'}`} aria-hidden="true" />
                            <div className="min-w-0">
                              <p className="text-sm font-bold">{notification.title}{!notification.read && <span className="sr-only"> (unread)</span>}</p>
                              <p className="mt-1 text-xs leading-relaxed wrap-anywhere text-slate-600">{notification.message}</p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : <p className="py-4 text-sm text-slate-600">No notifications yet.</p>}
                  </section>
                )}
              </div>
            </div>
          </div>
        </header>

        <main id="workspace-content" tabIndex={-1} className="workspace-content mx-auto w-full max-w-[1500px] px-4 pb-10 pt-6 outline-none sm:px-6 xl:px-9">
          {syncError && <p role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Could not refresh workspace data. {syncError}</p>}
          {activeTab !== 'home' && <h1 className="mb-5 text-2xl font-extrabold tracking-[-0.04em] sm:text-3xl">{pageTitle}</h1>}
          {children}
        </main>
      </div>
    </div>
  );
}
