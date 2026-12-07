'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { create } from 'zustand';
import { api } from './api';
import { setDisplayTimezone } from './format';

export interface Me {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  timezone: string;
  mfaEnabled: boolean;
  team: { id: string; name: string } | null;
  roles: Array<{ key: string; name: string }>;
  permissions: string[];
  dataScope: 'own' | 'team' | 'organization';
  organization: { id: string; name: string; slug: string; timezone: string };
}

const SessionContext = createContext<{ me: Me; can: (p: string) => boolean } | null>(null);

export function useSession() {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}

export function useCan() {
  return useSession().can;
}

export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const { data } = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me'), staleTime: 60_000 });
  useEffect(() => {
    if (data) setDisplayTimezone(data.timezone || data.organization.timezone);
  }, [data]);
  if (!data) return <>{fallback}</>;
  const perms = new Set(data.permissions);
  return <SessionContext.Provider value={{ me: data, can: (p) => perms.has(p) }}>{children}</SessionContext.Provider>;
}

export function useLogout() {
  const qc = useQueryClient();
  return async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    qc.clear();
    location.href = '/login';
  };
}

interface UiState {
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean) => void;
}
export const useUi = create<UiState>((set) => ({ paletteOpen: false, setPaletteOpen: (v) => set({ paletteOpen: v }) }));
