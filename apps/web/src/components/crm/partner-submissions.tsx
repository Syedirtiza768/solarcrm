'use client';

import { useQuery } from '@tanstack/react-query';
import { RefreshCw, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { Banner, Button, Card } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { dateTime, titleCase } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { useCan } from '@/lib/session';
import { EventStatus } from './badges';

/** Deal page panel: every partner event for this deal, with the remediation actions available to the user. */
export function PartnerSubmissions({ dealId }: { dealId: string }) {
  const can = useCan();
  const { data, refetch } = useQuery({ queryKey: ['integration', 'deal', dealId], queryFn: () => api<any[]>(`/integrations/deals/${dealId}/events`) });
  const revalidate = useAction((id: string) => api(`/integrations/events/${id}/revalidate`, { method: 'POST' }), {
    success: (e: any) => (e.status === 'pending' ? 'Data is valid — event queued for delivery' : 'Still missing required data'),
    invalidate: [['deal', dealId], ['integration']],
    onSuccess: () => void refetch(),
  });
  const retry = useAction((id: string) => api(`/integrations/events/${id}/retry`, { method: 'POST' }), { success: 'Retry queued', onSuccess: () => void refetch() });
  if (!data?.length) return null;
  return (
    <Card title="Partner submissions" padded={false} action={can('integrations.read') && <Link href="/settings/integrations/solcertain" className="text-xs text-ink-3 hover:text-ink">Integration →</Link>}>
      <ul className="divide-y divide-line">
        {data.map((e) => (
          <li key={e.id} className="px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">Solcertain · {titleCase(e.eventKey)}</span>
                <EventStatus status={e.status} env={e.deliveredEnvironment} />
              </div>
              <div className="flex gap-1">
                {e.status === 'blocked' && !e.firstAttemptAt && can('deals.write') && (
                  <Button size="xs" icon={<RefreshCw className="size-3" />} loading={revalidate.isPending} onClick={() => revalidate.mutate(e.id)}>Revalidate</Button>
                )}
                {['retry_scheduled', 'dead_letter'].includes(e.status) && can('integrations.events.retry') && (
                  <Button size="xs" icon={<RotateCcw className="size-3" />} loading={retry.isPending} onClick={() => retry.mutate(e.id)}>Retry now</Button>
                )}
              </div>
            </div>
            <div className="mt-1 text-xs text-ink-3">
              {e.status === 'delivered'
                ? <>Delivered {dateTime(e.deliveredAt)} · event <span className="font-mono">{e.externalEventId ?? '—'}</span></>
                : e.status === 'retry_scheduled'
                  ? <>Attempt {e.attemptCount} failed ({e.lastError}); next try {dateTime(e.nextAttemptAt)}</>
                  : e.status === 'pending'
                    ? 'Queued for delivery'
                    : e.status === 'dead_letter'
                      ? <>Delivery failed after {e.attemptCount} attempts: {e.lastError}</>
                      : null}
            </div>
            {e.status === 'blocked' && (
              <Banner tone="warn" className="mt-2" title="Submission blocked until the record is corrected">
                <ul className="list-disc pl-4">{e.validationErrors.map((v: any) => <li key={v.field}>{v.message}</li>)}</ul>
              </Banner>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
