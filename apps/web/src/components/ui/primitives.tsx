'use client';

import { Loader2 } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import { initials } from '@/lib/format';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
  size?: 'xs' | 'sm' | 'md';
  loading?: boolean;
  icon?: ReactNode;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'sm', loading, icon, className, children, disabled, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors select-none',
        'disabled:pointer-events-none disabled:opacity-50',
        size === 'xs' && 'h-6 px-2 text-xs',
        size === 'sm' && 'h-7 px-2.5 text-sm',
        size === 'md' && 'h-8 px-3 text-sm',
        variant === 'primary' && 'bg-ink text-white hover:bg-ink/90 shadow-[inset_0_1px_0_rgb(255_255_255/0.1)]',
        variant === 'accent' && 'bg-accent text-white hover:bg-accent/90',
        variant === 'secondary' && 'border border-line bg-surface text-ink hover:bg-subtle shadow-card',
        variant === 'ghost' && 'text-ink-2 hover:bg-muted hover:text-ink',
        variant === 'danger' && 'border border-bad/20 bg-bad-soft text-bad hover:bg-bad/10',
        !children && (size === 'xs' ? 'w-6 px-0' : size === 'sm' ? 'w-7 px-0' : 'w-8 px-0'),
        className,
      )}
      {...props}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
});

const fieldBase =
  'w-full rounded-md border border-line bg-surface px-2.5 text-sm text-ink placeholder:text-ink-4 shadow-card transition-colors hover:border-line-strong focus:border-focus focus:outline-none focus:ring-2 focus:ring-focus/15 disabled:bg-subtle disabled:text-ink-3 aria-[invalid=true]:border-bad';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={cn(fieldBase, 'h-8', className)} {...p} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} className={cn(fieldBase, 'min-h-20 py-1.5 leading-relaxed', className)} {...p} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...p }, ref) {
  return (
    <select
      ref={ref}
      className={cn(
        fieldBase,
        'h-8 appearance-none bg-[url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A//www.w3.org/2000/svg%27%20width%3D%2712%27%20height%3D%2712%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27%238f8a85%27%20stroke-width%3D%272%27%3E%3Cpath%20d%3D%27m6%209%206%206%206-6%27/%3E%3C/svg%3E")] bg-[right_0.5rem_center] bg-no-repeat pr-7',
        className,
      )}
      {...p}
    >
      {children}
    </select>
  );
});

export function Field({ label, hint, error, children, className, required }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; className?: string; required?: boolean }) {
  return (
    <label className={cn('flex flex-col gap-1', className)}>
      <span className="text-xs font-medium text-ink-2">
        {label}
        {required && <span className="text-bad"> *</span>}
      </span>
      {children}
      {error ? <span className="text-xs text-bad">{error}</span> : hint ? <span className="text-xs text-ink-3">{hint}</span> : null}
    </label>
  );
}

const TONES = {
  neutral: 'bg-muted text-ink-2 ring-line',
  ok: 'bg-ok-soft text-ok ring-ok/20',
  warn: 'bg-warn-soft text-warn ring-warn/20',
  bad: 'bg-bad-soft text-bad ring-bad/20',
  info: 'bg-info-soft text-info ring-info/20',
  accent: 'bg-accent-soft text-accent ring-accent/20',
  outline: 'bg-transparent text-ink-2 ring-line-strong',
};
export type Tone = keyof typeof TONES;

export function Badge({ tone = 'neutral', children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: string }) {
  return (
    <span className={cn('inline-flex h-5 items-center gap-1 whitespace-nowrap rounded px-1.5 text-xs font-medium ring-1 ring-inset', TONES[tone], className)}>
      {dot && <span className="size-1.5 rounded-full" style={{ background: dot }} />}
      {children}
    </span>
  );
}

export function StagePill({ name, color }: { name: string; color?: string | null }) {
  return (
    <span className="inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface pl-1.5 pr-2 text-xs font-medium text-ink-2">
      <span className="size-2 rounded-full" style={{ background: color ?? '#94a3b8' }} />
      {name}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-line bg-surface px-1 font-mono text-[10px] text-ink-3 shadow-card">{children}</kbd>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded bg-muted', className)} />;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin text-ink-3', className)} />;
}

export function Avatar({ name, className }: { name?: string | null; className?: string }) {
  let h = 0;
  for (const c of name ?? '') h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <span
      className={cn('inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white', className)}
      style={{ background: `hsl(${h} 35% 48%)` }}
      title={name ?? undefined}
    >
      {initials(name)}
    </span>
  );
}

export function EmptyState({ icon, title, description, action, className }: { icon?: ReactNode; title: string; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      {icon && <div className="mb-3 flex size-10 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 shadow-card">{icon}</div>}
      <div className="text-base font-medium text-ink">{title}</div>
      {description && <div className="mt-1 max-w-sm text-sm text-ink-3">{description}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Card({ children, className, title, action, padded = true }: { children: ReactNode; className?: string; title?: ReactNode; action?: ReactNode; padded?: boolean }) {
  return (
    <section className={cn('rounded-lg border border-line bg-surface shadow-card', className)}>
      {(title || action) && (
        <header className="flex h-10 items-center justify-between gap-2 border-b border-line px-3.5">
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {action}
        </header>
      )}
      <div className={cn(padded && 'p-3.5')}>{children}</div>
    </section>
  );
}

/** Label/value pairs in a compact 2-column grid (record detail side panels). */
export function DefList({ items, className }: { items: Array<[ReactNode, ReactNode] | null | false>; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[minmax(110px,40%)_1fr] gap-x-3 gap-y-2 text-sm', className)}>
      {items.filter(Boolean).map((it, i) => {
        const [k, v] = it as [ReactNode, ReactNode];
        return (
          <div key={i} className="contents">
            <dt className="text-ink-3">{k}</dt>
            <dd className="min-w-0 break-words text-ink">{v ?? '—'}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function Banner({ tone = 'info', title, children, action, className }: { tone?: 'info' | 'warn' | 'bad' | 'ok'; title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  const t = { info: 'border-info/20 bg-info-soft text-info', warn: 'border-warn/25 bg-warn-soft text-warn', bad: 'border-bad/20 bg-bad-soft text-bad', ok: 'border-ok/20 bg-ok-soft text-ok' }[tone];
  return (
    <div className={cn('flex items-start gap-3 rounded-lg border px-3.5 py-2.5', t, className)}>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{title}</div>
        {children && <div className="mt-0.5 text-sm text-ink-2">{children}</div>}
      </div>
      {action}
    </div>
  );
}
