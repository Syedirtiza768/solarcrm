'use client';

import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { num } from '@/lib/format';
import { Button, Skeleton } from './primitives';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** server sort key; omit for unsortable */
  sort?: string;
  width?: string;
  align?: 'left' | 'right';
  className?: string;
}

export interface Meta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function DataTable<T extends { id: string }>({
  columns, rows, loading, empty, onRowClick, sort, dir, onSort, selectable, selected, onSelectedChange, meta, onPage, rowClassName, dense = false,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  loading?: boolean;
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
  sort?: string;
  dir?: 'asc' | 'desc';
  onSort?: (sort: string, dir: 'asc' | 'desc') => void;
  selectable?: boolean;
  selected?: Set<string>;
  onSelectedChange?: (s: Set<string>) => void;
  meta?: Meta;
  onPage?: (page: number) => void;
  rowClassName?: (row: T) => string | undefined;
  dense?: boolean;
}) {
  const allIds = rows?.map((r) => r.id) ?? [];
  const allSelected = !!selected && allIds.length > 0 && allIds.every((id) => selected.has(id));
  const toggleAll = () => onSelectedChange?.(allSelected ? new Set() : new Set(allIds));
  const toggle = (id: string) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    onSelectedChange?.(next);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 z-10">
            <tr>
              {selectable && (
                <th className="w-9 border-b border-line bg-subtle px-3 py-0">
                  <input type="checkbox" aria-label="Select all" checked={allSelected} onChange={toggleAll} className="size-3.5 accent-ink" />
                </th>
              )}
              {columns.map((c) => {
                const active = sort === c.sort;
                return (
                  <th
                    key={c.key}
                    style={{ width: c.width }}
                    className={cn('h-8 whitespace-nowrap border-b border-line bg-subtle px-3 text-left text-xs font-medium text-ink-3', c.align === 'right' && 'text-right')}
                  >
                    {c.sort && onSort ? (
                      <button className={cn('inline-flex items-center gap-1 hover:text-ink', active && 'text-ink')} onClick={() => onSort(c.sort!, active && dir === 'desc' ? 'asc' : 'desc')}>
                        {c.header}
                        {active && (dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading &&
              Array.from({ length: 8 }).map((_, i) => (
                <tr key={i}>
                  {selectable && <td className="border-b border-line px-3" />}
                  {columns.map((c) => (
                    <td key={c.key} className="h-9 border-b border-line px-3">
                      <Skeleton className="h-3.5 w-3/4" />
                    </td>
                  ))}
                </tr>
              ))}
            {!loading &&
              rows?.map((r) => (
                <tr
                  key={r.id}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  className={cn('group bg-surface', onRowClick && 'cursor-pointer hover:bg-subtle/70', selected?.has(r.id) && 'bg-accent-soft/40', rowClassName?.(r))}
                >
                  {selectable && (
                    <td className="border-b border-line px-3" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label="Select row" checked={selected?.has(r.id) ?? false} onChange={() => toggle(r.id)} className="size-3.5 accent-ink" />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td key={c.key} className={cn('border-b border-line px-3 text-ink', dense ? 'h-8' : 'h-9', c.align === 'right' && 'text-right tabular', c.className)}>
                      {c.cell(r)}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
        {!loading && rows && rows.length === 0 && empty}
      </div>
      {meta && onPage && meta.total > 0 && (
        <div className="flex h-10 shrink-0 items-center justify-between border-t border-line bg-surface px-3 text-xs text-ink-3">
          <span className="tabular">
            {num((meta.page - 1) * meta.pageSize + 1)}–{num(Math.min(meta.page * meta.pageSize, meta.total))} of {num(meta.total)}
          </span>
          <div className="flex items-center gap-1">
            <Button size="xs" variant="ghost" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)} aria-label="Previous page" icon={<ChevronLeft className="size-3.5" />} />
            <span className="tabular">
              Page {meta.page} / {meta.totalPages}
            </span>
            <Button size="xs" variant="ghost" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)} aria-label="Next page" icon={<ChevronRight className="size-3.5" />} />
          </div>
        </div>
      )}
    </div>
  );
}
