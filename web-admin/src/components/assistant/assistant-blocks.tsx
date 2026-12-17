'use client';

import { cn, formatIsoDateTimesInText } from '@/lib/utils';
import type {
  AssistantBlock,
  AssistantOrderTimelineBlock,
  AssistantTableBlock,
  AssistantTableCell,
  AssistantTone,
} from '@/infrastructure/repositories/assistant.repository';
import { ArrowDown, ArrowUp, ArrowUpDown, MapPin } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AssistantFocusTarget } from './assistant-dnd';
import { tr } from './assistant-locale';

type FocusHandler = (target: AssistantFocusTarget) => void;
type SortState = { key: string; direction: 'asc' | 'desc' } | null;

const valueTone: Record<AssistantTone, string> = {
  neutral: 'text-slate-950',
  info: 'text-sky-900',
  positive: 'text-emerald-800',
  warning: 'text-amber-800',
  critical: 'text-rose-800',
};

const badgeTone: Record<AssistantTone, string> = {
  neutral: 'bg-slate-100 text-slate-700',
  info: 'bg-sky-50 text-sky-900',
  positive: 'bg-emerald-50 text-emerald-900',
  warning: 'bg-amber-50 text-amber-900',
  critical: 'bg-rose-50 text-rose-900',
};

// ---------------------------------------------------------------------------
// KPI grid: one flat container split by 1px rules.
// ---------------------------------------------------------------------------

function kpiGridColumnsClass(count: number, wide: boolean): string {
  if (count === 1) return 'grid-cols-1';
  if (count === 2) return 'grid-cols-2';
  if (count === 3) return 'grid-cols-1 sm:grid-cols-3';
  if (count === 4) return wide ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2';
  return wide ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2';
}

function KpiGrid({ block, wide }: { block: Extract<AssistantBlock, { type: 'kpi_grid' }>; wide: boolean }) {
  const count = block.items.length;
  if (!count) return null;
  const desktopCols = count <= 3 ? count : count === 4 && wide ? 4 : wide ? 3 : 2;
  const desktopRemainder = count % desktopCols;
  const oddOverTwo = count > 2 && count % 2 === 1;

  return (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50/75">
      {block.title && <h3 className="px-3 pt-2.5 text-xs font-medium text-slate-600">{block.title}</h3>}
      <dl className={cn('grid gap-px bg-slate-200', block.title && 'mt-2 pt-px', kpiGridColumnsClass(count, wide))}>
        {block.items.map((item, index) => {
          const isLast = index === count - 1;
          return (
            <div
              key={`${item.label}-${index}`}
              className={cn(
                'min-w-0 bg-slate-50 px-3 py-2.5',
                isLast && oddOverTwo && count !== 3 && 'max-sm:col-span-2',
                isLast && !wide && desktopRemainder === 1 && 'sm:col-span-2',
                isLast && wide && desktopCols === 3 && desktopRemainder === 1 && 'sm:col-span-3',
                isLast && wide && desktopCols === 3 && desktopRemainder === 2 && 'sm:col-span-2',
              )}
            >
              <dt className="truncate text-xs text-slate-600">{item.label}</dt>
              <dd className={cn('mt-0.5 text-lg font-semibold leading-tight tabular-nums', valueTone[item.tone ?? 'neutral'])}>
                {item.value}
                {item.unit && <span className="ml-1 text-xs font-medium text-slate-600">{item.unit}</span>}
              </dd>
              {item.sublabel && <p className="mt-0.5 truncate text-xs text-slate-600 tabular-nums">{formatIsoDateTimesInText(item.sublabel)}</p>}
            </div>
          );
        })}
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Operational table: sortable, scrollable, rows can focus the dispatch map.
// ---------------------------------------------------------------------------

function sortKeyOf(cell: AssistantTableCell | undefined): number | string {
  return cell?.sort_value ?? cell?.text ?? '';
}

function compareCells(a: number | string, b: number | string): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function TableCell({ cell, kind }: { cell: AssistantTableCell | undefined; kind: string }) {
  const text = cell?.text ? formatIsoDateTimesInText(cell.text.trim()) : '';
  if (!text) return <span className="text-slate-600" aria-label="—">—</span>;
  if (kind === 'badge') {
    return (
      <span className={cn('inline-flex max-w-full items-center rounded-sm px-1.5 py-0.5 text-xs font-medium', badgeTone[cell?.tone ?? 'neutral'])}>
        <span className="truncate">{text}</span>
      </span>
    );
  }
  return (
    <span className={cn(
      cell?.tone ? valueTone[cell.tone] : 'text-slate-900',
      kind === 'code' && 'font-mono text-xs font-medium tabular-nums',
      (kind === 'number' || kind === 'datetime') && 'tabular-nums',
    )}>{text}</span>
  );
}

function SortIcon({ active, direction }: { active: boolean; direction?: 'asc' | 'desc' }) {
  if (!active) return <ArrowUpDown size={12} className="text-slate-600" aria-hidden="true" />;
  return direction === 'asc'
    ? <ArrowUp size={12} className="text-slate-900" aria-hidden="true" />
    : <ArrowDown size={12} className="text-slate-900" aria-hidden="true" />;
}

function TableBlock({ block, locale, onFocus }: { block: AssistantTableBlock; locale: string; onFocus: FocusHandler }) {
  const [sort, setSort] = useState<SortState>(null);
  const hasFocusColumn = block.rows.some((row) => row.focus_target);

  const rows = useMemo(() => {
    if (!sort) return block.rows;
    const factor = sort.direction === 'asc' ? 1 : -1;
    return [...block.rows].sort((a, b) =>
      factor * compareCells(sortKeyOf(a.cells[sort.key]), sortKeyOf(b.cells[sort.key])));
  }, [block.rows, sort]);

  // Cycle: unsorted -> ascending -> descending -> unsorted.
  function toggleSort(key: string) {
    setSort((current) => {
      if (current?.key !== key) return { key, direction: 'asc' };
      return current.direction === 'asc' ? { key, direction: 'desc' } : null;
    });
  }

  return (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      {(block.title || block.subtitle || block.variant === 'comparison') && (
        <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-slate-200 px-3 py-2">
          {block.title && <h3 className="text-sm font-semibold text-slate-950">{block.title}</h3>}
          {block.variant === 'comparison' && (
            <span className="rounded-sm bg-teal-50 px-1.5 py-0.5 text-xs font-medium text-teal-900">{tr(locale, 'So sánh', 'Comparison')}</span>
          )}
          {block.subtitle && <p className="text-xs text-slate-600 tabular-nums">{formatIsoDateTimesInText(block.subtitle)}</p>}
        </header>
      )}
      <div className="max-h-80 overflow-x-auto overflow-y-auto">
        <table className="w-full min-w-max border-collapse text-left text-sm">
          <thead className="sticky top-0 z-10 bg-white">
            <tr className="border-b border-slate-200">
              {block.columns.map((column) => {
                const active = sort?.key === column.key;
                const right = column.align === 'right';
                return (
                  <th key={column.key} scope="col" className={cn('px-3 py-1.5 text-xs font-medium text-slate-600', right && 'text-right')}
                    aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined}>
                    <button type="button" onClick={() => toggleSort(column.key)}
                      className={cn('inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-sm transition-colors hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-blue-700', right && 'flex-row-reverse')}>
                      {column.label}
                      <SortIcon active={active} direction={sort?.direction} />
                    </button>
                  </th>
                );
              })}
              {hasFocusColumn && <th scope="col" className="w-8 px-2"><span className="sr-only">{tr(locale, 'Định vị trên bản đồ', 'Locate on map')}</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => {
              const target = row.focus_target;
              const activate = target ? () => onFocus(target) : undefined;
              const locateHint = target
                ? tr(locale, `Định vị ${target.code ?? ''} trên bản đồ`, `Locate ${target.code ?? ''} on map`)
                : undefined;
              return (
                <tr key={row.id || String(rowIndex)} onClick={activate} tabIndex={target ? 0 : undefined} title={locateHint}
                  onKeyDown={target ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      activate?.();
                    }
                  } : undefined}
                  className={cn('border-b border-slate-100 last:border-b-0 transition-colors',
                    target && 'cursor-pointer hover:bg-teal-50/50 focus-visible:bg-teal-50/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-700')}>
                  {block.columns.map((column) => (
                    <td key={column.key} className={cn('max-w-56 px-3 py-2 align-middle', column.align === 'right' && 'text-right')}>
                      <TableCell cell={row.cells[column.key]} kind={column.kind ?? 'text'} />
                    </td>
                  ))}
                  {hasFocusColumn && (
                    <td className="w-8 px-2 text-slate-600">
                      {target && (
                        <>
                          <MapPin size={13} aria-hidden="true" />
                          <span className="sr-only">{locateHint}</span>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {block.footnote && <p className="border-t border-slate-200 px-3 py-1.5 text-xs text-slate-600">{formatIsoDateTimesInText(block.footnote)}</p>}
    </section>
  );
}

function OrderTimeline({ block, locale, onFocus }: {
  block: AssistantOrderTimelineBlock;
  locale: string;
  onFocus: FocusHandler;
}) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-slate-200 px-3 py-2">
        <h3 className="text-sm font-semibold text-slate-950">{block.title}</h3>
        {block.subtitle && <p className="text-xs text-slate-600 tabular-nums">{formatIsoDateTimesInText(block.subtitle)}</p>}
      </header>
      <ol role="list" className="m-0 list-none px-2 py-1">
        {block.entries.map((entry, index) => {
          const target = entry.focus_target;
          return (
            <li key={`${entry.order_code}-${index}`}
              className={cn(
                'relative grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-start gap-x-2 rounded-sm px-1.5 py-2.5',
                'not-last:before:absolute not-last:before:start-[1.125rem] not-last:before:top-5 not-last:before:-bottom-5 not-last:before:w-px not-last:before:bg-slate-200',
                entry.highlighted && 'bg-teal-50',
              )}>
              <span
                aria-label={entry.sequence ? tr(locale, `Điểm giao ${entry.sequence}`, `Stop ${entry.sequence}`) : undefined}
                aria-hidden={entry.sequence == null || undefined}
                className={cn('z-[1] flex size-6 items-center justify-center rounded-full text-xs font-medium tabular-nums',
                  entry.highlighted ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700')}>
                {entry.sequence ?? <span className="size-1.5 rounded-full bg-current" />}
              </span>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <strong className="text-sm text-slate-950 tabular-nums">{entry.order_code}</strong>
                  {entry.status && <TableCell cell={entry.status} kind="badge" />}
                  {entry.highlighted && (
                    <span className="text-xs font-medium text-teal-800">{tr(locale, 'Đơn đang hỏi', 'Requested order')}</span>
                  )}
                </div>
                {entry.details.length > 0 && (
                  <dl className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {entry.details.map((detail) => (
                      <div key={detail.label} className="flex max-w-full flex-wrap items-baseline gap-x-1">
                        <dt className="text-slate-600">{detail.label}</dt>
                        <dd className={cn('min-w-0 break-words tabular-nums', valueTone[detail.tone ?? 'neutral'])}>{formatIsoDateTimesInText(detail.value)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
              {target && (
                <button type="button" onClick={() => onFocus(target)}
                  aria-label={tr(locale, `Định vị ${entry.order_code} trên bản đồ`, `Locate ${entry.order_code} on map`)}
                  className="-my-1 inline-flex size-9 cursor-pointer items-center justify-center rounded-sm text-slate-600 hover:bg-slate-100 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-blue-700 pointer-coarse:size-11">
                  <MapPin size={15} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function AssistantBlocks({ blocks, locale, wide, onFocus }: {
  blocks: AssistantBlock[];
  locale: string;
  wide: boolean;
  onFocus: FocusHandler;
}) {
  if (!blocks.length) return null;
  return (
    <div className="mt-3 space-y-3">
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'kpi_grid':
            return <KpiGrid key={index} block={block} wide={wide} />;
          case 'table':
            return <TableBlock key={index} block={block} locale={locale} onFocus={onFocus} />;
          case 'order_timeline':
            return <OrderTimeline key={index} block={block} locale={locale} onFocus={onFocus} />;
        }
      })}
    </div>
  );
}
