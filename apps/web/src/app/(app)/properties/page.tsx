'use client';

import { useQuery } from '@tanstack/react-query';
import { Home } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Suspense } from 'react';
import { DataTable, type Column } from '@/components/ui/data-table';
import { FilterSelect, PageHeader, SearchInput, Toolbar } from '@/components/ui/layout';
import { Badge, EmptyState } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { money, titleCase } from '@/lib/format';
import { useTerritories, useUrlState, type Paged } from '@/lib/hooks';

function PropertiesPage() {
  const router = useRouter();
  const [f, set] = useUrlState({ q: '', state: '', territoryId: '', sort: 'createdAt', dir: 'desc', page: '1' });
  const { data: territories } = useTerritories();
  const { data, isLoading } = useQuery({ queryKey: ['properties', f], queryFn: () => api<Paged<any>>('/properties', { query: { ...f, pageSize: 50 } }) });
  const columns: Column<any>[] = [
    { key: 'street', header: 'Address', cell: (p) => <div><div className="font-medium">{p.street ?? 'Address pending'}</div><div className="text-xs text-ink-3">{[p.city, p.state].filter(Boolean).join(', ')}</div></div> },
    { key: 'zip', header: 'ZIP', sort: 'zip', cell: (p) => <span className="font-mono text-xs">{p.zip ?? '—'}</span> },
    { key: 'owners', header: 'Contacts', cell: (p) => p.contacts.map((c: any) => c.name).join(', ') || '—' },
    { key: 'type', header: 'Type', cell: (p) => titleCase(p.propertyType) },
    { key: 'ownership', header: 'Ownership', cell: (p) => <Badge tone={p.ownershipStatus === 'owner' ? 'ok' : p.ownershipStatus === 'renter' ? 'warn' : 'neutral'}>{titleCase(p.ownershipStatus)}</Badge> },
    { key: 'utility', header: 'Utility', cell: (p) => <span className="text-ink-2">{p.utilityProvider ?? '—'}</span> },
    { key: 'bill', header: 'Avg. bill', sort: 'bill', align: 'right', cell: (p) => money(p.avgMonthlyBill) },
    { key: 'territory', header: 'Territory', cell: (p) => p.territory?.name ?? <span className="text-ink-4">—</span> },
  ];
  return (
    <>
      <PageHeader title="Properties" subtitle={data ? `${data.meta.total.toLocaleString()} properties` : ' '} />
      <Toolbar>
        <SearchInput value={f.q} onChange={(q) => set({ q })} placeholder="Street, city, ZIP, utility…" />
        <FilterSelect label="State" value={f.state} onChange={(state) => set({ state })}>
          <option value="">Any state</option>
          {['FL', 'TX', 'CA', 'AZ', 'NV', 'NC', 'GA', 'MA', 'NJ', 'NY'].map((s) => <option key={s}>{s}</option>)}
        </FilterSelect>
        <FilterSelect label="Territory" value={f.territoryId} onChange={(territoryId) => set({ territoryId })}>
          <option value="">Any territory</option>
          {territories?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </FilterSelect>
      </Toolbar>
      <DataTable columns={columns} rows={data?.data} loading={isLoading} meta={data?.meta} onPage={(p) => set({ page: String(p) })} sort={f.sort} dir={f.dir as any} onSort={(sort, dir) => set({ sort, dir })} onRowClick={(p) => router.push(`/properties/${p.id}`)} empty={<EmptyState icon={<Home className="size-5" />} title="No properties" description="Properties are created from leads or from a contact’s 360° view." />} />
    </>
  );
}

export default function Page() {
  return <Suspense><PropertiesPage /></Suspense>;
}
