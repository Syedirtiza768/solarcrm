'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { Building2, FileText, KanbanSquare, Plus, Search, UserRound, Zap } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Kbd } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { useSession, useUi } from '@/lib/session';
import { NAV } from './nav';

type Hit = { id: string; title: string; subtitle: string | null };

export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const setOpen = useUi((s) => s.setPaletteOpen);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const router = useRouter();
  const { can } = useSession();
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 180);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (!open) setQ('');
  }, [open]);
  const { data, isFetching } = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => api<Record<'contacts' | 'deals' | 'leads' | 'properties', Hit[]>>('/search', { query: { q: debounced } }),
    enabled: open && debounced.trim().length >= 2,
  });
  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };
  const group = (heading: string, hits: Hit[] | undefined, href: (id: string) => string, Icon: typeof UserRound) =>
    hits?.length ? (
      <Command.Group heading={heading}>
        {hits.map((h) => (
          <Command.Item key={h.id} value={`${heading}-${h.id}-${h.title}`} onSelect={() => go(href(h.id))}>
            <Icon className="size-4 text-ink-3" />
            <span className="truncate">{h.title}</span>
            {h.subtitle && <span className="ml-auto truncate text-xs text-ink-4">{h.subtitle}</span>}
          </Command.Item>
        ))}
      </Command.Group>
    ) : null;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/20 data-[state=open]:animate-fade-in" />
        <DialogPrimitive.Content className="fixed left-1/2 top-[14vh] z-50 w-[640px] max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-surface shadow-pop">
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          <Command shouldFilter={debounced.length < 2} className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-ink-4 [&_[cmdk-item]]:mx-1.5 [&_[cmdk-item]]:flex [&_[cmdk-item]]:h-8 [&_[cmdk-item]]:cursor-default [&_[cmdk-item]]:items-center [&_[cmdk-item]]:gap-2.5 [&_[cmdk-item]]:rounded-md [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:text-sm [&_[cmdk-item][data-selected=true]]:bg-muted">
            <div className="flex items-center gap-2 border-b border-line px-3">
              <Search className="size-4 text-ink-4" />
              <Command.Input value={q} onValueChange={setQ} autoFocus placeholder="Search or jump to…" className="h-11 flex-1 bg-transparent text-base outline-none placeholder:text-ink-4" />
              {isFetching && <span className="text-xs text-ink-4">Searching…</span>}
              <Kbd>Esc</Kbd>
            </div>
            <Command.List className="max-h-[420px] overflow-y-auto pb-2">
              <Command.Empty className="px-4 py-8 text-center text-sm text-ink-3">No results.</Command.Empty>
              {debounced.length >= 2 && (
                <>
                  {group('Contacts', data?.contacts, (id) => `/contacts/${id}`, UserRound)}
                  {group('Opportunities', data?.deals, (id) => `/opportunities/${id}`, KanbanSquare)}
                  {group('Leads', data?.leads, (id) => `/leads/${id}`, Zap)}
                  {group('Properties', data?.properties, (id) => `/properties/${id}`, Building2)}
                </>
              )}
              {debounced.length < 2 && (
                <>
                  <Command.Group heading="Create">
                    {can('leads.write') && (
                      <Command.Item onSelect={() => go('/leads?new=1')}>
                        <Plus className="size-4 text-ink-3" /> New lead
                      </Command.Item>
                    )}
                    {can('contacts.write') && (
                      <Command.Item onSelect={() => go('/contacts?new=1')}>
                        <Plus className="size-4 text-ink-3" /> New contact
                      </Command.Item>
                    )}
                    {can('deals.write') && (
                      <Command.Item onSelect={() => go('/opportunities?new=1')}>
                        <Plus className="size-4 text-ink-3" /> New opportunity
                      </Command.Item>
                    )}
                  </Command.Group>
                  <Command.Group heading="Go to">
                    {NAV.flatMap((s) => s.items)
                      .filter((i) => !i.permission || can(i.permission))
                      .map((i) => (
                        <Command.Item key={i.href} value={`go ${i.label}`} onSelect={() => go(i.href)}>
                          <i.icon className="size-4 text-ink-3" />
                          {i.label}
                          {i.shortcut && <span className="ml-auto font-mono text-2xs text-ink-4">{i.shortcut}</span>}
                        </Command.Item>
                      ))}
                    <Command.Item value="go api documentation" onSelect={() => window.open('/api/docs', '_blank')}>
                      <FileText className="size-4 text-ink-3" /> API documentation
                    </Command.Item>
                  </Command.Group>
                </>
              )}
            </Command.List>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
