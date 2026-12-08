'use client';

import * as TabsPrimitive from '@radix-ui/react-tabs';
import { Search } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function PageHeader({ title, subtitle, actions, breadcrumb, children }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; breadcrumb?: ReactNode; children?: ReactNode }) {
  return (
    <div className="shrink-0 border-b border-line bg-surface">
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2 md:px-5">
        <div className="min-w-0">
          {breadcrumb && <div className="mb-0.5 text-xs text-ink-3">{breadcrumb}</div>}
          <h1 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-ink">{title}</h1>
          {subtitle && <div className="truncate text-xs text-ink-3">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

/** Filter/search row under a page header. */
export function Toolbar({ children, right }: { children?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2 md:px-5">
      <div className="flex flex-1 flex-wrap items-center gap-2">{children}</div>
      {right && <div className="flex items-center gap-2">{right}</div>}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…', className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  useEffect(() => {
    const t = setTimeout(() => local !== value && onChange(local), 250);
    return () => clearTimeout(t);
  }, [local]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={cn('relative w-full sm:w-64', className)}>
      <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-4" />
      <input
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        placeholder={placeholder}
        className="h-7 w-full rounded-md border border-line bg-surface pl-7 pr-2 text-sm placeholder:text-ink-4 hover:border-line-strong focus:border-focus focus:outline-none focus:ring-2 focus:ring-focus/15"
      />
    </div>
  );
}

/** Segmented pill filter. */
export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode }> }) {
  return (
    <div className="inline-flex h-7 items-center rounded-md border border-line bg-subtle p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn('h-full rounded-[5px] px-2.5 text-xs font-medium text-ink-3 transition-colors hover:text-ink', value === o.value && 'bg-surface text-ink shadow-card ring-1 ring-line')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function FilterSelect({ value, onChange, children, label }: { value: string; onChange: (v: string) => void; children: ReactNode; label: string }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        'h-7 rounded-md border border-dashed border-line-strong bg-surface px-2 text-xs text-ink-2 hover:border-ink-4 focus:outline-none focus:ring-2 focus:ring-focus/15',
        value && 'border-solid border-ink/20 bg-subtle text-ink',
      )}
    >
      {children}
    </select>
  );
}

export function Tabs({ value, onValueChange, tabs, children }: { value: string; onValueChange: (v: string) => void; tabs: Array<{ value: string; label: ReactNode; count?: number }>; children: ReactNode }) {
  return (
    <TabsPrimitive.Root value={value} onValueChange={onValueChange} className="flex min-h-0 flex-1 flex-col">
      <TabsPrimitive.List className="flex shrink-0 gap-4 overflow-x-auto border-b border-line bg-surface px-3 md:px-5">
        {tabs.map((t) => (
          <TabsPrimitive.Trigger
            key={t.value}
            value={t.value}
            className="relative -mb-px flex h-9 items-center gap-1.5 border-b-2 border-transparent text-sm text-ink-3 hover:text-ink data-[state=active]:border-ink data-[state=active]:font-medium data-[state=active]:text-ink"
          >
            {t.label}
            {t.count !== undefined && <span className="rounded bg-muted px-1 text-2xs tabular text-ink-3">{t.count}</span>}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {children}
    </TabsPrimitive.Root>
  );
}
export const TabPanel = ({ value, children, className }: { value: string; children: ReactNode; className?: string }) => (
  <TabsPrimitive.Content value={value} className={cn('min-h-0 flex-1 overflow-y-auto outline-none', className)}>
    {children}
  </TabsPrimitive.Content>
);
