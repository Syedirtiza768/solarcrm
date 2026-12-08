'use client';

import { useQuery } from '@tanstack/react-query';
import { Calendar, CheckCircle2, CheckSquare, FilePen, FileSignature, MoreHorizontal, Pencil, RotateCcw, Trophy, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { DealStatus, ProviderBadge } from '@/components/crm/badges';
import { ActionDialog, AppointmentDialog, ConfirmValue, ContractDialog, OwnerSelect, TaskDialog } from '@/components/crm/dialogs';
import { PartnerSubmissions } from '@/components/crm/partner-submissions';
import { Timeline } from '@/components/crm/timeline';
import { PageHeader } from '@/components/ui/layout';
import { Dialog, Menu, Tooltip } from '@/components/ui/overlays';
import { Badge, Banner, Button, Card, DefList, EmptyState, Field, Input, Select, Skeleton, StagePill } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { address, date, dateTime, kw, money, titleCase } from '@/lib/format';
import { useAction, usePipelines } from '@/lib/hooks';
import { useCan } from '@/lib/session';

export default function OpportunityPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const { data: d, refetch, error } = useQuery({ queryKey: ['deal', id], queryFn: () => api<any>(`/deals/${id}`) });
  const { data: pipelines } = usePipelines();
  const { data: attribution } = useQuery({ queryKey: ['deal', id, 'attribution'], queryFn: () => api<any[]>(`/deals/${id}/attribution`) });
  const [dialog, setDialog] = useState<null | 'won' | 'lost' | 'cancel' | 'contract' | 'sign' | 'edit' | 'task' | 'appt' | 'install'>(null);
  const [editingContract, setEditingContract] = useState<any>(null);
  const [signing, setSigning] = useState<any>(null);
  const move = useAction((stageId: string) => api(`/deals/${id}/transition`, { body: { stageId } }), { success: 'Stage updated', invalidate: [['board'], ['deals']], onSuccess: () => void refetch() });

  if (error) return <EmptyState title="Opportunity unavailable" description={(error as Error).message} />;
  if (!d) return <div className="p-6"><Skeleton className="h-8 w-64" /></div>;

  const stages: any[] = pipelines?.find((p) => p.id === d.pipelineId)?.stages?.filter((s: any) => s.isActive) ?? [];
  const main = stages.filter((s) => !s.isOutcome);
  const outcomes = stages.filter((s) => s.isOutcome && s.semantic !== 'cancelled' && s.semantic !== 'closed_lost');
  const curIdx = main.findIndex((s) => s.id === d.stageId);
  const primary = d.contracts.find((c: any) => c.isPrimary && c.status === 'signed');
  const isWon = d.stage.semantic === 'closed_won';
  const isCancelled = d.stage.semantic === 'cancelled';
  const closedOrDone = isWon || isCancelled || d.status === 'lost';

  return (
    <>
      <PageHeader
        breadcrumb={<Link href="/opportunities" className="hover:text-ink">Opportunities</Link>}
        title={<span className="flex items-center gap-2"><span className="font-mono text-sm font-normal text-ink-3">{d.reference}</span>{d.contact.fullName}<DealStatus status={d.status} /></span>}
        subtitle={`${address(d.property)} · Owner ${d.owner?.fullName ?? 'unassigned'}`}
        actions={
          <>
            {can('tasks.write') && <Button icon={<CheckSquare className="size-3.5" />} onClick={() => setDialog('task')}>Task</Button>}
            {can('appointments.write') && <Button icon={<Calendar className="size-3.5" />} onClick={() => setDialog('appt')}>Appointment</Button>}
            {!isWon && !isCancelled && can('deals.close_won') && (
              <Tooltip content={primary ? undefined : 'Requires a signed primary contract'}>
                <span><Button variant="accent" icon={<Trophy className="size-3.5" />} disabled={!primary} onClick={() => setDialog('won')}>Mark Closed Won</Button></span>
              </Tooltip>
            )}
            <Menu
              trigger={<Button aria-label="More actions" icon={<MoreHorizontal className="size-4" />} />}
              items={[
                { label: 'Edit details', icon: <Pencil />, onSelect: () => setDialog('edit'), disabled: !can('deals.write') },
                ...(!closedOrDone ? [{ label: 'Mark Closed Lost…', icon: <XCircle />, onSelect: () => setDialog('lost'), disabled: !can('deals.transition') }] : []),
                ...(isWon ? [{ label: 'Cancel contract…', icon: <XCircle />, danger: true, onSelect: () => setDialog('cancel'), disabled: !can('deals.cancel') }] : []),
                ...(closedOrDone ? [{ label: isCancelled ? 'Reinstate…' : 'Reopen', icon: <RotateCcw />, onSelect: () => move.mutate(stages.find((s) => s.key === 'contract_pending')?.id ?? main[0]?.id), disabled: !can('deals.reopen') }] : []),
              ]}
            />
          </>
        }
      >
        {/* stage progression */}
        <div className="flex items-center gap-0.5 overflow-x-auto px-5 pb-2.5">
          {main.map((s, i) => {
            const done = curIdx >= 0 && i < curIdx;
            const cur = s.id === d.stageId;
            const clickable = can('deals.transition') && !cur && s.semantic === 'open' && !isCancelled;
            return (
              <button
                key={s.id}
                disabled={!clickable || move.isPending}
                onClick={() => (s.semantic === 'closed_won' ? setDialog('won') : move.mutate(s.id))}
                title={s.name}
                className={cn(
                  'flex h-6 min-w-0 shrink-0 items-center gap-1 rounded px-2 text-xs transition-colors',
                  cur ? 'bg-ink font-medium text-white' : done ? 'bg-ink/10 text-ink-2' : 'bg-subtle text-ink-3',
                  clickable && 'hover:bg-ink/20 hover:text-ink',
                )}
              >
                {done && <CheckCircle2 className="size-3" />}
                {s.name}
              </button>
            );
          })}
          {curIdx < 0 && <span className="ml-2"><StagePill name={d.stage.name} color={d.stage.color} /></span>}
          {!closedOrDone && outcomes.length > 0 && can('deals.transition') && (
            <Menu
              align="start"
              trigger={<button className="ml-1 h-6 shrink-0 rounded border border-dashed border-line-strong px-2 text-xs text-ink-3 hover:bg-subtle">Outcome…</button>}
              items={outcomes.map((s) => ({ label: s.name, onSelect: () => move.mutate(s.id) }))}
            />
          )}
        </div>
      </PageHeader>

      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto max-lg:auto-rows-max lg:grid-cols-[1fr_400px] lg:overflow-hidden">
        <div className="flex min-h-0 flex-col gap-3 p-4 lg:overflow-y-auto">
          {d.integrationStatus === 'needs_correction' && (
            <Banner tone="warn" title="Partner submission blocked">This deal is Solcertain-attributed but required data is missing. Fix the items listed under Partner submissions, then Revalidate.</Banner>
          )}
          {isCancelled && <Banner tone="bad" title={`Cancelled ${dateTime(d.cancelledAt)}`}>{d.cancellationReason} · Original close {dateTime(d.firstClosedWonAt)} is preserved.</Banner>}

          <div className="grid gap-3 md:grid-cols-2">
            <Card title="Deal">
              <DefList
                items={[
                  ['Stage', <StagePill key="s" name={d.stage.name} color={d.stage.color} />],
                  ['Probability', `${d.probability}%`],
                  ['Est. system size', kw(d.estimatedSystemSizeWatts)],
                  can('reports.financial') && ['Est. value', money(d.estimatedValue)],
                  ['Financing', [titleCase(d.financingType), d.financingPartner].filter((x) => x && x !== '—').join(' · ') || '—'],
                  ['Battery', d.includesBattery ? 'Yes' : 'No'],
                  ['Expected close', date(d.expectedCloseDate)],
                  d.lossReason && ['Loss reason', d.lossReason],
                ]}
              />
            </Card>
            <Card title="Closing record">
              <DefList
                items={[
                  ['First Closed Won', d.firstClosedWonAt ? <span className="font-medium">{dateTime(d.firstClosedWonAt)}</span> : 'Not closed'],
                  d.closedWonCount > 1 && ['Times closed', <span key="c">{d.closedWonCount} <span className="text-xs text-ink-3">(re-closes are never re-billed)</span></span>],
                  ['Installed', dateTime(d.installedAt)],
                  ['Cancelled', dateTime(d.cancelledAt)],
                  ['Contracted size', primary ? <span className="font-medium tabular">{kw(primary.systemSizeWatts)} <span className="text-xs text-ink-3">({primary.systemSizeWatts.toLocaleString()} W DC)</span></span> : '—'],
                  ['Signed value', primary ? <span className="font-medium tabular">{money(primary.contractValue, { cents: true })}</span> : '—'],
                ]}
              />
            </Card>
          </div>

          <Card
            title="Contracts"
            padded={false}
            action={can('contracts.write') && !isCancelled && <Button size="xs" icon={<FilePen className="size-3" />} onClick={() => { setEditingContract(null); setDialog('contract'); }}>New contract</Button>}
          >
            {d.contracts.length === 0 && <p className="px-3.5 py-4 text-sm text-ink-3">No contract yet. A signed contract with DC system size and value is required for Closed Won.</p>}
            <table className="w-full text-sm">
              <tbody>
                {d.contracts.map((c: any) => (
                  <tr key={c.id} className="border-b border-line last:border-0">
                    <td className="px-3.5 py-2">
                      <div className="flex items-center gap-2">
                        <Badge tone={c.status === 'signed' ? 'ok' : c.status === 'void' ? 'outline' : 'neutral'}>{titleCase(c.status)}</Badge>
                        {c.isPrimary && <Badge tone="info">Primary</Badge>}
                        {c.amendmentOfId && <Badge tone="outline">Amendment</Badge>}
                      </div>
                    </td>
                    <td className="px-2 py-2 tabular">{kw(c.systemSizeWatts)}</td>
                    <td className="px-2 py-2 tabular">{money(c.contractValue, { cents: true })}</td>
                    <td className="px-2 py-2 text-ink-3">{titleCase(c.financingType)}</td>
                    <td className="px-2 py-2 text-ink-3">{c.signedAt ? `Signed ${date(c.signedAt)}` : `Created ${date(c.createdAt)}`}</td>
                    <td className="px-3.5 py-2 text-right">
                      {can('contracts.write') && ['draft', 'sent'].includes(c.status) && (
                        <span className="inline-flex gap-1">
                          <Button size="xs" variant="ghost" onClick={() => { setEditingContract(c); setDialog('contract'); }}>Edit</Button>
                          <Button size="xs" icon={<FileSignature className="size-3" />} onClick={() => { setSigning(c); setDialog('sign'); }}>Mark signed</Button>
                        </span>
                      )}
                      {can('contracts.write') && c.status === 'signed' && (
                        <Button size="xs" variant="ghost" onClick={async () => { await api(`/contracts/${c.id}/amend`, { body: {} }); toast.success('Amendment draft created'); void refetch(); }}>Amend</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <PartnerSubmissions dealId={id} />

          <Card title="Activity" padded={false}>
            <Timeline path={`/deals/${id}/timeline`} queryKey={['deal', id]} links={{ dealId: id }} />
          </Card>
        </div>

        <div className="flex flex-col gap-3 border-l border-line p-3 lg:overflow-y-auto">
          <Card title="Customer" action={<Link href={`/contacts/${d.contactId}`} className="text-xs text-ink-3 hover:text-ink">360° view →</Link>}>
            <DefList items={[['Name', d.contact.fullName], ['Email', d.contact.email], ['Phone', d.contact.phone], ['Property', d.property ? <Link href={`/properties/${d.property.id}`} className="hover:underline">{address(d.property)}</Link> : <span className="text-warn">No property linked</span>]]} />
          </Card>
          <Card title="Lead source & attribution">
            <DefList
              items={[
                ['Billable provider', <ProviderBadge key="p" provider={d.leadProvider} />],
                d.lead && ['Origin lead', <Link key="l" href={`/leads/${d.lead.id}`} className="hover:underline">{d.lead.provider?.name ?? 'Manual'} · {date(d.lead.acquiredAt)}</Link>],
                d.lead?.campaign && ['Campaign', d.lead.campaign],
              ]}
            />
            {attribution && attribution.filter((a) => !a.superseded_at).length > 1 && (
              <div className="mt-3 space-y-1">
                <div className="text-2xs font-medium uppercase tracking-wider text-ink-4">All sources for this customer</div>
                {attribution.filter((a) => !a.superseded_at).map((a) => (
                  <div key={a.id} className="flex items-center justify-between text-xs">
                    <span>{a.provider_name} <span className="font-mono text-ink-3">{a.external_id ?? ''}</span></span>
                    {a.is_billable ? <Badge tone="accent">Billable · {titleCase(a.model)}</Badge> : <span className="text-ink-4">not billable</span>}
                  </div>
                ))}
              </div>
            )}
          </Card>
          {d.project && (
            <Card title="Solar project" action={<Link href={`/projects/${d.project.id}`} className="text-xs text-ink-3 hover:text-ink">Open →</Link>}>
              <DefList items={[['Project', <span key="r" className="font-mono">{d.project.reference}</span>], ['Stage', <StagePill key="s" name={d.project.stage.name} color={d.project.stage.color} />], ['Coordinator', d.project.coordinator?.fullName], ['Installed', dateTime(d.project.installedAt)]]} />
            </Card>
          )}
          <Card title="Stage history" padded={false}>
            <ol className="divide-y divide-line">
              {d.history.map((h: any) => (
                <li key={h.id} className="px-3.5 py-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span>{h.from_stage_name ? `${h.from_stage_name} → ` : ''}<span className="font-medium">{h.to_stage_name}</span></span>
                    {h.is_first_closed_won && <Badge tone="accent">First close</Badge>}
                  </div>
                  <div className="text-xs text-ink-3">{dateTime(h.changed_at)}{h.changed_by_name?.trim() && ` · ${h.changed_by_name}`}{h.reason && ` · ${h.reason}`}</div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      {/* Business-action dialogs */}
      <ActionDialog
        open={dialog === 'won'}
        onOpenChange={(v) => !v && setDialog(null)}
        title="Mark Closed Won"
        description={d.firstClosedWonAt ? 'This opportunity was closed before. Re-closing is recorded but is not billable to lead partners again.' : 'Closed Won is a formal, audited business event. The closing time below becomes the permanent original close date.'}
        confirmLabel="Confirm Closed Won"
        dateLabel={d.firstClosedWonAt ? undefined : 'Closing date & time'}
        onConfirm={async ({ date: closedAt }) => {
          const r = await api<any>(`/deals/${id}/close-won`, { body: { closedAt }, headers: { 'Idempotency-Key': `close-won-${id}-${d.version}` } });
          toast.success(r.alreadyClosed ? 'Already Closed Won' : 'Closed Won recorded');
          void refetch();
        }}
      >
        {primary && (
          <div className="flex flex-col gap-1.5">
            <ConfirmValue label="Contracted DC size" value={`${kw(primary.systemSizeWatts)} (${primary.systemSizeWatts.toLocaleString()} W)`} />
            <ConfirmValue label="Signed contract value" value={money(primary.contractValue, { cents: true })} />
            <ConfirmValue label="Customer" value={`${d.contact.fullName} · ${d.property?.zip ?? 'no ZIP'}`} />
            {d.leadProvider?.key === 'solcertain' && <Banner tone="info" title="Solcertain billing event">A closed_won event will be sent to Solcertain{d.leadProvider.externalId ? ` for lead ${d.leadProvider.externalId}` : ' once the missing lead ID is added'}.</Banner>}
          </div>
        )}
      </ActionDialog>
      <ActionDialog open={dialog === 'lost'} onOpenChange={(v) => !v && setDialog(null)} title="Mark Closed Lost" confirmLabel="Mark lost" danger reasonLabel="Loss reason" reasonRequired onConfirm={async ({ reason }) => { await api(`/deals/${id}/transition`, { body: { stageKey: 'closed_lost', reason } }); void refetch(); }} />
      <ActionDialog
        open={dialog === 'cancel'}
        onOpenChange={(v) => !v && setDialog(null)}
        title="Cancel contract"
        description={`Original close ${dateTime(d.firstClosedWonAt)} is preserved. Solcertain is notified only for cancellations inside the configured window (default 90 days).`}
        confirmLabel="Record cancellation"
        danger
        dateLabel="Cancellation date & time"
        reasonLabel="Cancellation reason"
        reasonRequired
        onConfirm={async ({ date: cancelledAt, reason }) => {
          await api(`/deals/${id}/cancel`, { body: { reason, cancelledAt }, headers: { 'Idempotency-Key': `cancel-${id}-${d.version}` } });
          toast.success('Cancellation recorded');
          void refetch();
        }}
      />
      <ActionDialog
        open={dialog === 'sign'}
        onOpenChange={(v) => !v && setDialog(null)}
        title="Mark contract signed"
        description="Signed contracts become read-only; later changes are made through amendments."
        confirmLabel="Mark signed"
        dateLabel="Signed at"
        onConfirm={async ({ date: signedAt }) => { await api(`/contracts/${signing.id}/sign`, { body: { signedAt } }); toast.success('Contract signed'); void refetch(); }}
      >
        {signing && <div className="flex flex-col gap-1.5"><ConfirmValue label="DC size" value={kw(signing.systemSizeWatts)} /><ConfirmValue label="Contract value" value={money(signing.contractValue, { cents: true })} /></div>}
      </ActionDialog>
      <ContractDialog open={dialog === 'contract'} onOpenChange={(v) => !v && setDialog(null)} dealId={id} contract={editingContract} onSaved={refetch} />
      <TaskDialog open={dialog === 'task'} onOpenChange={(v) => !v && setDialog(null)} links={{ dealId: id }} onSaved={refetch} />
      <AppointmentDialog open={dialog === 'appt'} onOpenChange={(v) => !v && setDialog(null)} links={{ dealId: id, propertyId: d.propertyId ?? undefined }} onSaved={refetch} />
      <EditDeal open={dialog === 'edit'} onOpenChange={(v) => !v && setDialog(null)} deal={d} onSaved={refetch} />
    </>
  );
}

function EditDeal({ open, onOpenChange, deal, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; deal: any; onSaved: () => void }) {
  const [v, setV] = useState<any>({});
  const val = (k: string, fallback?: any) => (k in v ? v[k] : fallback ?? deal[k] ?? '');
  const save = useAction(
    () => api(`/deals/${deal.id}`, {
      method: 'PATCH',
      body: {
        ...v,
        ...('sizeKw' in v ? { estimatedSystemSizeWatts: v.sizeKw ? Math.round(Number(v.sizeKw) * 1000) : null, sizeKw: undefined } : {}),
        ...('ownerId' in v ? { ownerId: v.ownerId || null } : {}),
        ...('financingType' in v ? { financingType: v.financingType || null } : {}),
        ...('expectedCloseDate' in v ? { expectedCloseDate: v.expectedCloseDate || null } : {}),
      },
    }),
    { success: 'Saved', onSuccess: () => { onOpenChange(false); setV({}); onSaved(); } },
  );
  const bind = (k: string) => ({ value: val(k), onChange: (e: any) => setV((s: any) => ({ ...s, [k]: e.target.value })) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Edit opportunity" width="max-w-xl" footer={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" className="col-span-2"><Input {...bind('name')} /></Field>
        <Field label="Owner"><OwnerSelect value={val('ownerId')} onChange={(o) => setV((s: any) => ({ ...s, ownerId: o }))} /></Field>
        <Field label="Expected close"><Input type="date" {...bind('expectedCloseDate')} /></Field>
        <Field label="Est. size (kW DC)"><Input inputMode="decimal" value={val('sizeKw', deal.estimatedSystemSizeWatts ? deal.estimatedSystemSizeWatts / 1000 : '')} onChange={(e) => setV((s: any) => ({ ...s, sizeKw: e.target.value }))} /></Field>
        <Field label="Est. value (USD)"><Input inputMode="decimal" {...bind('estimatedValue')} /></Field>
        <Field label="Financing"><Select {...bind('financingType')}><option value="">—</option>{['cash', 'loan', 'lease', 'ppa', 'pace', 'other'].map((x) => <option key={x} value={x}>{x.toUpperCase()}</option>)}</Select></Field>
        <Field label="Financing partner"><Input {...bind('financingPartner')} /></Field>
      </div>
    </Dialog>
  );
}
