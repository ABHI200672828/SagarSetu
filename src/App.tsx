import React, { useEffect, useState } from 'react';
import {
  Activity,
  Anchor,
  CalendarRange,
  ClipboardList,
  Compass,
  Files,
  LayoutDashboard,
  Package,
  PackagePlus,
  QrCode,
  Ship,
  Users,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NetworkDataProvider } from './context/NetworkDataContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { AuthPage } from './components/AuthPage';
import { DashboardLayout, type NavItem } from './components/DashboardLayout';
import { CargoOwnerView } from './components/CargoOwnerView';
import { VesselOperatorView } from './components/VesselOperatorView';
import { PortOperatorView } from './components/PortOperatorView';
import { AdminView } from './components/AdminView';
import { CoastalView } from './components/CoastalView';
import { CoastalPortStaff } from './components/CoastalPortStaff';
import { WorkspaceHome } from './components/WorkspaceHome';
import type { UserRole } from './shared/types';

const homeItem: NavItem = { id: 'home', label: 'Overview', icon: LayoutDashboard };

function getNavForRole(role: UserRole): NavItem[] {
  switch (role) {
    case 'cargo_owner':
      return [
        homeItem,
        { id: 'overview', label: 'Bookings & payments', icon: ClipboardList },
        { id: 'cargo', label: 'My cargo', icon: Package },
        { id: 'register', label: 'Register cargo', icon: PackagePlus },
        { id: 'voyages', label: 'Available voyages', icon: Ship },
        { id: 'coastal', label: 'Coastal consignments', icon: Files },
      ];
    case 'vessel_operator':
      return [
        homeItem,
        { id: 'planner', label: 'Voyage planner', icon: Compass },
        { id: 'vessels', label: 'Fleet vessels', icon: Ship },
        { id: 'voyages', label: 'Voyages', icon: CalendarRange },
        { id: 'bookings', label: 'Bookings', icon: ClipboardList },
        { id: 'coastal', label: 'Coastal consignments', icon: Files },
        { id: 'payments', label: 'Payments & QR', icon: QrCode },
      ];
    case 'port_operator':
      return [
        homeItem,
        { id: 'ports', label: 'Port availability', icon: Anchor },
        { id: 'vessels', label: 'Vessel schedule', icon: Ship },
        { id: 'manifests', label: 'Cargo manifests', icon: ClipboardList },
        { id: 'coastal', label: 'Coastal consignments', icon: Files },
      ];
    case 'admin':
      return [
        homeItem,
        { id: 'coastal', label: 'Coastal consignments', icon: Files },
        { id: 'activity', label: 'Platform activity', icon: Activity, group: 'Administration' },
        { id: 'users', label: 'Manage users', icon: Users, group: 'Administration' },
        { id: 'port-staff', label: 'Port staff access', icon: Anchor, group: 'Administration' },
      ];
  }
}

function AppShell() {
  const { user, loading } = useAuth();
  const [hash, setHash] = useState(() => window.location.hash);
  const authMode = hash === '#login' ? 'login' : hash === '#create-account' ? 'register' : null;
  const [activeTab, setActiveTab] = useState('home');

  useEffect(() => {
    if (user) {
      setActiveTab('home');
      window.scrollTo(0, 0);
    }
  }, [user?.id, user?.role]);

  function selectTab(tab: string) {
    setActiveTab(tab);
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    function syncHash() {
      const next = window.location.hash;
      setHash(next);
      if (next === '#login' || next === '#create-account' || next === '#top' || !next) {
        window.scrollTo(0, 0);
      }
    }
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm font-medium text-slate-600">Loading SAGAR SETU...</div>
      </div>
    );
  }

  if (!user) {
    return authMode ? <AuthPage key={authMode} mode={authMode} /> : <LandingPage />;
  }

  const navItems = getNavForRole(user.role);
  const current = navItems.find((item) => item.id === activeTab) ?? homeItem;
  const currentTab = current.id;
  const showRoleView = !['home', 'coastal', 'port-staff'].includes(currentTab);

  return (
    <DashboardLayout
      key={user.id}
      navItems={navItems}
      activeTab={currentTab}
      onSelectTab={selectTab}
      pageTitle={current.label}
    >
      {currentTab === 'home' && <WorkspaceHome onSelectTab={selectTab} />}
      {currentTab === 'coastal' && <CoastalView key={user.id} />}
      {currentTab === 'port-staff' && user.role === 'admin' && <CoastalPortStaff />}
      {showRoleView && user.role === 'cargo_owner' && (
        <CargoOwnerView activeTab={currentTab} onChangeTab={selectTab} />
      )}
      {showRoleView && user.role === 'vessel_operator' && (
        <VesselOperatorView activeTab={currentTab} onChangeTab={selectTab} />
      )}
      {showRoleView && user.role === 'port_operator' && <PortOperatorView activeTab={currentTab} />}
      {showRoleView && user.role === 'admin' && <AdminView activeTab={currentTab} />}
    </DashboardLayout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <SessionWorkspace />
      </AuthProvider>
    </ErrorBoundary>
  );
}

function SessionWorkspace() {
  const { user } = useAuth();
  return (
    <NetworkDataProvider key={user?.id ?? 'signed-out'}>
      <AppShell />
    </NetworkDataProvider>
  );
}
