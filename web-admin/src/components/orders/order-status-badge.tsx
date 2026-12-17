'use client';

import { useLocale } from '@/i18n/provider';
import { StatusIndicator, type StatusTone } from '@/components/ui/status-indicator';
import { ORDER_STATUS_LABEL, OrderStatus } from '@/domain/entities/order.entity';

const ORDER_STATUS_TONE: Record<OrderStatus, StatusTone> = {
  READY_FOR_DISPATCH: 'info',
  PLANNED: 'neutral',
  IN_TRANSIT: 'info',
  DELIVERED: 'success',
  FAILED: 'danger',
  RETURNING: 'warning',
  CANCELLED: 'neutral',
  RETURNED: 'warning',
};

export function OrderStatusBadge({ status }: {
  status: OrderStatus | string;
}) {
  const { t } = useLocale();
  const label = ORDER_STATUS_LABEL[status as OrderStatus] || status || t('Không xác định');
  const tone = ORDER_STATUS_TONE[status as OrderStatus] || 'neutral';
  return (
    <StatusIndicator tone={tone}>
      {t(label)}
    </StatusIndicator>
  );
}
