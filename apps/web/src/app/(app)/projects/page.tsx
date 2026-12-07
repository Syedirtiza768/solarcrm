'use client';

import { useQuery } from '@tanstack/react-query';
import { FolderKanban } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Suspense } from 'react';
import { DataTable, type Column } from '@/components/ui/data-table';
import { FilterSelect, PageHeader, SearchInput, Segmented, Toolbar } from '@/components/ui/layout';
import { EmptyState, StagePill } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { date, relative } from '@/lib/format';
import { useProjectStages, useUrlState, type Paged } from '@/lib/hooks';

function ProjectsPage() {
  const router = useRouter();
  const [f, set] = useUrlState({ status: 'active', q: '', stageId: '', page: '1' });
  const { data: stages } = useProjectStages();
  const { data, isLoading } = useQuery({ queryKey: ['projects', f], queryFn: () => api<Paged<any>>('/projects', { query: { ...f, status: f.status === 'all' ? undefined : f.status, pageSize: 50 } }) });
  const columns: Column<any>[] = [
    { key: 'ref', header: 'Project', width: '110px', cell: (p) => <span className="font-mono text-xs">{p.reference}</span> },
    { key: 'customer', header: 'Customer', cell: (p) => <div><div className="font-medium">{p.contact?.fullName}</div><div className="text-xs text-ink-3">{p.property ? `${p.property.city ?? ''}, ${p.property.state ?? ''} ${p.property.zip ?? ''}` : ''}</div></div> },
    { key: 'stage', header: 'Stage', cell: (p) => <StagePill name={p.stage.name} color={p.stage.color} /> },
    { key: 'inStage', header: 'In stage', cell: (p) => <span className="text-ink-3">{relative(p.stageEnteredAt).replace(' ago', '')}</span> },
    { key: 'coord', header: 'Coordinator', cell: (p) => p.coordinator?.fullName ?? <span className="text-ink-4">Unassigned</span> },
    { key: 'closed', header: 'Sold', align: 'right', cell: (p) => date(p.deal?.firstClosedWonAt) },
    { key: 'installed', header: 'Installed', align: 'right', cell: (p) => date(p.installedAt) },
  ];
  return (
    <>
      <PageHeader title="Projects" subtitle="Post-sale installation lifecycle" />
      <Toolbar>
        <Segmented value={f.status} onChange={(status) => set({ status })} options={[{ value: 'active', label: 'Active' }, { value: 'installed', label: 'Installed' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'all', label: 'All' }]} />
        <SearchInput value={f.q} onChange={(q) => set({ q })} placeholder="Customer or reference…" />
        <FilterSelect label="Stage" value={f.stageId} onChange={(stageId) => set({ stageId })}>
          <option value="">Any stage</option>
          {stages?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </FilterSelect>
      </Toolbar>
      <DataTable columns={columns} rows={data?.data} loading={isLoading} meta={data?.meta} onPage={(p) => set({ page: String(p) })} onRowClick={(p) => router.push(`/projects/${p.id}`)} empty={<EmptyState icon={<FolderKanban className="size-5" />} title="No projects" description="A project is created automatically when an opportunity first reaches Closed Won." />} />
    </>
  );
}

export default function Page() {
  return <Suspense><ProjectsPage /></Suspense>;
}
