'use client';

import { useQuery } from '@tanstack/react-query';
import { FileSignature } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Suspense } from 'react';
import { DataTable, type Column } from '@/components/ui/data-table';
import { PageHeader, Segmented, Toolbar } from '@/components/ui/layout';
import { Badge, EmptyState } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { date, kw, money, titleCase } from '@/lib/format';
import { useUrlState, type Paged } from '@/lib/hooks';
import { useCan } from '@/lib/session';

function ContractsPage() {
  const router = useRouter();
  const can = useCan();
  const [f, set] = useUrlState({ status: 'signed', page: '1' });
  const { data, isLoading } = useQuery({ queryKey: ['contracts', f], queryFn: () => api<Paged<any>>('/contracts', { query: { ...f, status: f.status === 'all' ? undefined : f.status, pageSize: 50 } }) });
  const columns: Column<any>[] = [
    { key: 'deal', header: 'Opportunity', cell: (k) => <span><span className="font-mono text-xs text-ink-3">{k.deal.reference}</span> {k.deal.contactName}</span> },
    { key: 'status', header: 'Status', cell: (k) => <span className="flex gap-1"><Badge tone={k.status === 'signed' ? 'ok' : k.status === 'void' ? 'outline' : 'neutral'}>{titleCase(k.status)}</Badge>{k.isPrimary && <Badge tone="info">Primary</Badge>}{k.amendmentOfId && <Badge tone="outline">Amendment</Badge>}</span> },
    { key: 'size', header: 'DC size', align: 'right', cell: (k) => kw(k.systemSizeWatts) },
    ...(can('reports.financial') ? [{ key: 'value', header: 'Value', align: 'right' as const, cell: (k: any) => money(k.contractValue, { cents: true }) }] : []),
    { key: 'fin', header: 'Financing', cell: (k) => [titleCase(k.financingType), k.financingPartner].filter((x) => x && x !== '—').join(' · ') || '—' },
    { key: 'battery', header: 'Battery', cell: (k) => (k.includesBattery ? 'Yes' : '—') },
    { key: 'signed', header: 'Signed', align: 'right', cell: (k) => date(k.signedAt) },
  ];
  return (
    <>
      <PageHeader title="Contracts" />
      <Toolbar>
        <Segmented value={f.status} onChange={(status) => set({ status })} options={[{ value: 'signed', label: 'Signed' }, { value: 'draft,sent', label: 'Drafts' }, { value: 'void,cancelled', label: 'Void' }, { value: 'all', label: 'All' }]} />
      </Toolbar>
      <DataTable columns={columns} rows={data?.data} loading={isLoading} meta={data?.meta} onPage={(p) => set({ page: String(p) })} onRowClick={(k) => router.push(`/opportunities/${k.dealId}`)} empty={<EmptyState icon={<FileSignature className="size-5" />} title="No contracts" description="Contracts are created and signed from an opportunity." />} />
    </>
  );
}

export default function Page() {
  return <Suspense><ContractsPage /></Suspense>;
}
