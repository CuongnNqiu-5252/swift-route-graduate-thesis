'use client';

import { useLocale } from '@/i18n/provider';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const DEFAULT_HEIGHT = 384;
const MIN_HEIGHT = 160;
const KEYBOARD_STEP = 24;

export function ResizableDispatchPanel({ open, reserveMapControls, children }: {
  open: boolean;
  reserveMapControls: boolean;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const boundsRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const drag = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [availableHeight, setAvailableHeight] = useState(DEFAULT_HEIGHT);

  useEffect(() => {
    const bounds = boundsRef.current;
    if (!bounds || !open) return;
    const observer = new ResizeObserver(() => setAvailableHeight(bounds.clientHeight));
    observer.observe(bounds);
    return () => observer.disconnect();
  }, [open]);

  function resize(nextHeight: number) {
    const max = boundsRef.current?.clientHeight ?? availableHeight;
    setHeight(Math.max(Math.min(MIN_HEIGHT, max), Math.min(nextHeight, max)));
  }

  const minHeight = Math.min(MIN_HEIGHT, availableHeight);

  return (
    <div ref={boundsRef} hidden={!open}
      className={`pointer-events-none absolute inset-x-2 bottom-2 z-30 flex-col justify-end sm:inset-x-4 sm:bottom-4 ${open ? 'flex' : 'hidden'} ${reserveMapControls ? 'top-32 sm:top-24' : 'top-16'}`}>
      <section ref={panelRef} id="dispatch-tool-plans" aria-label={t('Kế hoạch điều phối')}
        className="pointer-events-auto flex max-h-full min-w-0 shrink-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white"
        style={{ height }}>
        <div role="separator" aria-orientation="horizontal" aria-controls="dispatch-tool-content"
          aria-label={t('Điều chỉnh chiều cao bảng tuyến và đơn hàng')}
          aria-valuemin={minHeight} aria-valuemax={availableHeight}
          aria-valuenow={Math.min(height, availableHeight)} tabIndex={0}
          className="group flex h-5 shrink-0 cursor-ns-resize touch-none select-none items-center justify-center hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700 pointer-coarse:h-11"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || !panelRef.current) return;
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { pointerId: event.pointerId, startY: event.clientY, startHeight: panelRef.current.offsetHeight };
          }}
          onPointerMove={(event) => {
            const current = drag.current;
            if (current?.pointerId === event.pointerId) {
              resize(current.startHeight + current.startY - event.clientY);
            }
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.pointerId === event.pointerId) drag.current = null;
          }}
          onKeyDown={(event) => {
            const currentHeight = panelRef.current?.offsetHeight ?? height;
            switch (event.key) {
              case 'ArrowUp': resize(currentHeight + KEYBOARD_STEP); break;
              case 'ArrowDown': resize(currentHeight - KEYBOARD_STEP); break;
              case 'Home': resize(MIN_HEIGHT); break;
              case 'End': resize(availableHeight); break;
              default: return;
            }
            event.preventDefault();
          }}>
          <span aria-hidden="true" className="h-1 w-10 rounded-full bg-slate-300 group-hover:bg-slate-500 group-focus-visible:bg-teal-700" />
        </div>
        <div id="dispatch-tool-content" className="flex min-h-0 flex-1 flex-col">
          {children}
        </div>
      </section>
    </div>
  );
}
