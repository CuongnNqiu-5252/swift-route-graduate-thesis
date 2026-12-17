'use client';

import { cn } from '@/lib/utils';
import { Package, Route, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, type RefObject } from 'react';
import {
  ASSISTANT_DRAG_STATE_EVENT,
  ASSISTANT_POINTER_DRAG_EVENT,
  findAssistantDropTarget,
  hasAssistantDragData,
  readAssistantDragData,
  type AssistantAttachment,
  type AssistantDragStateDetail,
} from './assistant-dnd';
import { tr } from './assistant-locale';

// ---------------------------------------------------------------------------
// Drag-and-drop hooks
// ---------------------------------------------------------------------------

/** True while any assistant entity is being dragged anywhere in the window. */
export function useAssistantDragging(): boolean {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const reset = () => setDragging(false);
    function onState(event: Event) {
      setDragging((event as CustomEvent<AssistantDragStateDetail>).detail.active);
    }
    window.addEventListener(ASSISTANT_DRAG_STATE_EVENT, onState);
    // Safety net: a drag cancelled elsewhere must never leave the dock stuck on screen.
    window.addEventListener('dragend', reset);
    window.addEventListener('drop', reset);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener(ASSISTANT_DRAG_STATE_EVENT, onState);
      window.removeEventListener('dragend', reset);
      window.removeEventListener('drop', reset);
      window.removeEventListener('blur', reset);
    };
  }, []);

  return dragging;
}

/** Drop-zone props for both MapLibre pointer drags and HTML5 drags; `over` is true while hovered. */
export function useAssistantDropTarget<T extends HTMLElement = HTMLElement>(
  onDropItems: (items: AssistantAttachment[]) => void,
  externalRef?: RefObject<T | null>,
) {
  const internalRef = useRef<T | null>(null);
  const targetRef = externalRef ?? internalRef;
  const [over, setOver] = useState(false);
  // dragenter/dragleave also fire for child elements, so count nesting depth.
  const depth = useRef(0);

  useEffect(() => {
    function onPointerDrag(event: Event) {
      const point = (event as CustomEvent<{ x: number; y: number } | null>).detail;
      if (!point || !targetRef.current) {
        setOver(false);
        return;
      }
      setOver(findAssistantDropTarget(point.x, point.y) === targetRef.current);
    }
    function onDragState(event: Event) {
      if (!(event as CustomEvent<AssistantDragStateDetail>).detail.active) {
        depth.current = 0;
        setOver(false);
      }
    }
    window.addEventListener(ASSISTANT_POINTER_DRAG_EVENT, onPointerDrag);
    window.addEventListener(ASSISTANT_DRAG_STATE_EVENT, onDragState);
    return () => {
      window.removeEventListener(ASSISTANT_POINTER_DRAG_EVENT, onPointerDrag);
      window.removeEventListener(ASSISTANT_DRAG_STATE_EVENT, onDragState);
    };
  }, [targetRef]);

  const handlers = {
    'data-assistant-drop-target': 'true' as const,
    onDragEnter(event: DragEvent<HTMLElement>) {
      if (!hasAssistantDragData(event.dataTransfer)) return;
      event.preventDefault();
      depth.current += 1;
      setOver(true);
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!hasAssistantDragData(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      if (!hasAssistantDragData(event.dataTransfer)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    },
    onDrop(event: DragEvent<HTMLElement>) {
      if (!hasAssistantDragData(event.dataTransfer)) return;
      event.preventDefault();
      depth.current = 0;
      setOver(false);
      const items = readAssistantDragData(event.dataTransfer);
      if (items.length) onDropItems(items);
    },
  };

  return { ref: targetRef, over, handlers };
}

// ---------------------------------------------------------------------------
// Entity chips
// ---------------------------------------------------------------------------

function EntityIcon({ type, size = 12 }: { type: AssistantAttachment['type']; size?: number }) {
  const Icon = type === 'order' ? Package : Route;
  return <Icon size={size} className="shrink-0" aria-hidden="true" />;
}

/** Attached entities shown above the composer. */
export function AssistantContextChips({ items, locale, onRemove, onClear }: {
  items: AssistantAttachment[];
  locale: string;
  onRemove: (item: AssistantAttachment) => void;
  onClear: () => void;
}) {
  if (!items.length) return null;
  return (
    <ul className="mb-2 flex flex-wrap items-center gap-1.5" aria-label={tr(locale, 'Đối tượng đính kèm', 'Attached items')}>
      {items.map((item) => (
        <li key={`${item.type}:${item.code}`}
          className="inline-flex max-w-full items-center gap-1 rounded-sm border border-teal-200 bg-teal-50 py-0.5 pl-1.5 pr-0.5 text-xs text-teal-900">
          <EntityIcon type={item.type} />
          <span className="truncate font-mono font-medium tabular-nums" title={item.label ? `${item.code} · ${item.label}` : item.code}>{item.code}</span>
          <button type="button" onClick={() => onRemove(item)}
            aria-label={tr(locale, `Bỏ ${item.code}`, `Remove ${item.code}`)}
            className="grid size-6 cursor-pointer place-items-center rounded-sm text-teal-900 transition-colors hover:bg-teal-100 focus-visible:outline-2 focus-visible:outline-blue-700">
            <X size={12} aria-hidden="true" />
          </button>
        </li>
      ))}
      {items.length >= 2 && (
        <li>
          <button type="button" onClick={onClear}
            className="min-h-6 cursor-pointer rounded-sm px-1.5 text-xs font-medium text-slate-600 underline-offset-2 transition-colors hover:text-slate-950 hover:underline focus-visible:outline-2 focus-visible:outline-blue-700">
            {tr(locale, 'Xóa tất cả', 'Clear all')}
          </button>
        </li>
      )}
    </ul>
  );
}

/** Read-only chips inside a sent user message; clicking re-attaches the entity. */
export function AssistantSentChips({ items, locale, onReattach }: {
  items: AssistantAttachment[];
  locale: string;
  onReattach: (item: AssistantAttachment) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="mb-1.5 flex flex-wrap gap-1">
      {items.map((item) => (
        <button key={`${item.type}:${item.code}`} type="button" onClick={() => onReattach(item)}
          title={tr(locale, 'Đính kèm lại', 'Attach again')}
          className="inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-sm border border-slate-300 bg-white px-1.5 text-xs text-slate-800 transition-colors hover:border-teal-600 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-blue-700">
          <EntityIcon type={item.type} size={11} />
          <span className="font-mono font-medium tabular-nums">{item.code}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Smart prompts
// ---------------------------------------------------------------------------

/** Builds context-aware questions for the attached entities; the first one is the default prompt. */
export function buildAttachmentPrompts(items: AssistantAttachment[], locale: string): string[] {
  const orders = items.filter((item) => item.type === 'order').map((item) => item.code);
  const routes = items.filter((item) => item.type === 'route').map((item) => item.code);
  const join = (codes: string[]) => codes.join(', ');
  const and = (codes: string[]) => codes.length > 1
    ? `${codes.slice(0, -1).join(', ')} ${tr(locale, 'và', 'and')} ${codes[codes.length - 1]}`
    : codes[0];

  if (orders.length && routes.length) {
    return [
      tr(locale, `Kiểm tra ${join(orders)} với tuyến ${join(routes)}`, `Check ${join(orders)} against route ${join(routes)}`),
      tr(locale, `So sánh khung giờ của ${join(orders)} và tuyến ${join(routes)}`, `Compare the time windows of ${join(orders)} and route ${join(routes)}`),
    ];
  }
  if (routes.length === 1) {
    const [code] = routes;
    return [
      tr(locale, `Kiểm tra trạng thái tuyến ${code}`, `Check status of route ${code}`),
      tr(locale, `Tuyến ${code} có rủi ro mưa hoặc trễ điểm giao không?`, `Does route ${code} have rain or late-stop risk?`),
      tr(locale, `Chi tiết các điểm giao của tuyến ${code}`, `Stop details for route ${code}`),
    ];
  }
  if (routes.length > 1) {
    return [
      tr(locale, `So sánh tuyến ${and(routes)}`, `Compare routes ${and(routes)}`),
      tr(locale, `Tuyến nào rủi ro trễ hoặc mưa cao hơn: ${join(routes)}?`, `Which route has higher late or rain risk: ${join(routes)}?`),
    ];
  }
  if (orders.length === 1) {
    const [code] = orders;
    return [
      tr(locale, `Kiểm tra trạng thái đơn hàng ${code}`, `Check status of order ${code}`),
      tr(locale, `Đơn ${code} có nguy cơ trễ hẹn không?`, `Is order ${code} at risk of missing its appointment?`),
    ];
  }
  if (orders.length > 1) {
    return [
      tr(locale, `So sánh các đơn hàng ${and(orders)}`, `Compare orders ${and(orders)}`),
      tr(locale, `Đơn nào cần ưu tiên xử lý trước: ${join(orders)}?`, `Which order needs attention first: ${join(orders)}?`),
    ];
  }
  return [];
}

/** Prompt pills shown right below the composer. */
export function AssistantPromptPills({ prompts, onPick }: {
  prompts: string[];
  onPick: (prompt: string) => void;
}) {
  if (!prompts.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {prompts.map((prompt) => (
        <button key={prompt} type="button" onClick={() => onPick(prompt)}
          className="inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-left text-xs text-slate-800 transition-colors hover:border-teal-600 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-blue-700">
          <Sparkles size={12} className="shrink-0 text-teal-700" aria-hidden="true" />
          <span className="min-w-0 wrap-break-word">{prompt}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Floating drop dock (visible only while dragging with the panel closed)
// ---------------------------------------------------------------------------

export function AssistantDropDock({ locale, onDropItems }: {
  locale: string;
  onDropItems: (items: AssistantAttachment[]) => void;
}) {
  const { ref, over, handlers } = useAssistantDropTarget<HTMLDivElement>(onDropItems);
  return (
    <div ref={ref} role="region" aria-label={tr(locale, 'Thả vào trợ lý AI', 'Drop onto AI assistant')} {...handlers}
      className={cn(
        'fixed bottom-4 right-4 z-50 flex w-64 items-center gap-3 rounded-xl border-2 border-dashed border-teal-600 bg-white/95 px-4 py-4 shadow-lg transition-all duration-150',
        over ? 'scale-105 bg-teal-50' : 'scale-100',
      )}>
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-teal-700 text-white">
        <Sparkles size={16} aria-hidden="true" />
      </span>
      <span className="min-w-0 text-sm font-medium text-slate-900">
        {over ? tr(locale, 'Thả để hỏi AI', 'Release to ask AI') : tr(locale, 'Kéo vào đây để hỏi AI', 'Drag here to ask AI')}
      </span>
    </div>
  );
}
