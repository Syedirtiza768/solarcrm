'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, Copy, Download, KeyRound, PlugZap, RefreshCw, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { toast } from 'sonner';
import { EventStatus } from '@/components/crm/badges';
import { ActionDialog } from '@/components/crm/dialogs';
import { DataTable, type Column } from '@/components/ui/data-table';
import { FilterSelect, PageHeader, Tabs, TabPanel, Toolbar } from '@/components/ui/layout';
import { Dialog, Sheet } from '@/components/ui/overlays';
import { Badge, Banner, Button, Card, DefList, Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { api, download } from '@/lib/api';
import { cn } from '@/lib/cn';
import { dateTime, relative, titleCase } from '@/lib/format';
import { useAction, useUrlState, type Paged } from '@/lib/hooks';
import { useCan } from '@/lib/session';

function IntegrationPage() {
  const { provider } = useParams<{ provider: string }>();
  const can = useCan();
  const [f, set] = useUrlState({ tab: 'events', status: '', stage: '', page: '1' });
  const ov = useQuery({ queryKey: ['integration', provider, 'overview'], queryFn: () => api<any>(`/integrations/connections/${provider}`) });
  const events = useQuery({
    queryKey: ['integration', provider, 'events', f.status, f.stage, f.page],
    queryFn: () => api<Paged<any>>(`/integrations/connections/${provider}/events`, { query: { status: f.status || undefined, stage: f.stage || undefined, page: f.page, pageSize: 50 } }),
    refetchInterval: 15_000,
  });
  const [eventId, setEventId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<any>(null);
  const refresh = () => { void ov.refetch(); void events.refetch(); };
  const toggle = useAction((enabled: boolean) => api(`/integrations/connections/${provider}/enabled`, { body: { enabled } }), { success: (r: any) => (r.connection.status === 'active' ? 'Integration enabled — queued events will be delivered' : 'Integration paused — events are recorded but held'), onSuccess: refresh });
  const test = useAction(() => api(`/integrations/connections/${provider}/test`, { method: 'POST' }), { onSuccess: (r) => setTestResult(r) });

  if (ov.error) return <div className="p-6"><Banner tone="bad" title={(ov.error as Error).message} /></div>;
  const o = ov.data;
  if (!o) return <div className="p-6"><Skeleton className="h-8 w-64" /></div>;
  const c = o.connection;
  const st = o.stats;

  const columns: Column<any>[] = [
    { key: 'deal', header: 'Deal', cell: (e) => <span><span className="font-mono text-xs">{e.dealReference}</span> <span className="text-ink-2">{e.dealName}</span></span> },
    { key: 'stage', header: 'Stage', cell: (e) => <span className="font-mono text-xs">{e.eventKey}</span> },
    { key: 'status', header: 'Status', cell: (e) => <EventStatus status={e.status} env={e.deliveredEnvironment} /> },
    { key: 'lead', header: 'lead_id', cell: (e) => <span className="font-mono text-xs text-ink-2">{(e.payload as any)?.lead_id ?? '—'}</span> },
    { key: 'attempts', header: 'Attempts', align: 'right', cell: (e) => e.attemptCount },
    { key: 'ext', header: 'Partner event ID', cell: (e) => <span className="font-mono text-2xs text-ink-3">{e.externalEventId ?? '—'}</span> },
    { key: 'error', header: 'Last error', cell: (e) => <span className="block max-w-56 truncate text-xs text-bad">{e.status === 'blocked' ? e.validationErrors.map((v: any) => v.field).join(', ') : e.lastError ?? ''}</span> },
    { key: 'when', header: 'Updated', align: 'right', cell: (e) => <span className="text-ink-3">{relative(e.updatedAt)}</span> },
  ];

  return (
    <>
      <PageHeader
        breadcrumb={<Link href="/settings/integrations" className="hover:text-ink">Settings · Integrations</Link>}
        title={<span className="flex items-center gap-2">{c.name}<Badge tone={c.status === 'active' ? 'ok' : 'neutral'}>{c.status === 'active' ? 'Enabled' : 'Paused'}</Badge><Badge tone={c.environment === 'production' ? 'accent' : c.environment === 'sandbox' ? 'info' : 'outline'}>{c.environment.toUpperCase()}</Badge></span>}
        subtitle={<span className="font-mono">{o.endpoint.url ?? 'endpoint not configured'}</span>}
        actions={
          <>
            {can('integrations.manage') && <Button icon={<PlugZap className="size-3.5" />} loading={test.isPending} onClick={() => test.mutate()}>Test connection</Button>}
            <Button icon={<Download className="size-3.5" />} onClick={() => download(`/integrations/connections/${provider}/events.csv`, undefined, `${provider}-events.csv`)}>Export</Button>
            {c.deliveryMethod === 'pull' ? (
              <Badge tone="info">Delivery: Solcertain polls the pull API</Badge>
            ) : (
              can('integrations.manage') && (c.status === 'active'
                ? <Button variant="danger" loading={toggle.isPending} onClick={() => toggle.mutate(false)}>Pause delivery</Button>
                : <Button variant="primary" loading={toggle.isPending} onClick={() => toggle.mutate(true)}>Enable delivery</Button>)
            )}
          </>
        }
      />
      {c.environment === 'mock' && (
        <div className="px-5 pt-3"><Banner tone="warn" title="Mock mode — no data is sent to Solcertain">Events go to the local development receiver. Its acknowledgements are labelled mock and never count as partner confirmations. Configure the sandbox URL and test key when Solcertain provides them.</Banner></div>
      )}
      {o.endpoint.productionLocked && <div className="px-5 pt-3"><Banner tone="bad" title="Production delivery locked on this server">Set SOLCERTAIN_ALLOW_PRODUCTION=true only after production credentials are received and authorized.</Banner></div>}
      {testResult && (
        <div className="px-5 pt-3">
          <Banner tone={testResult.ok ? 'ok' : 'bad'} title={testResult.ok ? 'Connection checks passed' : 'Connection checks failed'} action={<button className="text-xs" onClick={() => setTestResult(null)}>Dismiss</button>}>
            <ul className="mt-1 space-y-0.5 text-xs">{testResult.checks.map((ch: any) => <li key={ch.name}>{ch.ok ? '✓' : '✗'} {ch.name}: {ch.detail}</li>)}</ul>
            <div className="mt-1 text-xs">The specification has no test endpoint, so no event is sent during a test.</div>
          </Banner>
        </div>
      )}
      <div className="grid grid-cols-3 gap-px border-b border-line bg-line md:grid-cols-9">
        {[
          ['Closed won', st.closed_won],
          ['Installed', st.installed],
          ['Cancelled', st.cancelled],
          ['Delivered', st.delivered],
          ['Pending', st.pending],
          ['Needs correction', st.blocked, st.blocked > 0 ? 'text-warn' : ''],
          ['Failed', st.failed, st.failed > 0 ? 'text-bad' : ''],
          ['Retry attempts', st.retry_attempts],
          ['Last success', st.last_success_at ? relative(st.last_success_at) : '—'],
        ].map(([k, v, cls]) => (
          <div key={k as string} className="bg-surface px-4 py-2.5">
            <div className="text-xs text-ink-3">{k}</div>
            <div className={cn('text-base font-semibold tabular', cls as string)}>{v}</div>
          </div>
        ))}
      </div>
      {st.last_failure && <div className="border-b border-line bg-bad-soft/40 px-5 py-1.5 text-xs text-bad">Last failure {relative(st.last_failure.started_at)} · {st.last_failure.event_key} · {st.last_failure.response_status ? `HTTP ${st.last_failure.response_status}` : st.last_failure.error}</div>}
      <Tabs value={f.tab} onValueChange={(tab) => set({ tab })} tabs={[{ value: 'events', label: 'Event history', count: events.data?.meta.total }, { value: 'config', label: 'Configuration' }, { value: 'inbound', label: 'Inbound leads' }, { value: 'pull', label: 'Pull API' }]}>
        <TabPanel value="events" className="flex flex-col">
          <Toolbar>
            <FilterSelect label="Status" value={f.status} onChange={(status) => set({ status })}>
              <option value="">Any status</option>
              <option value="blocked,dead_letter,retry_scheduled">Needs attention</option>
              {['blocked', 'pending', 'retry_scheduled', 'delivered', 'dead_letter', 'voided'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
            </FilterSelect>
            <FilterSelect label="Stage" value={f.stage} onChange={(stage) => set({ stage })}>
              <option value="">Any stage</option>
              {['closed_won', 'installed', 'cancelled'].map((s) => <option key={s}>{s}</option>)}
            </FilterSelect>
          </Toolbar>
          <DataTable columns={columns} rows={events.data?.data} loading={events.isLoading} meta={events.data?.meta} onPage={(p) => set({ page: String(p) })} onRowClick={(e) => setEventId(e.id)} dense />
        </TabPanel>
        <TabPanel value="config"><ConfigTab o={o} onSaved={refresh} /></TabPanel>
        <TabPanel value="inbound"><InboundTab connectionId={c.id} provider={provider} /></TabPanel>
        <TabPanel value="pull"><PullTab connection={c} provider={provider} onSaved={refresh} /></TabPanel>
      </Tabs>
      {eventId && <EventSheet id={eventId} onClose={() => setEventId(null)} onChanged={refresh} />}
    </>
  );
}

function EventSheet({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const { data, refetch } = useQuery({ queryKey: ['integration', 'event', id], queryFn: () => api<any>(`/integrations/events/${id}`) });
  const [voiding, setVoiding] = useState(false);
  const after = { onSuccess: () => { void refetch(); onChanged(); } };
  const retry = useAction(() => api(`/integrations/events/${id}/retry`, { method: 'POST' }), { success: 'Queued with the original payload', ...after });
  const revalidate = useAction(() => api<any>(`/integrations/events/${id}/revalidate`, { method: 'POST' }), { success: (e: any) => (e.status === 'pending' ? 'Valid — queued for delivery' : 'Still invalid'), ...after });
  const e = data?.event;
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      width="w-[640px]"
      title={e ? `${e.eventKey} · ${(e.payload as any)?.deal_id ?? ''}` : 'Event'}
      subtitle={e && <span className="flex items-center gap-2"><EventStatus status={e.status} env={e.deliveredEnvironment} /> sequence {e.sequence} · {e.attemptCount} attempts</span>}
      actions={e && (
        <>
          {e.status === 'blocked' && !e.firstAttemptAt && can('deals.write') && <Button size="xs" icon={<RefreshCw className="size-3" />} loading={revalidate.isPending} onClick={() => revalidate.mutate()}>Revalidate</Button>}
          {['retry_scheduled', 'dead_letter', 'pending'].includes(e.status) && can('integrations.events.retry') && <Button size="xs" variant="primary" icon={<RotateCcw className="size-3" />} loading={retry.isPending} onClick={() => retry.mutate()}>{e.status === 'dead_letter' ? 'Replay' : 'Retry now'}</Button>}
          {!['delivered', 'in_flight', 'voided'].includes(e.status) && can('integrations.manage') && can('integrations.events.retry') && <Button size="xs" variant="danger" icon={<Trash2 className="size-3" />} onClick={() => setVoiding(true)}>Void</Button>}
        </>
      )}
    >
      {!data ? <div className="p-4"><Skeleton className="h-40" /></div> : (
        <div className="flex flex-col gap-4 p-4">
          {e.status === 'blocked' && <Banner tone="warn" title="Blocked — not sent">{e.validationErrors.map((v: any) => <div key={v.field}><span className="font-mono text-xs">{v.field}</span>: {v.message}</div>)}{e.dealId && <Link href={`/opportunities/${e.dealId}`} className="mt-1 inline-block text-sm font-medium hover:underline">Open the deal to correct it →</Link>}</Banner>}
          <DefList items={[['Created', dateTime(e.createdAt)], ['Delivered', dateTime(e.deliveredAt)], ['Environment', e.deliveredEnvironment ?? '—'], ['Partner event ID', <span key="x" className="font-mono">{e.externalEventId ?? '—'}</span>], ['Next attempt', e.status === 'retry_scheduled' ? dateTime(e.nextAttemptAt) : '—'], ['Payload hash', <span key="h" className="font-mono text-2xs">{e.payloadHash?.slice(0, 16) ?? '—'}</span>]]} />
          <div>
            <div className="mb-1 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-ink-3">Payload snapshot<button className="flex items-center gap-1 text-ink-3 hover:text-ink" onClick={() => { void navigator.clipboard.writeText(JSON.stringify(e.payload, null, 2)); toast.success('Copied'); }}><Copy className="size-3" /> Copy</button></div>
            <pre className="overflow-x-auto rounded-md border border-line bg-subtle p-3 font-mono text-xs leading-relaxed">{e.payload ? JSON.stringify(e.payload, null, 2) : '— not built (validation failed) —'}</pre>
            <p className="mt-1 text-xs text-ink-4">Immutable after the first attempt; retries resend exactly this body.</p>
          </div>
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-3">Delivery attempts</div>
            {data.attempts.length === 0 && <p className="text-sm text-ink-3">No attempts yet.</p>}
            <ol className="flex flex-col gap-2">
              {data.attempts.map((a: any) => (
                <li key={a.id} className="rounded-md border border-line p-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">#{a.attemptNumber} · {titleCase(a.outcome)}</span>
                    <span className="text-ink-3">{dateTime(a.startedAt)} · {a.durationMs ?? 0} ms</span>
                  </div>
                  <div className="mt-1 font-mono text-ink-3">POST {a.requestUrl} → {a.responseStatus ?? a.error}</div>
                  {a.responseBody && <pre className="mt-1 max-h-24 overflow-auto rounded bg-subtle p-1.5 font-mono text-2xs">{a.responseBody}</pre>}
                  {a.requestHeaders?.Authorization && <div className="mt-1 text-2xs text-ink-4">Authorization: {a.requestHeaders.Authorization}</div>}
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
      <ActionDialog open={voiding} onOpenChange={setVoiding} title="Void event" description="A voided event is never sent. Use only for events created in error (e.g. wrong attribution). This is audited and cannot be undone." confirmLabel="Void event" danger reasonLabel="Reason" reasonRequired onConfirm={async ({ reason }) => { await api(`/integrations/events/${id}/void`, { body: { reason } }); onChanged(); onClose(); }} />
    </Sheet>
  );
}

function ConfigTab({ o, onSaved }: { o: any; onSaved: () => void }) {
  const can = useCan();
  const c = o.connection;
  const [v, setV] = useState({ environment: c.environment, sandboxEndpointUrl: c.sandboxEndpointUrl ?? '', cancellationWindowDays: String(o.settings.cancellationWindowDays), cancellationWindowMode: o.settings.cancellationWindowMode, cancellationWindowAnchor: o.settings.cancellationWindowAnchor ?? 'closed_at',
    endpointUrl: o.settings.endpointUrl ?? '', payloadFormat: o.settings.payloadFormat ?? 'revshare', authMode: o.settings.authMode ?? 'bearer', signatureHeader: o.settings.signatureHeader ?? 'X-Signature',
    signatureFormat: o.settings.signatureFormat ?? 'sha256=hex', signatureTimestampHeader: o.settings.signatureTimestampHeader ?? '' });
  const hmac = v.authMode === 'hmac_sha256';
  const [keyEnv, setKeyEnv] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const save = useAction(
    () => api(`/integrations/connections/${c.id}`, { method: 'PATCH', body: { environment: v.environment, sandboxEndpointUrl: v.sandboxEndpointUrl || null, settings: {
      cancellationWindowDays: Number(v.cancellationWindowDays), cancellationWindowMode: v.cancellationWindowMode, cancellationWindowAnchor: v.cancellationWindowAnchor,
      endpointUrl: v.endpointUrl.trim() || null, payloadFormat: v.payloadFormat, authMode: v.authMode, signatureHeader: v.signatureHeader.trim(), signatureFormat: v.signatureFormat,
      signatureTimestampHeader: v.signatureTimestampHeader.trim() || null,
    } } }),
    { success: 'Configuration saved', onSuccess: onSaved },
  );
  const setKey = useAction(() => api(`/integrations/connections/${c.id}/credentials`, { method: 'PUT', body: { environment: keyEnv, kind: 'api_key', secret } }), {
    success: (r: any) => (r.rotated ? `${hmac ? 'Signing secret' : 'API key'} rotated — previous one deactivated` : `${hmac ? 'Signing secret' : 'API key'} saved`),
    onSuccess: () => { setKeyEnv(null); setSecret(''); onSaved(); },
  });
  const editable = can('integrations.manage');
  return (
    <div className="grid gap-4 p-5 xl:grid-cols-2">
      <Card title="Endpoint & environment" action={editable && <Button size="xs" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
        <div className="grid gap-3">
          <Field label="Environment" hint="Stay in mock or sandbox until production credentials are received and authorized.">
            <Select disabled={!editable} value={v.environment} onChange={(e) => setV({ ...v, environment: e.target.value })}>
              <option value="mock">Mock (local receiver)</option>
              <option value="sandbox">Sandbox</option>
              <option value="production" disabled={!o.productionAllowedOnServer}>Production{o.productionAllowedOnServer ? '' : ' (locked on server)'}</option>
            </Select>
          </Field>
          <Field label="Sandbox endpoint URL" hint="Provided by Solcertain. Must be HTTPS.">
            <Input disabled={!editable} className="font-mono" value={v.sandboxEndpointUrl} onChange={(e) => setV({ ...v, sandboxEndpointUrl: e.target.value })} placeholder="https://sandbox.solcertain.com/v1/partner/revshare/events" />
          </Field>
          <Field label="Production endpoint" hint="Leave blank for the server default. Use the partner-specific URL Solcertain gives you, e.g. …/partner/webhooks/custom/<installer>.">
            <Input disabled={!editable} className="font-mono" value={v.endpointUrl} onChange={(e) => setV({ ...v, endpointUrl: e.target.value })} placeholder="https://api.solcertain.com/v1/partner/revshare/events" />
          </Field>
          <Field label="Payload format" hint="Match the document Solcertain gave you for this endpoint. The custom-CRM webhook has no cancellation event, so cancellations are held for you to report.">
            <Select disabled={!editable} value={v.payloadFormat} onChange={(e) => setV({ ...v, payloadFormat: e.target.value })}>
              <option value="revshare">RevShare specification (nine fields)</option>
              <option value="vs_custom_crm">Verified Submission custom-CRM webhook</option>
            </Select>
          </Field>
          <Field label="Delivery method"><Input disabled value={c.deliveryMethod === 'push' ? 'Webhook push (recommended by the specification)' : titleCase(c.deliveryMethod)} /></Field>
        </div>
      </Card>
      <Card title="Cancellation window (clawback eligibility)" action={editable && <Button size="xs" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Window (days)"><Input disabled={!editable} inputMode="numeric" value={v.cancellationWindowDays} onChange={(e) => setV({ ...v, cancellationWindowDays: e.target.value })} /></Field>
          <Field label="Boundary rule">
            <Select disabled={!editable} value={v.cancellationWindowMode} onChange={(e) => setV({ ...v, cancellationWindowMode: e.target.value })}>
              <option value="elapsed">Elapsed time (≤ days × 24h)</option>
              <option value="calendar_days">Calendar days (org timezone)</option>
            </Select>
          </Field>
          <Field label="Measured from" className="col-span-2">
            <Select disabled={!editable} value={v.cancellationWindowAnchor} onChange={(e) => setV({ ...v, cancellationWindowAnchor: e.target.value })}>
              <option value="closed_at">Closed Won</option>
              <option value="installed_at">Installation confirmed</option>
            </Select>
          </Field>
          <div className="col-span-2"><Banner tone="info" title="Outside the window the deal is final">Cancellations outside the window are recorded internally only and do not reverse the billable event. With "installation confirmed", a deal cancelled before installation was never billable.</Banner></div>
        </div>
      </Card>
      <Card title="Request authentication" className="xl:col-span-2" action={editable && <Button size="xs" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Method">
            <Select disabled={!editable} value={v.authMode} onChange={(e) => setV({ ...v, authMode: e.target.value })}>
              <option value="bearer">Bearer API key</option>
              <option value="hmac_sha256">HMAC-SHA256 signature</option>
            </Select>
          </Field>
          {hmac && (
            <>
              <Field label="Signature header"><Input disabled={!editable} className="font-mono" value={v.signatureHeader} onChange={(e) => setV({ ...v, signatureHeader: e.target.value })} /></Field>
              <Field label="Signature format">
                <Select disabled={!editable} value={v.signatureFormat} onChange={(e) => setV({ ...v, signatureFormat: e.target.value })}>
                  <option value="sha256=hex">sha256=&lt;hex&gt;</option>
                  <option value="hex">&lt;hex&gt;</option>
                  <option value="base64">&lt;base64&gt;</option>
                </Select>
              </Field>
              <Field label="Timestamp header" hint="Optional. When set, the signed string is “timestamp.body”."><Input disabled={!editable} className="font-mono" value={v.signatureTimestampHeader} onChange={(e) => setV({ ...v, signatureTimestampHeader: e.target.value })} placeholder="none" /></Field>
            </>
          )}
        </div>
        <div className="mt-3 text-xs text-ink-4">{hmac ? 'Each request body is signed with the secret stored below; no bearer token is sent. Set these to match the partner’s webhook spec exactly.' : 'The key stored below is sent as Authorization: Bearer <key>.'}</div>
      </Card>
      <Card title="Credentials" padded={false} className="xl:col-span-2">
        <table className="w-full text-sm">
          <thead><tr className="text-xs text-ink-3"><th className="px-3.5 py-2 text-left font-medium">Environment</th><th className="px-2 py-2 text-left font-medium">Type</th><th className="px-2 py-2 text-left font-medium">Key</th><th className="px-2 py-2 text-left font-medium">Status</th><th className="px-2 py-2 text-left font-medium">Set</th><th /></tr></thead>
          <tbody>
            {o.credentials.filter((k: any) => k.kind === 'api_key').map((k: any) => (
              <tr key={k.id} className={cn('border-t border-line', !k.isActive && 'text-ink-4')}>
                <td className="px-3.5 py-2">{k.environment}</td>
                <td className="px-2 py-2">{hmac ? 'Signing secret' : 'API key'}</td>
                <td className="px-2 py-2 font-mono">{k.masked}</td>
                <td className="px-2 py-2">{k.isActive ? <Badge tone="ok">Active</Badge> : <Badge tone="outline">Rotated {relative(k.revokedAt)}</Badge>}</td>
                <td className="px-2 py-2">{dateTime(k.createdAt)}</td>
                <td />
              </tr>
            ))}
          </tbody>
        </table>
        {can('integrations.credentials') && (
          <div className="flex gap-2 border-t border-line px-3.5 py-2.5">
            {['mock', 'sandbox', 'production'].map((env) => (
              <Button key={env} size="xs" icon={<KeyRound className="size-3" />} disabled={env === 'production' && !o.productionAllowedOnServer} onClick={() => setKeyEnv(env)}>
                {o.credentials.some((k: any) => k.environment === env && k.kind === 'api_key' && k.isActive) ? `Rotate ${env} ${hmac ? 'secret' : 'key'}` : `Set ${env} ${hmac ? 'secret' : 'key'}`}
              </Button>
            ))}
          </div>
        )}
        <div className="border-t border-line px-3.5 py-2 text-xs text-ink-4">Keys are encrypted at rest (AES-256-GCM) and never returned to the browser, logs or exports. Only the last four characters are displayed.</div>
      </Card>
      <Dialog open={!!keyEnv} onOpenChange={(o2) => !o2 && setKeyEnv(null)} title={`Set ${keyEnv} ${hmac ? 'signing secret' : 'API key'}`} description={`Paste the partner ${hmac ? 'signing secret' : 'API key'}. The previous one for this environment is deactivated immediately.`} footer={<Button variant="primary" disabled={secret.length < 8} loading={setKey.isPending} onClick={() => setKey.mutate()}>Save</Button>}>
        <Field label={hmac ? 'Signing secret' : 'API key'}><Input type="password" autoComplete="off" className="font-mono" value={secret} onChange={(e) => setSecret(e.target.value)} /></Field>
      </Dialog>
    </div>
  );
}

function InboundTab({ connectionId, provider }: { connectionId: string; provider: string }) {
  const can = useCan();
  const logs = useQuery({ queryKey: ['integration', provider, 'inbound'], queryFn: () => api<any[]>(`/integrations/connections/${provider}/inbound-logs`) });
  const mappings = useQuery({ queryKey: ['integration', provider, 'mappings'], queryFn: () => api<any[]>(`/integrations/connections/${provider}/mappings`) });
  const [secret, setSecret] = useState<string | null>(null);
  const gen = useAction(() => api<any>(`/integrations/connections/${provider}/credentials`, { method: 'PUT', body: { environment: 'production', kind: 'inbound_secret' } }), { onSuccess: (r) => setSecret(r.secret) });
  const url = typeof window !== 'undefined' ? `${window.location.origin}/api/v1/inbound/${connectionId}/leads` : '';
  return (
    <div className="grid gap-4 p-5 xl:grid-cols-[1fr_1fr]">
      <Card title="Inbound lead webhook" action={can('integrations.credentials') && <Button size="xs" icon={<ShieldAlert className="size-3" />} onClick={() => gen.mutate()}>Generate new secret</Button>}>
        <div className="flex flex-col gap-3 text-sm">
          <Banner tone="info" title="Provisional">Solcertain has not yet published its inbound lead delivery specification. This endpoint accepts leads with the default field mapping below; adjust the mapping once the format is confirmed. CSV import is also available.</Banner>
          <Field label="Endpoint (POST, JSON)"><Input readOnly className="font-mono text-xs" value={url} onFocus={(e) => e.currentTarget.select()} /></Field>
          <div className="text-xs text-ink-3">Authenticate with <span className="font-mono">Authorization: Bearer &lt;inbound secret&gt;</span>. Requests are idempotent per Solcertain lead ID.</div>
          {secret && <Banner tone="warn" title="Copy this secret now — it will not be shown again"><div className="mt-1 break-all font-mono text-xs">{secret}</div></Banner>}
        </div>
      </Card>
      <Card title="Field mapping (inbound)" padded={false}>
        <table className="w-full text-sm">
          <thead><tr className="text-xs text-ink-3"><th className="px-3.5 py-2 text-left font-medium">Source field</th><th className="px-2 py-2 text-left font-medium">CRM field</th><th className="px-2 py-2 text-left font-medium">Transform</th></tr></thead>
          <tbody>
            {(mappings.data?.length ? mappings.data : DEFAULT_MAPPING).map((m: any) => (
              <tr key={m.targetField} className="border-t border-line">
                <td className="px-3.5 py-1.5 font-mono text-xs">{m.sourcePath}{m.isRequired && <span className="text-bad">*</span>}</td>
                <td className="px-2 py-1.5 font-mono text-xs text-ink-2">{m.targetField}</td>
                <td className="px-2 py-1.5 text-xs text-ink-3">{m.transform}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!mappings.data?.length && <div className="border-t border-line px-3.5 py-2 text-xs text-ink-4">Using the built-in default mapping.</div>}
      </Card>
      <Card title="Recent inbound requests" padded={false} className="xl:col-span-2">
        {!logs.data?.length && <p className="px-3.5 py-4 text-sm text-ink-3">No inbound requests yet.</p>}
        {logs.data?.map((l) => (
          <div key={l.id} className="flex items-center justify-between border-b border-line px-3.5 py-2 text-sm last:border-0">
            <span className="flex items-center gap-2"><Badge tone={l.status === 'accepted' ? 'ok' : l.status === 'duplicate' ? 'neutral' : 'bad'}>{l.status}</Badge><span className="font-mono text-xs">{l.externalId ?? '—'}</span>{l.error && <span className="text-xs text-bad">{l.error}</span>}</span>
            <span className="flex items-center gap-3 text-xs text-ink-3">{l.leadId && <Link href={`/leads/${l.leadId}`} className="hover:underline">Lead →</Link>}{dateTime(l.createdAt)}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}

const DEFAULT_MAPPING = [
  ['lead_id', 'externalId', 'trim', true], ['first_name', 'contact.firstName', 'trim', true], ['last_name', 'contact.lastName', 'trim'], ['email', 'contact.email', 'lower'], ['phone', 'contact.phone', 'phone'],
  ['address', 'property.street', 'trim'], ['city', 'property.city', 'trim'], ['state', 'property.state', 'upper'], ['zip', 'property.zip', 'zip5'], ['utility', 'property.utilityProvider', 'trim'],
  ['avg_monthly_bill', 'property.avgMonthlyBill', 'number'], ['campaign', 'campaign', 'trim'], ['created_at', 'acquiredAt', 'iso_date'],
].map(([sourcePath, targetField, transform, isRequired]) => ({ sourcePath, targetField, transform, isRequired: !!isRequired }));

function PullTab({ connection, provider, onSaved }: { connection: any; provider: string; onSaved: () => void }) {
  const can = useCan();
  const keys = useQuery({ queryKey: ['api-keys'], queryFn: () => api<any[]>('/api-keys'), enabled: can('integrations.credentials') });
  const [created, setCreated] = useState<string | null>(null);
  const [note, setNote] = useState(connection.settings?.pullApprovalNote ?? '');
  const create = useAction(() => api<any>('/api-keys', { body: { name: 'Solcertain read-only pull', scopes: ['solcertain.deals.read'], connectionId: connection.id, expiresInDays: 365 } }), { onSuccess: (r) => { setCreated(r.secret); void keys.refetch(); } });
  const revoke = useAction((id: string) => api(`/api-keys/${id}`, { method: 'DELETE' }), { success: 'Key revoked', onSuccess: () => void keys.refetch() });
  const setMethod = useAction((deliveryMethod: string) => api(`/integrations/connections/${provider}`, { method: 'PATCH', body: { deliveryMethod, settings: { pullApprovalNote: note || null } } }), { success: 'Delivery method updated', onSuccess: onSaved });
  return (
    <div className="grid gap-4 p-5 xl:grid-cols-2">
      <Card title="Read-only pull API (alternative)">
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-ink-2"><span className="font-mono text-xs">GET /api/v1/integrations/solcertain/deals</span> returns Solcertain-attributed Closed Won deals with filters <span className="font-mono text-xs">stage, closed_from, closed_to, installed, updated_since</span> and cursor pagination.</p>
          <Banner tone={connection.deliveryMethod === 'push' ? 'info' : 'warn'} title={`Current method: ${titleCase(connection.deliveryMethod)}`}>
            The pull endpoint returns 403 while the method is “push”. Do not run push and pull together for billing unless Solcertain explicitly approves it.
          </Banner>
          {can('integrations.manage') && (
            <>
              <Field label="Solcertain approval reference (required for push + pull)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Email from Solcertain 2027-01-10, ref #1234" /></Field>
              <div className="flex gap-2">
                {['push', 'pull', 'push_and_pull'].map((m) => <Button key={m} size="xs" variant={connection.deliveryMethod === m ? 'primary' : 'secondary'} onClick={() => setMethod.mutate(m)}>{titleCase(m)}</Button>)}
              </div>
            </>
          )}
        </div>
      </Card>
      {can('integrations.credentials') && (
        <Card title="Service API keys" action={<Button size="xs" icon={<KeyRound className="size-3" />} loading={create.isPending} onClick={() => create.mutate()}>Create read-only key</Button>} padded={false}>
          {created && <div className="p-3"><Banner tone="warn" title="Copy this key now — it will not be shown again"><div className="mt-1 break-all font-mono text-xs">{created}</div></Banner></div>}
          {keys.data?.filter((k) => k.scopes.includes('solcertain.deals.read')).map((k) => (
            <div key={k.id} className="flex items-center justify-between border-t border-line px-3.5 py-2 text-sm">
              <span><span className="font-mono text-xs">{k.prefix}…</span> {k.name}</span>
              <span className="flex items-center gap-2 text-xs text-ink-3">
                {k.revokedAt ? <Badge tone="outline">Revoked</Badge> : <>{k.lastUsedAt ? `used ${relative(k.lastUsedAt)}` : 'never used'}<Button size="xs" variant="danger" onClick={() => revoke.mutate(k.id)}>Revoke</Button></>}
              </span>
            </div>
          ))}
        </Card>
      )}
      <div className="flex items-center gap-2 text-xs text-ink-4 xl:col-span-2"><Activity className="size-3" /> API keys are stored as SHA-256 hashes and scoped to read-only Solcertain deal data.</div>
    </div>
  );
}

export default function Page() {
  return <Suspense><IntegrationPage /></Suspense>;
}
