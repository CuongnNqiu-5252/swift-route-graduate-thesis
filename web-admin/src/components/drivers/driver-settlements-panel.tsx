'use client';

import { useAuth } from '@/application/contexts/auth-context';
import { maskAccountNumber } from '@/application/vietqr';
import { Button } from '@/components/ui/button';
import { SlidingTabIndicator } from '@/components/ui/sliding-tab-indicator';
import { DriverEarning, DriverSettlement, SettlementStatus } from '@/domain/entities/earning.entity';
import { useLocale } from '@/i18n/provider';
import { earningRepository } from '@/infrastructure/repositories/earning.repository';
import { isSystemAdmin } from '@/lib/portal-access';
import { ChevronDown, ChevronRight, Landmark, QrCode } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  formatPeriodDate,
  formatPeriodDateTime,
  formatVnd,
  getCurrentSettlementMonthRange,
} from './driver-formatters';
import { SettlementVietQrModal } from './settlement-vietqr-modal';

interface DriverSettlementsPanelProps {
  earnings: DriverEarning[];
  settlements: DriverSettlement[];
  loading: boolean;
  error: string | null;
  onReload: () => Promise<void>;
  onBankAccountUpdated?: () => Promise<void>;
}

type StatusFilter = 'ALL' | SettlementStatus;

function StatusBadge({ status }: { status: SettlementStatus }) {
  const { t } = useLocale();
  const meta: Record<SettlementStatus, { label: string; dot: string }> = {
    DRAFT: { label: t('Chờ xác nhận'), dot: 'bg-amber-500' },
    APPROVED: { label: t('Chờ chi trả'), dot: 'bg-blue-600' },
    PAID: { label: t('Đã trả'), dot: 'bg-emerald-600' },
  };
  const current = meta[status];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-slate-700">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${current.dot}`} aria-hidden="true" />
      {current.label}
    </span>
  );
}

/** Driver earnings queue, settlement history table, and inline payout confirmation workflow. */
export function DriverSettlementsPanel({
  earnings,
  settlements,
  loading,
  error,
  onReload,
  onBankAccountUpdated,
}: DriverSettlementsPanelProps) {
  const { t, intlLocale } = useLocale();
  const { user, hasPermission } = useAuth();
  const role = user?.tenantRole ?? user?.role;
  const canManageSettlements = isSystemAdmin(user) || role === 'OWNER';
  const canApprove = canManageSettlements || hasPermission('billing:manage');
  const canConfirm = canManageSettlements || (role === 'TENANT_ADMIN' && canApprove);
  const canCreate = canManageSettlements || (
    (role === 'TENANT_ADMIN' || role === 'OPERATOR') && hasPermission(['billing:manage', 'driver:manage'])
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [payingSettlement, setPayingSettlement] = useState<DriverSettlement | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const monthRange = useMemo(() => getCurrentSettlementMonthRange(), []);
  const monthRangeLabel = `${formatPeriodDate(monthRange.start, intlLocale)} – ${formatPeriodDate(monthRange.end, intlLocale)}`;

  const pendingByDriver = useMemo(() => {
    const grouped = new Map<
      string,
      { driverId: string; driverName: string; amount: number; count: number; entries: DriverEarning[] }
    >();
    earnings
      .filter((item) => item.status === 'PENDING' && !item.settlement_id)
      .forEach((item) => {
        const current = grouped.get(item.driver_id) || {
          driverId: item.driver_id,
          driverName: item.driver_name,
          amount: 0,
          count: 0,
          entries: [],
        };
        current.amount += item.net_amount;
        current.count += 1;
        current.entries.push(item);
        grouped.set(item.driver_id, current);
      });
    return [...grouped.values()].sort((a, b) => b.amount - a.amount);
  }, [earnings]);

  const earningsBySettlement = useMemo(() => {
    const grouped = new Map<string, DriverEarning[]>();
    earnings.forEach((entry) => {
      if (!entry.settlement_id) return;
      const list = grouped.get(entry.settlement_id) || [];
      list.push(entry);
      grouped.set(entry.settlement_id, list);
    });
    return grouped;
  }, [earnings]);

  const totals = useMemo(() => {
    const pendingEntries = earnings.filter((item) => item.status === 'PENDING');
    const approvedEntries = earnings.filter((item) => item.status === 'APPROVED');
    const paidEntries = earnings.filter((item) => item.status === 'PAID');
    return {
      pendingAmount: pendingEntries.reduce((sum, item) => sum + item.net_amount, 0),
      pendingCount: pendingEntries.length,
      approvedAmount: approvedEntries.reduce((sum, item) => sum + item.net_amount, 0),
      approvedCount: approvedEntries.length,
      paidAmount: paidEntries.reduce((sum, item) => sum + item.net_amount, 0),
      paidCount: paidEntries.length,
    };
  }, [earnings]);

  const settlementCounts = useMemo(
    () => ({
      ALL: settlements.length,
      DRAFT: settlements.filter((item) => item.status === 'DRAFT').length,
      APPROVED: settlements.filter((item) => item.status === 'APPROVED').length,
      PAID: settlements.filter((item) => item.status === 'PAID').length,
    }),
    [settlements]
  );

  const visibleSettlements = useMemo(
    () => (statusFilter === 'ALL' ? settlements : settlements.filter((item) => item.status === statusFilter)),
    [settlements, statusFilter]
  );

  async function submitSettlement(driverId: string) {
    setBusyId(driverId);
    try {
      if (canConfirm) {
        await earningRepository.confirmSettlement(driverId, monthRange.start, monthRange.end);
        toast.success(t('Đã xác nhận đối soát'));
      } else {
        await earningRepository.createSettlement(driverId, monthRange.start, monthRange.end);
        toast.success(t('Đã lập kỳ đối soát'));
      }
      await onReload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t(canConfirm ? 'Không thể xác nhận đối soát' : 'Không thể lập đối soát'));
    } finally {
      setBusyId(null);
    }
  }

  async function confirmExistingSettlement(id: string) {
    setBusyId(id);
    try {
      await earningRepository.approve(id);
      toast.success(t('Đã xác nhận đối soát'));
      await onReload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Không thể xác nhận đối soát'));
    } finally {
      setBusyId(null);
    }
  }

  function toggleExpand(key: string) {
    setExpandedKey((current) => (current === key ? null : key));
  }

  const filterOptions: Array<{ key: StatusFilter; label: string; count: number }> = [
    { key: 'ALL', label: t('Tất cả'), count: settlementCounts.ALL },
    { key: 'DRAFT', label: t('Chờ xác nhận'), count: settlementCounts.DRAFT },
    { key: 'APPROVED', label: t('Chờ chi trả'), count: settlementCounts.APPROVED },
    { key: 'PAID', label: t('Đã trả'), count: settlementCounts.PAID },
  ];

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between"
        >
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void onReload()}>
            {t('Thử lại')}
          </Button>
        </div>
      )}

      <section className="grid divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500">{t('Chờ đối soát')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">
            {loading ? '—' : formatVnd(totals.pendingAmount, intlLocale)}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500">
            {totals.pendingCount} {t('khoản')} · {pendingByDriver.length} {t('tài xế sẵn sàng đối soát')}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500">{t('Chờ chi trả')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">
            {loading ? '—' : formatVnd(totals.approvedAmount, intlLocale)}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500">
            {totals.approvedCount} {t('khoản')} · {settlementCounts.APPROVED} {t('kỳ chờ chi trả')}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-slate-500">{t('Đã thanh toán')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-950">
            {loading ? '—' : formatVnd(totals.paidAmount, intlLocale)}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500">
            {totals.paidCount} {t('khoản')} · {settlementCounts.PAID} {t('kỳ đã hoàn tất')}
          </p>
        </div>
      </section>

      <p className="text-xs text-slate-500">
        {t('Đối soát thu nhập và ghi nhận thanh toán theo kỳ.')}
      </p>

      <section>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-950">{t('Sẵn sàng đối soát')}</h2>
          <span className="text-xs tabular-nums text-slate-500">
            {t('Tháng hiện tại')} ({monthRangeLabel})
          </span>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {loading ? (
            <div className="divide-y divide-slate-100">
              {[1, 2].map((item) => (
                <div key={item} className="h-16 animate-pulse bg-slate-50/70" />
              ))}
            </div>
          ) : pendingByDriver.length === 0 ? (
            <div className="px-5 py-4 text-sm text-slate-500">
              {t('Không có khoản thu nhập nào cần đối soát.')}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {pendingByDriver.map((row) => {
                const key = `pending:${row.driverId}`;
                const expanded = expandedKey === key;
                return (
                  <div key={row.driverId}>
                    <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleExpand(key)}
                            aria-expanded={expanded}
                            className="inline-flex items-center gap-1.5 text-left font-medium text-slate-950 hover:text-slate-700"
                          >
                            {expanded ? <ChevronDown size={15} className="text-slate-400" /> : <ChevronRight size={15} className="text-slate-400" />}
                            <span>{row.driverName}</span>
                          </button>
                        </div>
                        <p className="mt-0.5 pl-5 text-xs text-slate-500 tabular-nums">
                          {row.count} {t('nhiệm vụ đủ điều kiện')}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-5 sm:justify-end">
                        <p className="font-semibold tabular-nums text-slate-950">
                          {formatVnd(row.amount, intlLocale)}
                        </p>
                        {canCreate && (
                          <Button
                            size="sm"
                            disabled={busyId !== null}
                            isLoading={busyId === row.driverId}
                            onClick={() => void submitSettlement(row.driverId)}
                          >
                            {t(canConfirm ? 'Xác nhận đối soát' : 'Lập đối soát')}
                          </Button>
                        )}
                      </div>
                    </div>
                    {expanded && <EarningBreakdown rows={row.entries} intlLocale={intlLocale} />}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold text-slate-950">{t('Các kỳ đối soát')}</h2>
          {settlements.length > 0 && (
            <div className="relative isolate flex flex-wrap gap-1.5" role="group" aria-label={t('Lọc kỳ đối soát theo trạng thái')}>
              <SlidingTabIndicator className="rounded-sm bg-slate-900" />
              {filterOptions.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={statusFilter === option.key}
                  onClick={() => setStatusFilter(option.key)}
                  className="relative z-10 rounded-sm border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:text-slate-900 aria-pressed:border-transparent aria-pressed:text-white aria-[pressed=false]:hover:bg-slate-50"
                >
                  {option.label} <span className="tabular-nums opacity-75">({option.count})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-left text-xs font-medium text-slate-500">
              <tr>
                <th className="px-5 py-3 font-medium">{t('Tài xế')}</th>
                <th className="px-5 py-3 font-medium">{t('Kỳ')}</th>
                <th className="px-5 py-3 font-medium">{t('Trạng thái')}</th>
                <th className="px-5 py-3 text-right font-medium">{t('Tổng')}</th>
                <th className="px-5 py-3 text-right font-medium">{t('Thao tác')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-slate-500">
                    {t('Đang tải dữ liệu đối soát…')}
                  </td>
                </tr>
              ) : visibleSettlements.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-slate-500">
                    {settlements.length === 0
                      ? t('Chưa có kỳ đối soát nào.')
                      : t('Không có kỳ đối soát nào ở trạng thái đã chọn.')}
                  </td>
                </tr>
              ) : (
                visibleSettlements.map((item) => {
                  const entries = earningsBySettlement.get(item.id) || [];
                  const expandKey = `settlement:${item.id}`;
                  const isExpanded = expandedKey === expandKey;
                  const exactPeriodTooltip = `${formatPeriodDateTime(item.period_start, intlLocale)} – ${formatPeriodDateTime(item.period_end, intlLocale)}`;
                  const hasBank = Boolean(item.driver_bank_code && item.driver_bank_account_number);

                  return (
                    <Fragment key={item.id}>
                      <tr className="text-slate-700 hover:bg-slate-50/60">
                        <td className="px-5 py-3.5">
                          <div className="flex items-start gap-1.5">
                            {entries.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => toggleExpand(expandKey)}
                                aria-expanded={isExpanded}
                                aria-label={t('Xem chi tiết khoản thu nhập')}
                                className="mt-0.5 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              >
                                {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                              </button>
                            ) : null}
                            <div>
                              <p className="font-medium text-slate-950">{item.driver_name}</p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums text-slate-500">
                                <span>
                                  {item.earning_count} {t('khoản')}
                                </span>
                                {hasBank ? (
                                  <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                                    <Landmark size={11} />
                                    {item.driver_bank_code} · {maskAccountNumber(item.driver_bank_account_number)}
                                  </span>
                                ) : item.status === 'APPROVED' ? (
                                  <span className="text-[11px] text-amber-700">{t('Chưa có STK')}</span>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td
                          className="whitespace-nowrap px-5 py-3.5 text-xs tabular-nums text-slate-600"
                          title={exactPeriodTooltip}
                        >
                          {formatPeriodDate(item.period_start, intlLocale)} –{' '}
                          {formatPeriodDate(item.period_end, intlLocale)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5">
                          <StatusBadge status={item.status} />
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-right font-semibold tabular-nums text-slate-950">
                          {formatVnd(item.total_amount, intlLocale)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-right">
                          {canApprove && item.status === 'DRAFT' && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId !== null}
                              isLoading={busyId === item.id}
                              onClick={() => void confirmExistingSettlement(item.id)}
                            >
                              {t('Xác nhận đối soát')}
                            </Button>
                          )}
                          {canApprove && item.status === 'APPROVED' && (
                            <Button
                              size="sm"
                              disabled={busyId !== null}
                              onClick={() => setPayingSettlement(item)}
                            >
                              <QrCode size={14} />
                              {t('Chi trả')}
                            </Button>
                          )}
                          {item.status === 'PAID' && (
                            <div className="text-right">
                              <span className="font-mono text-xs text-slate-700">
                                {item.payment_reference ? `${t('Mã GD')}: ${item.payment_reference}` : '—'}
                              </span>
                              {item.paid_at && (
                                <p className="mt-0.5 text-xs tabular-nums text-slate-400">
                                  {formatPeriodDate(item.paid_at, intlLocale)}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>

                      {isExpanded && entries.length > 0 && (
                        <tr>
                          <td colSpan={5} className="p-0">
                            <EarningBreakdown rows={entries} intlLocale={intlLocale} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
      <SettlementVietQrModal
        settlement={payingSettlement}
        onClose={() => setPayingSettlement(null)}
        onPaid={onReload}
        onBankAccountUpdated={async () => {
          await onReload();
          if (onBankAccountUpdated) {
            await onBankAccountUpdated();
          }
        }}
      />
    </div>
  );
}

function EarningBreakdown({ rows, intlLocale }: { rows: DriverEarning[]; intlLocale: string }) {
  const { t } = useLocale();
  return (
    <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-3">
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs text-slate-600">
          <thead>
            <tr className="border-b border-slate-200/80 text-left font-medium text-slate-500">
              <th className="py-1.5 pr-4 font-medium">{t('Hoàn tất lúc')}</th>
              <th className="py-1.5 pr-4 text-right font-medium">{t('Quãng đường')}</th>
              <th className="py-1.5 pr-4 text-right font-medium">{t('Phí cơ bản')}</th>
              <th className="py-1.5 pr-4 text-right font-medium">{t('Phí khoảng cách')}</th>
              <th className="py-1.5 pr-4 text-right font-medium">{t('Phụ phí')}</th>
              <th className="py-1.5 text-right font-medium">{t('Thực nhận')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/60 tabular-nums">
            {rows.map((entry) => (
              <tr key={entry.id}>
                <td className="whitespace-nowrap py-2 pr-4 text-slate-700">
                  {formatPeriodDateTime(entry.completed_at, intlLocale)}
                </td>
                <td className="whitespace-nowrap py-2 pr-4 text-right">
                  {entry.payable_distance_km.toFixed(1)} km
                </td>
                <td className="whitespace-nowrap py-2 pr-4 text-right">
                  {formatVnd(entry.base_amount, intlLocale)}
                </td>
                <td className="whitespace-nowrap py-2 pr-4 text-right">
                  {formatVnd(entry.distance_amount, intlLocale)}
                </td>
                <td className="whitespace-nowrap py-2 pr-4 text-right">
                  {formatVnd(entry.bonus_amount + entry.adjustment_amount, intlLocale)}
                </td>
                <td className="whitespace-nowrap py-2 text-right font-medium text-slate-900">
                  {formatVnd(entry.net_amount, intlLocale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
