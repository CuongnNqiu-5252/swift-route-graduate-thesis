'use client';

import { useAuth } from '@/application/contexts/auth-context';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { CustomSelect } from '@/components/ui/select';
import {
  isEditableOrderStatus,
  ORDER_PRIORITY_BADGE,
  ORDER_PRIORITY_LABEL,
  type Order,
  type OrderPriority,
  type OrderTimeline,
} from '@/domain/entities/order.entity';
import { useLocale } from '@/i18n/provider';
import { orderRepository } from '@/infrastructure/repositories/order.repository';
import * as Tabs from '@radix-ui/react-tabs';
import { Check, Copy, ExternalLink, Link2, Pencil } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { CustomFieldRenderer } from './custom-field-renderer';
import { OrderCreatePanel } from './order-create-panel';
import { OrderDeliveryProof } from './order-delivery-proof';
import { OrderStatusBadge } from './order-status-badge';
import { OrderTimelinePanel } from './order-timeline';
import { RecipientNotificationHistory } from './recipient-notification-history';

function DetailField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium text-slate-900">{children || '—'}</dd>
    </div>
  );
}

function OrderDetail({ orderId, editing, onEditingChange, onOrderUpdated }: {
  orderId: string;
  editing: boolean;
  onEditingChange: (value: boolean) => void;
  onOrderUpdated?: () => void;
}) {
  const { user, hasPermission } = useAuth();
  const canReadRecipientNotifications = hasPermission('order:read')
    && ['OWNER', 'TENANT_ADMIN', 'OPERATOR'].includes(user?.tenantRole ?? '');
  const canEditOrder = hasPermission('order:create');
  const { t, intlLocale } = useLocale();
  const [attempt, setAttempt] = useState(0);
  const [timelineAttempt, setTimelineAttempt] = useState(0);
  const [updatingPriority, setUpdatingPriority] = useState(false);
  const [serviceDuration, setServiceDuration] = useState<string>();
  const [updatingServiceDuration, setUpdatingServiceDuration] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [result, setResult] = useState<{ order: Order } | { error: true }>();
  const [timelineState, setTimelineState] = useState<{
    loading: boolean;
    timeline?: OrderTimeline;
    error: boolean;
  }>({ loading: true, error: false });

  useEffect(() => {
    const controller = new AbortController();
    orderRepository.getOrder(orderId, controller.signal).then(
      (order) => {
        if (!controller.signal.aborted) setResult({ order });
      },
      () => {
        if (!controller.signal.aborted) setResult({ error: true });
      },
    );
    return () => controller.abort();
  }, [attempt, orderId]);

  useEffect(() => {
    const controller = new AbortController();
    orderRepository.getOrderTimeline(orderId, controller.signal).then(
      (timeline) => {
        if (!controller.signal.aborted) {
          setTimelineState({ loading: false, timeline, error: false });
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setTimelineState({ loading: false, error: true });
        }
      },
    );
    return () => controller.abort();
  }, [timelineAttempt, orderId]);

  if (!result) {
    return (
      <div className="space-y-4 py-2" role="status">
        <div className="h-6 w-36 animate-pulse rounded-full bg-slate-200" />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
        </div>
        <p className="text-xs text-slate-500">{t('Đang tải chi tiết đơn hàng…')}</p>
      </div>
    );
  }
  if ('error' in result) {
    return (
      <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/60 p-4 text-sm">
        <p role="alert" className="font-medium text-rose-900">{t('Không thể tải chi tiết đơn hàng.')}</p>
        <Button variant="outline" size="sm" onClick={() => {
          setResult(undefined);
          setAttempt((value) => value + 1);
        }}>{t('Thử lại')}</Button>
      </div>
    );
  }

  const { order } = result;
  const { timeline } = timelineState;
  const dateTime = new Intl.DateTimeFormat(intlLocale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  const trackingToken = timeline?.tracking_token || order.tracking_token;
  const driverLabel = order.assigned_driver_name
    || (order.assigned_driver_id ? order.assigned_driver_id.slice(0, 8) : null);
  const timeWindowText = order.time_window_start && order.time_window_end
    ? `${dateTime.format(new Date(order.time_window_start))} — ${dateTime.format(new Date(order.time_window_end))}`
    : order.time_window_start
      ? dateTime.format(new Date(order.time_window_start))
      : order.time_window_end
        ? dateTime.format(new Date(order.time_window_end))
        : null;

  const canEdit = canEditOrder && isEditableOrderStatus(order.status);
  const updatingOrder = updatingPriority || updatingServiceDuration;

  if (editing && canEdit) {
    return <OrderCreatePanel
      inModal
      order={order}
      onClose={() => onEditingChange(false)}
      onSaved={(saved) => {
        setResult({ order: saved });
        setServiceDuration(undefined);
        onEditingChange(false);
        onOrderUpdated?.();
      }}
    />;
  }

  async function saveServiceDuration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || updatingOrder || serviceDuration == null || serviceDuration === '') return;
    const minutes = Number(serviceDuration);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 2147483647) {
      toast.error(t('Thời gian dừng phải là số nguyên từ 0 phút.'));
      return;
    }
    setUpdatingServiceDuration(true);
    try {
      const updated = await orderRepository.updateOrder(order.id, { serviceDurationMinutes: minutes });
      setResult({ order: updated });
      setServiceDuration(undefined);
      onOrderUpdated?.();
      toast.success(t('Đã cập nhật thời gian dừng'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Không thể cập nhật thời gian dừng'));
    } finally {
      setUpdatingServiceDuration(false);
    }
  }

  async function copyTrackingToken() {
    if (!trackingToken || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(trackingToken);
      setCopiedToken(true);
      toast.success(t('Đã sao chép mã tra cứu'));
      window.setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      // Ignore clipboard permission denials in restricted browser contexts.
    }
  }

  async function copyTrackingLink() {
    if (!trackingToken || typeof window === 'undefined' || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      const publicUrl = `${window.location.origin}/track/${encodeURIComponent(trackingToken)}`;
      await navigator.clipboard.writeText(publicUrl);
      setCopiedLink(true);
      toast.success(t('Đã sao chép link theo dõi'));
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Ignore clipboard permission denials in restricted browser contexts.
    }
  }

  return (
    <Tabs.Root defaultValue="details" className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <OrderStatusBadge status={order.status} />
          {canEdit && <Button type="button" variant="outline" size="sm" disabled={updatingOrder}
            onClick={() => onEditingChange(true)}>
            <Pencil size={14} aria-hidden="true" />{t('Chỉnh sửa đơn hàng')}
          </Button>}
        </div>
        {trackingToken && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={copyTrackingToken}
              title={t('Sao chép mã tra cứu')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs tabular-nums text-slate-700 transition-colors duration-150 hover:border-slate-300 hover:bg-slate-100"
            >
              <span>{t('Mã theo dõi')} {trackingToken}</span>
              {copiedToken
                ? <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                : <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={copyTrackingLink}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#17766c]/25 bg-[#17766c]/10 px-2.5 py-1 text-xs font-medium text-[#115e56] transition-colors duration-150 hover:bg-[#17766c]/15"
            >
              {copiedLink
                ? <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                : <Link2 className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{t('Sao chép link theo dõi')}</span>
            </button>
            <a
              href={`/track/${encodeURIComponent(trackingToken)}`}
              target="_blank"
              rel="noopener noreferrer"
              title={t('Mở trang theo dõi công khai')}
              aria-label={t('Mở trang theo dõi công khai')}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-sm border border-slate-200 bg-white text-slate-600 transition-colors duration-150 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        )}
      </div>

      <Tabs.List className="flex flex-wrap border-b border-slate-200">
        <Tabs.Trigger
          value="details"
          className="relative cursor-pointer px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:text-slate-950 data-[state=active]:text-slate-950 after:absolute after:inset-x-0 after:bottom-[-1px] after:h-0.5 after:rounded-full after:bg-transparent data-[state=active]:after:bg-[#17766c]"
        >
          {t('Thông tin chung')}
        </Tabs.Trigger>
        <Tabs.Trigger
          value="timeline"
          className="relative inline-flex cursor-pointer items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:text-slate-950 data-[state=active]:text-slate-950 after:absolute after:inset-x-0 after:bottom-[-1px] after:h-0.5 after:rounded-full after:bg-transparent data-[state=active]:after:bg-[#17766c]"
        >
          <span>{t('Lịch sử đơn hàng')}</span>
          {timeline && (
            <span className="rounded-full bg-slate-100 px-1.5 py-0.25 text-[11px] font-semibold tabular-nums text-slate-700">
              {timeline.events.length}
            </span>
          )}
        </Tabs.Trigger>
        {canReadRecipientNotifications && (
          <Tabs.Trigger
            value="recipient-notifications"
            className="relative cursor-pointer px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:text-slate-950 data-[state=active]:text-slate-950 after:absolute after:inset-x-0 after:bottom-[-1px] after:h-0.5 after:rounded-full after:bg-transparent data-[state=active]:after:bg-[#17766c]"
          >
            {t('Thông báo người nhận')}
          </Tabs.Trigger>
        )}
      </Tabs.List>

      <Tabs.Content value="details" className="space-y-4">
        <div className="grid gap-3.5 sm:grid-cols-2">
          <section className="min-w-0 space-y-2.5 rounded-xl border border-slate-200/90 bg-slate-50/50 p-3.5">
            <h3 className="text-xs font-semibold text-slate-900">{t('Người gửi')}</h3>
            <dl className="space-y-2">
              <DetailField label={t('Tên liên hệ')}>{order.sender_name}</DetailField>
              <DetailField label={t('Số điện thoại')}>{order.sender_phone}</DetailField>
              <DetailField label={t('Địa chỉ lấy hàng')}>{order.pickup_address}</DetailField>
            </dl>
          </section>
          <section className="min-w-0 space-y-2.5 rounded-xl border border-slate-200/90 bg-slate-50/50 p-3.5">
            <h3 className="text-xs font-semibold text-slate-900">{t('Người nhận')}</h3>
            <dl className="space-y-2">
              <DetailField label={t('Tên liên hệ')}>{order.customer_name}</DetailField>
              <DetailField label={t('Số điện thoại')}>{order.recipient_phone}</DetailField>
              <DetailField label={t('Email người nhận')}>{order.recipient_email}</DetailField>
              <DetailField label={t('Địa chỉ giao hàng')}>{order.delivery_address}</DetailField>
            </dl>
          </section>
        </div>

        <section className="space-y-3 rounded-xl border border-slate-200/90 bg-white p-3.5">
          <h3 className="text-xs font-semibold text-slate-900">{t('Vận hành & Giao nhận')}</h3>
          <dl className="grid gap-3 sm:grid-cols-2">
            {order.external_order_code && (
              <DetailField label={t('Mã đơn nguồn')}>{order.external_order_code}</DetailField>
            )}
            <DetailField label={t('Tài xế phụ trách')}>
              {driverLabel || t('Chưa phân công')}
            </DetailField>
            <DetailField label={t('Mức độ ưu tiên')}>
              {canEdit ? (
                <CustomSelect
                  aria-label={t('Mức độ ưu tiên')}
                  size="sm"
                  disabled={updatingOrder}
                  value={order.priority || 'NORMAL'}
                  onValueChange={async (value) => {
                    const nextPriority = value as OrderPriority;
                    setUpdatingPriority(true);
                    try {
                      const updated = await orderRepository.updateOrderPriority(order.id, nextPriority);
                      setResult({ order: updated });
                      toast.success(t('Đã cập nhật mức độ ưu tiên'));
                    } catch {
                      toast.error(t('Không thể cập nhật mức độ ưu tiên'));
                    } finally {
                      setUpdatingPriority(false);
                    }
                  }}
                  options={(['NORMAL', 'HIGH', 'URGENT'] as OrderPriority[]).map((item) => ({
                    value: item,
                    label: t(ORDER_PRIORITY_LABEL[item]),
                  }))}
                  className={`h-7 w-auto min-w-[7rem] border-transparent font-semibold shadow-none ${ORDER_PRIORITY_BADGE[order.priority || 'NORMAL']}`}
                />
              ) : (
                <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${ORDER_PRIORITY_BADGE[order.priority || 'NORMAL']}`}>
                  {t(ORDER_PRIORITY_LABEL[order.priority || 'NORMAL'])}
                </span>
              )}
            </DetailField>
            <DetailField label={t('Thời gian dừng (phút)')}>
              {canEdit ? (
                <form onSubmit={saveServiceDuration} className="flex flex-wrap items-center gap-2">
                  <input type="number" min="0" max="2147483647" step="1" required
                    aria-label={t('Thời gian dừng (phút)')}
                    value={serviceDuration ?? String(order.service_duration_minutes)}
                    onChange={(event) => setServiceDuration(event.target.value)}
                    disabled={updatingOrder}
                    className="h-9 w-24 rounded-sm border border-slate-300 bg-white px-2 text-sm tabular-nums" />
                  <Button type="submit" size="sm" variant="outline" isLoading={updatingServiceDuration}
                    disabled={updatingOrder || !serviceDuration || Number(serviceDuration) === order.service_duration_minutes}>
                    {t('Lưu')}
                  </Button>
                </form>
              ) : (
                String(order.service_duration_minutes)
              )}
            </DetailField>
            {timeWindowText && (
              <DetailField label={t('Khung giờ giao')}>{timeWindowText}</DetailField>
            )}
            {order.notes && (
              <DetailField label={t('Ghi chú')}>{order.notes}</DetailField>
            )}
          </dl>

        </section>

        {!!order.custom_field_definitions?.length && (
          <section className="space-y-3 rounded-xl border border-slate-200/90 bg-white p-3.5">
            <h3 className="text-xs font-semibold text-slate-900">{t('Trường tùy chỉnh')}</h3>
            <dl className="grid gap-4 sm:grid-cols-2">
              {order.custom_field_definitions.map((field) => (
                <CustomFieldRenderer key={field.id} field={field} value={order.custom_fields?.[field.id]} />
              ))}
            </dl>
          </section>
        )}
        {timeline ? <OrderDeliveryProof key={orderId} timeline={timeline} dateTime={dateTime} /> : (
          <section aria-busy={timelineState.loading} className="space-y-2 rounded-xl border border-slate-200/90 bg-white p-3.5">
            <h3 className="text-xs font-semibold text-slate-900">{t('Bằng chứng giao hàng')}</h3>
            {timelineState.error ? (
              <>
                <p className="text-sm text-slate-600">{t('Không tải được bằng chứng giao hàng')}</p>
                <Button size="sm" variant="outline" onClick={() => {
                  setTimelineState({ loading: true, error: false });
                  setTimelineAttempt((value) => value + 1);
                }}>
                  {t('Thử lại')}
                </Button>
              </>
            ) : <div aria-hidden="true" className="h-10 w-48 max-w-full rounded-md bg-slate-100 motion-safe:animate-pulse" />}
          </section>
        )}
      </Tabs.Content>

      <Tabs.Content value="timeline">
        <OrderTimelinePanel
          timeline={timeline}
          loading={timelineState.loading}
          error={timelineState.error}
          onRetry={() => {
            setTimelineState({ loading: true, error: false });
            setTimelineAttempt((value) => value + 1);
          }}
        />
      </Tabs.Content>
      {canReadRecipientNotifications && (
        <Tabs.Content value="recipient-notifications">
          <RecipientNotificationHistory key={orderId} orderId={orderId} />
        </Tabs.Content>
      )}
    </Tabs.Root>
  );
}

export function OrderDetailsDialog({
  orderId, orderCode, open, editing, onOpenChange, onEditingChange, onOrderUpdated, trigger,
}: {
  orderId: string;
  orderCode: string;
  open: boolean;
  editing: boolean;
  onOpenChange: (open: boolean) => void;
  onEditingChange: (editing: boolean) => void;
  onOrderUpdated?: () => void;
  trigger?: React.ReactElement;
}) {
  const { t } = useLocale();

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={t(editing ? 'Chỉnh sửa đơn hàng' : 'Chi tiết đơn hàng')}
      description={orderCode || '—'}
      className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto break-words"
      trigger={trigger}
    >
      {open && <OrderDetail key={orderId} orderId={orderId} editing={editing}
        onEditingChange={onEditingChange} onOrderUpdated={onOrderUpdated} />}
    </Modal>
  );
}

export function OrderDetailModal({ orderId, orderCode, shortCode, onOrderUpdated }: {
  orderId: string;
  orderCode: string;
  shortCode: string;
  onOrderUpdated?: () => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);

  return (
    <div onClick={(event) => event.stopPropagation()}>
      <OrderDetailsDialog
        orderId={orderId}
        orderCode={orderCode}
        open={open}
        editing={editing}
        onEditingChange={setEditing}
        onOrderUpdated={onOrderUpdated}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) setEditing(false);
        }}
        trigger={
          <button
            type="button"
            className="rounded-sm font-mono text-sm font-semibold text-blue-700 underline decoration-blue-300 underline-offset-4 hover:text-blue-900"
            aria-label={`${t('Chi tiết đơn hàng')} ${orderCode || '—'}`}
          >
            {shortCode}
          </button>
        }
      />
    </div>
  );
}
