'use client';

import { useQuery } from '@tanstack/react-query';
import { Bookmark, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Dialog, Menu } from '@/components/ui/overlays';
import { Button, Field, Input } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';

/** Save the current URL filter state as a named view (personal or shared). */
export function SavedViews({ entityType, current, onApply }: { entityType: string; current: Record<string, string>; onApply: (filters: Record<string, string>) => void }) {
  const { data, refetch } = useQuery({ queryKey: ['saved-views', entityType], queryFn: () => api<any[]>('/saved-views', { query: { entityType } }) });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const filters = Object.fromEntries(Object.entries(current).filter(([k, v]) => v && k !== 'page'));
  const save = useAction(() => api('/saved-views', { body: { entityType, name, filters, isShared: shared } }), { success: 'View saved', onSuccess: () => { setOpen(false); setName(''); void refetch(); } });
  const remove = useAction((id: string) => api(`/saved-views/${id}`, { method: 'DELETE' }), { success: 'View deleted', onSuccess: () => void refetch() });
  return (
    <>
      <Menu
        trigger={<Button size="sm" variant="ghost" icon={<Bookmark className="size-3.5" />}>Views</Button>}
        items={[
          ...(data ?? []).map((v) => ({ label: <span className="flex w-full items-center justify-between gap-3">{v.name}{v.isShared && <span className="text-2xs text-ink-4">shared</span>}</span>, onSelect: () => onApply(Object.fromEntries(Object.keys(current).map((k) => [k, (v.filters as any)[k] ?? '']))) })),
          ...(data?.length ? (['separator'] as const) : []),
          { label: 'Save current view…', onSelect: () => setOpen(true), disabled: !Object.keys(filters).length },
          ...(data ?? []).map((v) => ({ label: `Delete “${v.name}”`, icon: <Trash2 />, danger: true, onSelect: () => remove.mutate(v.id) })),
        ]}
      />
      <Dialog open={open} onOpenChange={setOpen} title="Save view" footer={<Button variant="primary" disabled={!name} loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
        <div className="flex flex-col gap-3">
          <Field label="Name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="My unassigned Solcertain leads" /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ink" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Share with my organization</label>
          <div className="text-xs text-ink-3">Filters: {Object.entries(filters).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}</div>
        </div>
      </Dialog>
    </>
  );
}
