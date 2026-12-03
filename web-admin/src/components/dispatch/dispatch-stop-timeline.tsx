'use client';

import { getPlanStartTime } from '@/application/dispatch-plan-clock';
import { readPlanStopTimings } from '@/application/dispatch-route-snapshot';
import { AskAiButton, AskAiChip, orderAttachment, routeAttachment } from '@/components/dispatch/ask-ai-controls';
import { PlanStatusBadge } from '@/components/dispatch/plan-status-badge';
import { Button } from '@/components/ui/button';
import { Driver } from '@/domain/entities/driver.entity';
import { ORDER_STATUS_LABEL, Order, OrderStatus } from '@/domain/entities/order.entity';
import { DispatchDepot, DispatchPlanRecord, OptimizationStop } from '@/domain/entities/routing.entity';
import { useLocale } from '@/i18n/provider';
import { formatVNDate } from '@/lib/utils';
import { Clock, MapPin, Package, Route, UserRound, Warehouse, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

interface DispatchStopTimelineProps {
  plan: DispatchPlanRecord;
  depot: DispatchDepot | null;
  stops: OptimizationStop[];
  orders: Order[];
  driver?: Driver;
  routeColor?: string;
  highlightedStopId?: string;
  selectedStopIds: ReadonlySet<string>;
  editableStopIds?: ReadonlySet<string>;
  onToggleStop: (stopId: string) => void;
  onHighlightStop?: (stopId?: string) => void;
  onClose: () => void;
}

const ORDER_STATUS_STYLES: Record<OrderStatus, string> = {
  READY_FOR_DISPATCH: 'bg-slate-100 text-slate-700',
  PLANNED: 'bg-sky-50 text-sky-800',
  IN_TRANSIT: 'bg-amber-50 text-amber-800',
  DELIVERED: 'bg-emerald-50 text-emerald-800',
  FAILED: 'bg-rose-50 text-rose-800',
  RETURNING: 'bg-orange-50 text-orange-800',
  CANCELLED: 'bg-neutral-100 text-neutral-600',
  RETURNED: 'bg-purple-50 text-purple-800',
};

export function DispatchStopTimeline({
  plan,
  depot,
  stops,
  orders,
  driver,
  routeColor = '#2563eb',
  highlightedStopId,
  selectedStopIds,
  editableStopIds,
  onToggleStop,
  onHighlightStop,
  onClose,
}: DispatchStopTimelineProps) {
  const { t, intlLocale } = useLocale();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (plan.dispatched_at) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [plan.dispatched_at]);

  const ordersById = useMemo(() => new Map(orders.map((o) => [o.id, o])), [orders]);
  const waypointTimings = useMemo(() => readPlanStopTimings(plan), [plan]);
  const listRef = useRef<HTMLOListElement>(null);

  const routeItem = useMemo(
    () => ({
      ...routeAttachment(plan, t('Tuyến')),
      label: `${stops.length} ${t('điểm giao')}${driver?.name ? ` · ${driver.name}` : ''}`,
    }),
    [driver, plan, stops.length, t],
  );

  useEffect(() => {
    if (!highlightedStopId || !listRef.current) return;
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(highlightedStopId) : highlightedStopId;
    listRef.current.querySelector<HTMLElement>(`[data-timeline-stop="${escaped}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [highlightedStopId]);

  const departureMs = getPlanStartTime(plan, now) ?? null;

  const formatTime = (ms: number) =>
    new Date(ms).toLocaleTimeString(intlLocale, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });

  return (
    <aside
      aria-label={`${t('Chi tiết lộ trình')} ${plan.route_code ?? ''}`}
      className="pointer-events-auto absolute bottom-3 right-2 top-3 z-30 flex w-[23rem] max-w-[calc(100%-1rem)] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white/95 shadow-2xl shadow-slate-900/15 backdrop-blur-md transition-all duration-200 sm:right-14"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-3 sm:px-4">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: routeColor }}
              aria-hidden="true"
            />
            <h2 className="shrink-0 text-sm font-semibold text-slate-950">
              {t('Kế hoạch')}
            </h2>
            <AskAiChip item={routeItem} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(plan.plan_status !== 'DRAFT' || plan.driver_id) && (
              <PlanStatusBadge status={plan.plan_status} />
            )}
            <AskAiButton items={routeItem} className="h-6 px-2 text-[11px]" />
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="size-10 shrink-0 cursor-pointer px-0 text-slate-600 hover:text-slate-950"
          onClick={onClose}
          aria-label={t('Đóng')}
          title={t('Đóng')}
        >
          <X size={18} aria-hidden="true" />
        </Button>
      </div>

      {/* Metrics & Driver */}
      <div className="space-y-2.5 border-b border-slate-200 px-4 py-3">
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-sm bg-slate-50 px-2.5 py-2">
            <p className="text-[11px] font-medium text-slate-500">{t('Điểm giao')}</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-slate-950">{stops.length}</p>
          </div>
          <div className="rounded-sm bg-slate-50 px-2.5 py-2">
            <p className="text-[11px] font-medium text-slate-500">{t('Quãng đường')}</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-slate-950">
              {plan.total_distance_km != null ? `${Number(plan.total_distance_km).toFixed(1)} km` : '—'}
            </p>
          </div>
          <div className="rounded-sm bg-slate-50 px-2.5 py-2">
            <p className="text-[11px] font-medium text-slate-500">{t('Thời gian')}</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums text-slate-950">
              {plan.estimated_duration_minutes != null ? `${plan.estimated_duration_minutes} ${t('phút')}` : '—'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span className="flex items-center gap-1.5 font-medium text-slate-800">
            <UserRound size={14} className="shrink-0 text-slate-500" aria-hidden="true" />
            {driver
              ? `${driver.name}${driver.vehicle_plate ? ` · ${driver.vehicle_plate}` : ''}`
              : t('Chưa gán tài xế')}
          </span>

        </div>
      </div>

      {/* Timeline */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <ol ref={listRef} className="relative space-y-4">
          {depot && (
            <li className="relative flex gap-3">
              <div className="flex flex-col items-center">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-slate-900 text-[11px] font-bold text-white">
                  <Warehouse size={13} aria-hidden="true" />
                </span>
                {stops.length > 0 && <span className="mt-1 w-0.5 flex-1 bg-slate-200" aria-hidden="true" />}
              </div>
              <div className="min-w-0 pb-1">
                <div className="flex items-center gap-2">
                  <p className="text-xs font-semibold text-slate-900">{depot.name}</p>
                  {departureMs !== null && (
                    <span className="text-[11px] tabular-nums text-slate-600">
                      {formatTime(departureMs)}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{depot.address}</p>
              </div>
            </li>
          )}

          {stops.map((stop, index) => {
            const matchedOrder = ordersById.get(stop.id);
            const timing = waypointTimings.get(stop.id);
            const etaMinutes = timing?.eta;
            const etaClock =
              departureMs !== null && etaMinutes !== undefined
                ? formatTime(departureMs + Math.round(etaMinutes) * 60_000)
                : null;
            const isLast = index === stops.length - 1;
            const isHighlighted = highlightedStopId === stop.id;
            const isSelected = selectedStopIds.has(stop.id);
            const orderCode = matchedOrder?.order_code || stop.order?.order_code;
            const stopItem = orderCode
              ? orderAttachment(
                  {
                    id: matchedOrder?.id ?? stop.id,
                    order_code: orderCode,
                    delivery_address: matchedOrder?.delivery_address ?? stop.order?.delivery_address,
                  },
                  plan.plan_id,
                )
              : null;

            return (
              <li
                key={stop.id}
                data-timeline-stop={stop.id}
                onPointerEnter={(event) => {
                  if (event.pointerType !== 'touch') onHighlightStop?.(stop.id);
                }}
                onPointerLeave={(event) => {
                  if (event.pointerType !== 'touch') onHighlightStop?.(undefined);
                }}
                onFocus={() => onHighlightStop?.(stop.id)}
                onBlur={() => onHighlightStop?.(undefined)}
                className="relative flex gap-3"
              >
                <div className="flex flex-col items-center">
                  <span
                    className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold tabular-nums text-white transition-transform duration-150 ${isHighlighted ? 'scale-120' : ''}`}
                    style={{
                      backgroundColor: routeColor,
                      boxShadow: isHighlighted ? `0 0 0 4px ${routeColor}3d` : undefined,
                    }}
                  >
                    {index + 1}
                  </span>
                  {!isLast && <span className="mt-1 w-0.5 flex-1 bg-slate-200" aria-hidden="true" />}
                </div>

                <div
                  className={`min-w-0 flex-1 rounded-xl border p-2.5 transition-all duration-150 motion-reduce:transition-none ${isSelected ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-600'
                      : isHighlighted
                        ? 'border-slate-400 shadow-md'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  style={isHighlighted ? { backgroundColor: `color-mix(in srgb, ${routeColor} 7%, white)`, borderColor: routeColor } : undefined}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    {stopItem ? (
                      <AskAiChip item={stopItem} />
                    ) : (
                      <span className="flex items-center gap-1 font-mono text-xs font-semibold tabular-nums text-slate-950">
                        <Package size={12} className="shrink-0 text-slate-500" aria-hidden="true" />
                        {`#${index + 1}`}
                      </span>
                    )}
                    <div className="flex flex-wrap items-center gap-1">
                      {matchedOrder && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${ORDER_STATUS_STYLES[matchedOrder.status]}`}
                        >
                          {t(ORDER_STATUS_LABEL[matchedOrder.status])}
                        </span>
                      )}
                      {stopItem && <AskAiButton items={stopItem} className="h-6 px-1.5 text-[11px]" />}
                      {editableStopIds?.has(stop.id) && <Button type="button" size="sm" variant="ghost"
                        className="min-h-7 cursor-pointer px-2 text-xs" aria-pressed={isSelected} onClick={() => onToggleStop(stop.id)}>
                        {t(isSelected ? 'Bỏ chọn' : 'Chọn')}
                      </Button>}
                    </div>
                  </div>

                  <p className="mt-1 flex items-start gap-1 text-xs leading-5 text-slate-600">
                    <MapPin size={12} className="mt-1 shrink-0 text-slate-500" aria-hidden="true" />
                    <span>{stop.order?.delivery_address || t('Chưa có địa chỉ')}</span>
                  </p>

                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-1.5 text-[11px] text-slate-600">
                    <span className="flex items-center gap-1 tabular-nums">
                      <Clock size={11} aria-hidden="true" />
                      {etaMinutes !== undefined
                        ? `ETA ${etaClock ? `${etaClock} (+${Math.round(etaMinutes)}p)` : `+${Math.round(etaMinutes)} ${t('phút')}`}`
                        : `ETA ${t('Chưa có dữ liệu')}`}
                    </span>
                    {timing?.cumulativeDistanceKm !== undefined && (
                      <span className="flex items-center gap-1 tabular-nums">
                        <Route size={11} aria-hidden="true" />
                        {timing.cumulativeDistanceKm.toFixed(1)} km
                      </span>
                    )}
                    {matchedOrder && (
                      <p className="mt-1 text-xs tabular-nums text-slate-600">
                        {t('Thời gian dừng')} · {matchedOrder.service_duration_minutes} {t('phút')}
                      </p>
                    )}
                    {matchedOrder?.time_window_start && matchedOrder?.time_window_end && (
                      <span className="tabular-nums text-slate-600">
                        {t('Khung giờ')}: {formatVNDate(matchedOrder.time_window_start)} – {formatVNDate(matchedOrder.time_window_end)}
                      </span>
                    )}
                    {Boolean(timing?.lateBy) && matchedOrder?.status !== 'DELIVERED' && (
                      <span className="font-semibold tabular-nums text-amber-800">{t('Dự kiến trễ')} {timing?.lateBy} {t('phút')}</span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </aside>
  );
}
