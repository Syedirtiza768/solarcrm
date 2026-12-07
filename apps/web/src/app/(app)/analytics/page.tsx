'use client';

import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { Suspense, useMemo } from 'react';
import { PageHeader, Segmented, Tabs, TabPanel, Toolbar } from '@/components/ui/layout';
import { Tooltip } from '@/components/ui/overlays';
import { Card, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { kw, money, mw, num, pct } from '@/lib/format';
import { useUrlState } from '@/lib/hooks';
import { rangeFor } from '@/lib/ranges';
import { useSession } from '@/lib/session';

function Th({ children, tip, right = true }: { children: React.ReactNode; tip?: string; right?: boolean }) {
  return (
    <th className={cn('sticky top-0 whitespace-nowrap border-b border-line bg-subtle px-3 py-2 text-xs font-medium text-ink-3', right ? 'text-right' : 'text-left')}>
      <span className="inline-flex items-center gap-1">
        {children}
        {tip && <Tooltip content={tip}><Info className="size-3 text-ink-4" /></Tooltip>}
      </span>
    </th>
  );
}

/** Funnel bar: proportion of leads reaching each step. */
function Funnel({ row }: { row: any }) {
  const steps = [['Leads', row.leads], ['Contacted', row.contacted], ['Qualified', row.qualified], ['Appts', row.appointments], ['Won', row.closedWon], ['Installed', row.installed]] as const;
  return (
    <div className="flex items-end gap-0.5">
      {steps.map(([label, v]) => (
        <Tooltip key={label} content={`${label}: ${v}`}>
          <div className="w-2.5 rounded-sm bg-accent/70" style={{ height: `${Math.max(2, (v / Math.max(row.leads, 1)) * 24)}px` }} />
        </Tooltip>
      ))}
    </div>
  );
}

function AnalyticsPage() {
  const { can } = useSession();
  const fin = can('reports.financial');
  const [f, set] = useUrlState({ range: '90d', groupBy: 'provider', tab: 'sources' });
  const range = useMemo(() => rangeFor(f.range), [f.range]);
  const sources = useQuery({ queryKey: ['analytics-sources', range, f.groupBy], queryFn: () => api<any[]>('/reports/lead-sources', { query: { ...range, groupBy: f.groupBy } }) });
  const reps = useQuery({ queryKey: ['analytics-reps', range], queryFn: () => api<any[]>('/reports/rep-performance', { query: range }), enabled: f.tab === 'reps' });
  const totals = sources.data?.reduce(
    (a, r) => ({ leads: a.leads + r.leads, won: a.won + r.closedWon, installed: a.installed + r.installed, cost: a.cost + Number(r.leadCost ?? 0), value: a.value + Number(r.contractedValue ?? 0), watts: a.watts + r.installedWatts }),
    { leads: 0, won: 0, installed: 0, cost: 0, value: 0, watts: 0 },
  );
  return (
    <>
      <PageHeader title="Analytics" subtitle="Which sources produce installed, profitable customers — not just leads" />
      <Toolbar>
        <Segmented value={f.range} onChange={(v) => set({ range: v })} options={[{ value: '30d', label: '30D' }, { value: '90d', label: '90D' }, { value: 'qtd', label: 'QTD' }, { value: 'ytd', label: 'YTD' }]} />
        {f.tab === 'sources' && <Segmented value={f.groupBy} onChange={(v) => set({ groupBy: v })} options={[{ value: 'provider', label: 'Provider' }, { value: 'source', label: 'Source' }, { value: 'campaign', label: 'Campaign' }]} />}
        <span className="text-xs text-ink-4">Cohort: leads acquired in the period, followed through to installation.</span>
      </Toolbar>
      <Tabs value={f.tab} onValueChange={(tab) => set({ tab })} tabs={[{ value: 'sources', label: 'Lead sources' }, { value: 'reps', label: 'Sales performance' }]}>
        <TabPanel value="sources" className="p-4">
          {totals && (
            <div className="mb-3 grid grid-cols-2 divide-x divide-line rounded-lg border border-line bg-surface shadow-card md:grid-cols-6">
              {[
                ['Leads', num(totals.leads)],
                ['Closed won', num(totals.won)],
                ['Lead-to-close', pct(totals.leads ? totals.won / totals.leads : null, 1)],
                ['Installed capacity', mw(totals.watts)],
                ...(fin ? [['Acquisition spend', money(totals.cost)], ['Return on spend', totals.cost ? `${(totals.value / totals.cost).toFixed(1)}×` : '—']] : []),
              ].map(([k, v]) => (
                <div key={k} className="px-3.5 py-2.5">
                  <div className="text-xs text-ink-3">{k}</div>
                  <div className="text-lg font-semibold tabular">{v}</div>
                </div>
              ))}
            </div>
          )}
          <Card padded={false}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <Th right={false}>{f.groupBy === 'provider' ? 'Provider' : f.groupBy === 'source' ? 'Source' : 'Campaign'}</Th>
                    <Th>Funnel</Th>
                    <Th>Leads</Th>
                    <Th tip="Contacted ÷ leads">Contact</Th>
                    <Th tip="Qualified ÷ leads">Qualify</Th>
                    <Th tip="Leads with a consultation ÷ leads">Appt</Th>
                    <Th tip="Completed ÷ booked consultations">Show</Th>
                    <Th>Won</Th>
                    <Th tip="Closed won ÷ leads">Close</Th>
                    <Th tip="Cancelled ÷ closed won">Cancel</Th>
                    <Th>Installed</Th>
                    {fin && <><Th>Spend</Th><Th>CPL</Th><Th>Cost / appt</Th><Th>Cost / won</Th><Th tip="Spend ÷ installed customers">Cost / install</Th><Th tip="Spend ÷ installed DC watts">$/W installed</Th><Th tip="Signed contract value of won deals">Contracted</Th><Th tip="Contracted value ÷ spend (gross, before COGS)">ROMS</Th></>}
                  </tr>
                </thead>
                <tbody>
                  {sources.isLoading && <tr><td colSpan={20} className="p-4"><Skeleton className="h-24" /></td></tr>}
                  {sources.data?.map((r) => (
                    <tr key={r.name} className="border-b border-line last:border-0 hover:bg-subtle/60">
                      <td className={cn('whitespace-nowrap px-3 py-2', r.providerKey === 'solcertain' && 'font-medium text-accent')}>{r.name}</td>
                      <td className="px-3 py-2"><Funnel row={r} /></td>
                      <td className="px-3 py-2 text-right tabular">{r.leads}</td>
                      <td className="px-3 py-2 text-right tabular">{pct(r.contactRate)}</td>
                      <td className="px-3 py-2 text-right tabular">{pct(r.qualificationRate)}</td>
                      <td className="px-3 py-2 text-right tabular">{pct(r.appointmentRate)}</td>
                      <td className="px-3 py-2 text-right tabular">{pct(r.showRate)}</td>
                      <td className="px-3 py-2 text-right font-medium tabular">{r.closedWon}</td>
                      <td className="px-3 py-2 text-right tabular">{pct(r.closeRate, 1)}</td>
                      <td className="px-3 py-2 text-right tabular">{pct(r.cancellationRate)}</td>
                      <td className="px-3 py-2 text-right tabular">{r.installed}</td>
                      {fin && (
                        <>
                          <td className="px-3 py-2 text-right tabular">{money(r.leadCost)}</td>
                          <td className="px-3 py-2 text-right tabular">{money(r.costPerLead, { cents: true })}</td>
                          <td className="px-3 py-2 text-right tabular">{money(r.costPerAppointment)}</td>
                          <td className="px-3 py-2 text-right tabular">{money(r.costPerClosedDeal)}</td>
                          <td className="px-3 py-2 text-right tabular">{money(r.costPerInstalledCustomer)}</td>
                          <td className="px-3 py-2 text-right tabular">{r.costPerInstalledWatt ? `$${r.costPerInstalledWatt}` : '—'}</td>
                          <td className="px-3 py-2 text-right tabular">{money(r.contractedValue)}</td>
                          <td className="px-3 py-2 text-right tabular">{r.returnOnSpend ? `${r.returnOnSpend.toFixed(1)}×` : '—'}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {fin && <p className="mt-2 text-xs text-ink-4">Revenue-share and fixed-fee providers show spend only when a lead cost is recorded; RevShare liabilities are tracked under Reconciliation. Gross contribution requires installed-cost data (roadmap).</p>}
        </TabPanel>
        <TabPanel value="reps" className="p-4">
          <Card padded={false}>
            <table className="w-full text-sm">
              <thead>
                <tr><Th right={false}>Representative</Th><Th right={false}>Team</Th><Th>Leads</Th><Th>Contact rate</Th><Th>Appts done</Th><Th>Closed won</Th><Th>Capacity</Th>{fin && <Th>Signed value</Th>}<Th>Open deals</Th></tr>
              </thead>
              <tbody>
                {reps.data?.map((r) => (
                  <tr key={r.id} className="border-b border-line last:border-0">
                    <td className="px-3 py-2">{r.name}</td>
                    <td className="px-3 py-2 text-ink-3">{r.team ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular">{r.leads_assigned}</td>
                    <td className="px-3 py-2 text-right tabular">{pct(r.contact_rate)}</td>
                    <td className="px-3 py-2 text-right tabular">{r.appointments_completed}</td>
                    <td className="px-3 py-2 text-right font-medium tabular">{r.closed_won}</td>
                    <td className="px-3 py-2 text-right tabular">{kw(r.contracted_watts, 1)}</td>
                    {fin && <td className="px-3 py-2 text-right tabular">{money(r.contracted_value)}</td>}
                    <td className="px-3 py-2 text-right tabular">{r.open_deals}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </TabPanel>
      </Tabs>
    </>
  );
}

export default function Page() {
  return <Suspense><AnalyticsPage /></Suspense>;
}
