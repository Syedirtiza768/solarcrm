'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as Popover from '@radix-ui/react-popover';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, ChevronsUpDown, KeyRound, LogOut, Menu as MenuIcon, Search, Sun } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Menu } from '@/components/ui/overlays';
import { Avatar, Kbd, Skeleton } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { relative } from '@/lib/format';
import { SessionProvider, useLogout, useSession, useUi } from '@/lib/session';
import { CommandPalette } from './command-palette';
import { NAV } from './nav';

function Sidebar({ className }: { className?: string }) {
  const { me, can } = useSession();
  const pathname = usePathname();
  const logout = useLogout();
  const router = useRouter();
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`));
  return (
    <aside className={cn('flex h-full w-[232px] shrink-0 flex-col border-r border-line bg-subtle/60', className)}>
      <div className="flex h-12 items-center gap-2 px-3">
        <span className="flex size-6 items-center justify-center rounded-md bg-ink text-accent">
          <Sun className="size-3.5" />
        </span>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-sm font-semibold">{me.organization.name}</div>
          <div className="text-2xs text-ink-3">SolarOS CRM</div>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 pb-3" aria-label="Main">
        {NAV.map((s) => {
          const items = s.items.filter((i) => !i.permission || can(i.permission));
          if (!items.length) return null;
          return (
            <div key={s.section} className="mt-3 first:mt-1">
              <div className="mb-0.5 px-2 text-2xs font-medium uppercase tracking-wider text-ink-4">{s.section}</div>
              {items.map((i) => (
                <Link
                  key={i.href}
                  href={i.href}
                  className={cn(
                    'group flex h-7 items-center gap-2 rounded-md px-2 text-sm text-ink-2 transition-colors hover:bg-muted hover:text-ink',
                    isActive(i.href) && 'bg-surface font-medium text-ink shadow-card ring-1 ring-line',
                  )}
                >
                  <i.icon className={cn('size-4 text-ink-3 group-hover:text-ink-2', isActive(i.href) && 'text-accent')} />
                  {i.label}
                </Link>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="border-t border-line p-2">
        <Menu
          align="start"
          trigger={
            <button className="flex w-full items-center gap-2 rounded-md p-1.5 text-left hover:bg-muted">
              <Avatar name={`${me.firstName} ${me.lastName}`} />
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-sm font-medium">{me.firstName} {me.lastName}</div>
                <div className="truncate text-2xs text-ink-3">{me.roles.map((r) => r.name).join(', ')}</div>
              </div>
              <ChevronsUpDown className="size-3.5 text-ink-4" />
            </button>
          }
          items={[
            { label: 'Account & security', icon: <KeyRound />, onSelect: () => router.push('/account') },
            'separator',
            { label: 'Sign out', icon: <LogOut />, onSelect: logout },
          ]}
        />
      </div>
    </aside>
  );
}

function Notifications() {
  const qc = useQueryClient();
  const router = useRouter();
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: any[]; unreadCount: number }>('/notifications'), refetchInterval: 60_000 });
  const markAll = useMutation({ mutationFn: () => api('/notifications/read', { body: { all: true } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button className="relative flex size-7 items-center justify-center rounded-md text-ink-3 hover:bg-muted hover:text-ink" aria-label="Notifications">
          <Bell className="size-4" />
          {!!data?.unreadCount && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-accent" />}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className="z-50 w-[380px] rounded-lg border border-line bg-surface shadow-pop data-[state=open]:animate-fade-in">
          <div className="flex h-10 items-center justify-between border-b border-line px-3">
            <span className="text-sm font-semibold">Notifications</span>
            {!!data?.unreadCount && (
              <button className="text-xs text-ink-3 hover:text-ink" onClick={() => markAll.mutate()}>
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {!data?.items.length && <div className="px-3 py-8 text-center text-sm text-ink-3">You’re all caught up.</div>}
            {data?.items.map((n) => (
              <button
                key={n.id}
                onClick={() => {
                  void api('/notifications/read', { body: { ids: [n.id] } }).then(() => qc.invalidateQueries({ queryKey: ['notifications'] }));
                  if (n.link) router.push(n.link);
                }}
                className="flex w-full gap-2.5 border-b border-line px-3 py-2.5 text-left last:border-0 hover:bg-subtle"
              >
                <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : n.severity === 'critical' ? 'bg-bad' : n.severity === 'warning' ? 'bg-warn' : 'bg-info')} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-ink">{n.title}</span>
                  {n.body && <span className="line-clamp-2 block text-xs text-ink-3">{n.body}</span>}
                  <span className="mt-0.5 block text-2xs text-ink-4">{relative(n.createdAt)}</span>
                </span>
              </button>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Server-Sent Events → cache invalidation + toasts. */
function useRealtime() {
  const qc = useQueryClient();
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      es = new EventSource('/api/v1/events/stream');
      es.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.type === 'notification') {
            void qc.invalidateQueries({ queryKey: ['notifications'] });
            toast(m.title);
          }
          if (m.type === 'integration_event' || m.type === 'deal') {
            void qc.invalidateQueries({ queryKey: ['integration'] });
            void qc.invalidateQueries({ queryKey: ['deal'] });
          }
        } catch {
          /* heartbeat */
        }
      };
      es.onerror = async () => {
        es?.close();
        // EventSource can't see the status code; check the session before reconnecting so an
        // expired session doesn't retry forever (the next API call redirects to sign-in).
        const alive = await fetch('/api/v1/auth/me', { credentials: 'same-origin' })
          .then(async (r) => r.ok || (r.status === 401 && (await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' })).ok))
          .catch(() => true);
        if (alive) retry = setTimeout(connect, 10_000);
      };
    };
    connect();
    return () => {
      es?.close();
      clearTimeout(retry);
    };
  }, [qc]);
}

/** g + key navigation, ⌘K palette */
function useShortcuts() {
  const router = useRouter();
  const setOpen = useUi((s) => s.setPaletteOpen);
  const pending = useRef<number>(0);
  useEffect(() => {
    const map: Record<string, string> = { h: '/', c: '/contacts', l: '/leads', o: '/opportunities', t: '/tasks', p: '/projects', r: '/reconciliation', i: '/settings/integrations' };
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
        return;
      }
      if (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === 'g') pending.current = Date.now();
      else if (Date.now() - pending.current < 1000 && map[e.key]) {
        pending.current = 0;
        router.push(map[e.key]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router, setOpen]);
}

function ShellInner({ children }: { children: ReactNode }) {
  useRealtime();
  useShortcuts();
  const setOpen = useUi((s) => s.setPaletteOpen);
  const [navOpen, setNavOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setNavOpen(false), [pathname]);
  return (
    // h-dvh: iOS Safari's 100vh includes the area under the URL bar
    <div className="flex h-dvh overflow-hidden">
      <Sidebar className="hidden md:flex" />
      {/* phones / small tablets: sidebar as a slide-out drawer */}
      <DialogPrimitive.Root open={navOpen} onOpenChange={setNavOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-ink/30 data-[state=open]:animate-fade-in md:hidden" />
          <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-50 flex max-w-[85vw] bg-canvas shadow-pop data-[state=open]:animate-fade-in md:hidden" aria-describedby={undefined}>
            <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
            <Sidebar className="w-[260px] max-w-[85vw] border-r-0" />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-2 md:h-10 md:gap-3 md:px-3">
          <button onClick={() => setNavOpen(true)} className="flex size-8 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-muted md:hidden" aria-label="Open navigation">
            <MenuIcon className="size-5" />
          </button>
          <button onClick={() => setOpen(true)} className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-subtle px-2 text-sm text-ink-4 hover:border-line-strong md:h-7 md:w-[360px] md:max-w-[50vw] md:flex-none">
            <Search className="size-3.5 shrink-0" />
            <span className="flex-1 truncate text-left"><span className="md:hidden">Search…</span><span className="hidden md:inline">Search contacts, deals, lead IDs…</span></span>
            <span className="hidden items-center gap-1 md:flex"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
          </button>
          <Notifications />
        </div>
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</main>
      </div>
      <CommandPalette />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider
      fallback={
        <div className="flex h-screen">
          <div className="w-[232px] border-r border-line bg-subtle/60 p-3">
            <Skeleton className="h-6 w-32" />
          </div>
          <div className="flex-1 p-6">
            <Skeleton className="h-6 w-48" />
          </div>
        </div>
      }
    >
      <ShellInner>{children}</ShellInner>
    </SessionProvider>
  );
}
