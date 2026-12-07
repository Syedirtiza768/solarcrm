'use client';

import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useMemo, useState } from 'react';
import { FilterSelect, PageHeader, Toolbar } from '@/components/ui/layout';
import { Menu } from '@/components/ui/overlays';
import { Badge, Button, EmptyState, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { time, titleCase } from '@/lib/format';
import { useAction, useDirectory } from '@/lib/hooks';
import { useCan } from '@/lib/session';

const STATUS_TONE: Record<string, any> = { scheduled: 'info', confirmed: 'accent', completed: 'ok', no_show: 'bad', cancelled: 'outline' };

/** Agenda view of appointments (week at a time). Full calendar sync is a Phase 2 item. */
function CalendarPage() {
  const can = useCan();
  const [offset, setOffset] = useState(0);
  const [assignedToId, setAssigned] = useState('');
  const { data: users } = useDirectory();
  const { from, to, days } = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - start.getDay() + offset * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 7);
    return { from: start.toISOString(), to: end.toISOString(), days: Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * 86400_000)) };
  }, [offset]);
  const { data, isLoading, refetch } = useQuery({ queryKey: ['appointments', from, assignedToId], queryFn: () => api<any[]>('/appointments', { query: { from, to, assignedToId: assignedToId || undefined } }) });
  const update = useAction(({ id, status }: { id: string; status: string }) => api(`/appointments/${id}`, { method: 'PATCH', body: { status } }), { success: 'Appointment updated', onSuccess: () => void refetch() });
  const fmt = (d: Date) => d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <>
      <PageHeader title="Calendar" subtitle={`${fmt(days[0])} – ${fmt(days[6])}`} actions={<><Button icon={<ChevronLeft className="size-4" />} aria-label="Previous week" onClick={() => setOffset((o) => o - 1)} /><Button onClick={() => setOffset(0)}>This week</Button><Button icon={<ChevronRight className="size-4" />} aria-label="Next week" onClick={() => setOffset((o) => o + 1)} /></>} />
      <Toolbar>
        <FilterSelect label="Representative" value={assignedToId} onChange={setAssigned}>
          <option value="">All representatives</option>
          {users?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
        </FilterSelect>
      </Toolbar>
      <div className="flex-1 overflow-y-auto">
        {isLoading && <div className="space-y-2 p-5">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}</div>}
        {data && data.length === 0 && <EmptyState icon={<CalendarDays className="size-5" />} title="No appointments this week" description="Schedule consultations and site surveys from a lead, contact or opportunity." />}
        {data && data.length > 0 && (
          <div className="divide-y divide-line">
            {days.map((day) => {
              const items = data.filter((a) => new Date(a.startsAt).toDateString() === day.toDateString());
              if (!items.length) return null;
              return (
                <section key={day.toISOString()} className="grid grid-cols-[140px_1fr] gap-4 px-5 py-3">
                  <div className="pt-1 text-sm font-medium">{fmt(day)}</div>
                  <div className="flex flex-col gap-1.5">
                    {items.map((a) => (
                      <div key={a.id} className="flex items-center gap-3 rounded-md border border-line bg-surface px-3 py-2 shadow-card">
                        <span className="w-20 shrink-0 text-sm tabular text-ink-2">{time(a.startsAt)}</span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{titleCase(a.type)} · {a.dealId ? <Link className="hover:underline" href={`/opportunities/${a.dealId}`}>{a.contactName}</Link> : <Link className="hover:underline" href={`/contacts/${a.contactId}`}>{a.contactName}</Link>}</div>
                          <div className="truncate text-xs text-ink-3">{a.assignedTo?.fullName ?? 'Unassigned'}{a.location && ` · ${a.location}`}</div>
                        </div>
                        <Badge tone={STATUS_TONE[a.status]}>{titleCase(a.status)}</Badge>
                        {can('appointments.write') && !['completed', 'cancelled', 'no_show'].includes(a.status) && (
                          <Menu
                            trigger={<Button size="xs">Update</Button>}
                            items={[
                              { label: 'Confirmed', onSelect: () => update.mutate({ id: a.id, status: 'confirmed' }) },
                              { label: 'Completed', onSelect: () => update.mutate({ id: a.id, status: 'completed' }) },
                              { label: 'No-show', onSelect: () => update.mutate({ id: a.id, status: 'no_show' }) },
                              'separator',
                              { label: 'Cancel appointment', danger: true, onSelect: () => update.mutate({ id: a.id, status: 'cancelled' }) },
                            ]}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

export default function Page() {
  return <Suspense><CalendarPage /></Suspense>;
}
