'use client';

import { Badge, type Tone } from '@/components/ui/primitives';
import { Tooltip } from '@/components/ui/overlays';
import { titleCase } from '@/lib/format';

const EVENT_TONE: Record<string, Tone> = {
  delivered: 'ok', pending: 'info', in_flight: 'info', retry_scheduled: 'warn', blocked: 'warn', dead_letter: 'bad', voided: 'neutral',
};
const EVENT_LABEL: Record<string, string> = {
  delivered: 'Delivered', pending: 'Queued', in_flight: 'Sending', retry_scheduled: 'Retrying', blocked: 'Needs correction', dead_letter: 'Failed', voided: 'Voided',
};

export function EventStatus({ status, env }: { status: string; env?: string | null }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone={EVENT_TONE[status] ?? 'neutral'}>{EVENT_LABEL[status] ?? titleCase(status)}</Badge>
      {status === 'delivered' && env === 'mock' && (
        <Tooltip content="Delivered to the local mock receiver — not a Solcertain partner confirmation.">
          <span><Badge tone="outline">mock</Badge></span>
        </Tooltip>
      )}
    </span>
  );
}

const INTEG: Record<string, { tone: Tone; label: string }> = {
  ok: { tone: 'ok', label: 'Partner synced' },
  pending: { tone: 'info', label: 'Partner pending' },
  needs_correction: { tone: 'warn', label: 'Needs correction' },
  failed: { tone: 'bad', label: 'Partner failed' },
};
export function IntegrationStatus({ status }: { status: string }) {
  const s = INTEG[status];
  return s ? <Badge tone={s.tone}>{s.label}</Badge> : null;
}

const LEAD_TONE: Record<string, Tone> = {
  new: 'info', assigned: 'info', contacting: 'neutral', contacted: 'neutral', qualified: 'ok', not_qualified: 'outline', nurture: 'neutral', unresponsive: 'outline', converted: 'accent', duplicate: 'outline',
};
export const LeadStatus = ({ status }: { status: string }) => <Badge tone={LEAD_TONE[status] ?? 'neutral'}>{titleCase(status)}</Badge>;

const DEAL_TONE: Record<string, Tone> = { open: 'neutral', won: 'ok', lost: 'outline', cancelled: 'bad' };
export const DealStatus = ({ status }: { status: string }) => <Badge tone={DEAL_TONE[status] ?? 'neutral'}>{titleCase(status)}</Badge>;

export function ProviderBadge({ provider }: { provider?: { key: string; name: string; externalId?: string | null } | null }) {
  if (!provider) return <span className="text-ink-4">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={provider.key === 'solcertain' ? 'font-medium text-accent' : 'text-ink-2'}>{provider.name}</span>
      {provider.externalId !== undefined && (provider.externalId ? <span className="font-mono text-2xs text-ink-3">{provider.externalId}</span> : <Badge tone="warn">no lead ID</Badge>)}
    </span>
  );
}
