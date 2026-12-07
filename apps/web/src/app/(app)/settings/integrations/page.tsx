'use client';

import { useQuery } from '@tanstack/react-query';
import { Plug } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/ui/layout';
import { Badge, Button, EmptyState, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { relative } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { useCan } from '@/lib/session';

export default function IntegrationsPage() {
  const can = useCan();
  const providers = useQuery({ queryKey: ['integration', 'providers'], queryFn: () => api<any[]>('/integrations/providers') });
  const conns = useQuery({ queryKey: ['integration', 'connections'], queryFn: () => api<any[]>('/integrations/connections') });
  const create = useAction((key: string) => api(`/integrations/connections/${key}`, { method: 'POST' }), { success: 'Connection created', onSuccess: () => void conns.refetch() });
  return (
    <>
      <PageHeader title="Integrations" subtitle="Provider adapters on the shared integration engine (outbox, retries, audit)" />
      <div className="flex-1 overflow-y-auto p-5">
        {(providers.isLoading || conns.isLoading) && <Skeleton className="h-24" />}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {providers.data?.map((p) => {
            const c = conns.data?.find((x) => x.providerKey === p.key && x.status !== 'archived');
            const issues = (c?.eventCounts?.blocked ?? 0) + (c?.eventCounts?.dead_letter ?? 0);
            return (
              <div key={p.key} className="flex flex-col rounded-lg border border-line bg-surface p-4 shadow-card">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex size-8 items-center justify-center rounded-md bg-accent-soft text-accent"><Plug className="size-4" /></span>
                    <div>
                      <div className="font-semibold">{p.name}</div>
                      <div className="text-xs text-ink-3">Lead provider · RevShare webhook</div>
                    </div>
                  </div>
                  {c && <Badge tone={c.status === 'active' ? 'ok' : 'neutral'}>{c.status === 'active' ? 'Enabled' : 'Paused'}</Badge>}
                </div>
                {c ? (
                  <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                    <Badge tone={c.environment === 'production' ? 'accent' : c.environment === 'sandbox' ? 'info' : 'outline'}>{c.environment.toUpperCase()}</Badge>
                    <Badge tone={c.health === 'healthy' ? 'ok' : c.health === 'failing' ? 'bad' : c.health === 'degraded' ? 'warn' : 'neutral'}>{c.health}</Badge>
                    {issues > 0 && <Badge tone="warn">{issues} need attention</Badge>}
                    {c.lastSuccessAt && <span className="text-ink-3">last success {relative(c.lastSuccessAt)}</span>}
                  </div>
                ) : <p className="mt-3 text-sm text-ink-3">Not connected.</p>}
                <div className="mt-4 flex justify-end">
                  {c ? <Link href={`/settings/integrations/${p.key}`}><Button>Manage</Button></Link> : can('integrations.manage') && <Button variant="primary" loading={create.isPending} onClick={() => create.mutate(p.key)}>Connect</Button>}
                </div>
              </div>
            );
          })}
        </div>
        {providers.data?.length === 0 && <EmptyState title="No providers available" />}
        <p className="mt-6 max-w-2xl text-xs text-ink-4">Meta Lead Ads, Google Ads, Twilio, SendGrid, calendars, Aurora/OpenSolar, DocuSign and Stripe are roadmap adapters on the same framework and are not shown until available.</p>
      </div>
    </>
  );
}
