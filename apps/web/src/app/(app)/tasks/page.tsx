'use client';

import { useQuery } from '@tanstack/react-query';
import { CheckSquare, Plus } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { TaskDialog } from '@/components/crm/dialogs';
import { DataTable, type Column } from '@/components/ui/data-table';
import { FilterSelect, PageHeader, SearchInput, Segmented, Toolbar } from '@/components/ui/layout';
import { Badge, Button, EmptyState } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { dateTime, relative, titleCase } from '@/lib/format';
import { useAction, useDirectory, useUrlState, type Paged } from '@/lib/hooks';
import { useCan } from '@/lib/session';

const PRIORITY_TONE = { urgent: 'bad', high: 'warn', normal: 'neutral', low: 'outline' } as const;

function TasksPage() {
  const can = useCan();
  const [f, set] = useUrlState({ scope: 'mine', status: 'open,in_progress', type: '', due: '', assigneeId: '', q: '', page: '1' });
  const { data: users } = useDirectory();
  const [creating, setCreating] = useState(false);
  const { scope, ...filters } = f;
  const query = { ...filters, mine: scope === 'mine' ? 'true' : undefined, pageSize: 50 };
  const { data, isLoading, refetch } = useQuery({ queryKey: ['tasks', query], queryFn: () => api<Paged<any>>('/tasks', { query }) });
  const update = useAction(({ id, status }: { id: string; status: string }) => api(`/tasks/${id}`, { method: 'PATCH', body: { status } }), { onSuccess: () => void refetch() });
  const columns: Column<any>[] = [
    {
      key: 'done', header: '', width: '36px', cell: (t) => (
        <input
          type="checkbox"
          aria-label="Complete task"
          className="size-3.5 accent-ink"
          checked={t.status === 'done'}
          disabled={!can('tasks.write')}
          onChange={(e) => update.mutate({ id: t.id, status: e.target.checked ? 'done' : 'open' })}
        />
      ),
    },
    {
      key: 'title', header: 'Task', cell: (t) => (
        <div className="min-w-0">
          <div className={cn('truncate', t.status === 'done' && 'text-ink-4 line-through')}>{t.title}</div>
          {t.type === 'remediation' && t.description && <div className="truncate text-xs text-ink-3">{t.description.split('\n')[1] ?? ''}</div>}
        </div>
      ),
    },
    { key: 'type', header: 'Type', cell: (t) => (t.type === 'remediation' ? <Badge tone="warn">Remediation</Badge> : <span className="text-ink-2">{titleCase(t.type)}</span>) },
    { key: 'priority', header: 'Priority', cell: (t) => <Badge tone={PRIORITY_TONE[t.priority as keyof typeof PRIORITY_TONE]}>{titleCase(t.priority)}</Badge> },
    { key: 'related', header: 'Related', cell: (t) => (t.dealId ? <Link className="hover:underline" href={`/opportunities/${t.dealId}`}>{t.dealReference} · {t.contactName}</Link> : t.contactId ? <Link className="hover:underline" href={`/contacts/${t.contactId}`}>{t.contactName}</Link> : '—') },
    { key: 'assignee', header: 'Assignee', cell: (t) => t.assignee?.fullName ?? <span className="text-ink-4">—</span> },
    { key: 'due', header: 'Due', align: 'right', cell: (t) => (t.dueAt ? <span className={cn(new Date(t.dueAt) < new Date() && t.status !== 'done' ? 'font-medium text-bad' : 'text-ink-2')} title={dateTime(t.dueAt)}>{relative(t.dueAt)}</span> : '—') },
  ];
  return (
    <>
      <PageHeader title="Tasks" subtitle={data ? `${data.meta.total} tasks` : ' '} actions={can('tasks.write') && <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setCreating(true)}>New task</Button>} />
      <Toolbar>
        <Segmented value={f.scope} onChange={(scope) => set({ scope })} options={[{ value: 'mine', label: 'My tasks' }, { value: 'all', label: 'Everyone I can see' }]} />
        <SearchInput value={f.q} onChange={(q) => set({ q })} placeholder="Search tasks or deal ID…" className="w-56" />
        <FilterSelect label="Status" value={f.status} onChange={(status) => set({ status })}>
          <option value="open,in_progress">Open</option>
          <option value="done">Done</option>
          <option value="">All</option>
        </FilterSelect>
        <FilterSelect label="Type" value={f.type} onChange={(type) => set({ type })}>
          <option value="">Any type</option>
          <option value="remediation">Remediation</option>
          <option value="follow_up">Follow-up</option>
          <option value="call">Call</option>
          <option value="todo">To-do</option>
        </FilterSelect>
        <FilterSelect label="Due" value={f.due} onChange={(due) => set({ due })}>
          <option value="">Any due date</option>
          <option value="overdue">Overdue</option>
          <option value="today">Due today</option>
        </FilterSelect>
        {f.scope === 'all' && (
          <FilterSelect label="Assignee" value={f.assigneeId} onChange={(assigneeId) => set({ assigneeId })}>
            <option value="">Any assignee</option>
            {users?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
          </FilterSelect>
        )}
      </Toolbar>
      <DataTable columns={columns} rows={data?.data} loading={isLoading} meta={data?.meta} onPage={(p) => set({ page: String(p) })} empty={<EmptyState icon={<CheckSquare className="size-5" />} title="Nothing to do" description="Tasks you create, and remediation tasks raised by integrations, appear here." />} />
      <TaskDialog open={creating} onOpenChange={setCreating} links={{}} onSaved={refetch} />
    </>
  );
}

export default function Page() {
  return <Suspense><TasksPage /></Suspense>;
}
