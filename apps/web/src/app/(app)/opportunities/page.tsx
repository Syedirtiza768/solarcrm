'use client';

import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KanbanSquare, List, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DealStatus, IntegrationStatus, ProviderBadge } from '@/components/crm/badges';
import { OwnerSelect } from '@/components/crm/dialogs';
import { SavedViews } from '@/components/crm/saved-views';
import { DataTable, type Column } from '@/components/ui/data-table';
import { FilterSelect, PageHeader, SearchInput, Segmented, Toolbar } from '@/components/ui/layout';
import { Dialog } from '@/components/ui/overlays';
import { Avatar, Banner, Button, EmptyState, Field, Input, Select, Skeleton, StagePill } from '@/components/ui/primitives';
import { api, ApiError, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { date, kw, money, relative } from '@/lib/format';
import { useAction, useDirectory, useProviders, useUrlState, type Paged } from '@/lib/hooks';
import { useCan } from '@/lib/session';

function DealCard({ d, dragging }: { d: any; dragging?: boolean }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: d.id, data: d });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      className={cn('rounded-md border border-line bg-surface p-2.5 shadow-card transition-shadow hover:border-line-strong', (isDragging || dragging) && 'z-50 rotate-1 shadow-pop')}
    >
      <Link href={`/opportunities/${d.id}`} className="block text-sm font-medium leading-snug hover:underline" onPointerDown={(e) => e.stopPropagation()}>
        {d.contact?.fullName}
      </Link>
      <div className="mt-0.5 flex items-center justify-between text-xs text-ink-3">
        <span className="font-mono">{d.reference}</span>
        <span className="tabular">{d.estimatedSystemSizeWatts ? kw(d.estimatedSystemSizeWatts, 1) : ''}</span>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="tabular text-sm font-medium">{money(d.estimatedValue)}</span>
        <div className="flex items-center gap-1">
          <IntegrationStatus status={d.integrationStatus} />
          {d.owner && <Avatar name={d.owner.fullName} className="size-5 text-[9px]" />}
        </div>
      </div>
      {d.leadProvider?.key === 'solcertain' && <div className="mt-1.5 text-2xs font-medium text-accent">Solcertain{d.leadProvider.externalId ? ` · ${d.leadProvider.externalId}` : ' · no lead ID'}</div>}
    </div>
  );
}

function Column_({ col, children }: { col: any; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: col.stage.id, data: col.stage });
  return (
    <div className={cn('flex w-[268px] shrink-0 flex-col rounded-lg bg-subtle/80', isOver && 'ring-2 ring-focus/30')}>
      <div className="flex items-center justify-between px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="size-2 shrink-0 rounded-full" style={{ background: col.stage.color }} />
          <span className="truncate text-sm font-medium">{col.stage.name}</span>
          <span className="text-xs tabular text-ink-4">{col.count}</span>
        </div>
        <span className="text-xs tabular text-ink-3">{money(col.totalValue, { compact: true })}</span>
      </div>
      <div ref={setNodeRef} className="flex min-h-24 flex-1 flex-col gap-1.5 overflow-y-auto px-1.5 pb-2">
        {children}
      </div>
    </div>
  );
}

function Board({ query }: { query: Record<string, string> }) {
  const qc = useQueryClient();
  const router = useRouter();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const { data, isLoading } = useQuery({ queryKey: ['board', query], queryFn: () => api<any>('/deals/board', { query }) });
  const [showOutcomes, setShowOutcomes] = useState(false);
  const onDragEnd = async (e: DragEndEvent) => {
    const deal = e.active.data.current as any;
    const stage = e.over?.data.current as any;
    if (!deal || !stage || deal.stageId === stage.id) return;
    if (stage.semantic === 'closed_won' || stage.semantic === 'cancelled' || stage.semantic === 'closed_lost') {
      toast.info(`Open the opportunity to ${stage.semantic === 'closed_won' ? 'close it as won (requires a signed contract)' : stage.semantic === 'cancelled' ? 'record a cancellation' : 'record a loss reason'}.`);
      router.push(`/opportunities/${deal.id}`);
      return;
    }
    // optimistic move
    qc.setQueryData(['board', query], (old: any) => ({
      ...old,
      columns: old.columns.map((c: any) => ({
        ...c,
        deals: c.stage.id === stage.id ? [{ ...deal, stageId: stage.id }, ...c.deals] : c.deals.filter((x: any) => x.id !== deal.id),
        count: c.stage.id === stage.id ? c.count + 1 : c.deals.some((x: any) => x.id === deal.id) ? c.count - 1 : c.count,
      })),
    }));
    try {
      await api(`/deals/${deal.id}/transition`, { body: { stageId: stage.id } });
      toast.success(`${deal.reference} → ${stage.name}`);
    } catch (err) {
      toast.error(err instanceof ApiError && err.fieldErrors.length ? `${err.message}: ${err.fieldErrors.map((f) => f.message).join('; ')}` : errorMessage(err));
    } finally {
      void qc.invalidateQueries({ queryKey: ['board'] });
    }
  };
  if (isLoading || !data) return <div className="flex gap-3 p-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-96 w-[268px]" />)}</div>;
  const main = data.columns.filter((c: any) => !c.stage.isOutcome);
  const outcomes = data.columns.filter((c: any) => c.stage.isOutcome);
  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto p-3">
        {main.map((col: any) => (
          <Column_ key={col.stage.id} col={col}>
            {col.deals.map((d: any) => <DealCard key={d.id} d={d} />)}
          </Column_>
        ))}
        <div className="flex shrink-0 flex-col gap-2">
          <button onClick={() => setShowOutcomes((v) => !v)} className="h-8 w-[180px] rounded-lg border border-dashed border-line-strong text-xs text-ink-3 hover:bg-subtle">
            {showOutcomes ? 'Hide' : 'Show'} outcomes ({outcomes.reduce((s: number, c: any) => s + c.count, 0)})
          </button>
        </div>
        {showOutcomes && outcomes.map((col: any) => (
          <Column_ key={col.stage.id} col={col}>
            {col.deals.map((d: any) => <DealCard key={d.id} d={d} />)}
          </Column_>
        ))}
      </div>
    </DndContext>
  );
}

function Table({ query, set }: { query: Record<string, string>; set: (p: any) => void }) {
  const router = useRouter();
  const can = useCan();
  const { data, isLoading } = useQuery({ queryKey: ['deals', query], queryFn: () => api<Paged<any>>('/deals', { query: { ...query, pageSize: 50 } }) });
  const columns: Column<any>[] = [
    { key: 'ref', header: 'ID', sort: 'reference', width: '96px', cell: (d) => <span className="font-mono text-xs text-ink-3">{d.reference}</span> },
    { key: 'name', header: 'Opportunity', sort: 'name', cell: (d) => <div className="min-w-0"><div className="truncate font-medium">{d.contact?.fullName}</div><div className="truncate text-xs text-ink-3">{d.property ? `${d.property.city ?? ''}, ${d.property.state ?? ''} ${d.property.zip ?? ''}` : 'No property'}</div></div> },
    { key: 'stage', header: 'Stage', sort: 'stage', cell: (d) => <StagePill name={d.stage.name} color={d.stage.color} /> },
    { key: 'status', header: 'Status', cell: (d) => <DealStatus status={d.status} /> },
    { key: 'provider', header: 'Lead source', cell: (d) => <ProviderBadge provider={d.leadProvider} /> },
    { key: 'size', header: 'Size', align: 'right', cell: (d) => kw(d.estimatedSystemSizeWatts, 1) },
    ...(can('reports.financial') ? [{ key: 'value', header: 'Est. value', sort: 'value', align: 'right' as const, cell: (d: any) => money(d.estimatedValue) }] : []),
    { key: 'owner', header: 'Owner', cell: (d) => d.owner?.fullName ?? <span className="text-ink-4">—</span> },
    { key: 'partner', header: 'Partner', cell: (d) => <IntegrationStatus status={d.integrationStatus} /> },
    { key: 'closed', header: 'Closed', sort: 'closedAt', align: 'right', cell: (d) => (d.firstClosedWonAt ? date(d.firstClosedWonAt) : <span className="text-ink-4">{relative(d.updatedAt)}</span>) },
  ];
  return (
    <DataTable
      columns={columns}
      rows={data?.data}
      loading={isLoading}
      meta={data?.meta}
      onPage={(p) => set({ page: String(p) })}
      sort={query.sort}
      dir={query.dir as any}
      onSort={(sort, dir) => set({ sort, dir })}
      onRowClick={(d) => router.push(`/opportunities/${d.id}`)}
      empty={<EmptyState icon={<KanbanSquare className="size-5" />} title="No opportunities" description="Convert a qualified lead or create an opportunity from a contact." />}
    />
  );
}

function OpportunitiesPage() {
  const can = useCan();
  const params = useSearchParams();
  const [f, set] = useUrlState({ view: 'board', q: '', ownerId: '', providerId: '', status: '', integrationStatus: '', sort: 'createdAt', dir: 'desc', page: '1' });
  const { data: users } = useDirectory();
  const { data: providers } = useProviders();
  const [creating, setCreating] = useState(false);
  useEffect(() => setCreating(params.get('new') === '1'), [params]);
  const { view, ...query } = f;
  return (
    <>
      <PageHeader
        title="Opportunities"
        actions={
          <>
            <Segmented value={view} onChange={(v) => set({ view: v })} options={[{ value: 'board', label: <span className="flex items-center gap-1"><KanbanSquare className="size-3.5" />Board</span> }, { value: 'table', label: <span className="flex items-center gap-1"><List className="size-3.5" />Table</span> }]} />
            {can('deals.write') && <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setCreating(true)}>New opportunity</Button>}
          </>
        }
      />
      <Toolbar right={<SavedViews entityType="deals" current={f} onApply={(v) => set(v as any)} />}>
        <SearchInput value={f.q} onChange={(q) => set({ q })} placeholder="Name, ID, ZIP…" />
        <FilterSelect label="Owner" value={f.ownerId} onChange={(ownerId) => set({ ownerId })}>
          <option value="">Any owner</option>
          {users?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
        </FilterSelect>
        <FilterSelect label="Lead source" value={f.providerId} onChange={(providerId) => set({ providerId })}>
          <option value="">Any source</option>
          {providers?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </FilterSelect>
        {view === 'table' && (
          <FilterSelect label="Status" value={f.status} onChange={(status) => set({ status })}>
            <option value="">Any status</option>
            <option value="open">Open</option>
            <option value="won">Won</option>
            <option value="lost">Lost</option>
            <option value="cancelled">Cancelled</option>
          </FilterSelect>
        )}
        <FilterSelect label="Partner status" value={f.integrationStatus} onChange={(integrationStatus) => set({ integrationStatus })}>
          <option value="">Any partner status</option>
          <option value="needs_correction">Needs correction</option>
          <option value="failed">Failed</option>
          <option value="pending">Pending</option>
          <option value="ok">Synced</option>
        </FilterSelect>
      </Toolbar>
      {view === 'board' ? <Board query={query} /> : <Table query={query} set={set} />}
      <NewDealDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

function NewDealDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [contactId, setContact] = useState('');
  const [ownerId, setOwner] = useState('');
  const [size, setSize] = useState('');
  const [value, setValue] = useState('');
  const { data: contacts } = useQuery({ queryKey: ['contact-pick', q], queryFn: () => api<Paged<any>>('/contacts', { query: { q, pageSize: 8 } }), enabled: open });
  const create = useAction(
    () => api<any>('/deals', { body: { contactId, ownerId: ownerId || undefined, estimatedSystemSizeWatts: size ? Math.round(Number(size) * 1000) : undefined, estimatedValue: value || undefined } }),
    { success: 'Opportunity created', onSuccess: (d) => { onOpenChange(false); router.push(`/opportunities/${d.id}`); } },
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New opportunity" description="Opportunities from leads keep their original lead attribution — prefer converting the lead." footer={<Button variant="primary" disabled={!contactId} loading={create.isPending} onClick={() => create.mutate()}>Create</Button>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Contact" className="col-span-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search contacts…" />
          <div className="mt-1 max-h-40 overflow-y-auto rounded-md border border-line">
            {contacts?.data.map((c) => (
              <button key={c.id} type="button" onClick={() => setContact(c.id)} className={cn('flex w-full items-center justify-between px-2.5 py-1.5 text-left text-sm hover:bg-subtle', contactId === c.id && 'bg-accent-soft')}>
                {c.fullName}<span className="text-xs text-ink-3">{c.email}</span>
              </button>
            ))}
          </div>
        </Field>
        <Field label="Est. size (kW)"><Input inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} /></Field>
        <Field label="Est. value (USD)"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        <Field label="Owner" className="col-span-2"><OwnerSelect value={ownerId} onChange={setOwner} /></Field>
      </div>
    </Dialog>
  );
}

export default function Page() {
  return <Suspense><OpportunitiesPage /></Suspense>;
}
