'use client';

import { useQuery } from '@tanstack/react-query';
import {
  ArrowRightLeft, Calendar, CheckSquare, FileSignature, GitMerge, Info, Mail, MessageSquare, Phone, Plug, ShieldCheck, Sparkles, StickyNote, UserCheck, Wrench,
} from 'lucide-react';
import { useState } from 'react';
import { Button, EmptyState, Skeleton, Textarea } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { dateTime, relative } from '@/lib/format';
import { useAction } from '@/lib/hooks';

const ICON: Record<string, typeof Info> = {
  note: StickyNote, call: Phone, email: Mail, sms: MessageSquare, meeting: Calendar, stage_change: ArrowRightLeft, assignment: UserCheck,
  lead_created: Sparkles, contract: FileSignature, task: CheckSquare, appointment: Calendar, integration: Plug, merge: GitMerge, consent: ShieldCheck, project: Wrench, system: Info,
};

export function Timeline({ path, queryKey, links }: { path: string; queryKey: unknown[]; links: Record<string, string> }) {
  const { data, isLoading, refetch } = useQuery({ queryKey: [...queryKey, 'timeline'], queryFn: () => api<{ data: any[] }>(path, { query: { pageSize: 100 } }) });
  const [note, setNote] = useState('');
  const add = useAction(() => api('/notes', { body: { body: note, ...links } }), { success: 'Note added', onSuccess: () => { setNote(''); void refetch(); } });
  return (
    <div className="flex flex-col">
      <div className="border-b border-line p-3">
        <Textarea rows={2} placeholder="Add a note… (Ctrl+Enter to save)" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && note.trim() && add.mutate()} />
        <div className="mt-2 flex justify-end">
          <Button size="xs" variant="primary" disabled={!note.trim()} loading={add.isPending} onClick={() => add.mutate()}>Add note</Button>
        </div>
      </div>
      {isLoading && <div className="space-y-3 p-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>}
      {!isLoading && !data?.data.length && <EmptyState title="No activity yet" description="Calls, notes, stage changes and partner submissions will appear here." />}
      <ol className="relative px-4 py-3">
        {data?.data.map((a, i) => {
          const Icon = ICON[a.type] ?? Info;
          const tone = a.type === 'integration' ? (/blocked/i.test(a.subject) ? 'text-warn bg-warn-soft' : 'text-info bg-info-soft') : a.type === 'stage_change' ? 'text-accent bg-accent-soft' : 'text-ink-3 bg-muted';
          return (
            <li key={a.id} className="relative flex gap-3 pb-4">
              {i < data.data.length - 1 && <span className="absolute left-[11px] top-6 h-[calc(100%-16px)] w-px bg-line" />}
              <span className={cn('relative z-[1] mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full', tone)}>
                <Icon className="size-3" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm text-ink">{a.subject}</span>
                  <time className="shrink-0 text-2xs text-ink-4" title={dateTime(a.occurredAt)}>{relative(a.occurredAt)}</time>
                </div>
                {a.body && <p className="mt-0.5 whitespace-pre-wrap text-sm text-ink-2">{a.body}</p>}
                {a.actor && <div className="mt-0.5 text-2xs text-ink-4">by {a.actor.fullName}</div>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
