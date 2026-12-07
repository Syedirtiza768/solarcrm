'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus, Shuffle, Upload, UserPlus, Zap } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { LeadStatus } from '@/components/crm/badges';
import { NewLeadDialog, OwnerSelect } from '@/components/crm/dialogs';
import { SavedViews } from '@/components/crm/saved-views';
import { DataTable, type Column } from '@/components/ui/data-table';
import { FilterSelect, PageHeader, SearchInput, Toolbar } from '@/components/ui/layout';
import { Dialog, Menu } from '@/components/ui/overlays';
import { Badge, Banner, Button, EmptyState, Field, Select } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { address, money, relative, titleCase } from '@/lib/format';
import { useAction, useDirectory, useProviders, useUrlState, type Paged } from '@/lib/hooks';
import { useCan } from '@/lib/session';

const STATUSES = ['new', 'assigned', 'contacting', 'contacted', 'qualified', 'not_qualified', 'nurture', 'unresponsive', 'converted', 'duplicate'];

function LeadsPage() {
  const can = useCan();
  const router = useRouter();
  const params = useSearchParams();
  const [f, set] = useUrlState({ q: '', status: '', ownerId: '', providerId: '', unassigned: '', awaitingContact: '', sort: 'acquiredAt', dir: 'desc', page: '1' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [owner, setOwner] = useState('');
  useEffect(() => setCreating(params.get('new') === '1'), [params]);
  const { data: users } = useDirectory();
  const { data: providers } = useProviders();
  const query = { ...f, pageSize: 50 };
  const { data, isLoading, refetch } = useQuery({ queryKey: ['leads', query], queryFn: () => api<Paged<any>>('/leads', { query }) });
  const assign = useAction(() => api('/leads/assign', { body: { ids: [...selected], ownerId: owner || null } }), {
    success: (r: any) => `${r.updated} leads assigned`,
    onSuccess: () => { setAssigning(false); setSelected(new Set()); void refetch(); },
  });
  const auto = useAction(() => api('/leads/auto-assign', { body: { ids: [...selected] } }), {
    success: (r: any) => `${r.assigned} leads distributed automatically`,
    onSuccess: () => { setSelected(new Set()); void refetch(); },
  });

  const columns: Column<any>[] = [
    {
      key: 'name', header: 'Lead', cell: (l) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{l.contact?.fullName}</span>
          {l.possibleDuplicate && <Badge tone="warn">Possible duplicate</Badge>}
          {l.contact?.doNotContact && <Badge tone="bad">DNC</Badge>}
        </div>
      ),
    },
    { key: 'status', header: 'Status', sort: 'status', cell: (l) => <LeadStatus status={l.status} /> },
    {
      key: 'source', header: 'Provider · Lead ID', cell: (l) => (
        <div className="flex items-center gap-1.5">
          <span className={l.provider?.key === 'solcertain' ? 'font-medium text-accent' : 'text-ink-2'}>{l.provider?.name ?? 'Manual'}</span>
          {l.externalIds[0] ? <span className="font-mono text-2xs text-ink-3">{l.externalIds[0].externalId}</span> : l.provider?.key === 'solcertain' ? <Badge tone="warn">no ID</Badge> : null}
        </div>
      ),
    },
    { key: 'location', header: 'Location', cell: (l) => <span className="text-ink-2">{l.property ? `${l.property.city ?? ''}, ${l.property.state ?? ''} ${l.property.zip ?? ''}` : '—'}</span> },
    { key: 'owner', header: 'Owner', cell: (l) => (l.owner ? l.owner.fullName : <span className="text-warn">Unassigned</span>) },
    { key: 'attempts', header: 'Attempts', sort: 'attempts', align: 'right', cell: (l) => l.contactAttempts },
    { key: 'score', header: 'Score', sort: 'score', align: 'right', cell: (l) => l.score ?? '—' },
    ...(can('reports.financial') ? [{ key: 'cost', header: 'Cost', align: 'right' as const, cell: (l: any) => money(l.leadCost, { cents: true }) }] : []),
    { key: 'acquired', header: 'Acquired', sort: 'acquiredAt', align: 'right', cell: (l) => <span className="text-ink-3">{relative(l.acquiredAt)}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Leads"
        subtitle={data ? `${data.meta.total.toLocaleString()} leads` : ' '}
        actions={
          <>
            {can('contacts.import') && <Button icon={<Upload className="size-3.5" />} onClick={() => setImporting(true)}>Import CSV</Button>}
            {can('leads.write') && <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setCreating(true)}>New lead</Button>}
          </>
        }
      />
      <Toolbar right={<SavedViews entityType="leads" current={f} onApply={(v) => set(v as any)} />}>
        <SearchInput value={f.q} onChange={(q) => set({ q })} placeholder="Name, email, phone or lead ID…" />
        <FilterSelect label="Status" value={f.status} onChange={(status) => set({ status })}>
          <option value="">Any status</option>
          <option value="new,assigned,contacting,contacted,qualified">Open</option>
          {STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </FilterSelect>
        <FilterSelect label="Provider" value={f.providerId} onChange={(providerId) => set({ providerId })}>
          <option value="">Any provider</option>
          {providers?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </FilterSelect>
        <FilterSelect label="Owner" value={f.unassigned ? '__none' : f.ownerId} onChange={(v) => set(v === '__none' ? { unassigned: 'true', ownerId: '' } : { ownerId: v, unassigned: '' })}>
          <option value="">Any owner</option>
          <option value="__none">Unassigned</option>
          {users?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
        </FilterSelect>
        <FilterSelect label="Queue" value={f.awaitingContact} onChange={(awaitingContact) => set({ awaitingContact })}>
          <option value="">All</option>
          <option value="true">Awaiting first contact</option>
        </FilterSelect>
        {selected.size > 0 && can('leads.assign') && (
          <Menu
            trigger={<Button variant="primary" icon={<UserPlus className="size-3.5" />}>{selected.size} selected</Button>}
            items={[
              { label: 'Assign to…', icon: <UserPlus />, onSelect: () => setAssigning(true) },
              { label: 'Distribute automatically', icon: <Shuffle />, onSelect: () => auto.mutate() },
              'separator',
              { label: 'Clear selection', onSelect: () => setSelected(new Set()) },
            ]}
          />
        )}
      </Toolbar>
      <DataTable
        columns={columns}
        rows={data?.data}
        loading={isLoading}
        meta={data?.meta}
        onPage={(p) => set({ page: String(p) })}
        sort={f.sort}
        dir={f.dir as any}
        onSort={(sort, dir) => set({ sort, dir })}
        selectable={can('leads.assign')}
        selected={selected}
        onSelectedChange={setSelected}
        onRowClick={(l) => router.push(`/leads/${l.id}`)}
        empty={<EmptyState icon={<Zap className="size-5" />} title="No leads match these filters" description="Leads arrive from Solcertain, ad platforms, web forms, CSV imports and manual entry." />}
      />
      <NewLeadDialog open={creating} onOpenChange={(v) => { setCreating(v); if (!v && params.get('new')) router.replace('/leads'); }} />
      <ImportDialog open={importing} onOpenChange={setImporting} onDone={refetch} />
      <Dialog open={assigning} onOpenChange={setAssigning} title={`Assign ${selected.size} leads`} footer={<Button variant="primary" loading={assign.isPending} onClick={() => assign.mutate()}>Assign</Button>}>
        <OwnerSelect value={owner} onChange={setOwner} />
      </Dialog>
    </>
  );
}

function ImportDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [provider, setProvider] = useState('');
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: providers } = useProviders();
  const run = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api('/leads/import', { method: 'POST', body: fd, query: { dryRun: dryRun || undefined, providerKey: provider || undefined } });
      setResult({ ...r, dryRun });
      if (!dryRun) onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => { onOpenChange(v); if (!v) { setResult(null); setFile(null); } }}
      title="Import leads from CSV"
      description="Each row creates or links a contact, property and lead. Rows with a provider lead ID that already exists are skipped as duplicates."
      width="max-w-xl"
      footer={<><Button disabled={!file} loading={busy} onClick={() => run(true)}>Validate</Button><Button variant="primary" disabled={!file} loading={busy} onClick={() => run(false)}>Import</Button></>}
    >
      <div className="flex flex-col gap-3">
        <Field label="CSV file" hint="Columns: first_name, last_name, email, phone, street, city, state, zip, provider_key, external_lead_id, campaign, lead_cost, acquired_at, utility_provider, avg_monthly_bill, owner_email, notes">
          <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface file:px-2.5 file:py-1 file:text-sm" />
        </Field>
        <Field label="Default provider (when provider_key column is empty)">
          <Select value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="">None</option>
            {providers?.map((p) => <option key={p.id} value={p.key}>{p.name}</option>)}
          </Select>
        </Field>
        {error && <Banner tone="bad" title={error} />}
        {result && (
          <Banner tone={result.errors.length ? 'warn' : 'ok'} title={result.dryRun ? `Validation: ${result.created} of ${result.total} rows importable` : `Imported ${result.created} leads · ${result.duplicates} duplicates skipped`}>
            {result.errors.length > 0 && (
              <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-4 text-xs">
                {result.errors.map((e: any) => <li key={e.row}>Row {e.row}: {e.message}</li>)}
              </ul>
            )}
          </Banner>
        )}
      </div>
    </Dialog>
  );
}

export default function Page() {
  return <Suspense><LeadsPage /></Suspense>;
}

