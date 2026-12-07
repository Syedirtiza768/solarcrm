'use client';

import { useQuery } from '@tanstack/react-query';
import { GitMerge } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ActionDialog } from '@/components/crm/dialogs';
import { PageHeader } from '@/components/ui/layout';
import { Badge, Button, Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';

export default function DuplicatesPage() {
  const { data, isLoading, refetch } = useQuery({ queryKey: ['duplicates'], queryFn: () => api<any[]>('/contacts/duplicates') });
  const [pair, setPair] = useState<any>(null);
  return (
    <>
      <PageHeader breadcrumb={<Link href="/contacts" className="hover:text-ink">Contacts</Link>} title="Possible duplicates" subtitle="Contacts sharing an email address or phone number. Merging keeps every lead, external provider ID, consent record and activity." />
      <div className="flex-1 overflow-y-auto p-5">
        {isLoading && <Skeleton className="h-32" />}
        {data?.length === 0 && <EmptyState icon={<GitMerge className="size-5" />} title="No duplicates detected" />}
        <div className="flex flex-col gap-2">
          {data?.map((d) => (
            <Card key={`${d.contact_id}-${d.duplicate_id}`}>
              <div className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-4 text-sm">
                <Link href={`/contacts/${d.contact_id}`} className="hover:underline"><div className="font-medium">{d.contact_name}</div><div className="text-xs text-ink-3">{d.contact_email ?? '—'} · {d.contact_phone ?? '—'}</div></Link>
                <Badge tone="warn">same {d.matched_on}</Badge>
                <Link href={`/contacts/${d.duplicate_id}`} className="hover:underline"><div className="font-medium">{d.duplicate_name}</div><div className="text-xs text-ink-3">{d.duplicate_email ?? '—'} · {d.duplicate_phone ?? '—'}</div></Link>
                <Button size="xs" icon={<GitMerge className="size-3" />} onClick={() => setPair(d)}>Merge</Button>
              </div>
            </Card>
          ))}
        </div>
      </div>
      <ActionDialog
        open={!!pair}
        onOpenChange={(o) => !o && setPair(null)}
        title="Merge contacts"
        description={pair && <>“{pair.duplicate_name}” will be merged into “{pair.contact_name}” (the older record). Empty fields are filled from the duplicate; all related records move; the duplicate is archived with a link to the survivor. This is audited.</>}
        confirmLabel="Merge"
        onConfirm={async () => { await api('/contacts/merge', { body: { primaryId: pair.contact_id, duplicateId: pair.duplicate_id } }); void refetch(); }}
      />
    </>
  );
}
