import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, setAuthToken } from '../lib/api';
import { signInWithGooglePopup, signOutFirebase } from '../lib/firebase';
import type { UserProfile, UserRole } from '../shared/types';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  demoAccountsEnabled: boolean;
  login: (email: string, password: string) => Promise<UserProfile>;
  register: (input: {
    name: string;
    email: string;
    password: string;
    organization: string;
    role: 'cargo_owner' | 'vessel_operator' | 'port_operator';
  }) => Promise<UserProfile>;
  demoLogin: (role: UserRole) => Promise<UserProfile>;
  googleLogin: (preferredRole?: 'cargo_owner' | 'vessel_operator' | 'port_operator') => Promise<UserProfile>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [demoAccountsEnabled, setDemoAccountsEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{ user: UserProfile | null; token: string | null; demoAccountsEnabled: boolean }>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        setAuthToken(res.token);
        setUser(res.user);
        setDemoAccountsEnabled(res.demoAccountsEnabled === true);
      })
      .catch(() => {
        if (!active) return;
        setAuthToken(null);
        setUser(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(
    async (input: {
      name: string;
      email: string;
      password: string;
      organization: string;
      role: 'cargo_owner' | 'vessel_operator' | 'port_operator';
    }) => {
      const res = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      setAuthToken(res.token);
      setUser(res.user);
      return res.user;
    },
    []
  );

  const demoLogin = useCallback(async (role: UserRole) => {
    const res = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const googleLogin = useCallback(
    async (preferredRole: 'cargo_owner' | 'vessel_operator' | 'port_operator' = 'cargo_owner') => {
      const idToken = await signInWithGooglePopup();
      const res = await apiRequest<{ user: UserProfile; token: string }>('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({ idToken, role: preferredRole }),
      });
      setAuthToken(res.token);
      setUser(res.user);
      return res.user;
    },
    []
  );

  const logout = useCallback(async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    await signOutFirebase();
    setAuthToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, demoAccountsEnabled, login, register, demoLogin, googleLogin, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
