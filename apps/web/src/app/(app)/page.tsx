'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Info } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useMemo } from 'react';
import { FilterSelect, PageHeader, Segmented, Toolbar } from '@/components/ui/layout';
import { Tooltip } from '@/components/ui/overlays';
import { Banner, Card, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { kw, money, mw, num, pct } from '@/lib/format';
import { useProviders, useTeams, useUrlState } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { rangeFor } from '@/lib/ranges';

type Fmt = 'num' | 'pct' | 'money' | 'watts' | 'kw';
const fmt = (v: unknown, f: Fmt) => (v === null || v === undefined ? '—' : f === 'pct' ? pct(v as number, 1) : f === 'money' ? money(v as string, { compact: Number(v) >= 100000 }) : f === 'watts' ? mw(v as number) : f === 'kw' ? kw(v as number) : num(v as number));

function Metric({ k, label, f = 'num', data, href, snapshot, invert }: { k: string; label?: string; f?: Fmt; data: any; href?: string; snapshot?: boolean; invert?: boolean }) {
  const cur = data.current[k];
  const prev = data.previous?.[k];
  const def = data.definitions[k];
  let delta: number | null = null;
  if (!snapshot && typeof cur !== 'undefined' && cur !== null && prev !== null && prev !== undefined && Number(prev) !== 0) delta = (Number(cur) - Number(prev)) / Math.abs(Number(prev));
  const good = delta === null ? null : invert ? delta < 0 : delta > 0;
  const body = (
    <div className="group flex min-w-0 flex-col gap-1 px-3.5 py-3">
      <div className="flex items-center gap-1 text-xs text-ink-3">
        <span className="truncate">{label ?? def?.label ?? k}</span>
        {def && (
          <Tooltip content={def.definition}>
            <Info className="size-3 shrink-0 text-ink-4 opacity-0 transition-opacity group-hover:opacity-100" />
          </Tooltip>
        )}
      </div>
      <div className="flex items-baseline gap-2">
        <span className="text-xl font-semibold tracking-tight tabular text-ink">{fmt(cur, f)}</span>
        {delta !== null && Number.isFinite(delta) && (
          <span className={cn('inline-flex items-center text-xs tabular', good ? 'text-ok' : 'text-bad')}>
            {delta >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
            {Math.abs(delta * 100).toFixed(0)}%
          </span>
        )}
        {snapshot && <span className="text-2xs text-ink-4">now</span>}
      </div>
    </div>
  );
  return href ? <Link href={href} className="hover:bg-subtle">{body}</Link> : body;
}

function Group({ title, children, cols = 4 }: { title: string; children: React.ReactNode; cols?: number }) {
  return (
    <section className="rounded-lg border border-line bg-surface shadow-card">
      <header className="flex h-8 items-center border-b border-line px-3.5 text-2xs font-medium uppercase tracking-wider text-ink-3">{title}</header>
      <div className={cn('grid divide-x divide-y divide-line [&>*:nth-child(-n+4)]:border-t-0', cols === 4 ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2 lg:grid-cols-3')}>{children}</div>
    </section>
  );
}

function TrendChart({ series }: { series: Array<{ date: string; leads: number; closed_won: number }> }) {
  const max = Math.max(1, ...series.map((s) => s.leads));
  const W = 100 / Math.max(series.length, 1);
  return (
    <div>
      <div className="flex h-40 items-end gap-px">
        {series.map((s) => (
          <Tooltip key={s.date} content={`${s.date}: ${s.leads} leads · ${s.closed_won} closed won`}>
            <div className="relative flex h-full flex-1 items-end" style={{ maxWidth: `${W}%` }}>
              <div className="w-full rounded-t-[2px] bg-ink/15 transition-colors hover:bg-ink/30" style={{ height: `${(s.leads / max) * 100}%` }} />
              {s.closed_won > 0 && <div className="absolute bottom-0 w-full rounded-t-[2px] bg-accent" style={{ height: `${(s.closed_won / max) * 100}%`, minHeight: 3 }} />}
            </div>
          </Tooltip>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-2xs text-ink-4 tabular">
        <span>{series[0]?.date}</span>
        <span className="flex gap-3">
          <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-ink/20" /> Leads</span>
          <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-accent" /> Closed won</span>
        </span>
        <span>{series[series.length - 1]?.date}</span>
      </div>
    </div>
  );
}

function Overview() {
  const { me, can } = useSession();
  const [f, set] = useUrlState({ range: '30d', teamId: '', providerId: '' });
  const range = useMemo(() => rangeFor(f.range), [f.range]);
  const query = { ...range, teamId: f.teamId || undefined, providerId: f.providerId || undefined };
  const { data: teams } = useTeams();
  const { data: providers } = useProviders();
  const dash = useQuery({ queryKey: ['dashboard', query], queryFn: () => api('/reports/dashboard', { query }) });
  const trend = useQuery({ queryKey: ['trend', query], queryFn: () => api<any[]>('/reports/trend', { query }) });
  const sources = useQuery({ queryKey: ['lead-sources-report', query], queryFn: () => api<any[]>('/reports/lead-sources', { query }) });
  const reps = useQuery({ queryKey: ['reps-report', query], queryFn: () => api<any[]>('/reports/rep-performance', { query }) });
  const d = dash.data as any;

  return (
    <>
      <PageHeader title={`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, ${me.firstName}`} subtitle={`${me.organization.name} · ${me.dataScope === 'organization' ? 'All teams' : me.dataScope === 'team' ? 'Your team' : 'Your records'}`} />
      <Toolbar
        right={<span className="text-xs text-ink-4">Compared with the previous {f.range === 'qtd' ? 'quarter-to-date span' : f.range === 'ytd' ? 'year-to-date span' : `${f.range.replace('d', ' days')}`}</span>}
      >
        <Segmented value={f.range} onChange={(v) => set({ range: v })} options={[{ value: '7d', label: '7D' }, { value: '30d', label: '30D' }, { value: '90d', label: '90D' }, { value: 'qtd', label: 'QTD' }, { value: 'ytd', label: 'YTD' }]} />
        {me.dataScope === 'organization' && (
          <FilterSelect label="Team" value={f.teamId} onChange={(v) => set({ teamId: v })}>
            <option value="">All teams</option>
            {teams?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </FilterSelect>
        )}
        <FilterSelect label="Lead provider" value={f.providerId} onChange={(v) => set({ providerId: v })}>
          <option value="">All sources</option>
          {providers?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </FilterSelect>
      </Toolbar>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[1400px] flex-col gap-4 p-3 md:p-5">
          {d?.current.integrationFailures > 0 && can('integrations.read') && (
            <Banner tone="warn" title={`${d.current.integrationFailures} partner submission${d.current.integrationFailures === 1 ? ' needs' : 's need'} attention`} action={<Link href="/settings/integrations/solcertain?status=blocked,dead_letter,retry_scheduled" className="text-sm font-medium underline-offset-2 hover:underline">Review</Link>}>
              Blocked or failing Solcertain events are held safely and will not be lost. Correct the data or retry from the integration page.
            </Banner>
          )}
          {!d ? (
            <div className="grid gap-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-lg" />)}</div>
          ) : (
            <>
              <Group title="Lead acquisition">
                <Metric k="totalLeads" data={d} href="/leads" />
                <Metric k="newLeadsToday" data={d} snapshot href="/leads" />
                <Metric k="unassignedLeads" data={d} snapshot invert href="/leads?unassigned=true" />
                <Metric k="awaitingContact" data={d} snapshot invert href="/leads?awaitingContact=true" />
                <Metric k="contactRate" f="pct" data={d} />
                <Metric k="qualifiedLeads" data={d} />
                <Metric k="appointmentsScheduled" data={d} />
                <Metric k="showRate" f="pct" data={d} />
              </Group>
              <Group title="Sales outcomes">
                <Metric k="appointmentsCompleted" data={d} />
                <Metric k="proposalsIssued" data={d} />
                <Metric k="contractsSigned" data={d} />
                <Metric k="closedWon" data={d} href="/opportunities?view=table&status=won" />
                <Metric k="closedLost" data={d} invert />
                <Metric k="cancellationRate" f="pct" data={d} invert />
                <Metric k="contractedCapacityWatts" f="watts" data={d} />
                <Metric k="avgSystemSizeWatts" f="kw" data={d} />
              </Group>
              {d.financialVisible && (
                <Group title="Contract value — signed, not collected" cols={4}>
                  <Metric k="contractedValue" f="money" data={d} />
                  <Metric k="avgContractValue" f="money" data={d} />
                  <Metric k="pipelineValue" f="money" data={d} snapshot href="/opportunities" />
                  <Metric k="installedValue" f="money" data={d} />
                </Group>
              )}
            </>
          )}
          <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
            <Card title="Leads and closings per day">{trend.data ? <TrendChart series={trend.data} /> : <Skeleton className="h-40" />}</Card>
            <Card title="Lead-source performance" padded={false} action={<Link href="/analytics" className="text-xs text-ink-3 hover:text-ink">Analytics →</Link>}>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-ink-3">
                    <th className="px-3.5 py-2 text-left font-medium">Source</th>
                    <th className="px-2 py-2 text-right font-medium">Leads</th>
                    <th className="px-2 py-2 text-right font-medium">Contact</th>
                    <th className="px-2 py-2 text-right font-medium">Won</th>
                    <th className="px-3.5 py-2 text-right font-medium">Close rate</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.data?.slice(0, 8).map((s) => (
                    <tr key={s.name} className="border-t border-line">
                      <td className={cn('px-3.5 py-1.5', s.providerKey === 'solcertain' && 'font-medium text-accent')}>{s.name}</td>
                      <td className="px-2 py-1.5 text-right tabular">{s.leads}</td>
                      <td className="px-2 py-1.5 text-right tabular text-ink-2">{pct(s.contactRate)}</td>
                      <td className="px-2 py-1.5 text-right tabular">{s.closedWon}</td>
                      <td className="px-3.5 py-1.5 text-right tabular text-ink-2">{pct(s.closeRate, 1)}</td>
                    </tr>
                  ))}
                  {sources.data && !sources.data.length && <tr><td colSpan={5} className="px-3.5 py-6 text-center text-ink-3">No leads in this period.</td></tr>}
                </tbody>
              </table>
            </Card>
          </div>
          <Card title="Representative performance" padded={false}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-ink-3">
                  <th className="px-3.5 py-2 text-left font-medium">Representative</th>
                  <th className="px-2 py-2 text-left font-medium">Team</th>
                  <th className="px-2 py-2 text-right font-medium">Leads</th>
                  <th className="px-2 py-2 text-right font-medium">Contact rate</th>
                  <th className="px-2 py-2 text-right font-medium">Appts done</th>
                  <th className="px-2 py-2 text-right font-medium">Closed won</th>
                  <th className="px-2 py-2 text-right font-medium">Capacity</th>
                  {d?.financialVisible && <th className="px-2 py-2 text-right font-medium">Signed value</th>}
                  <th className="px-3.5 py-2 text-right font-medium">Open deals</th>
                </tr>
              </thead>
              <tbody>
                {reps.data?.map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="px-3.5 py-1.5">{r.name}</td>
                    <td className="px-2 py-1.5 text-ink-3">{r.team ?? '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular">{r.leads_assigned}</td>
                    <td className="px-2 py-1.5 text-right tabular text-ink-2">{pct(r.contact_rate)}</td>
                    <td className="px-2 py-1.5 text-right tabular">{r.appointments_completed}</td>
                    <td className="px-2 py-1.5 text-right tabular font-medium">{r.closed_won}</td>
                    <td className="px-2 py-1.5 text-right tabular text-ink-2">{kw(r.contracted_watts, 1)}</td>
                    {d?.financialVisible && <td className="px-2 py-1.5 text-right tabular">{money(r.contracted_value)}</td>}
                    <td className="px-3.5 py-1.5 text-right tabular">{r.open_deals}</td>
                  </tr>
                ))}
                {reps.data && !reps.data.length && <tr><td colSpan={9} className="px-3.5 py-6 text-center text-ink-3">No activity in this period.</td></tr>}
              </tbody>
            </table>
          </Card>
          {dash.error && <Banner tone="bad" title="Could not load dashboard" />}
          <p className="flex items-center gap-1.5 text-xs text-ink-4"><AlertTriangle className="size-3" /> Contract value figures are signed values before financing fees. Collected and recognized revenue are not tracked in this release.</p>
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Overview />
    </Suspense>
  );
}
