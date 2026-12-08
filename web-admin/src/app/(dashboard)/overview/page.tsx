'use client';

import { LoadingSkeleton } from '@/components/ui/loading-skeleton';

import { useAuth } from '@/application/contexts/auth-context';
import { useDrivers } from '@/application/hooks/use-drivers';
import { useOperationsQueue } from '@/application/hooks/use-operations-queue';
import { AnimatedCount } from '@/components/overview/animated-count';
import { OverviewDispatchMetrics } from '@/components/overview/dispatch-metrics';
import motion from '@/components/overview/overview-motion.module.css';
import { Button } from '@/components/ui/button';
import type { DispatchPlanRecord } from '@/domain/entities/routing.entity';
import { useLocale } from '@/i18n/provider';
import { orderRepository } from '@/infrastructure/repositories/order.repository';
import { cn } from '@/lib/utils';
import { ArrowRight, CircleCheck, RefreshCw, Route } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';

const textLink = 'rounded-sm text-sm font-semibold text-blue-800 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';
const panel = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5';

export default function DashboardOverviewPage() {
  const { user, hasPermission } = useAuth();
  const { t, intlLocale } = useLocale();
  const { queue, hasLoaded, isLoading, error, refetch } = useOperationsQueue();
  const { drivers, isLoading: driversLoading, error: driversError, refetch: refetchDrivers } = useDrivers();

  const number = new Intl.NumberFormat(intlLocale);
  const queueGroups = [
    { label: 'Chờ điều phối', count: queue.ready_for_dispatch.length, emphasis: 'text-blue-800' },
    { label: 'Đã lên lịch hoặc đang giao', count: queue.active.length },
    { label: 'Cần can thiệp', count: queue.intervention.length, emphasis: 'text-amber-800' },
  ];
  const queueTotal = queueGroups.reduce((total, group) => total + group.count, 0);
  const needsAttention = queue.intervention.length;

  const available = drivers.filter((driver) => driver.status === 'AVAILABLE').length;
  const awaitingApproval = drivers.filter((driver) => driver.onboarding_status === 'PENDING_APPROVAL').length;
  const availableShare = drivers.length ? available / drivers.length : 0;
  const failedCount = queue.intervention.filter((order) => order.status === 'FAILED').length;
  const canLoadQueue = Boolean(user?.tenantId);
  const showQueue = hasLoaded && !error;
  const showDrivers = !driversLoading && !driversError;

  const tenantId = user?.tenantId;
  const canReadPlans = Boolean(tenantId) && hasPermission(['dispatch:read', 'dispatch:execute']);
  const [plansResult, setPlansResult] = useState<{ tenantId: typeof tenantId; plans: DispatchPlanRecord[]; error: boolean }>();
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const update = () => {
      setNow(Date.now());
      setRevision((value) => value + 1);
    };
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    window.addEventListener('swiftroute:realtime-update', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('swiftroute:realtime-update', update);
    };
  }, []);
  useEffect(() => {
    if (!canReadPlans) return;
    let active = true;
    orderRepository.getDispatchPlans()
      .then((plans) => { if (active) setPlansResult({ tenantId, plans, error: false }); })
      .catch(() => { if (active) setPlansResult({ tenantId, plans: [], error: true }); });
    return () => { active = false; };
  }, [canReadPlans, tenantId, revision]);
  const currentPlans = plansResult?.tenantId === tenantId ? plansResult : undefined;
  const planState = !canReadPlans ? 'restricted' : !currentPlans ? 'loading' : currentPlans.error ? 'error' : 'ready';

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-4 sm:space-y-6">
      <header className="relative isolate min-h-44 overflow-hidden rounded-2xl bg-[#0a1939] text-white sm:min-h-40">
        <div className="pointer-events-none absolute inset-y-0 end-0 w-full sm:w-[55%]" aria-hidden="true">
          <Image src="/images/overview-dispatch-depot.webp" alt="" fill sizes="(max-width: 639px) 100vw, (max-width: 1280px) 55vw, 704px" className="object-cover object-[center_57%] sm:object-[center_68%]" />
          <div className="absolute inset-0 bg-linear-to-r from-[#0a1939] via-[#0a1939]/75 to-[#0a1939]/35 sm:via-[#0a1939]/25 sm:to-transparent" /> {/* taste-skill-ignore: photo scrim for text contrast */}
        </div>
        <div className="relative flex min-h-44 flex-col justify-center gap-4 px-4 py-5 sm:min-h-40 sm:w-[62%] sm:px-6 lg:px-7">
          <h1 className="text-[1.65rem] leading-tight font-bold tracking-tight text-balance sm:text-[2rem]">{t('Tổng quan vận hành')}</h1>
          <div className="flex flex-wrap gap-2.5">
            {(!canLoadQueue || canReadPlans) && (
              <Link href={canLoadQueue ? '/dispatch' : '/organizations'} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-bold text-blue-950 transition-colors hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-200 motion-reduce:transition-none sm:px-4">
                <Route size={16} aria-hidden="true" />{t(canLoadQueue ? 'Mở điều phối' : 'Chọn doanh nghiệp')}
              </Link>
            )}
            {canLoadQueue && (
              <Button variant="outline" className="min-h-11 rounded-lg border-blue-200/50 bg-[#102951] px-3 text-white hover:border-blue-100 hover:bg-[#183761] hover:text-white focus-visible:ring-blue-200 motion-reduce:transition-none sm:px-4" onClick={() => {
                setNow(Date.now());
                setRevision((value) => value + 1);
                void Promise.all([refetch(), refetchDrivers()]);
              }} isLoading={isLoading || driversLoading}>
                <RefreshCw size={15} aria-hidden="true" />{t('Làm mới dữ liệu')}
              </Button>
            )}
          </div>
        </div>
      </header>

      {canLoadQueue ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] xl:gap-5">
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 sm:grid-cols-4 lg:col-span-2">
            {[{ label: 'Đơn đang vận hành', count: queueTotal, emphasis: undefined }, ...queueGroups].map(({ label, count, emphasis }) => (
              <div key={label} className="flex min-w-0 flex-col justify-between gap-2 bg-slate-50 px-4 py-3.5 lg:px-5">
                <dt className="text-[0.8125rem] leading-snug font-semibold text-slate-700">{t(label)}</dt>
                <dd className={cn('text-3xl leading-none font-bold tabular-nums text-slate-950', showQueue && count > 0 && emphasis)}>
                  {showQueue ? <AnimatedCount value={count} number={number} /> : '—'}
                </dd>
              </div>
            ))}
          </dl>
          <OverviewDispatchMetrics
            queue={queue}
            queueState={showQueue ? 'ready' : error ? 'error' : 'loading'}
            plans={currentPlans?.plans ?? []}
            planState={planState}
            now={now}
          />

          <section aria-labelledby="exceptions-heading" className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="exceptions-heading" className="text-base font-bold text-slate-950">{t('Đơn cần xử lý')}</h2>
              {showQueue && needsAttention > 0 && (
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  <Link href="/orders?status=FAILED" className={textLink}>{t('Sự cố')} ({number.format(failedCount)})</Link>
                  <Link href="/orders?status=RETURNING" className={textLink}>{t('Đang hoàn kho')} ({number.format(needsAttention - failedCount)})</Link>
                </div>
              )}
            </div>
            {showQueue && needsAttention > 0 ? (
              <ul className="mt-3 divide-y divide-slate-100">
                {queue.intervention.slice(0, 4).map((order) => {
                  const failed = order.status === 'FAILED';
                  return (
                    <li key={order.id} className="grid gap-x-4 gap-y-1 py-3 text-sm sm:grid-cols-[minmax(7rem,auto)_minmax(0,1fr)_auto] sm:items-center">
                      <span className="font-medium break-all text-slate-950">{order.order_code || '—'}</span>
                      <span className="break-words text-slate-600">{order.delivery_address}</span>
                      <span className="font-medium text-amber-800">{t(failed ? 'Sự cố' : 'Đang hoàn kho')}</span>
                    </li>
                  );
                })}
              </ul>
            ) : !showQueue && !error ? (
              <LoadingSkeleton label={t('Đang tải hàng đợi vận hành…')} className="mt-3" />
            ) : (
              <p className="mt-3 flex items-start gap-2 rounded-lg bg-slate-50 px-3.5 py-3 text-sm leading-relaxed text-slate-700" role="status">
                {!error && <CircleCheck className="mt-0.5 size-4 shrink-0 text-teal-700" aria-hidden="true" />}
                {t(error ? 'Chưa có dữ liệu đơn cần xử lý.' : 'Hiện không có đơn cần xử lý.')}
              </p>
            )}
          </section>
          <section aria-labelledby="fleet-heading" className={`${panel} lg:col-span-2`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="fleet-heading" className="text-base font-bold text-slate-950">{t('Đội xe')}</h2>
              <Link href="/drivers" className={textLink}>{t('Xem tài xế')} <ArrowRight size={14} className="inline" aria-hidden="true" /></Link>
            </div>
            {showDrivers ? (
              <div className="mt-3 grid items-center gap-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] sm:gap-7">
                <div>
                  <p className="text-sm font-medium text-slate-700">{t('Sẵn sàng nhận đơn')}</p>
                  <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 tabular-nums">
                    <span className="text-3xl leading-none font-bold text-slate-950"><AnimatedCount value={available} number={number} /></span>
                    <span className="text-sm text-slate-600">/ <AnimatedCount value={drivers.length} number={number} /> {t('tài xế')}</span>
                  </p>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
                    <div className={cn('h-full rounded-full bg-teal-700', motion.barFill, motion.barReveal)} style={{ width: `${availableShare * 100}%` }} />
                  </div>
                </div>
                <dl className="divide-y divide-slate-100 border-t border-slate-100 pt-1 text-sm text-slate-700 sm:border-t-0 sm:border-s sm:border-slate-200 sm:ps-6">
                  <div className="flex justify-between gap-3 py-2">
                    <dt>{t('Chờ duyệt')}</dt><dd className="tabular-nums"><AnimatedCount value={awaitingApproval} number={number} /></dd>
                  </div>
                  <div className="flex justify-between gap-3 py-2">
                    <dt>{t('Chưa thể nhận đơn khác')}</dt><dd className="tabular-nums"><AnimatedCount value={drivers.length - available - awaitingApproval} number={number} /></dd>
                  </div>
                </dl>
              </div>
            ) : driversError ? (
              <p className="mt-5 text-sm text-slate-600" role="alert">{t('Không thể tải tài xế')}</p>
            ) : (
              <LoadingSkeleton label={t('Đang tải tài xế…')} className="mt-3" />
            )}
          </section>

        </div>
      ) : (
        <p className={`${panel} text-sm text-slate-600`}>{t('Chọn doanh nghiệp để xem dữ liệu vận hành.')}</p>
      )}
    </div>
  );
}
