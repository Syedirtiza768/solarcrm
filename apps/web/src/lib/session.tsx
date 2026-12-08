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
  const { data, error, refetch, isFetching } = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me'), staleTime: 60_000 });
  useEffect(() => {
    if (data) setDisplayTimezone(data.timezone || data.organization.timezone);
  }, [data]);
  if (!data && error && !isFetching)
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="text-base font-semibold">SolarOS couldn’t load your account</div>
        <div className="max-w-sm text-sm text-ink-3">{(error as Error).message || 'The server did not respond.'} Check your connection and try again.</div>
        <div className="flex gap-2">
          <button onClick={() => void refetch()} className="h-8 rounded-md bg-ink px-3 text-sm font-medium text-white">Retry</button>
          <a href="/login" className="flex h-8 items-center rounded-md border border-line px-3 text-sm">Sign in again</a>
        </div>
      </div>
    );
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
