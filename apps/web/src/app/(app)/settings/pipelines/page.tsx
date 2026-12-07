'use client';

import { ArrowDown, ArrowUp, Lock, Plus } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/ui/layout';
import { Dialog } from '@/components/ui/overlays';
import { Badge, Button, Card, Field, Input, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { titleCase } from '@/lib/format';
import { useAction, usePipelines, useProjectStages } from '@/lib/hooks';

export default function PipelinesPage() {
  const { data: pipelines, refetch } = usePipelines();
  const { data: projectStages } = useProjectStages();
  const [edit, setEdit] = useState<any>(null);
  const move = useAction(({ id, position }: { id: string; position: number }) => api(`/pipeline-stages/${id}`, { method: 'PATCH', body: { position } }), { onSuccess: () => void refetch() });
  if (!pipelines) return <div className="p-6"><Skeleton className="h-40" /></div>;
  return (
    <>
      <PageHeader title="Pipelines" subtitle="Stage names, colors, order, probabilities and transition requirements. Stage keys and semantics are stable and drive reporting and integrations." />
      <div className="grid flex-1 gap-4 overflow-y-auto p-5 xl:grid-cols-[1.4fr_1fr]">
        {pipelines.map((p) => (
          <Card key={p.id} title={<span className="flex items-center gap-2">{p.name}{p.isDefault && <Badge tone="info">Default</Badge>}</span>} padded={false} action={<Button size="xs" icon={<Plus className="size-3" />} onClick={() => setEdit({ pipelineId: p.id, isNew: true, probability: 50, color: '#64748b', requirements: {} })}>Add stage</Button>}>
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-ink-3"><th className="w-16 px-3 py-2" /><th className="px-2 py-2 text-left font-medium">Stage</th><th className="px-2 py-2 text-left font-medium">Key</th><th className="px-2 py-2 text-left font-medium">Semantic</th><th className="px-2 py-2 text-right font-medium">Prob.</th><th className="px-2 py-2 text-left font-medium">Requires</th><th /></tr></thead>
              <tbody>
                {p.stages.map((s: any, i: number) => (
                  <tr key={s.id} className={`border-t border-line ${s.isActive ? '' : 'opacity-50'}`}>
                    <td className="px-3 py-1.5">
                      {!s.isOutcome && (
                        <span className="flex gap-0.5">
                          <Button size="xs" variant="ghost" aria-label="Move up" disabled={i === 0 || s.semantic === 'closed_won'} icon={<ArrowUp className="size-3" />} onClick={() => move.mutate({ id: s.id, position: s.position - 1 })} />
                          <Button size="xs" variant="ghost" aria-label="Move down" disabled={s.semantic === 'closed_won' || p.stages[i + 1]?.semantic === 'closed_won' || p.stages[i + 1]?.isOutcome} icon={<ArrowDown className="size-3" />} onClick={() => move.mutate({ id: s.id, position: s.position + 1 })} />
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5"><span className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: s.color }} />{s.name}{s.isOutcome && <Badge tone="outline">Outcome</Badge>}</span></td>
                    <td className="px-2 py-1.5 font-mono text-xs text-ink-3">{s.key}</td>
                    <td className="px-2 py-1.5"><span className="flex items-center gap-1 text-xs">{s.isSystem && <Lock className="size-3 text-ink-4" />}{titleCase(s.semantic)}</span></td>
                    <td className="px-2 py-1.5 text-right tabular">{s.probability}%</td>
                    <td className="px-2 py-1.5 text-xs text-ink-3">{[s.requirements?.requiresSignedContract && 'signed contract', s.requirements?.requiresProperty && 'property', s.requirements?.requiresAppointment && 'appointment'].filter(Boolean).join(', ') || '—'}</td>
                    <td className="px-3 py-1.5 text-right"><Button size="xs" variant="ghost" onClick={() => setEdit(s)}>Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        ))}
        <Card title="Post-sale project stages" padded={false}>
          {projectStages?.map((s) => (
            <div key={s.id} className="flex items-center justify-between border-b border-line px-3.5 py-1.5 text-sm last:border-0">
              <span className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: s.color }} />{s.name}{s.isOptional && <span className="text-2xs text-ink-4">if applicable</span>}</span>
              <span className="text-xs text-ink-3">{titleCase(s.semantic)}</span>
            </div>
          ))}
          <div className="border-t border-line px-3.5 py-2 text-xs text-ink-4">Project stages are tracked independently from the sales pipeline. Detailed engineering workflows are a Phase 4 item.</div>
        </Card>
      </div>
      {edit && <StageDialog stage={edit} onClose={() => setEdit(null)} onSaved={() => { void refetch(); setEdit(null); }} />}
    </>
  );
}

function StageDialog({ stage, onClose, onSaved }: { stage: any; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ name: stage.name ?? '', color: stage.color ?? '#64748b', probability: String(stage.probability ?? 50), isActive: stage.isActive ?? true, requirements: { ...(stage.requirements ?? {}) } });
  const save = useAction(
    () => stage.isNew
      ? api(`/pipelines/${stage.pipelineId}/stages`, { body: { name: v.name, color: v.color, probability: Number(v.probability), requirements: v.requirements } })
      : api(`/pipeline-stages/${stage.id}`, { method: 'PATCH', body: { name: v.name, color: v.color, probability: Number(v.probability), isActive: v.isActive, requirements: v.requirements } }),
    { success: 'Stage saved', onSuccess: onSaved },
  );
  const req = (k: string, label: string, locked = false) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ink" disabled={locked} checked={!!(v.requirements as any)[k]} onChange={(e) => setV({ ...v, requirements: { ...v.requirements, [k]: e.target.checked } })} />{label}{locked && <Lock className="size-3 text-ink-4" />}</label>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={stage.isNew ? 'Add stage' : `Edit ${stage.name}`} description={stage.isNew ? 'New stages are open stages inserted before Closed Won.' : `Key ${stage.key} · semantic ${stage.semantic} (fixed)`} footer={<Button variant="primary" disabled={!v.name} loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Name" className="col-span-2"><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Color"><Input type="color" value={v.color} onChange={(e) => setV({ ...v, color: e.target.value })} className="h-8 p-1" /></Field>
        <Field label="Win probability (%)"><Input inputMode="numeric" value={v.probability} onChange={(e) => setV({ ...v, probability: e.target.value })} /></Field>
        <div className="col-span-3 flex flex-col gap-1.5 rounded-md border border-line p-3">
          <div className="text-xs font-medium text-ink-2">Transition requirements</div>
          {req('requiresProperty', 'Property linked')}
          {req('requiresAppointment', 'Appointment scheduled')}
          {req('requiresSignedContract', 'Signed contract', stage.semantic === 'closed_won')}
        </div>
        {!stage.isNew && !(stage.isSystem && stage.semantic !== 'open') && (
          <label className="col-span-3 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-ink" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />Active (inactive stages are hidden; stages in use cannot be deactivated)</label>
        )}
      </div>
    </Dialog>
  );
}
