'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Dialog } from '@/components/ui/overlays';
import { Banner, Button, Field, Input, Select, Textarea } from '@/components/ui/primitives';
import { api, ApiError, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import { useAction, useDirectory, useProviders } from '@/lib/hooks';
import { useSession } from '@/lib/session';

const optionalEmail = z.string().email('Invalid email').or(z.literal('')).optional();
const zip = z.string().regex(/^\d{5}$/, '5-digit ZIP').or(z.literal('')).optional();
const state = z.string().regex(/^[A-Za-z]{2}$/, '2-letter code').or(z.literal('')).optional();

export function OwnerSelect({ value, onChange, allowEmpty = true, label = 'Owner' }: { value: string; onChange: (v: string) => void; allowEmpty?: boolean; label?: string }) {
  const { data } = useDirectory();
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {allowEmpty && <option value="">Unassigned</option>}
      {data?.map((u) => (
        <option key={u.id} value={u.id}>
          {u.fullName}
        </option>
      ))}
    </Select>
  );
}

// ------------------------------------------------------------------ new lead

const leadSchema = z.object({
  firstName: z.string().min(1, 'Required'),
  lastName: z.string().optional(),
  email: optionalEmail,
  phone: z.string().optional(),
  street: z.string().optional(),
  city: z.string().optional(),
  state,
  zip,
  utilityProvider: z.string().optional(),
  avgMonthlyBill: z.string().regex(/^\d*(\.\d{1,2})?$/, 'Number').optional(),
  providerId: z.string().optional(),
  externalId: z.string().optional(),
  campaign: z.string().optional(),
  leadCost: z.string().regex(/^\d*(\.\d{1,2})?$/, 'Number').optional(),
  ownerId: z.string().optional(),
  notes: z.string().optional(),
  consentPhone: z.boolean().optional(),
  consentText: z.string().optional(),
});

export function NewLeadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const router = useRouter();
  const { data: providers } = useProviders();
  const { me } = useSession();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof leadSchema>>({ resolver: zodResolver(leadSchema), defaultValues: { consentPhone: false } });
  const providerId = form.watch('providerId');
  const provider = providers?.find((p) => p.id === providerId);
  useEffect(() => {
    if (!open) {
      form.reset({ consentPhone: false });
      setError(null);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api<{ duplicate: boolean; contactMatched: boolean; lead: { id: string } }>('/leads', {
        body: {
          contact: { firstName: v.firstName, lastName: v.lastName, email: v.email || null, phone: v.phone || null },
          property: v.street || v.zip ? { street: v.street || null, city: v.city || null, state: v.state?.toUpperCase() || null, zip: v.zip || null, utilityProvider: v.utilityProvider || null, avgMonthlyBill: v.avgMonthlyBill || null } : undefined,
          providerId: v.providerId || undefined,
          externalId: v.externalId?.trim() || undefined,
          campaign: v.campaign || undefined,
          leadCost: v.leadCost || undefined,
          ownerId: v.ownerId || undefined,
          notes: v.notes || undefined,
          consents: v.consentPhone ? [{ consentType: 'telemarketing', channel: 'phone', disclosureText: v.consentText || 'Verbal consent recorded by representative', companyName: me.organization.name }] : [],
        },
      });
      toast.success(r.duplicate ? 'This provider lead already exists — opened existing record' : r.contactMatched ? 'Lead created and linked to existing contact' : 'Lead created');
      onOpenChange(false);
      router.push(`/leads/${r.lead.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New lead"
      description="Only a name is required. Add the provider’s lead ID now — it is preserved for attribution and partner billing."
      width="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" loading={form.formState.isSubmitting} onClick={submit}>Create lead</Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid grid-cols-2 gap-x-3 gap-y-3" noValidate>
        <div className="col-span-2 text-2xs font-medium uppercase tracking-wider text-ink-4">Contact</div>
        <Field label="First name" required error={e.firstName?.message}><Input autoFocus {...form.register('firstName')} aria-invalid={!!e.firstName} /></Field>
        <Field label="Last name"><Input {...form.register('lastName')} /></Field>
        <Field label="Email" error={e.email?.message}><Input type="email" {...form.register('email')} aria-invalid={!!e.email} /></Field>
        <Field label="Phone"><Input type="tel" {...form.register('phone')} /></Field>
        <div className="col-span-2 mt-1 text-2xs font-medium uppercase tracking-wider text-ink-4">Property (optional)</div>
        <Field label="Street" className="col-span-2"><Input {...form.register('street')} /></Field>
        <div className="col-span-2 grid grid-cols-[1fr_80px_110px] gap-3">
          <Field label="City"><Input {...form.register('city')} /></Field>
          <Field label="State" error={e.state?.message}><Input maxLength={2} {...form.register('state')} aria-invalid={!!e.state} /></Field>
          <Field label="ZIP" error={e.zip?.message}><Input inputMode="numeric" maxLength={5} {...form.register('zip')} aria-invalid={!!e.zip} /></Field>
        </div>
        <Field label="Utility"><Input {...form.register('utilityProvider')} /></Field>
        <Field label="Avg. monthly bill (USD)" error={e.avgMonthlyBill?.message}><Input inputMode="decimal" {...form.register('avgMonthlyBill')} /></Field>
        <div className="col-span-2 mt-1 text-2xs font-medium uppercase tracking-wider text-ink-4">Source & attribution</div>
        <Field label="Lead provider">
          <Select {...form.register('providerId')}>
            <option value="">Direct / manual</option>
            {providers?.filter((p) => p.isActive).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="Provider lead ID" hint={provider?.key === 'solcertain' ? 'Required for Solcertain billing events' : 'Original ID from the provider, if any'}>
          <Input disabled={!providerId} {...form.register('externalId')} className="font-mono" />
        </Field>
        <Field label="Campaign"><Input {...form.register('campaign')} /></Field>
        <Field label="Lead cost (USD)" error={e.leadCost?.message}><Input inputMode="decimal" {...form.register('leadCost')} /></Field>
        <Field label="Assign to" hint="Leave empty to use automatic distribution" className="col-span-2">
          <OwnerSelect value={form.watch('ownerId') ?? ''} onChange={(v) => form.setValue('ownerId', v)} label="Assign to" />
        </Field>
        <label className="col-span-2 flex items-start gap-2 rounded-md border border-line bg-subtle p-2.5 text-sm">
          <input type="checkbox" className="mt-0.5 accent-ink" {...form.register('consentPhone')} />
          <span>
            <span className="font-medium">Record telephone contact consent</span>
            <span className="block text-xs text-ink-3">Only check when the customer gave consent to {me.organization.name}. Purchased leads never imply consent.</span>
          </span>
        </label>
        {form.watch('consentPhone') && <Field label="Consent disclosure / evidence" className="col-span-2"><Input {...form.register('consentText')} placeholder="e.g. Verbal consent on inbound call 2026-12-07 10:14 ET" /></Field>}
        <Field label="Notes" className="col-span-2"><Textarea rows={2} {...form.register('notes')} /></Field>
        {error && <div className="col-span-2"><Banner tone="bad" title="Could not create lead">{error}</Banner></div>}
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------ new contact

const contactSchema = z.object({ firstName: z.string().min(1, 'Required'), lastName: z.string().optional(), email: optionalEmail, primaryPhone: z.string().optional(), preferredChannel: z.string().optional(), ownerId: z.string().optional() });

export function NewContactDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const router = useRouter();
  const form = useForm<z.infer<typeof contactSchema>>({ resolver: zodResolver(contactSchema) });
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    try {
      const c = await api<{ id: string }>('/contacts', { body: { ...v, email: v.email || null, preferredChannel: v.preferredChannel || null, ownerId: v.ownerId || null } });
      toast.success('Contact created');
      onOpenChange(false);
      form.reset();
      router.push(`/contacts/${c.id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New contact" footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={form.formState.isSubmitting} onClick={submit}>Create contact</Button></>}>
      <form onSubmit={submit} className="grid grid-cols-2 gap-3" noValidate>
        <Field label="First name" required error={e.firstName?.message}><Input autoFocus {...form.register('firstName')} /></Field>
        <Field label="Last name"><Input {...form.register('lastName')} /></Field>
        <Field label="Email" error={e.email?.message}><Input type="email" {...form.register('email')} /></Field>
        <Field label="Phone"><Input type="tel" {...form.register('primaryPhone')} /></Field>
        <Field label="Preferred channel">
          <Select {...form.register('preferredChannel')}><option value="">—</option><option value="phone">Phone</option><option value="sms">SMS</option><option value="email">Email</option></Select>
        </Field>
        <Field label="Owner"><OwnerSelect value={form.watch('ownerId') ?? ''} onChange={(v) => form.setValue('ownerId', v)} /></Field>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------ contract

const contractSchema = z.object({
  systemSizeKw: z.string().regex(/^\d+(\.\d{1,3})?$/, 'kW, e.g. 8.4'),
  contractValue: z.string().regex(/^\d+(\.\d{1,2})?$/, 'USD, e.g. 28500.00'),
  financingType: z.string().optional(),
  financingPartner: z.string().optional(),
  includesBattery: z.boolean().optional(),
  panelCount: z.string().optional(),
  moduleModel: z.string().optional(),
  inverterModel: z.string().optional(),
});

export function ContractDialog({ open, onOpenChange, dealId, contract, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; dealId: string; contract?: any; onSaved: () => void }) {
  const form = useForm<z.infer<typeof contractSchema>>({ resolver: zodResolver(contractSchema) });
  useEffect(() => {
    if (open)
      form.reset({
        systemSizeKw: contract?.systemSizeWatts ? String(contract.systemSizeWatts / 1000) : '',
        contractValue: contract?.contractValue ?? '',
        financingType: contract?.financingType ?? '',
        financingPartner: contract?.financingPartner ?? '',
        includesBattery: contract?.includesBattery ?? false,
        panelCount: contract?.panelCount ? String(contract.panelCount) : '',
        moduleModel: contract?.moduleModel ?? '',
        inverterModel: contract?.inverterModel ?? '',
      });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const kwVal = Number(form.watch('systemSizeKw') || 0);
  const e = form.formState.errors;
  const submit = form.handleSubmit(async (v) => {
    const body = {
      systemSizeWatts: Math.round(Number(v.systemSizeKw) * 1000),
      contractValue: Number(v.contractValue).toFixed(2),
      financingType: v.financingType || null,
      financingPartner: v.financingPartner || null,
      includesBattery: !!v.includesBattery,
      panelCount: v.panelCount ? Number(v.panelCount) : null,
      moduleModel: v.moduleModel || null,
      inverterModel: v.inverterModel || null,
    };
    try {
      if (contract) await api(`/contracts/${contract.id}`, { method: 'PATCH', body });
      else await api(`/deals/${dealId}/contracts`, { body });
      toast.success(contract ? 'Contract updated' : 'Contract drafted');
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={contract ? 'Edit contract' : 'New contract'}
      description="System size is entered in kW and stored as integer DC watts."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={form.formState.isSubmitting} onClick={submit}>Save</Button></>}
    >
      <form onSubmit={submit} className="grid grid-cols-2 gap-3" noValidate>
        <Field label="System size (kW DC)" required error={e.systemSizeKw?.message} hint={kwVal ? `${Math.round(kwVal * 1000).toLocaleString()} W DC` : undefined}>
          <Input inputMode="decimal" autoFocus {...form.register('systemSizeKw')} aria-invalid={!!e.systemSizeKw} />
        </Field>
        <Field label="Contract value (USD)" required error={e.contractValue?.message} hint="Signed value before financing fees">
          <Input inputMode="decimal" {...form.register('contractValue')} aria-invalid={!!e.contractValue} />
        </Field>
        <Field label="Financing">
          <Select {...form.register('financingType')}><option value="">—</option>{['cash', 'loan', 'lease', 'ppa', 'pace', 'other'].map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}</Select>
        </Field>
        <Field label="Financing partner"><Input {...form.register('financingPartner')} /></Field>
        <Field label="Panel count"><Input inputMode="numeric" {...form.register('panelCount')} /></Field>
        <label className="mt-5 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ink" {...form.register('includesBattery')} /> Includes battery storage</label>
        <Field label="Module model"><Input {...form.register('moduleModel')} /></Field>
        <Field label="Inverter model"><Input {...form.register('inverterModel')} /></Field>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------ simple reason/date dialog used by cancel / lost / install / sign

export function ActionDialog({
  open, onOpenChange, title, description, confirmLabel, danger, dateLabel, reasonLabel, reasonRequired, onConfirm, children, defaultDate,
}: {
  open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: React.ReactNode; confirmLabel: string; danger?: boolean;
  dateLabel?: string; reasonLabel?: string; reasonRequired?: boolean; onConfirm: (v: { date?: string; reason?: string }) => Promise<unknown>; children?: React.ReactNode; defaultDate?: string;
}) {
  const nowLocal = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  };
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  useEffect(() => {
    if (open) {
      setDate(defaultDate ?? nowLocal());
      setReason('');
      setError(null);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm({ date: dateLabel && date ? new Date(date).toISOString() : undefined, reason: reason || undefined });
      onOpenChange(false);
    } catch (e) {
      setError(e as Error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={reasonRequired && reason.trim().length < 3} onClick={go}>{confirmLabel}</Button></>}
    >
      <div className="flex flex-col gap-3">
        {children}
        {dateLabel && <Field label={dateLabel} hint="Your local time"><Input type="datetime-local" value={date} max={nowLocal()} onChange={(e) => setDate(e.target.value)} /></Field>}
        {reasonLabel && <Field label={reasonLabel} required={reasonRequired}><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
        {error && (
          <Banner tone="bad" title={error.message}>
            {error instanceof ApiError && error.fieldErrors.length > 0 && <ul className="list-disc pl-4">{error.fieldErrors.map((f) => <li key={f.field}>{f.message}</li>)}</ul>}
          </Banner>
        )}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ task & appointment

export function TaskDialog({ open, onOpenChange, links, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; links: Record<string, string | undefined>; onSaved?: () => void }) {
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState('normal');
  const [assigneeId, setAssignee] = useState('');
  const create = useAction(() => api('/tasks', { body: { title, dueAt: due ? new Date(due).toISOString() : undefined, priority, assigneeId: assigneeId || undefined, type: 'follow_up', ...links } }), {
    success: 'Task created',
    invalidate: [['tasks'], ['contact'], ['deal']],
    onSuccess: () => {
      onOpenChange(false);
      setTitle('');
      onSaved?.();
    },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New task" footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" disabled={!title} loading={create.isPending} onClick={() => create.mutate()}>Create task</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title" className="col-span-2" required><Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Call back about financing options" /></Field>
        <Field label="Due"><Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Field label="Priority"><Select value={priority} onChange={(e) => setPriority(e.target.value)}>{['low', 'normal', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}</Select></Field>
        <Field label="Assignee" className="col-span-2"><OwnerSelect value={assigneeId} onChange={setAssignee} allowEmpty label="Assignee" /></Field>
      </div>
    </Dialog>
  );
}

export function AppointmentDialog({ open, onOpenChange, links, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; links: Record<string, string | undefined>; onSaved?: () => void }) {
  const [type, setType] = useState('consultation_in_home');
  const [start, setStart] = useState('');
  const [duration, setDuration] = useState('60');
  const [assignedToId, setAssigned] = useState('');
  const [location, setLocation] = useState('');
  const create = useAction(
    () => {
      const s = new Date(start);
      return api('/appointments', { body: { type, startsAt: s.toISOString(), endsAt: new Date(s.getTime() + Number(duration) * 60_000).toISOString(), assignedToId: assignedToId || undefined, location: location || undefined, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...links } });
    },
    { success: 'Appointment scheduled', invalidate: [['appointments'], ['deal'], ['contact']], onSuccess: () => { onOpenChange(false); onSaved?.(); } },
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Schedule appointment" footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" disabled={!start} loading={create.isPending} onClick={() => create.mutate()}>Schedule</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type" className="col-span-2">
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="consultation_in_home">In-home consultation</option>
            <option value="consultation_virtual">Virtual consultation</option>
            <option value="site_survey">Site survey</option>
            <option value="installation">Installation</option>
            <option value="service">Service</option>
          </Select>
        </Field>
        <Field label="Start" hint="Your local timezone"><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Duration"><Select value={duration} onChange={(e) => setDuration(e.target.value)}>{['30', '45', '60', '90', '120', '240'].map((d) => <option key={d} value={d}>{d} min</option>)}</Select></Field>
        <Field label="Representative"><OwnerSelect value={assignedToId} onChange={setAssigned} label="Representative" /></Field>
        <Field label="Location"><Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Customer home / video link" /></Field>
      </div>
    </Dialog>
  );
}

export function ConfirmValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-line bg-subtle px-3 py-2 text-sm">
      <span className="text-ink-3">{label}</span>
      <span className="font-medium tabular">{value}</span>
    </div>
  );
}

export { money };
