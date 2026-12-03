'use client';

import {
  attachEntityToAssistant,
  setAssistantDragState,
  writeAssistantDragData,
  type AssistantAttachment,
} from '@/components/assistant/assistant-dnd';
import { useLocale } from '@/i18n/provider';
import { GripVertical, Package, Route, Sparkles } from 'lucide-react';
import type { DragEvent, ReactNode, PointerEvent } from 'react';

type Attachable = AssistantAttachment | AssistantAttachment[];

/** Minimal order shape shared by orders and map stops. */
interface OrderLike {
  id: string;
  order_code: string;
  delivery_address?: string | null;
}

/** Builds the assistant attachment for an order (`DH-...`). */
export function orderAttachment(order: OrderLike, planId?: string | null): AssistantAttachment {
  return {
    type: 'order',
    id: order.id,
    code: order.order_code,
    label: order.delivery_address?.slice(0, 160) || undefined,
    plan_id: planId || undefined,
  };
}

/** Builds the assistant attachment for a dispatch route (`TD-...`). */
export function routeAttachment(
  plan: { plan_id: string; route_code?: string | null },
  fallbackCode: string,
): AssistantAttachment {
  return { type: 'route', id: plan.plan_id, code: plan.route_code || fallbackCode, plan_id: plan.plan_id };
}

export function useAskAiCopy() {
  const { locale } = useLocale();
  return locale === 'en'
    ? { ask: 'Ask AI', dragHint: 'Drag into the AI chat, or press Ask AI' }
    : { ask: 'Hỏi AI', dragHint: 'Kéo vào khung chat AI, hoặc bấm Hỏi AI' };
}

/**
 * HTML5 drag props for a dedicated handle. Never spread these onto the stop pins or
 * sequence dots: those use pointer-event dragging for reordering.
 */
export function askAiDragProps(items: Attachable) {
  return {
    draggable: true as const,
    onPointerDown: (event: PointerEvent<HTMLElement>) => event.stopPropagation(),
    onDragStart: (event: DragEvent<HTMLElement>) => {
      event.stopPropagation();
      writeAssistantDragData(event.dataTransfer, items);
    },
    onDragEnd: () => setAssistantDragState(false),
  };
}

/** One-click "Ask AI": attaches the entities to the assistant composer and opens it. */
export function AskAiButton({ items, label, className = '' }: {
  items: Attachable;
  label?: string;
  className?: string;
}) {
  const copy = useAskAiCopy();
  const text = label ?? copy.ask;
  return (
    <button
      type="button"
      title={text}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        attachEntityToAssistant(items);
      }}
      className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 text-xs font-medium text-teal-800 transition-colors duration-150 hover:bg-teal-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-700 motion-reduce:transition-none ${className}`}
    >
      <Sparkles size={12} aria-hidden="true" />
      <span>{text}</span>
    </button>
  );
}

/** Draggable code chip (`DH-...` / `TD-...`) that can be dropped into the AI chat. */
export function AskAiChip({ item, children, className = '' }: {
  item: AssistantAttachment;
  children?: ReactNode;
  className?: string;
}) {
  const { dragHint } = useAskAiCopy();
  const Icon = item.type === 'route' ? Route : Package;
  return (
    <span
      {...askAiDragProps(item)}
      title={dragHint}
      className={`inline-flex min-w-0 cursor-grab select-none items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-slate-950 transition-colors duration-150 hover:border-slate-300 hover:bg-slate-50 active:cursor-grabbing motion-reduce:transition-none ${className}`}
    >
      <GripVertical size={12} className="shrink-0 text-slate-500" aria-hidden="true" />
      <Icon size={12} className="shrink-0 text-slate-500" aria-hidden="true" />
      <span className="truncate">{children ?? item.code}</span>
    </span>
  );
}
