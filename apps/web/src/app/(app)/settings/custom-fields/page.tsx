'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus, Shapes } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/ui/layout';
import { Dialog } from '@/components/ui/overlays';
import { Badge, Button, Card, EmptyState, Field, Input, Select } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { titleCase } from '@/lib/format';
import { useAction } from '@/lib/hooks';

export default function CustomFieldsPage() {
  const { data, refetch } = useQuery({ queryKey: ['custom-fields'], queryFn: () => api<any[]>('/custom-fields') });
  const [edit, setEdit] = useState<any>(null);
  const groups = ['contact', 'lead', 'deal', 'property'];
  return (
    <>
      <PageHeader title="Custom fields" subtitle="Organization-specific attributes, validated on every write" actions={<Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEdit({ entityType: 'contact', fieldType: 'text', options: [] })}>Add field</Button>} />
      <div className="grid flex-1 gap-4 overflow-y-auto p-5 lg:grid-cols-2">
        {data && data.length === 0 && <div className="lg:col-span-2"><EmptyState icon={<Shapes className="size-5" />} title="No custom fields yet" description="Add fields such as roof age, HOA contact or referral partner to contacts, leads, opportunities or properties." /></div>}
        {groups.map((g) => {
          const items = data?.filter((d) => d.entityType === g) ?? [];
          if (!items.length) return null;
          return (
            <Card key={g} title={`${titleCase(g)} fields`} padded={false}>
              {items.map((d) => (
                <button key={d.id} onClick={() => setEdit(d)} className="flex w-full items-center justify-between border-b border-line px-3.5 py-2 text-left text-sm last:border-0 hover:bg-subtle">
                  <span>{d.label} <span className="font-mono text-2xs text-ink-4">{d.key}</span></span>
                  <span className="flex gap-1">{d.required && <Badge tone="warn">Required</Badge>}<Badge tone="outline">{d.fieldType}</Badge>{!d.isActive && <Badge tone="neutral">Inactive</Badge>}</span>
                </button>
              ))}
            </Card>
          );
        })}
      </div>
      {edit && <FieldDialog def={edit} onClose={() => setEdit(null)} onSaved={() => { void refetch(); setEdit(null); }} />}
    </>
  );
}

function FieldDialog({ def, onClose, onSaved }: { def: any; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ entityType: def.entityType, label: def.label ?? '', fieldType: def.fieldType, options: (def.options ?? []).join(', '), required: def.required ?? false, isActive: def.isActive ?? true });
  const save = useAction(
    () => api(def.id ? `/custom-fields/${def.id}` : '/custom-fields', { method: def.id ? 'PATCH' : 'POST', body: { ...v, options: v.options.split(',').map((s: string) => s.trim()).filter(Boolean), ...(def.id ? { entityType: undefined, fieldType: undefined } : {}) } }),
    { success: 'Field saved', onSuccess: onSaved },
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={def.id ? `Edit ${def.label}` : 'Add custom field'} footer={<Button variant="primary" disabled={!v.label} loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Record type"><Select disabled={!!def.id} value={v.entityType} onChange={(e) => setV({ ...v, entityType: e.target.value })}>{['contact', 'lead', 'deal', 'property'].map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}</Select></Field>
        <Field label="Type"><Select disabled={!!def.id} value={v.fieldType} onChange={(e) => setV({ ...v, fieldType: e.target.value })}>{['text', 'number', 'date', 'boolean', 'select'].map((x) => <option key={x}>{x}</option>)}</Select></Field>
        <Field label="Label" className="col-span-2"><Input value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} /></Field>
        {v.fieldType === 'select' && <Field label="Options (comma-separated)" className="col-span-2"><Input value={v.options} onChange={(e) => setV({ ...v, options: e.target.value })} /></Field>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ink" checked={v.required} onChange={(e) => setV({ ...v, required: e.target.checked })} />Required on create</label>
        {def.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ink" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />Active</label>}
      </div>
    </Dialog>
  );
}
