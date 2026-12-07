'use client';

import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { api, errorMessage } from './api';

export interface Paged<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

export const useDirectory = () =>
  useQuery({ queryKey: ['directory'], queryFn: () => api<Array<{ id: string; fullName: string; email: string; teamId: string | null }>>('/users/directory'), staleTime: 300_000 });
export const usePipelines = () => useQuery({ queryKey: ['pipelines'], queryFn: () => api<any[]>('/pipelines'), staleTime: 300_000 });
export const useProjectStages = () => useQuery({ queryKey: ['project-stages'], queryFn: () => api<any[]>('/project-stages'), staleTime: 300_000 });
export const useProviders = () => useQuery({ queryKey: ['lead-providers'], queryFn: () => api<any[]>('/lead-providers'), staleTime: 300_000 });
export const useSources = () => useQuery({ queryKey: ['lead-sources'], queryFn: () => api<any[]>('/lead-sources'), staleTime: 300_000 });
export const useTeams = () => useQuery({ queryKey: ['teams'], queryFn: () => api<any[]>('/teams'), staleTime: 300_000 });
export const useTerritories = () => useQuery({ queryKey: ['territories'], queryFn: () => api<any[]>('/territories'), staleTime: 300_000 });

/** Mutation with toast + invalidation. */
export function useAction<TVars = void, TRes = any>(
  fn: (v: TVars) => Promise<TRes>,
  opts: { success?: string | ((r: TRes) => string); invalidate?: QueryKey[]; onSuccess?: (r: TRes) => void } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      if (opts.success) toast.success(typeof opts.success === 'function' ? opts.success(r) : opts.success);
      for (const k of opts.invalidate ?? []) void qc.invalidateQueries({ queryKey: k });
      opts.onSuccess?.(r);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** URL-synced list state (filters survive refresh and are shareable). */
export function useUrlState<T extends Record<string, string>>(defaults: T) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const state = useMemo(() => {
    const s: Record<string, string> = { ...defaults };
    for (const k of Object.keys(defaults)) {
      const v = params.get(k);
      if (v !== null) s[k] = v;
    }
    return s as T;
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = useCallback(
    (patch: Partial<T>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === '' || v === (defaults as any)[k]) next.delete(k);
        else next.set(k, String(v));
      }
      if (!('page' in patch)) next.delete('page');
      router.replace(`${pathname}${next.toString() ? `?${next}` : ''}`, { scroll: false });
    },
    [params, pathname, router], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return [state, set] as const;
}
