'use client';

import { useLocale } from '@/i18n/provider';
import { StatusIndicator, type StatusTone } from '@/components/ui/status-indicator';
import { PlanStatus } from '@/domain/entities/routing.entity';

interface PlanStatusBadgeProps {
  status: PlanStatus;
}

export const PLAN_STATUS_META: Record<PlanStatus, { label: string; tone: StatusTone; className: string }> = {
  DRAFT: {
    label: 'Bản nháp chờ duyệt',
    tone: 'warning',
    className: 'border-slate-200 bg-slate-50 text-slate-700',
  },
  APPROVED: {
    label: 'Đã duyệt · Chờ giao tuyến',
    tone: 'info',
    className: 'border-slate-200 bg-slate-50 text-slate-700',
  },
  DISPATCHED: {
    label: 'Đã điều phối cho tài xế',
    tone: 'info',
    className: 'border-slate-200 bg-slate-50 text-slate-700',
  },
  COMPLETED: {
    label: 'Đã hoàn thành tuyến',
    tone: 'success',
    className: 'border-slate-200 bg-slate-50 text-slate-700',
  },
};

export function PlanStatusBadge({ status }: PlanStatusBadgeProps) {
  const { t } = useLocale();
  const meta = PLAN_STATUS_META[status] || PLAN_STATUS_META.DRAFT;
  return <StatusIndicator tone={meta.tone}>{t(meta.label)}</StatusIndicator>;
}
