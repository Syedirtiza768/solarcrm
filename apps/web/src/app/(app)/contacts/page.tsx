'use client';

import { useQuery } from '@tanstack/react-query';
import { Download, GitMerge, Plus, UserRound, Users } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { NewContactDialog, OwnerSelect } from '@/components/crm/dialogs';
import { DataTable, type Column } from '@/components/ui/data-table';
import { FilterSelect, PageHeader, SearchInput, Toolbar } from '@/components/ui/layout';
import { Dialog, Menu } from '@/components/ui/overlays';
import { Avatar, Badge, Button, EmptyState } from '@/components/ui/primitives';
import { api, download } from '@/lib/api';
import { relative, titleCase } from '@/lib/format';
import { useAction, useDirectory, useProviders, useUrlState, type Paged } from '@/lib/hooks';
import { useCan } from '@/lib/session';
import { SavedViews } from '@/components/crm/saved-views';

function ContactsPage() {
  const can = useCan();
  const router = useRouter();
  const params = useSearchParams();
  const [f, set] = useUrlState({ q: '', status: '', ownerId: '', providerId: '', unassigned: '', doNotContact: '', sort: 'createdAt', dir: 'desc', page: '1' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [owner, setOwner] = useState('');
  useEffect(() => setCreating(params.get('new') === '1'), [params]);
  const { data: users } = useDirectory();
  const { data: providers } = useProviders();
  const query = { ...f, pageSize: 50 };
  const { data, isLoading, refetch } = useQuery({ queryKey: ['contacts', query], queryFn: () => api<Paged<any>>('/contacts', { query }) });
  const bulk = useAction(() => api('/contacts/bulk-assign', { body: { ids: [...selected], ownerId: owner || null } }), {
    success: (r: any) => `${r.updated} contacts reassigned`,
    onSuccess: () => { setAssigning(false); setSelected(new Set()); void refetch(); },
  });

  const columns: Column<any>[] = [
    {
      key: 'name', header: 'Name', sort: 'name', cell: (c) => (
        <div className="flex items-center gap-2">
          <Avatar name={c.fullName} />
          <span className="font-medium">{c.fullName}</span>
          {c.doNotContact && <Badge tone="bad">DNC</Badge>}
        </div>
      ),
    },
    { key: 'email', header: 'Email', sort: 'email', cell: (c) => <span className="text-ink-2">{c.email ?? '—'}</span> },
    { key: 'phone', header: 'Phone', cell: (c) => <span className="tabular text-ink-2">{c.primaryPhone ?? '—'}</span> },
    { key: 'status', header: 'Status', sort: 'status', cell: (c) => <Badge tone={c.status === 'customer' ? 'ok' : c.status === 'new' ? 'info' : 'neutral'}>{titleCase(c.status)}</Badge> },
    { key: 'owner', header: 'Owner', cell: (c) => (c.owner ? c.owner.fullName : <span className="text-ink-4">Unassigned</span>) },
    { key: 'consent', header: 'Consent', cell: (c) => (c.marketingConsent ? <Badge tone="ok">On file</Badge> : <span className="text-ink-4">—</span>) },
    { key: 'tags', header: 'Tags', cell: (c) => <div className="flex gap-1">{c.tags.slice(0, 3).map((t: string) => <Badge key={t} tone="outline">{t}</Badge>)}</div> },
    { key: 'updated', header: 'Updated', sort: 'updatedAt', align: 'right', cell: (c) => <span className="text-ink-3">{relative(c.updatedAt)}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Contacts"
        subtitle={data ? `${data.meta.total.toLocaleString()} people` : ' '}
        actions={
          <>
            {can('contacts.merge') && <Button icon={<GitMerge className="size-3.5" />} onClick={() => router.push('/contacts/duplicates')}>Duplicates</Button>}
            {can('contacts.export') && <Button icon={<Download className="size-3.5" />} onClick={() => download('/contacts/export.csv', f)}>Export</Button>}
            {can('contacts.write') && <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setCreating(true)}>New contact</Button>}
          </>
        }
      />
      <Toolbar right={<SavedViews entityType="contacts" current={f} onApply={(v) => set(v as any)} />}>
        <SearchInput value={f.q} onChange={(q) => set({ q })} placeholder="Search name, email, phone…" />
        <FilterSelect label="Status" value={f.status} onChange={(status) => set({ status })}>
          <option value="">Any status</option>
          {['new', 'active', 'customer', 'inactive'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </FilterSelect>
        <FilterSelect label="Owner" value={f.ownerId} onChange={(ownerId) => set({ ownerId })}>
          <option value="">Any owner</option>
          {users?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
        </FilterSelect>
        <FilterSelect label="Lead provider" value={f.providerId} onChange={(providerId) => set({ providerId })}>
          <option value="">Any source</option>
          {providers?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </FilterSelect>
        <FilterSelect label="Flags" value={f.unassigned ? 'unassigned' : f.doNotContact ? 'dnc' : ''} onChange={(v) => set({ unassigned: v === 'unassigned' ? 'true' : '', doNotContact: v === 'dnc' ? 'true' : '' })}>
          <option value="">No flag filter</option>
          <option value="unassigned">Unassigned</option>
          <option value="dnc">Do not contact</option>
        </FilterSelect>
        {selected.size > 0 && can('contacts.assign') && (
          <Menu trigger={<Button variant="primary" icon={<Users className="size-3.5" />}>{selected.size} selected</Button>} items={[{ label: 'Assign owner…', onSelect: () => setAssigning(true) }, { label: 'Clear selection', onSelect: () => setSelected(new Set()) }]} />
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
        selectable={can('contacts.assign')}
        selected={selected}
        onSelectedChange={setSelected}
        onRowClick={(c) => router.push(`/contacts/${c.id}`)}
        empty={<EmptyState icon={<UserRound className="size-5" />} title="No contacts match" description="Adjust filters or create a contact. Leads create contacts automatically." />}
      />
      <NewContactDialog open={creating} onOpenChange={(v) => { setCreating(v); if (!v && params.get('new')) router.replace('/contacts'); }} />
      <Dialog open={assigning} onOpenChange={setAssigning} title={`Assign ${selected.size} contacts`} footer={<Button variant="primary" loading={bulk.isPending} onClick={() => bulk.mutate()}>Assign</Button>}>
        <OwnerSelect value={owner} onChange={setOwner} />
      </Dialog>
    </>
  );
}

export default function Page() {
  return <Suspense><ContactsPage /></Suspense>;
}
