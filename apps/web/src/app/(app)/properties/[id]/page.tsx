'use client';

import { useQuery } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { DealStatus } from '@/components/crm/badges';
import { PageHeader } from '@/components/ui/layout';
import { Dialog } from '@/components/ui/overlays';
import { Button, Card, DefList, EmptyState, Field, Input, Select, Skeleton, StagePill, Textarea } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { money, num, titleCase } from '@/lib/format';
import { useAction, useTerritories } from '@/lib/hooks';
import { useCan } from '@/lib/session';

const ENUMS: Record<string, string[]> = {
  propertyType: ['single_family', 'multi_family', 'townhome', 'condo', 'mobile', 'commercial', 'other'],
  ownershipStatus: ['owner', 'renter', 'unknown'],
  existingSolar: ['none', 'existing', 'unknown'],
  roofCondition: ['excellent', 'good', 'fair', 'poor', 'unknown'],
  shading: ['none', 'light', 'moderate', 'heavy', 'unknown'],
};

export default function PropertyPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const { data: p, refetch, error } = useQuery({ queryKey: ['property', id], queryFn: () => api<any>(`/properties/${id}`) });
  const { data: territories } = useTerritories();
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState<any>({});
  const save = useAction(() => api(`/properties/${id}`, { method: 'PATCH', body: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? null : k === 'annualKwh' ? Number(x) : k === 'hasHoa' ? x === 'true' : x])) }), {
    success: 'Property saved',
    onSuccess: () => { setEdit(false); setV({}); void refetch(); },
  });
  if (error) return <EmptyState title="Property unavailable" description={(error as Error).message} />;
  if (!p) return <div className="p-6"><Skeleton className="h-8 w-64" /></div>;
  const val = (k: string) => (k in v ? v[k] : p[k] ?? '');
  const bind = (k: string) => ({ value: String(val(k)), onChange: (e: any) => setV((s: any) => ({ ...s, [k]: e.target.value })) });
  return (
    <>
      <PageHeader
        breadcrumb={<Link href="/properties" className="hover:text-ink">Properties</Link>}
        title={p.street ?? 'Address pending'}
        subtitle={[p.city, p.state, p.zip].filter(Boolean).join(', ')}
        actions={can('properties.write') && <Button variant="primary" icon={<Pencil className="size-3.5" />} onClick={() => setEdit(true)}>Edit</Button>}
      />
      <div className="grid flex-1 content-start gap-3 overflow-y-auto p-3 md:p-4 lg:grid-cols-3">
        <Card title="Location">
          <DefList items={[['Street', p.street], ['Unit', p.unit], ['City', p.city], ['State', p.state], ['ZIP', <span key="z" className="font-mono">{p.zip}</span>], ['County', p.county], ['Coordinates', p.latitude ? `${p.latitude}, ${p.longitude}` : null], ['Territory', p.territory?.name]]} />
        </Card>
        <Card title="Home & energy">
          <DefList items={[['Type', titleCase(p.propertyType)], ['Ownership', titleCase(p.ownershipStatus)], ['Utility', p.utilityProvider], ['Avg. monthly bill', money(p.avgMonthlyBill, { cents: true })], ['Annual usage', p.annualKwh ? `${num(p.annualKwh)} kWh` : null], ['Existing solar', titleCase(p.existingSolar)]]} />
        </Card>
        <Card title="Roof & site">
          <DefList items={[['Roof type', p.roofType], ['Roof condition', titleCase(p.roofCondition)], ['Shading', titleCase(p.shading)], ['HOA', p.hasHoa === null ? 'Unknown' : p.hasHoa ? `Yes${p.hoaName ? ` · ${p.hoaName}` : ''}` : 'No'], ['Notes', p.notes]]} />
        </Card>
        <Card title="Contacts" padded={false}>
          {p.contacts.map((c: any) => (
            <Link key={c.id} href={`/contacts/${c.id}`} className="flex items-center justify-between border-b border-line px-3.5 py-2 text-sm last:border-0 hover:bg-subtle">
              <span>{c.name}</span><span className="text-xs text-ink-3">{titleCase(c.relationship)}</span>
            </Link>
          ))}
        </Card>
        <Card title="Opportunities" padded={false} className="lg:col-span-2">
          {p.deals.length === 0 && <p className="px-3.5 py-3 text-sm text-ink-3">None.</p>}
          {p.deals.map((d: any) => (
            <Link key={d.id} href={`/opportunities/${d.id}`} className="flex items-center justify-between border-b border-line px-3.5 py-2 text-sm last:border-0 hover:bg-subtle">
              <span><span className="font-mono text-xs text-ink-3">{d.reference}</span> {d.name}</span>
              <span className="flex items-center gap-2"><StagePill name={d.stage_name} color={d.stage_color} /><DealStatus status={d.status} /></span>
            </Link>
          ))}
        </Card>
      </div>
      <Dialog open={edit} onOpenChange={setEdit} title="Edit property" width="max-w-2xl" footer={<Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
        <div className="grid grid-cols-6 gap-3">
          <Field label="Street" className="col-span-4"><Input {...bind('street')} /></Field>
          <Field label="Unit" className="col-span-2"><Input {...bind('unit')} /></Field>
          <Field label="City" className="col-span-3"><Input {...bind('city')} /></Field>
          <Field label="State" className="col-span-1"><Input maxLength={2} {...bind('state')} /></Field>
          <Field label="ZIP" className="col-span-2"><Input {...bind('zip')} /></Field>
          <Field label="County" className="col-span-3"><Input {...bind('county')} /></Field>
          <Field label="Territory" className="col-span-3"><Select {...bind('territoryId')}><option value="">Auto (from ZIP/state)</option>{territories?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
          {Object.entries(ENUMS).map(([k, opts]) => (
            <Field key={k} label={titleCase(k.replace(/([A-Z])/g, '_$1'))} className="col-span-2"><Select {...bind(k)}><option value="">—</option>{opts.map((o) => <option key={o} value={o}>{titleCase(o)}</option>)}</Select></Field>
          ))}
          <Field label="Utility" className="col-span-2"><Input {...bind('utilityProvider')} /></Field>
          <Field label="Avg. monthly bill" className="col-span-2"><Input inputMode="decimal" {...bind('avgMonthlyBill')} /></Field>
          <Field label="Annual kWh" className="col-span-2"><Input inputMode="numeric" {...bind('annualKwh')} /></Field>
          <Field label="Roof type" className="col-span-2"><Input {...bind('roofType')} /></Field>
          <Field label="HOA" className="col-span-2"><Select value={val('hasHoa') === '' ? '' : String(val('hasHoa'))} onChange={(e) => setV((s: any) => ({ ...s, hasHoa: e.target.value }))}><option value="">Unknown</option><option value="true">Yes</option><option value="false">No</option></Select></Field>
          <Field label="HOA name" className="col-span-2"><Input {...bind('hoaName')} /></Field>
          <Field label="Notes" className="col-span-6"><Textarea rows={2} {...bind('notes')} /></Field>
        </div>
      </Dialog>
    </>
  );
}
