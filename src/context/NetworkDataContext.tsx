import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, getAuthToken } from '../lib/api';
import { useAuth } from './AuthContext';
import type {
  Booking,
  Cargo,
  NotificationItem,
  OperatorPaymentProfile,
  Port,
  Vessel,
  Voyage,
} from '../shared/types';

interface NetworkState {
  ports: Port[];
  cargo: Cargo[];
  vessels: Vessel[];
  voyages: Voyage[];
  bookings: Booking[];
  paymentProfiles: OperatorPaymentProfile[];
  notifications: NotificationItem[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
}

const NetworkDataContext = createContext<NetworkState | null>(null);

export function NetworkDataProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [ports, setPorts] = useState<Port[]>([]);
  const [cargo, setCargo] = useState<Cargo[]>([]);
  const [vessels, setVessels] = useState<Vessel[]>([]);
  const [voyages, setVoyages] = useState<Voyage[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [paymentProfiles, setPaymentProfiles] = useState<OperatorPaymentProfile[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const data = await apiRequest<{
        ports: Port[];
        cargo: Cargo[];
        vessels: Vessel[];
        voyages: Voyage[];
        bookings: Booking[];
        paymentProfiles?: OperatorPaymentProfile[];
        notifications: NotificationItem[];
      }>('/api/network-state');
      setPorts(data.ports);
      setCargo(data.cargo);
      setVessels(data.vessels);
      setVoyages(data.voyages);
      setBookings(data.bookings);
      setPaymentProfiles(data.paymentProfiles ?? []);
      setNotifications(data.notifications);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load network state.');
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setPorts([]);
      setCargo([]);
      setVessels([]);
      setVoyages([]);
      setBookings([]);
      setPaymentProfiles([]);
      setNotifications([]);
      return;
    }

    setLoading(true);
    refresh().finally(() => setLoading(false));

    // Real-time coordination via Server-Sent Events (pass tab token so multi-tab / iframe works cleanly)
    const token = getAuthToken();
    const eventsUrl = token
      ? `/api/events?token=${encodeURIComponent(token)}`
      : '/api/events';
    const es = new EventSource(eventsUrl, { withCredentials: true });
    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as { type?: string };
        if (parsed.type === 'sync') {
          void refresh();
        }
      } catch {
        // Ignore keepalive messages
      }
    };

    const handleFocus = () => {
      void refresh();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    const pollInterval = window.setInterval(() => {
      void refresh();
    }, 5000);

    return () => {
      es.close();
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(pollInterval);
    };
  }, [user, refresh]);

  const markAllNotificationsRead = useCallback(async () => {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  return (
    <NetworkDataContext.Provider
      value={{
        ports,
        cargo,
        vessels,
        voyages,
        bookings,
        paymentProfiles,
        notifications,
        loading,
        error,
        refresh,
        markAllNotificationsRead,
      }}
    >
      {children}
    </NetworkDataContext.Provider>
  );
}

export function useNetworkData(): NetworkState {
  const ctx = useContext(NetworkDataContext);
  if (!ctx) throw new Error('useNetworkData must be used within NetworkDataProvider');
  return ctx;
}
