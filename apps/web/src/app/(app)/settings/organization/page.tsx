'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/ui/layout';
import { Banner, Button, Card, Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';

const TZ = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'];

export default function OrganizationPage() {
  const { data, refetch } = useQuery({ queryKey: ['organization'], queryFn: () => api<any>('/organization') });
  const [v, setV] = useState<any>(null);
  useEffect(() => {
    if (data) setV({ name: data.name, timezone: data.timezone, dealReferencePrefix: data.dealReferencePrefix, attributionPolicy: data.settings.attributionPolicy, leadAssignmentStrategy: data.settings.leadAssignmentStrategy, start: data.settings.contactWindow?.start ?? '08:00', end: data.settings.contactWindow?.end ?? '21:00' });
  }, [data]);
  const save = useAction(() => api('/organization', { method: 'PATCH', body: { name: v.name, timezone: v.timezone, dealReferencePrefix: v.dealReferencePrefix, attributionPolicy: v.attributionPolicy, leadAssignmentStrategy: v.leadAssignmentStrategy, contactWindow: { start: v.start, end: v.end } } }), { success: 'Settings saved', invalidate: [['me']], onSuccess: () => void refetch() });
  if (!v) return <div className="p-6"><Skeleton className="h-40" /></div>;
  const bind = (k: string) => ({ value: v[k], onChange: (e: any) => setV({ ...v, [k]: e.target.value }) });
  return (
    <>
      <PageHeader title="Organization settings" actions={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save changes</Button>} />
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-5 xl:grid-cols-2">
        <Card title="Company">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Company name" className="col-span-2"><Input {...bind('name')} /></Field>
            <Field label="Timezone" hint="Used for reporting days and calendar-day rules"><Select {...bind('timezone')}>{TZ.map((t) => <option key={t}>{t}</option>)}</Select></Field>
            <Field label="Deal ID prefix" hint="Applies to new deals only; existing IDs never change"><Input maxLength={6} {...bind('dealReferencePrefix')} /></Field>
          </div>
        </Card>
        <Card title="Lead distribution">
          <div className="flex flex-col gap-3">
            <Field label="Automatic assignment" hint="Applies to new leads without an explicit owner. Only users marked “receives leads” participate.">
              <Select {...bind('leadAssignmentStrategy')}>
                <option value="manual">Manual — leave unassigned</option>
                <option value="round_robin">Round-robin across all eligible reps</option>
                <option value="territory">Territory — reps in the property’s territory (falls back to round-robin)</option>
                <option value="team">Team — reps on the territory’s team (falls back to round-robin)</option>
              </Select>
            </Field>
          </div>
        </Card>
        <Card title="Attribution policy">
          <div className="flex flex-col gap-3">
            <Field label="When several providers supplied the same customer" hint="All provider records are always preserved; the policy only decides which one is billable for a new opportunity.">
              <Select {...bind('attributionPolicy')}>
                <option value="first_touch">First touch — earliest provider lead is billable</option>
                <option value="last_touch">Last touch — most recent provider lead is billable</option>
                <option value="manual">Manual — the lead that was converted</option>
              </Select>
            </Field>
            <Banner tone="info" title="Confirm duplicate-lead rules with Solcertain">The partner has not yet specified attribution rules for customers supplied by multiple providers.</Banner>
          </div>
        </Card>
        <Card title="Communication hours">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Earliest contact (recipient local time)"><Input type="time" {...bind('start')} /></Field>
            <Field label="Latest contact"><Input type="time" {...bind('end')} /></Field>
            <p className="col-span-2 text-xs text-ink-3">Stored for the Phase 2 communications module, which will enforce these hours together with consent and Do-Not-Call suppression. Obtain legal review before enabling automated outreach.</p>
          </div>
        </Card>
      </div>
    </>
  );
}
