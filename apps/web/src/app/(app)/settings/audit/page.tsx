'use client';

import { useQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { Suspense, useState } from 'react';
import { DataTable, type Column } from '@/components/ui/data-table';
import { FilterSelect, PageHeader, SearchInput, Toolbar } from '@/components/ui/layout';
import { Sheet } from '@/components/ui/overlays';
import { Badge, EmptyState } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useUrlState, type Paged } from '@/lib/hooks';

function AuditPage() {
  const [f, set] = useUrlState({ action: '', entityType: '', page: '1' });
  const [row, setRow] = useState<any>(null);
  const { data, isLoading } = useQuery({ queryKey: ['audit', f], queryFn: () => api<Paged<any>>('/audit-logs', { query: { ...f, pageSize: 50 } }) });
  const columns: Column<any>[] = [
    { key: 'when', header: 'When', width: '200px', cell: (a) => <span className="tabular text-ink-2">{dateTime(a.createdAt)}</span> },
    { key: 'actor', header: 'Actor', cell: (a) => a.actorName ?? <Badge tone="outline">{a.actorType}</Badge> },
    { key: 'action', header: 'Action', cell: (a) => <span className="font-mono text-xs">{a.action}</span> },
    { key: 'entity', header: 'Record', cell: (a) => <span className="text-ink-2">{a.entityType}{a.entityId && <span className="ml-1 font-mono text-2xs text-ink-4">{a.entityId.slice(0, 8)}</span>}</span> },
    { key: 'ip', header: 'IP', cell: (a) => <span className="font-mono text-xs text-ink-3">{a.ip ?? '—'}</span> },
  ];
  return (
    <>
      <PageHeader title="Audit log" subtitle="Append-only record of sensitive actions. Entries cannot be edited or deleted." />
      <Toolbar>
        <SearchInput value={f.action} onChange={(action) => set({ action })} placeholder="Filter action, e.g. closed_won" />
        <FilterSelect label="Record type" value={f.entityType} onChange={(entityType) => set({ entityType })}>
          <option value="">Any record</option>
          {['deal', 'contract', 'contact', 'lead', 'project', 'user', 'role', 'integration_connection', 'integration_event', 'revenue_share_record', 'organization'].map((t) => <option key={t}>{t}</option>)}
        </FilterSelect>
      </Toolbar>
      <DataTable columns={columns} rows={data?.data} loading={isLoading} meta={data?.meta} onPage={(p) => set({ page: String(p) })} onRowClick={setRow} dense empty={<EmptyState icon={<ScrollText className="size-5" />} title="No audit entries match" />} />
      {row && (
        <Sheet open onOpenChange={(o) => !o && setRow(null)} title={row.action} subtitle={`${dateTime(row.createdAt)} · ${row.actorName ?? row.actorType}`} width="w-[600px]">
          <div className="flex flex-col gap-3 p-4 text-xs">
            <div className="text-ink-3">Request {row.requestId ?? '—'} · {row.userAgent ?? ''}</div>
            {(['before', 'after'] as const).map((k) => row[k] && (
              <div key={k}>
                <div className="mb-1 font-semibold uppercase tracking-wider text-ink-3">{k}</div>
                <pre className="max-h-80 overflow-auto rounded-md border border-line bg-subtle p-3 font-mono">{JSON.stringify(row[k], null, 2)}</pre>
              </div>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}

export default function Page() {
  return <Suspense><AuditPage /></Suspense>;
}
