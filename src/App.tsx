import React, { useEffect, useState } from 'react';
import {
  Activity,
  Anchor,
  CalendarRange,
  ClipboardList,
  Compass,
  Database,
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
import type { UserRole } from './shared/types';

function getNavForRole(role: UserRole): { items: NavItem[]; defaultTab: string } {
  switch (role) {
    case 'cargo_owner':
      return {
        defaultTab: 'overview',
        items: [
          { id: 'overview', label: 'Overview & Bookings', icon: LayoutDashboard },
          { id: 'register', label: 'Register Cargo', icon: PackagePlus },
          { id: 'cargo', label: 'My Cargo', icon: Package },
          { id: 'voyages', label: 'Available Voyages', icon: Ship },
          { id: 'coastal', label: 'Coastal Consignments', icon: Files },
        ],
      };
    case 'vessel_operator':
      return {
        defaultTab: 'planner',
        items: [
          { id: 'planner', label: 'Voyage Planner', icon: Compass },
          { id: 'vessels', label: 'Fleet Vessels', icon: Ship },
          { id: 'voyages', label: 'Create Voyage', icon: CalendarRange },
          { id: 'bookings', label: 'Bookings', icon: ClipboardList },
          { id: 'payments', label: 'Payments & QR', icon: QrCode },
          { id: 'coastal', label: 'Coastal Consignments', icon: Files },
        ],
      };
    case 'port_operator':
      return {
        defaultTab: 'ports',
        items: [
          { id: 'ports', label: 'Port Availability', icon: Anchor },
          { id: 'vessels', label: 'Vessel Schedule', icon: Ship },
          { id: 'manifests', label: 'Cargo Manifests', icon: ClipboardList },
          { id: 'coastal', label: 'Coastal Consignments', icon: Files },
        ],
      };
    case 'admin':
      return {
        defaultTab: 'activity',
        items: [
          { id: 'activity', label: 'Platform Activity', icon: Activity },
          { id: 'users', label: 'Manage Users', icon: Users },
          { id: 'port-staff', label: 'Port Staff Access', icon: Anchor },
          { id: 'coastal', label: 'Coastal Consignments', icon: Files },
          { id: 'demo', label: 'Demo Data', icon: Database },
        ],
      };
  }
}

function AppShell() {
  const { user, loading } = useAuth();
  const [hash, setHash] = useState(() => window.location.hash);
  const authMode = hash === '#login' ? 'login' : hash === '#create-account' ? 'register' : null;
  const [activeTab, setActiveTab] = useState<string>('planner');

  useEffect(() => {
    if (user) {
      setActiveTab(getNavForRole(user.role).defaultTab);
      window.scrollTo(0, 0);
    }
  }, [user?.id, user?.role]);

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

  const navConfig = getNavForRole(user.role);
  const currentTab = navConfig.items.some((i) => i.id === activeTab)
    ? activeTab
    : navConfig.defaultTab;
  const pageTitle = navConfig.items.find((i) => i.id === currentTab)?.label || 'Dashboard';

  return (
    <DashboardLayout
      navItems={navConfig.items}
      activeTab={currentTab}
      onSelectTab={setActiveTab}
      pageTitle={pageTitle}
    >
      {currentTab === 'coastal' && <CoastalView key={user.id} />}
      {currentTab === 'port-staff' && user.role === 'admin' && <CoastalPortStaff />}
      {currentTab !== 'coastal' && user.role === 'cargo_owner' && (
        <CargoOwnerView activeTab={currentTab} onChangeTab={setActiveTab} />
      )}
      {currentTab !== 'coastal' && user.role === 'vessel_operator' && (
        <VesselOperatorView activeTab={currentTab} onChangeTab={setActiveTab} />
      )}
      {currentTab !== 'coastal' && user.role === 'port_operator' && <PortOperatorView activeTab={currentTab} />}
      {currentTab !== 'coastal' && currentTab !== 'port-staff' && user.role === 'admin' && <AdminView activeTab={currentTab} />}
    </DashboardLayout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <NetworkDataProvider>
          <AppShell />
        </NetworkDataProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
