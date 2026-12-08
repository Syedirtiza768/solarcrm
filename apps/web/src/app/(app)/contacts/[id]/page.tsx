'use client';

import { useQuery } from '@tanstack/react-query';
import { Ban, Calendar, CheckSquare, Home, KanbanSquare, Mail, Pencil, Phone, Plus, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { DealStatus, IntegrationStatus, LeadStatus, ProviderBadge } from '@/components/crm/badges';
import { AppointmentDialog, OwnerSelect, TaskDialog } from '@/components/crm/dialogs';
import { Timeline } from '@/components/crm/timeline';
import { PageHeader } from '@/components/ui/layout';
import { Dialog } from '@/components/ui/overlays';
import { Avatar, Badge, Banner, Button, Card, DefList, EmptyState, Field, Input, Select, Skeleton, StagePill, Textarea } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { address, date, dateTime, money, relative, titleCase } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { useCan } from '@/lib/session';

export default function ContactPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const router = useRouter();
  const { data: c, refetch, error } = useQuery({ queryKey: ['contact', id], queryFn: () => api<any>(`/contacts/${id}`) });
  const [edit, setEdit] = useState(false);
  const [task, setTask] = useState(false);
  const [appt, setAppt] = useState(false);
  const [consent, setConsent] = useState(false);
  const [prop, setProp] = useState(false);
  const newDeal = useAction(() => api<any>('/deals', { body: { contactId: id, propertyId: c?.properties?.[0]?.id } }), { success: 'Opportunity created', onSuccess: (d) => router.push(`/opportunities/${d.id}`) });

  if (error) return <EmptyState title="Contact unavailable" description={(error as Error).message} />;
  if (!c) return <div className="p-6"><Skeleton className="h-8 w-64" /></div>;

  return (
    <>
      <PageHeader
        breadcrumb={<Link href="/contacts" className="hover:text-ink">Contacts</Link>}
        title={<span className="flex items-center gap-2"><Avatar name={c.fullName} className="size-6" />{c.fullName}{c.doNotContact && <Badge tone="bad">Do not contact</Badge>}</span>}
        subtitle={`${titleCase(c.status)} · Owner: ${c.owner?.fullName ?? 'Unassigned'} · Created ${date(c.createdAt)}`}
        actions={
          <>
            {can('tasks.write') && <Button icon={<CheckSquare className="size-3.5" />} onClick={() => setTask(true)}>Task</Button>}
            {can('appointments.write') && <Button icon={<Calendar className="size-3.5" />} disabled={c.doNotContact} onClick={() => setAppt(true)}>Appointment</Button>}
            {can('deals.write') && <Button icon={<KanbanSquare className="size-3.5" />} loading={newDeal.isPending} onClick={() => newDeal.mutate()}>Opportunity</Button>}
            {can('contacts.write') && <Button variant="primary" icon={<Pencil className="size-3.5" />} onClick={() => setEdit(true)}>Edit</Button>}
          </>
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto max-lg:auto-rows-max lg:grid-cols-[320px_1fr_360px] lg:overflow-hidden">
        {/* Left: identity */}
        <div className="flex flex-col gap-3 border-r border-line bg-surface p-4 lg:overflow-y-auto">
          <DefList
            items={[
              ['Email', c.email ? <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1 hover:underline"><Mail className="size-3 text-ink-3" />{c.email}</a> : null],
              ['Phone', c.primaryPhone ? <a href={`tel:${c.primaryPhone}`} className="inline-flex items-center gap-1 tabular hover:underline"><Phone className="size-3 text-ink-3" />{c.primaryPhone}</a> : null],
              ['Secondary phone', c.secondaryPhone],
              ['Preferred channel', titleCase(c.preferredChannel)],
              ['Language', c.preferredLanguage?.toUpperCase()],
              ['Timezone', c.timezone],
              ['Tags', c.tags.length ? <div className="flex flex-wrap gap-1">{c.tags.map((t: string) => <Badge key={t} tone="outline">{t}</Badge>)}</div> : null],
              ...Object.entries(c.customFields ?? {}).map(([k, v]) => [titleCase(k), String(v)] as [string, string]),
            ]}
          />
          {c.doNotContact && <Banner tone="bad" title="Do not contact">{c.doNotContactReason ?? 'Outbound communication is suppressed.'}</Banner>}

          <div className="mt-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-3">Consent ledger</h3>
            {can('consents.write') && <Button size="xs" variant="ghost" icon={<ShieldCheck className="size-3" />} onClick={() => setConsent(true)}>Record</Button>}
          </div>
          {Object.keys(c.consentSummary).length === 0 && <p className="text-sm text-ink-3">No consent on file. Do not contact through automated channels.</p>}
          <div className="flex flex-col gap-1">
            {Object.entries(c.consentSummary).flatMap(([channel, types]: any) =>
              Object.entries(types).map(([type, status]: any) => (
                <div key={channel + type} className="flex items-center justify-between text-sm">
                  <span className="text-ink-2">{titleCase(type)} · {channel}</span>
                  <Badge tone={status === 'granted' ? 'ok' : 'bad'}>{status}</Badge>
                </div>
              )),
            )}
          </div>
          {c.consents.length > 0 && (
            <details className="text-xs text-ink-3">
              <summary className="cursor-pointer hover:text-ink">History ({c.consents.length})</summary>
              <ul className="mt-2 space-y-2">
                {c.consents.map((k: any) => (
                  <li key={k.id} className="rounded border border-line p-2">
                    <div className="font-medium text-ink-2">{k.status} · {k.consentType} · {k.channel}</div>
                    <div>{dateTime(k.capturedAt)} · {k.source}{k.companyName && ` · to ${k.companyName}`}</div>
                    {k.disclosureText && <div className="mt-1 italic">“{k.disclosureText}”</div>}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="mt-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-3">Properties</h3>
            {can('properties.write') && <Button size="xs" variant="ghost" icon={<Plus className="size-3" />} onClick={() => setProp(true)}>Add</Button>}
          </div>
          {c.properties.length === 0 && <p className="text-sm text-ink-3">No property yet.</p>}
          {c.properties.map((p: any) => (
            <Link key={p.id} href={`/properties/${p.id}`} className="rounded-md border border-line p-2.5 hover:bg-subtle">
              <div className="flex items-start gap-2">
                <Home className="mt-0.5 size-3.5 text-ink-3" />
                <div className="min-w-0 text-sm">
                  <div className="font-medium">{p.street ?? 'Address pending'}</div>
                  <div className="text-ink-3">{[p.city, p.state, p.zip].filter(Boolean).join(', ')}</div>
                  <div className="mt-1 text-xs text-ink-3">{titleCase(p.relationship)}{p.is_primary && ' · primary'}{p.avg_monthly_bill && ` · ${money(p.avg_monthly_bill)}/mo`}</div>
                </div>
              </div>
            </Link>
          ))}
        </div>

        {/* Center: timeline */}
        <div className="min-h-0 bg-surface lg:overflow-y-auto">
          <div className="flex h-9 items-center border-b border-line px-4 text-xs font-semibold uppercase tracking-wider text-ink-3">Activity</div>
          <Timeline path={`/contacts/${id}/timeline`} queryKey={['contact', id]} links={{ contactId: id }} />
        </div>

        {/* Right: related */}
        <div className="flex flex-col gap-3 border-l border-line p-3 lg:overflow-y-auto">
          <Card title={`Opportunities (${c.deals.length})`} padded={false}>
            {c.deals.length === 0 && <p className="px-3.5 py-3 text-sm text-ink-3">None yet.</p>}
            {c.deals.map((d: any) => (
              <Link key={d.id} href={`/opportunities/${d.id}`} className="block border-b border-line px-3.5 py-2.5 last:border-0 hover:bg-subtle">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{d.name}</span>
                  <DealStatus status={d.status} />
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-3">
                  <span className="font-mono">{d.reference}</span>
                  <StagePill name={d.stage_name} color={d.stage_color} />
                  <IntegrationStatus status={d.integration_status} />
                </div>
                {d.project_id && <div className="mt-1 text-xs text-ink-3">Project: {d.project_stage}</div>}
              </Link>
            ))}
          </Card>
          <Card title="Lead sources & attribution" padded={false}>
            {c.leads.map((l: any) => (
              <Link key={l.id} href={`/leads/${l.id}`} className="block border-b border-line px-3.5 py-2.5 last:border-0 hover:bg-subtle">
                <div className="flex items-center justify-between">
                  <ProviderBadge provider={{ key: l.provider_key ?? '', name: l.provider_name ?? 'Manual' }} />
                  <LeadStatus status={l.status} />
                </div>
                <div className="mt-1 text-xs text-ink-3">{date(l.acquired_at)}{l.campaign && ` · ${l.campaign}`}</div>
                {(l.external_refs ?? []).map((r: any) => (
                  <div key={r.externalId} className="mt-1 text-xs"><span className="text-ink-3">{r.provider} ID</span> <span className="font-mono">{r.externalId}</span></div>
                ))}
              </Link>
            ))}
            {c.leads.length === 0 && <p className="px-3.5 py-3 text-sm text-ink-3">Created directly (no lead).</p>}
          </Card>
          <Card title={`Open tasks (${c.openTasks.length})`} padded={false}>
            {c.openTasks.length === 0 && <p className="px-3.5 py-3 text-sm text-ink-3">Nothing open.</p>}
            {c.openTasks.map((t: any) => (
              <div key={t.id} className="border-b border-line px-3.5 py-2 last:border-0">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate">{t.title}</span>
                  {t.type === 'remediation' && <Badge tone="warn">Remediation</Badge>}
                </div>
                <div className="text-xs text-ink-3">{t.assignee ? `${t.assignee.firstName} ${t.assignee.lastName}` : 'Unassigned'}{t.dueAt && ` · due ${relative(t.dueAt)}`}</div>
              </div>
            ))}
          </Card>
          <Card title="Appointments" padded={false}>
            {c.appointments.length === 0 && <p className="px-3.5 py-3 text-sm text-ink-3">None scheduled.</p>}
            {c.appointments.map((a: any) => (
              <div key={a.id} className="flex items-center justify-between border-b border-line px-3.5 py-2 text-sm last:border-0">
                <div>
                  <div>{titleCase(a.type)}</div>
                  <div className="text-xs text-ink-3">{dateTime(a.startsAt)}</div>
                </div>
                <Badge tone={a.status === 'completed' ? 'ok' : a.status === 'no_show' ? 'bad' : 'info'}>{titleCase(a.status)}</Badge>
              </div>
            ))}
          </Card>
        </div>
      </div>
      <EditContact open={edit} onOpenChange={setEdit} contact={c} onSaved={refetch} />
      <TaskDialog open={task} onOpenChange={setTask} links={{ contactId: id }} onSaved={refetch} />
      <AppointmentDialog open={appt} onOpenChange={setAppt} links={{ contactId: id, propertyId: c.properties[0]?.id }} onSaved={refetch} />
      <ConsentDialog open={consent} onOpenChange={setConsent} contactId={id} onSaved={refetch} />
      <PropertyDialog open={prop} onOpenChange={setProp} contactId={id} onSaved={refetch} />
    </>
  );
}

function EditContact({ open, onOpenChange, contact, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; contact: any; onSaved: () => void }) {
  const [v, setV] = useState<any>({});
  const val = (k: string) => (k in v ? v[k] : contact[k] ?? '');
  const save = useAction(
    () => api(`/contacts/${contact.id}`, { method: 'PATCH', body: { ...v, ...(v.tags !== undefined ? { tags: String(v.tags).split(',').map((s: string) => s.trim()).filter(Boolean) } : {}), ...(v.email === '' ? { email: null } : {}), ...(v.ownerId === '' ? { ownerId: null } : {}) } }),
    { success: 'Contact saved', onSuccess: () => { onOpenChange(false); setV({}); onSaved(); } },
  );
  const bind = (k: string) => ({ value: val(k), onChange: (e: any) => setV((s: any) => ({ ...s, [k]: e.target.value })) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Edit contact" width="max-w-xl" footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name"><Input {...bind('firstName')} /></Field>
        <Field label="Last name"><Input {...bind('lastName')} /></Field>
        <Field label="Email"><Input type="email" {...bind('email')} /></Field>
        <Field label="Primary phone"><Input {...bind('primaryPhone')} /></Field>
        <Field label="Secondary phone"><Input {...bind('secondaryPhone')} /></Field>
        <Field label="Preferred channel"><Select {...bind('preferredChannel')}><option value="">—</option><option value="phone">Phone</option><option value="sms">SMS</option><option value="email">Email</option></Select></Field>
        <Field label="Status"><Select {...bind('status')}>{['new', 'active', 'customer', 'inactive'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></Field>
        <Field label="Owner"><OwnerSelect value={val('ownerId')} onChange={(o) => setV((s: any) => ({ ...s, ownerId: o }))} /></Field>
        <Field label="Tags (comma separated)" className="col-span-2"><Input value={'tags' in v ? v.tags : contact.tags.join(', ')} onChange={(e) => setV((s: any) => ({ ...s, tags: e.target.value }))} /></Field>
        <label className="col-span-2 flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-ink" checked={'doNotContact' in v ? v.doNotContact : contact.doNotContact} onChange={(e) => setV((s: any) => ({ ...s, doNotContact: e.target.checked }))} />
          <Ban className="size-3.5 text-bad" /> Do not contact (suppresses all outbound communication)
        </label>
        {('doNotContact' in v ? v.doNotContact : contact.doNotContact) && <Field label="Reason" className="col-span-2"><Input {...bind('doNotContactReason')} /></Field>}
      </div>
    </Dialog>
  );
}

function ConsentDialog({ open, onOpenChange, contactId, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; contactId: string; onSaved: () => void }) {
  const [v, setV] = useState({ consentType: 'telemarketing', channel: 'phone', status: 'granted', source: 'verbal', disclosureText: '' });
  const save = useAction(() => api(`/contacts/${contactId}/consents`, { body: v }), { success: 'Consent recorded', onSuccess: () => { onOpenChange(false); onSaved(); } });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Record consent" description="The ledger is append-only. Revocations are recorded as new entries." footer={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Record</Button>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type"><Select value={v.consentType} onChange={(e) => setV({ ...v, consentType: e.target.value })}>{['telemarketing', 'marketing', 'transactional', 'autodialer', 'call_recording'].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
        <Field label="Channel"><Select value={v.channel} onChange={(e) => setV({ ...v, channel: e.target.value })}>{['phone', 'sms', 'email', 'all'].map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <Field label="Status"><Select value={v.status} onChange={(e) => setV({ ...v, status: e.target.value })}><option value="granted">Granted</option><option value="revoked">Revoked (opt-out)</option></Select></Field>
        <Field label="Source"><Select value={v.source} onChange={(e) => setV({ ...v, source: e.target.value })}>{['verbal', 'web_form', 'written', 'email_reply', 'sms_reply', 'other'].map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <Field label="Disclosure / evidence" className="col-span-2"><Textarea rows={3} value={v.disclosureText} onChange={(e) => setV({ ...v, disclosureText: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

function PropertyDialog({ open, onOpenChange, contactId, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; contactId: string; onSaved: () => void }) {
  const [v, setV] = useState<any>({ ownershipStatus: 'owner', propertyType: 'single_family' });
  const bind = (k: string) => ({ value: v[k] ?? '', onChange: (e: any) => setV((s: any) => ({ ...s, [k]: e.target.value })) });
  const save = useAction(() => api('/properties', { body: { ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '')), contactId } }), { success: 'Property added', onSuccess: () => { onOpenChange(false); setV({ ownershipStatus: 'owner', propertyType: 'single_family' }); onSaved(); } });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add property" width="max-w-xl" footer={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Add property</Button>}>
      <div className="grid grid-cols-6 gap-3">
        <Field label="Street" className="col-span-6"><Input {...bind('street')} /></Field>
        <Field label="City" className="col-span-3"><Input {...bind('city')} /></Field>
        <Field label="State" className="col-span-1"><Input maxLength={2} {...bind('state')} /></Field>
        <Field label="ZIP" className="col-span-2"><Input maxLength={10} {...bind('zip')} /></Field>
        <Field label="Ownership" className="col-span-3"><Select {...bind('ownershipStatus')}><option value="owner">Owner</option><option value="renter">Renter</option><option value="unknown">Unknown</option></Select></Field>
        <Field label="Type" className="col-span-3"><Select {...bind('propertyType')}>{['single_family', 'multi_family', 'townhome', 'condo', 'mobile', 'commercial', 'other'].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
        <Field label="Utility" className="col-span-3"><Input {...bind('utilityProvider')} /></Field>
        <Field label="Avg. monthly bill" className="col-span-3"><Input inputMode="decimal" {...bind('avgMonthlyBill')} /></Field>
      </div>
    </Dialog>
  );
}

