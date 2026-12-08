'use client';

import { useQuery } from '@tanstack/react-query';
import { Download, Receipt, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { EventStatus } from '@/components/crm/badges';
import { FilterSelect, PageHeader, Toolbar } from '@/components/ui/layout';
import { Dialog, Sheet, Tooltip } from '@/components/ui/overlays';
import { Badge, Banner, Button, DefList, EmptyState, Field, Input, Select, Skeleton, Textarea } from '@/components/ui/primitives';
import { api, download } from '@/lib/api';
import { cn } from '@/lib/cn';
import { date, dateTime, kw, money, titleCase } from '@/lib/format';
import { useAction, useProviders, useUrlState } from '@/lib/hooks';
import { useCan } from '@/lib/session';

const RECON_TONE: Record<string, any> = { unreconciled: 'neutral', matched: 'ok', discrepancy: 'warn', disputed: 'bad', resolved: 'ok' };
const LIABILITY_SHORT: Record<string, string> = { pricing_unconfigured: 'n/c', awaiting_installation: 'at install', out_of_range: 'n/e' };
const LIABILITY_HINT: Record<string, string> = {
  pricing_unconfigured: 'Pricing not configured',
  awaiting_installation: 'Billable when installation is confirmed (installed watts × rate)',
  floor_only: 'Minimum at the floor rate — enter the delivery rate for the exact amount',
  out_of_range: 'Installed size outside the eligible range — not billable',
  calculated: 'Installed watts × applied rate',
};
const evtStatus = (s: string) => {
  const [base, env] = s.startsWith('delivered_') ? ['delivered', s.slice(10)] : [s, null];
  return base === 'not_created' ? <span className="text-ink-4">—</span> : <EventStatus status={base} env={env} />;
};

function ReconciliationPage() {
  const can = useCan();
  const [f, set] = useUrlState({ status: '' });
  const [row, setRow] = useState<any>(null);
  const [pricing, setPricing] = useState(false);
  const { data, isLoading, refetch } = useQuery({ queryKey: ['reconciliation', f], queryFn: () => api<{ summary: any; rows: any[] }>('/reconciliation', { query: { providerKey: 'solcertain', status: f.status || undefined } }) });
  const s = data?.summary;
  return (
    <>
      <PageHeader
        title="Solcertain reconciliation"
        subtitle="RevShare liabilities, partner confirmations, invoices and clawbacks per closed deal"
        actions={
          <>
            {can('reconciliation.write') && <Button icon={<Settings2 className="size-3.5" />} onClick={() => setPricing(true)}>Agreement pricing</Button>}
            <Button icon={<Download className="size-3.5" />} onClick={() => download('/reconciliation/export.csv', { providerKey: 'solcertain', status: f.status || undefined }, 'solcertain-reconciliation.csv')}>Export CSV</Button>
          </>
        }
      />
      <Toolbar>
        <FilterSelect label="Reconciliation status" value={f.status} onChange={(status) => set({ status })}>
          <option value="">All statuses</option>
          {['unreconciled', 'matched', 'discrepancy', 'disputed', 'resolved'].map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}
        </FilterSelect>
      </Toolbar>
      <div className="flex-1 overflow-y-auto">
        {s && (
          <div className="flex flex-col gap-3 p-4 pb-0">
            {!s.pricingConfigured && (
              <Banner tone="info" title="RevShare pricing not configured" action={can('reconciliation.write') && <Button size="xs" onClick={() => setPricing(true)}>Configure</Button>}>
                The integration specification does not include Solcertain’s pricing formula, so expected liability is not calculated. Enter the contractual terms when Solcertain confirms them.
              </Banner>
            )}
            {s.deliveredToMockOnly > 0 && <Banner tone="warn" title={`${s.deliveredToMockOnly} closed_won events were delivered to the local mock only`}>Mock acknowledgements are not partner confirmations and must not be used for invoicing.</Banner>}
            <div className="grid grid-cols-2 divide-x divide-line rounded-lg border border-line bg-surface shadow-card md:grid-cols-8">
              {[
                ['Deals', s.deals],
                ['Installed watts', s.installedWatts ? s.installedWatts.toLocaleString() : '0'],
                ['Awaiting install', s.awaitingInstallation],
                ['Expected liability', s.expectedLiability === null ? 'Not configured' : money(s.expectedLiability, { cents: true })],
                ['Invoiced', money(s.invoiced, { cents: true })],
                ['Expected clawbacks', money(s.expectedClawbacks, { cents: true })],
                ['Confirmed by partner', `${s.deliveredToPartner} / ${s.deals}`],
                ['Unreconciled', s.unreconciled],
              ].map(([k, v]) => (
                <div key={k as string} className="px-3.5 py-2.5">
                  <div className="text-xs text-ink-3">{k}</div>
                  <div className="text-base font-semibold tabular">{v}</div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="p-4">
          <div className="overflow-x-auto rounded-lg border border-line bg-surface shadow-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-ink-3">
                  {['Solcertain lead ID', 'Deal', 'Customer', 'Closed', 'Install confirmed', 'Installed W', 'Rate ¢/W', 'Billable', 'Cancellation', 'closed_won', 'Partner event ID', 'Clawback', 'Invoiced', 'Status'].map((h) => (
                    <th key={h} className="whitespace-nowrap border-b border-line bg-subtle px-3 py-2 text-left font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {isLoading && <tr><td colSpan={14} className="p-4"><Skeleton className="h-20" /></td></tr>}
                {data?.rows.map((r) => (
                  <tr key={r.dealUuid} onClick={() => setRow(r)} className="cursor-pointer border-b border-line last:border-0 hover:bg-subtle/60">
                    <td className="px-3 py-2 font-mono text-xs">{r.leadId ?? <Badge tone="warn">missing</Badge>}</td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-xs"><Link href={`/opportunities/${r.dealUuid}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{r.dealId}</Link></td>
                    <td className="whitespace-nowrap px-3 py-2">{r.customerName}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular">{date(r.closedAt)}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular">{r.installedAt ? date(r.installedAt) : <span className="text-ink-4">{r.cancellationStatus === 'cancelled' ? 'Cancelled' : 'Pending'}</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular">{r.installedWatts ? r.installedWatts.toLocaleString() : <span className="text-ink-4">—</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular">{r.rateCentsPerWatt ?? <span className="text-ink-4">—</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular">
                      <Tooltip content={LIABILITY_HINT[r.liabilityStatus]}>
                        <span>{r.expectedLiability != null ? <>{money(r.expectedLiability, { cents: true })}{r.liabilityStatus === 'floor_only' && <span className="ml-1 text-2xs text-warn">min</span>}</> : <span className="text-ink-4">{LIABILITY_SHORT[r.liabilityStatus] ?? '—'}</span>}</span>
                      </Tooltip>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {r.cancellationStatus === 'cancelled' ? (
                        <Tooltip content={r.cancellationEligible ? 'Inside the clawback window — cancellation event sent' : 'Outside the window — recorded internally only'}>
                          <span><Badge tone={r.cancellationEligible ? 'bad' : 'outline'}>{r.cancellationEligible ? 'Eligible' : 'Not eligible'}</Badge></span>
                        </Tooltip>
                      ) : <span className="text-ink-4">—</span>}
                    </td>
                    <td className="px-3 py-2">{evtStatus(r.closedWonEvent.status)}</td>
                    <td className="px-3 py-2 font-mono text-2xs text-ink-3">{r.closedWonEvent.externalEventId ?? '—'}</td>

                    <td className="px-3 py-2">{r.clawbackStatus !== 'none' ? <Badge tone={r.clawbackStatus === 'expected' ? 'warn' : r.clawbackStatus === 'confirmed' ? 'bad' : 'outline'}>{titleCase(r.clawbackStatus)}</Badge> : <span className="text-ink-4">—</span>}</td>
                    <td className="px-3 py-2 text-right tabular">{money(r.invoicedAmount, { cents: true })}</td>
                    <td className="px-3 py-2"><span className="flex items-center gap-1"><Badge tone={RECON_TONE[r.reconciliationStatus]}>{titleCase(r.reconciliationStatus)}</Badge>{r.flags.length > 0 && <Tooltip content={r.flags.map(titleCase).join(', ')}><span><Badge tone="warn">!</Badge></span></Tooltip>}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && data.rows.length === 0 && <EmptyState icon={<Receipt className="size-5" />} title="No Solcertain deals have closed yet" />}
          </div>
        </div>
      </div>
      {row && <ReconSheet row={row} onClose={() => setRow(null)} onSaved={() => { void refetch(); setRow(null); }} />}
      {pricing && <PricingDialog onClose={() => setPricing(false)} onSaved={refetch} />}
    </>
  );
}

function ReconSheet({ row, onClose, onSaved }: { row: any; onClose: () => void; onSaved: () => void }) {
  const can = useCan();
  const [v, setV] = useState({ invoiceNumber: row.invoiceNumber ?? '', invoicedAmount: row.invoicedAmount ?? '', invoicedOn: row.invoicedOn ?? '', clawbackAmount: row.clawbackAmount ?? '', clawbackOn: row.clawbackOn ?? '', status: row.reconciliationStatus, notes: row.reconciliationNotes ?? '' });
  const save = useAction(() => api(`/reconciliation/${row.revenueShareRecordId}`, { method: 'PUT', body: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? null : x])) }), { success: 'Reconciliation saved', onSuccess: onSaved });
  const bind = (k: keyof typeof v) => ({ value: v[k], onChange: (e: any) => setV((s) => ({ ...s, [k]: e.target.value })), disabled: !can('reconciliation.write') });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={`${row.dealId} · ${row.customerName}`} subtitle={`Solcertain lead ${row.leadId ?? '(missing)'}`} actions={can('reconciliation.write') && <Button variant="primary" size="xs" loading={save.isPending} disabled={!row.revenueShareRecordId} onClick={() => save.mutate()}>Save</Button>}>
      <div className="flex flex-col gap-4 p-4">
        <DefList items={[['Original close', dateTime(row.closedAt)], ['Contracted size', kw(row.systemSizeWatts)], ['Installed', dateTime(row.installedAt)], ['Installed watts', row.installedWatts ? `${row.installedWatts.toLocaleString()} W` : '—'], ['Rate applied', row.rateCentsPerWatt ? `${row.rateCentsPerWatt} ¢/W` : '—'], ['Billable amount', row.expectedLiability != null ? money(row.expectedLiability, { cents: true }) : LIABILITY_HINT[row.liabilityStatus]], ['Cancelled', row.cancelledAt ? `${dateTime(row.cancelledAt)} · ${row.cancellationReason ?? ''}` : '—']]} />
        <div className="rounded-md border border-line">
          {[['closed_won', row.closedWonEvent], ['installed', row.installedEvent], ['cancelled', row.cancelledEvent]].map(([k, e]: any) => (
            <div key={k} className="flex items-center justify-between border-b border-line px-3 py-2 text-sm last:border-0">
              <span className="font-mono text-xs">{k}</span>
              <span className="flex items-center gap-2">{evtStatus(e.status)}<span className="font-mono text-2xs text-ink-3">{e.externalEventId ?? ''}</span></span>
            </div>
          ))}
        </div>
        {row.flags.length > 0 && <Banner tone="warn" title="Needs manual review">{row.flags.map(titleCase).join(', ')}. The payload already sent to Solcertain is immutable; agree the adjustment with the partner.</Banner>}
        {!row.revenueShareRecordId && <Banner tone="info" title="No revenue-share record yet">Created when the closed_won event is generated.</Banner>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Invoice number"><Input {...bind('invoiceNumber')} /></Field>
          <Field label="Invoice date"><Input type="date" {...bind('invoicedOn')} /></Field>
          <Field label="Invoiced amount (USD)"><Input inputMode="decimal" {...bind('invoicedAmount')} /></Field>
          <Field label="Expected liability"><Input disabled value={row.liabilityStatus === 'pricing_unconfigured' ? 'Pricing not configured' : money(row.expectedLiability, { cents: true })} /></Field>
          <Field label="Clawback amount (USD)" hint={row.clawbackStatus === 'expected' ? 'Clawback expected for this cancellation' : undefined}><Input inputMode="decimal" {...bind('clawbackAmount')} /></Field>
          <Field label="Clawback date"><Input type="date" {...bind('clawbackOn')} /></Field>
          <Field label="Status" className="col-span-2"><Select {...bind('status')}>{['unreconciled', 'matched', 'discrepancy', 'disputed', 'resolved'].map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</Select></Field>
          <Field label="Notes" className="col-span-2"><Textarea rows={3} {...bind('notes')} /></Field>
        </div>
      </div>
    </Sheet>
  );
}

function PricingDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { data: agreements } = useQuery({ queryKey: ['agreements'], queryFn: () => api<any[]>('/partner-agreements') });
  const { data: providers } = useProviders();
  const a = agreements?.find((x) => x.provider?.key === 'solcertain');
  const [v, setV] = useState<any>(null);
  const cur = v ?? (a ? { pricingModel: a.pricingModel, rate: a.rate ?? '', flatFee: a.flatFee ?? '', minRate: a.minRate ?? '', eligibleMinWatts: a.eligibleMinWatts ?? '', eligibleMaxWatts: a.eligibleMaxWatts ?? '', effectiveFrom: a.effectiveFrom ?? '', notes: a.notes ?? '' } : null);
  const save = useAction(
    () => api(a ? `/partner-agreements/${a.id}` : '/partner-agreements', { method: a ? 'PATCH' : 'POST', body: { ...(a ? {} : { providerId: providers?.find((p) => p.key === 'solcertain')?.id, name: 'Solcertain RevShare Agreement' }), pricingModel: cur.pricingModel, rate: cur.rate || null, flatFee: cur.flatFee || null, minRate: cur.minRate || null, eligibleMinWatts: cur.eligibleMinWatts === '' ? null : Number(cur.eligibleMinWatts), eligibleMaxWatts: cur.eligibleMaxWatts === '' ? null : Number(cur.eligibleMaxWatts), effectiveFrom: cur.effectiveFrom || null, notes: cur.notes || null } }),
    { success: (r: any) => `Pricing saved · ${r.recalculated} liabilities recalculated`, onSuccess: () => { onSaved(); onClose(); } },
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Solcertain agreement pricing" description="Enter only contractually agreed terms. Nothing is assumed by the system." footer={<Button variant="primary" disabled={!cur} loading={save.isPending} onClick={() => save.mutate()}>Save pricing</Button>}>
      {!cur ? <Skeleton className="h-24" /> : (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Pricing model" className="col-span-2">
            <Select value={cur.pricingModel} onChange={(e) => setV({ ...cur, pricingModel: e.target.value })}>
              <option value="unconfigured">Not configured</option>
              <option value="per_installed_watt">Per installed DC watt (billable at installation)</option>
              <option value="per_watt">Per contracted DC watt (billable at close)</option>
              <option value="percent_of_contract">Percent of contract value</option>
              <option value="flat_fee">Flat fee per deal</option>
            </Select>
          </Field>
          {cur.pricingModel === 'per_installed_watt' && (
            <>
              <Field label="Delivery rate (USD per watt)" hint="Leave empty until Solcertain confirms it; the floor is used as a minimum"><Input inputMode="decimal" value={cur.rate} onChange={(e) => setV({ ...cur, rate: e.target.value })} /></Field>
              <Field label="Floor (USD per watt)"><Input inputMode="decimal" value={cur.minRate} onChange={(e) => setV({ ...cur, minRate: e.target.value })} /></Field>
              <Field label="Eligible from (W)"><Input inputMode="numeric" value={cur.eligibleMinWatts} onChange={(e) => setV({ ...cur, eligibleMinWatts: e.target.value })} /></Field>
              <Field label="Eligible to (W)"><Input inputMode="numeric" value={cur.eligibleMaxWatts} onChange={(e) => setV({ ...cur, eligibleMaxWatts: e.target.value })} /></Field>
            </>
          )}
          {(cur.pricingModel === 'per_watt' || cur.pricingModel === 'percent_of_contract') && (
            <Field label={cur.pricingModel === 'per_watt' ? 'USD per watt' : 'Rate (0.05 = 5%)'} className={cn('col-span-2')}><Input inputMode="decimal" value={cur.rate} onChange={(e) => setV({ ...cur, rate: e.target.value })} /></Field>
          )}
          {cur.pricingModel === 'flat_fee' && <Field label="Fee per deal (USD)" className="col-span-2"><Input inputMode="decimal" value={cur.flatFee} onChange={(e) => setV({ ...cur, flatFee: e.target.value })} /></Field>}
          <Field label="Effective from"><Input type="date" value={cur.effectiveFrom} onChange={(e) => setV({ ...cur, effectiveFrom: e.target.value })} /></Field>
          <Field label="Notes / contract reference" className="col-span-2"><Textarea rows={2} value={cur.notes} onChange={(e) => setV({ ...cur, notes: e.target.value })} /></Field>
        </div>
      )}
    </Dialog>
  );
}

export default function Page() {
  return <Suspense><ReconciliationPage /></Suspense>;
}
