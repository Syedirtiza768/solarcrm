'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Ban, Check, Link2, Phone, PhoneMissed, PhoneOff, Voicemail, X } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { LeadStatus } from '@/components/crm/badges';
import { ActionDialog, OwnerSelect } from '@/components/crm/dialogs';
import { Timeline } from '@/components/crm/timeline';
import { PageHeader } from '@/components/ui/layout';
import { Dialog, Menu } from '@/components/ui/overlays';
import { Badge, Banner, Button, Card, DefList, EmptyState, Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { address, date, dateTime, money, relative, titleCase } from '@/lib/format';
import { useAction, useProviders } from '@/lib/hooks';
import { useCan } from '@/lib/session';

export default function LeadPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const router = useRouter();
  const { data: l, refetch, error } = useQuery({ queryKey: ['lead', id], queryFn: () => api<any>(`/leads/${id}`) });
  const [disq, setDisq] = useState(false);
  const [refOpen, setRefOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [owner, setOwner] = useState('');
  const after = { invalidate: [['leads'], ['lead', id]], onSuccess: () => void refetch() };
  const attempt = useAction((outcome: string) => api(`/leads/${id}/attempts`, { body: { outcome, channel: 'phone' } }), { success: 'Attempt logged', ...after });
  const qualify = useAction(() => api(`/leads/${id}/qualify`, { body: { qualified: true } }), { success: 'Lead qualified', ...after });
  const status = useAction((s: string) => api(`/leads/${id}/status`, { body: { status: s } }), { success: 'Status updated', ...after });
  const convert = useAction(() => api<any>(`/leads/${id}/convert`, { body: {}, headers: { 'Idempotency-Key': `convert-${id}` } }), { success: 'Opportunity created', onSuccess: (d) => router.push(`/opportunities/${d.id}`) });
  const assign = useAction(() => api('/leads/assign', { body: { ids: [id], ownerId: owner || null } }), { success: 'Lead assigned', ...after, onSuccess: () => { setAssignOpen(false); void refetch(); } });

  if (error) return <EmptyState title="Lead unavailable" description={(error as Error).message} />;
  if (!l) return <div className="p-6"><Skeleton className="h-8 w-64" /></div>;
  const closed = ['converted', 'not_qualified', 'duplicate'].includes(l.status);
  const isSolcertain = l.provider?.key === 'solcertain';
  const missingId = isSolcertain && !l.externalReferences.some((r: any) => r.provider_key === 'solcertain');

  return (
    <>
      <PageHeader
        breadcrumb={<Link href="/leads" className="hover:text-ink">Leads</Link>}
        title={<span className="flex items-center gap-2">{l.contact.fullName} <LeadStatus status={l.status} /></span>}
        subtitle={`${l.provider?.name ?? 'Manual entry'} · acquired ${dateTime(l.acquiredAt)}`}
        actions={
          <>
            {!closed && can('leads.write') && (
              <Menu
                trigger={<Button icon={<Phone className="size-3.5" />} disabled={l.contact.doNotContact}>Log attempt</Button>}
                items={[
                  { label: 'Contacted', icon: <Phone />, onSelect: () => attempt.mutate('contacted') },
                  { label: 'No answer', icon: <PhoneMissed />, onSelect: () => attempt.mutate('no_answer') },
                  { label: 'Left voicemail', icon: <Voicemail />, onSelect: () => attempt.mutate('left_voicemail') },
                  { label: 'Wrong number', icon: <PhoneOff />, onSelect: () => attempt.mutate('wrong_number') },
                ]}
              />
            )}
            {!closed && can('leads.write') && (
              <Menu
                trigger={<Button>Status</Button>}
                items={[
                  { label: 'Qualify', icon: <Check />, onSelect: () => qualify.mutate(), disabled: l.status === 'qualified' },
                  { label: 'Disqualify…', icon: <X />, onSelect: () => setDisq(true) },
                  'separator',
                  { label: 'Move to nurture', onSelect: () => status.mutate('nurture') },
                  { label: 'Mark unresponsive', onSelect: () => status.mutate('unresponsive') },
                  { label: 'Mark duplicate', icon: <Ban />, onSelect: () => status.mutate('duplicate') },
                ]}
              />
            )}
            {l.dealId ? (
              <Button variant="primary" icon={<ArrowRight className="size-3.5" />} onClick={() => router.push(`/opportunities/${l.dealId}`)}>Open opportunity</Button>
            ) : (
              can('leads.convert') && !closed && <Button variant="primary" loading={convert.isPending} onClick={() => convert.mutate()}>Convert to opportunity</Button>
            )}
          </>
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto max-lg:auto-rows-max lg:grid-cols-[1fr_380px] lg:overflow-hidden">
        <div className="min-h-0 bg-surface lg:overflow-y-auto">
          {missingId && (
            <div className="p-4 pb-0">
              <Banner tone="warn" title="Solcertain lead ID missing" action={can('leads.write') && <Button size="xs" onClick={() => setRefOpen(true)}>Add lead ID</Button>}>
                Solcertain billing events for this customer will be held until the original lead ID is recorded.
              </Banner>
            </div>
          )}
          {l.possibleDuplicate && (
            <div className="p-4 pb-0">
              <Banner tone="warn" title="Possible duplicate contact" action={can('contacts.merge') && <Link href={`/contacts/duplicates?contact=${l.contactId}`} className="text-sm font-medium hover:underline">Review</Link>}>
                Another contact shares this phone number. Review before converting to avoid double attribution.
              </Banner>
            </div>
          )}
          <div className="flex h-9 items-center border-b border-line px-4 text-xs font-semibold uppercase tracking-wider text-ink-3">Activity</div>
          <Timeline path={`/contacts/${l.contactId}/timeline`} queryKey={['lead', id]} links={{ leadId: id }} />
        </div>
        <div className="flex flex-col gap-3 border-l border-line p-3 lg:overflow-y-auto">
          <Card title="Contact" action={<Link href={`/contacts/${l.contactId}`} className="text-xs text-ink-3 hover:text-ink">Open →</Link>}>
            <DefList items={[['Email', l.contact.email], ['Phone', l.contact.phone], ['Do not contact', l.contact.doNotContact ? <Badge tone="bad">Yes</Badge> : 'No'], ['Property', address(l.property)]]} />
          </Card>
          <Card title="Qualification">
            <DefList
              items={[
                ['Owner', <span className="flex items-center gap-2">{l.owner?.fullName ?? <span className="text-warn">Unassigned</span>}{can('leads.assign') && <button className="text-xs text-ink-3 hover:text-ink" onClick={() => { setOwner(l.ownerId ?? ''); setAssignOpen(true); }}>Change</button>}</span>],
                ['Contact attempts', `${l.contactAttempts}${l.lastContactAttemptAt ? ` · last ${relative(l.lastContactAttemptAt)}` : ''}`],
                ['First contacted', dateTime(l.firstContactedAt)],
                ['Qualified', dateTime(l.qualifiedAt)],
                ['Score', l.score ?? '—'],
                l.disqualificationReason && ['Disqualified', l.disqualificationReason],
              ]}
            />
          </Card>
          <Card title="Source & attribution" action={can('leads.write') && <Button size="xs" variant="ghost" icon={<Link2 className="size-3" />} onClick={() => setRefOpen(true)}>Add ID</Button>}>
            <DefList
              items={[
                ['Provider', l.provider?.name ?? 'Manual'],
                ['Source', l.source?.name],
                ['Campaign', l.campaign],
                ['UTM', Object.keys(l.utm ?? {}).length ? Object.entries(l.utm).map(([k, v]) => `${k}=${v}`).join(' · ') : null],
                can('reports.financial') && ['Lead cost', money(l.leadCost, { cents: true })],
                ['Acquisition model', titleCase(l.acquisitionModel)],
              ]}
            />
            <div className="mt-3 text-2xs font-medium uppercase tracking-wider text-ink-4">External lead IDs (immutable)</div>
            {l.externalReferences.length === 0 && <p className="mt-1 text-sm text-ink-3">None recorded.</p>}
            {l.externalReferences.map((r: any) => (
              <div key={r.id} className="mt-1.5 flex items-center justify-between rounded-md border border-line bg-subtle px-2.5 py-1.5 text-sm">
                <span>{r.provider_name}</span>
                <span className="font-mono text-xs">{r.external_id}</span>
              </div>
            ))}
          </Card>
          <Card title="Assignment history" padded={false}>
            {l.assignments.length === 0 && <p className="px-3.5 py-3 text-sm text-ink-3">Never assigned.</p>}
            {l.assignments.map((a: any) => (
              <div key={a.id} className="border-b border-line px-3.5 py-2 text-sm last:border-0">
                <div>{a.assigned_to?.trim() || 'Unassigned'} <span className="text-ink-3">· {titleCase(a.method)}</span></div>
                <div className="text-xs text-ink-3">{date(a.created_at)}{a.assigned_by?.trim() && ` by ${a.assigned_by}`}</div>
              </div>
            ))}
          </Card>
        </div>
      </div>
      <ActionDialog open={disq} onOpenChange={setDisq} title="Disqualify lead" confirmLabel="Disqualify" danger reasonLabel="Reason" reasonRequired onConfirm={async ({ reason }) => { await api(`/leads/${id}/qualify`, { body: { qualified: false, reason } }); void refetch(); }} />
      <ExternalRefDialog open={refOpen} onOpenChange={setRefOpen} leadId={id} defaultProvider={l.providerId} onSaved={refetch} />
      <Dialog open={assignOpen} onOpenChange={setAssignOpen} title="Assign lead" footer={<Button variant="primary" loading={assign.isPending} onClick={() => assign.mutate()}>Assign</Button>}>
        <OwnerSelect value={owner} onChange={setOwner} />
      </Dialog>
    </>
  );
}

function ExternalRefDialog({ open, onOpenChange, leadId, defaultProvider, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; leadId: string; defaultProvider: string | null; onSaved: () => void }) {
  const { data: providers } = useProviders();
  const [providerId, setProvider] = useState(defaultProvider ?? '');
  const [externalId, setExt] = useState('');
  const save = useAction(() => api(`/leads/${leadId}/external-references`, { body: { providerId: providerId || defaultProvider, externalId } }), {
    success: 'Lead ID recorded — partner submissions are re-validated automatically',
    onSuccess: () => { onOpenChange(false); setExt(''); onSaved(); },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add provider lead ID" description="External IDs can be added but never edited, so attribution history stays intact. Double-check before saving." footer={<Button variant="primary" disabled={!externalId.trim()} loading={save.isPending} onClick={() => save.mutate()}>Save lead ID</Button>}>
      <div className="flex flex-col gap-3">
        <Field label="Provider">
          <Select value={providerId || defaultProvider || ''} onChange={(e) => setProvider(e.target.value)}>
            <option value="">Select…</option>
            {providers?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="Original lead ID"><Input className="font-mono" value={externalId} onChange={(e) => setExt(e.target.value)} placeholder="lp_9f3e21" /></Field>
      </div>
    </Dialog>
  );
}
