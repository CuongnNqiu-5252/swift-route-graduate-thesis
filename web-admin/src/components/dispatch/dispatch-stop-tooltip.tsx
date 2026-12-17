import { arrow, autoUpdate, flip, hide, offset, shift, useFloating } from '@floating-ui/react-dom';
import { CalendarClock, Clock, Package } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocale } from '@/i18n/provider';
import type { PlanTimelineStop } from './dispatch-route-sequence';

interface DispatchStopTooltipProps {
  id: string;
  anchor: HTMLButtonElement;
  routeCode?: string;
  color: string;
  stop: PlanTimelineStop;
  number: number;
  eta?: string;
  lateLabel: string;
}

export function DispatchStopTooltip({
  id, anchor, routeCode, color, stop, number, eta, lateLabel,
}: DispatchStopTooltipProps) {
  const { t } = useLocale();
  const [card, setCard] = useState<HTMLDivElement | null>(null);
  const [tip, setTip] = useState<HTMLSpanElement | null>(null);
  const { floatingStyles, placement, middlewareData, isPositioned } = useFloating({
    elements: { reference: anchor, floating: card },
    strategy: 'fixed',
    placement: 'top',
    whileElementsMounted: autoUpdate,
    middleware: [offset(7), flip({ padding: 8 }), shift({ padding: 8 }), arrow({ element: tip, padding: 12 }), hide()],
  });

  // The timeline scrolls inside the map panel. Keep the card outside its clipping boundary.
  return createPortal(
    <div
      id={id}
      role="tooltip"
      ref={setCard}
      className="pointer-events-none z-[100] w-80 max-w-[calc(100vw-1rem)] rounded-xl bg-white p-4 text-xs tabular-nums text-slate-600 shadow-lg shadow-slate-950/20"
      style={{ ...floatingStyles, visibility: isPositioned && !middlewareData.hide?.referenceHidden ? 'visible' : 'hidden' }}
    >
      <span
        ref={setTip}
        aria-hidden="true"
        className={`absolute size-3 rotate-45 bg-white ${placement === 'top' ? '-bottom-1.5' : '-top-1.5'}`}
        style={{ left: middlewareData.arrow?.x }}
      />
      <div className="mb-2.5 flex items-center justify-between gap-3 font-medium">
        <span className="truncate">{routeCode || t('Tuyến')}</span>
        <span className="flex min-w-0 items-center gap-1.5">
          <Package size={14} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{stop.label}</span>
        </span>
      </div>
      <div className="grid grid-cols-[1.75rem_1fr] items-start gap-x-2.5 gap-y-2">
        <span
          className="grid size-7 place-items-center rounded-full font-semibold text-slate-950"
          style={{ backgroundColor: `color-mix(in srgb, ${color} 24%, white)` }}
        >
          {number}
        </span>
        <p className="pt-0.5 text-sm font-semibold leading-5 text-slate-950 [overflow-wrap:anywhere]">
          {stop.address || t('Chưa có địa chỉ')}
        </p>
        <div className="col-start-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <Clock size={14} aria-hidden="true" />
          {eta ? <>ETA <span className="font-semibold text-slate-900">{eta}</span></> : t('Chưa có ETA')}
          {lateLabel && <span className="font-medium text-amber-800">{lateLabel}</span>}
          {stop.delivered && <span className="font-medium text-emerald-800">{t('Đã giao')}</span>}
        </div>
        {stop.appointment && (
          <div className="col-start-2 flex items-start gap-2">
            <CalendarClock size={14} aria-hidden="true" className="mt-px shrink-0" />
            <span><span className="sr-only">{t('Khung giờ hẹn')} </span>{stop.appointment}</span>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
