'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as Dropdown from '@radix-ui/react-dropdown-menu';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Dialog({
  open, onOpenChange, title, description, children, footer, width = 'max-w-lg',
}: { open: boolean; onOpenChange: (v: boolean) => void; title: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode; width?: string }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/20 backdrop-blur-[1px] data-[state=open]:animate-fade-in" />
        <DialogPrimitive.Content
          className={cn('fixed left-1/2 top-[12vh] z-50 flex max-h-[76vh] w-[calc(100vw-2rem)] -translate-x-1/2 flex-col rounded-xl border border-line bg-surface shadow-pop data-[state=open]:animate-fade-in', width)}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
            <div>
              <DialogPrimitive.Title className="text-base font-semibold text-ink">{title}</DialogPrimitive.Title>
              {description && <DialogPrimitive.Description className="mt-0.5 text-sm text-ink-3">{description}</DialogPrimitive.Description>}
            </div>
            <DialogPrimitive.Close className="rounded p-1 text-ink-3 hover:bg-muted hover:text-ink" aria-label="Close">
              <X className="size-4" />
            </DialogPrimitive.Close>
          </div>
          <div className="overflow-y-auto px-4 py-4">{children}</div>
          {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-subtle/60 px-4 py-2.5">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Contextual right-hand side panel for quick record views. */
export function Sheet({ open, onOpenChange, title, subtitle, actions, children, width = 'w-[520px]' }: { open: boolean; onOpenChange: (v: boolean) => void; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; width?: string }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-ink/10 data-[state=open]:animate-fade-in" />
        <DialogPrimitive.Content className={cn('fixed inset-y-0 right-0 z-40 flex max-w-[100vw] flex-col border-l border-line bg-surface shadow-pop data-[state=open]:animate-slide-in', width)}>
          <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <DialogPrimitive.Title className="truncate text-base font-semibold text-ink">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description asChild>
                <div className="mt-0.5 text-sm text-ink-3">{subtitle}</div>
              </DialogPrimitive.Description>
            </div>
            <div className="flex items-center gap-1">
              {actions}
              <DialogPrimitive.Close className="rounded p-1 text-ink-3 hover:bg-muted hover:text-ink" aria-label="Close">
                <X className="size-4" />
              </DialogPrimitive.Close>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function Menu({ trigger, items, align = 'end' }: { trigger: ReactNode; align?: 'start' | 'end'; items: Array<{ label: ReactNode; onSelect: () => void; icon?: ReactNode; danger?: boolean; disabled?: boolean } | 'separator'> }) {
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>{trigger}</Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content align={align} sideOffset={4} className="z-50 min-w-44 rounded-lg border border-line bg-surface p-1 shadow-pop data-[state=open]:animate-fade-in">
          {items.map((it, i) =>
            it === 'separator' ? (
              <Dropdown.Separator key={i} className="my-1 h-px bg-line" />
            ) : (
              <Dropdown.Item
                key={i}
                disabled={it.disabled}
                onSelect={it.onSelect}
                className={cn(
                  'flex h-7 cursor-default items-center gap-2 rounded px-2 text-sm outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-muted',
                  it.danger ? 'text-bad' : 'text-ink',
                )}
              >
                {it.icon && <span className="text-ink-3 [&>svg]:size-3.5">{it.icon}</span>}
                {it.label}
              </Dropdown.Item>
            ),
          )}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function Tooltip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  if (!content) return <>{children}</>;
  return (
    <TooltipPrimitive.Root delayDuration={250}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={5} className="z-50 max-w-72 rounded-md bg-ink px-2 py-1 text-xs leading-snug text-white shadow-pop">
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export const TooltipProvider = TooltipPrimitive.Provider;
