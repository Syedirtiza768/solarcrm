'use client';

import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Wrench } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ActionDialog, OwnerSelect } from '@/components/crm/dialogs';
import { PartnerSubmissions } from '@/components/crm/partner-submissions';
import { PageHeader } from '@/components/ui/layout';
import { Dialog } from '@/components/ui/overlays';
import { Banner, Button, Card, DefList, EmptyState, Field, Input, Skeleton, StagePill } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { address, dateTime, kw, money, titleCase } from '@/lib/format';
import { useAction, useProjectStages } from '@/lib/hooks';
import { useCan } from '@/lib/session';

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const { data: p, refetch, error } = useQuery({ queryKey: ['project', id], queryFn: () => api<any>(`/projects/${id}`) });
  const { data: stages } = useProjectStages();
  const [install, setInstall] = useState(false);
  const [installedKw, setInstalledKw] = useState('');
  const [wattsEdit, setWattsEdit] = useState(false);
  const saveWatts = useAction(() => api(`/projects/${id}`, { method: 'PATCH', body: { installedSystemWatts: Math.round(Number(installedKw) * 1000) } }), {
    success: 'Installed size updated — RevShare recalculated',
    onSuccess: () => { setWattsEdit(false); void refetch(); },
  });
  const move = useAction((stageId: string) => api(`/projects/${id}/transition`, { body: { stageId } }), { success: 'Project stage updated', onSuccess: () => void refetch() });
  const setCoordinator = useAction((coordinatorId: string) => api(`/projects/${id}`, { method: 'PATCH', body: { coordinatorId: coordinatorId || null } }), { success: 'Coordinator updated', onSuccess: () => void refetch() });
  if (error) return <EmptyState title="Project unavailable" description={(error as Error).message} />;
  if (!p || !stages) return <div className="p-6"><Skeleton className="h-8 w-64" /></div>;
  const cancelled = p.stage.semantic === 'cancelled';
  const cur = stages.findIndex((s) => s.id === p.stageId);
  return (
    <>
      <PageHeader
        breadcrumb={<Link href="/projects" className="hover:text-ink">Projects</Link>}
        title={<span className="flex items-center gap-2"><span className="font-mono text-sm font-normal text-ink-3">{p.reference}</span>{p.contact?.fullName}<StagePill name={p.stage.name} color={p.stage.color} /></span>}
        subtitle={address(p.property)}
        actions={!p.installedAt && !cancelled && can('projects.confirm_installation') && <Button variant="accent" icon={<Wrench className="size-3.5" />} onClick={() => setInstall(true)}>Confirm installation</Button>}
      />
      <div className="grid flex-1 content-start gap-3 overflow-y-auto p-3 md:p-4 lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-3">
          {cancelled && <Banner tone="bad" title={`Cancelled ${dateTime(p.cancelledAt)}`}>{p.cancellationReason}</Banner>}
          <Card title="Lifecycle" padded={false}>
            <ol>
              {stages.filter((s) => s.isActive && s.semantic !== 'cancelled').map((s, i) => {
                const done = i < cur || (p.installedAt && s.semantic === 'installed' && i <= cur);
                const isCur = s.id === p.stageId;
                const canMove = can('projects.write') && !isCur && !cancelled && s.semantic === 'active';
                return (
                  <li key={s.id} className={cn('flex items-center justify-between border-b border-line px-3.5 py-2 last:border-0', isCur && 'bg-accent-soft/50')}>
                    <span className="flex items-center gap-2 text-sm">
                      {done ? <CheckCircle2 className="size-4 text-ok" /> : <span className={cn('size-4 rounded-full border-2', isCur ? 'border-accent' : 'border-line-strong')} />}
                      <span className={cn(isCur && 'font-medium')}>{s.name}</span>
                      {s.isOptional && <span className="text-2xs text-ink-4">if applicable</span>}
                    </span>
                    {canMove && <Button size="xs" variant="ghost" loading={move.isPending && move.variables === s.id} onClick={() => move.mutate(s.id)}>Move here</Button>}
                    {s.semantic === 'installed' && s.key === 'installed' && !p.installedAt && !cancelled && can('projects.confirm_installation') && <Button size="xs" onClick={() => setInstall(true)}>Confirm installation</Button>}
                    {(s.semantic === 'pto' || s.semantic === 'completed') && p.installedAt && !isCur && can('projects.write') && <Button size="xs" variant="ghost" onClick={() => move.mutate(s.id)}>Move here</Button>}
                  </li>
                );
              })}
            </ol>
          </Card>
          <PartnerSubmissions dealId={p.dealId} />
          <Card title="Stage history" padded={false}>
            {p.history.map((h: any) => (
              <div key={h.id} className="border-b border-line px-3.5 py-2 text-sm last:border-0">
                <div>{h.from_stage_name ? `${h.from_stage_name} → ` : ''}<span className="font-medium">{h.to_stage_name}</span></div>
                <div className="text-xs text-ink-3">{dateTime(h.changed_at)}{h.changed_by_name?.trim() && ` · ${h.changed_by_name}`}{h.note && ` · ${h.note}`}</div>
              </div>
            ))}
          </Card>
        </div>
        <div className="flex flex-col gap-3">
          <Card title="Sale" action={<Link href={`/opportunities/${p.dealId}`} className="text-xs text-ink-3 hover:text-ink">Opportunity →</Link>}>
            <DefList items={[['Deal', <span key="d" className="font-mono">{p.deal?.reference}</span>], ['Original close', dateTime(p.deal?.firstClosedWonAt)], ['DC size', kw(p.contract?.system_size_watts)], can('reports.financial') && ['Contract value', money(p.contract?.contract_value, { cents: true })], ['Financing', [titleCase(p.contract?.financing_type), p.contract?.financing_partner].filter((x) => x && x !== '—').join(' · ')], ['Battery', p.contract?.includes_battery ? 'Yes' : 'No']]} />
          </Card>
          <Card title="Project">
            <div className="flex flex-col gap-3">
              <Field label="Coordinator">
                <OwnerSelect value={p.coordinatorId ?? ''} onChange={(v) => setCoordinator.mutate(v)} label="Coordinator" />
              </Field>
              <DefList items={[['Installed', dateTime(p.installedAt)],
                p.installedAt && ['Installed size', <span key="w" className="flex items-center gap-2 tabular">{kw(p.installedSystemWatts)}{p.contract?.system_size_watts && p.installedSystemWatts !== p.contract.system_size_watts && <span className="text-xs text-warn">contract {kw(p.contract.system_size_watts)}</span>}{can('projects.write') && <button className="text-xs text-ink-3 hover:text-ink" onClick={() => { setInstalledKw(String((p.installedSystemWatts ?? 0) / 1000)); setWattsEdit(true); }}>Correct</button>}</span>],
                ['PTO', dateTime(p.ptoAt)], ['Completed', dateTime(p.completedAt)], ['HOA required', p.hoaRequired === null ? 'Unknown' : p.hoaRequired ? 'Yes' : 'No']]} />
            </div>
          </Card>
        </div>
      </div>
      <ActionDialog
        open={install}
        onOpenChange={setInstall}
        title="Confirm installation"
        description="Record the actual installation date and as-built size. Solcertain bills on installed watts, so confirm the final DC size. This is audited and notifies Solcertain for attributed deals (installed event — never a second closed_won)."
        confirmLabel="Confirm installation"
        dateLabel="Installed at"
        onConfirm={async ({ date }) => {
          const kwVal = installedKw || (p.contract?.system_size_watts ? String(p.contract.system_size_watts / 1000) : '');
          await api(`/projects/${id}/confirm-installation`, { body: { installedAt: date, installedSystemWatts: kwVal ? Math.round(Number(kwVal) * 1000) : undefined }, headers: { 'Idempotency-Key': `install-${id}` } });
          toast.success('Installation confirmed');
          void refetch();
        }}
      >
        <Field label="Installed DC size (kW)" hint={p.contract?.system_size_watts ? `Contracted ${kw(p.contract.system_size_watts)} — change only if the as-built size differs` : 'Final as-built DC size'}>
          <Input inputMode="decimal" value={installedKw || (p.contract?.system_size_watts ? String(p.contract.system_size_watts / 1000) : '')} onChange={(e) => setInstalledKw(e.target.value)} />
        </Field>
      </ActionDialog>
      <Dialog open={wattsEdit} onOpenChange={setWattsEdit} title="Correct installed size" description="Solcertain's RevShare follows installed watts until invoicing; a change after an invoice is flagged for an adjustment on the next statement." footer={<Button variant="primary" disabled={!(Number(installedKw) > 0)} loading={saveWatts.isPending} onClick={() => saveWatts.mutate()}>Save</Button>}>
        <Field label="Installed DC size (kW)" hint={installedKw ? `${Math.round(Number(installedKw) * 1000).toLocaleString()} W DC` : undefined}><Input inputMode="decimal" value={installedKw} onChange={(e) => setInstalledKw(e.target.value)} /></Field>
      </Dialog>
    </>
  );
}
