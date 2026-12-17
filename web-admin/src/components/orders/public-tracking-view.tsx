'use client';

import { usePublicOrderLiveTracking } from '@/application/hooks/use-public-order-live-tracking';
import { OrderStatusBadge } from '@/components/orders/order-status-badge';
import PublicTrackingMap, { type PublicRouteMetrics } from '@/components/orders/public-tracking-map';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { OrderStatus } from '@/domain/entities/order.entity';
import { useLocale } from '@/i18n/provider';
import {
  publicTrackingRepository,
  type PublicOrderTrackingData,
} from '@/infrastructure/repositories/public-tracking.repository';
import { cn } from '@/lib/utils';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  MapPin,
  Navigation,
  Package,
  Radio,
  Search,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

const STEP_ITEMS = [
  { step: 1, label: 'Tiếp nhận đơn' },
  { step: 2, label: 'Đã điều phối' },
  { step: 3, label: 'Đang giao hàng' },
  { step: 4, label: 'Giao thành công' },
];

const PACKAGE_CATEGORY_LABEL: Record<string, string> = {
  DOCUMENT: 'Tài liệu',
  PARCEL: 'Bưu kiện',
  FRAGILE: 'Hàng dễ vỡ',
  PERISHABLE: 'Hàng dễ hỏng / Thực phẩm',
};

const TERMINAL_STATUSES = new Set<OrderStatus>(['DELIVERED', 'RETURNED', 'CANCELLED']);

function exceptionBannerKey(status: OrderStatus): {
  tone: string;
  messageKey: string;
} | null {
  switch (status) {
    case 'FAILED':
      return {
        tone: 'border-rose-200 bg-rose-50 text-rose-900',
        messageKey: 'Chuyến giao gần nhất đang gặp gián đoạn. Đơn vị vận chuyển đang kiểm tra và xử lý tiếp.',
      };
    case 'RETURNING':
      return {
        tone: 'border-amber-200 bg-amber-50 text-amber-900',
        messageKey: 'Đơn hàng đang trên đường hoàn trả về kho người gửi.',
      };
    case 'RETURNED':
      return {
        tone: 'border-amber-200 bg-amber-50 text-amber-900',
        messageKey: 'Đơn hàng đã được hoàn trả về người gửi.',
      };
    case 'CANCELLED':
      return {
        tone: 'border-slate-200 bg-slate-100 text-slate-800',
        messageKey: 'Đơn hàng đã được huỷ trước khi giao hoàn tất.',
      };
    default:
      return null;
  }
}

function formatDistanceLabel(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.max(50, Math.round(meters / 10) * 10)} m`;
}

export function PublicTrackingView({ token }: { token: string }) {
  const { t, intlLocale } = useLocale();
  const router = useRouter();
  const [searchInput, setSearchInput] = useState(token);
  const [prevToken, setPrevToken] = useState(token);
  const [attempt, setAttempt] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);
  const [routeMetrics, setRouteMetrics] = useState<PublicRouteMetrics | null>(null);
  const [state, setState] = useState<{
    loading: boolean;
    tracking?: PublicOrderTrackingData;
    error: boolean;
  }>({ loading: true, error: false });

  const refreshControllerRef = useRef<AbortController | null>(null);

  if (token !== prevToken) {
    setPrevToken(token);
    setSearchInput(token);
    setState({ loading: true, error: false });
    setRouteMetrics(null);
  }

  useEffect(() => {
    const controller = new AbortController();
    publicTrackingRepository.getPublicTracking(token, controller.signal).then(
      (tracking) => {
        if (!controller.signal.aborted) {
          setState({ loading: false, tracking, error: false });
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setState({ loading: false, error: true });
        }
      },
    );
    return () => controller.abort();
  }, [token, attempt]);

  const silentRefresh = useCallback(() => {
    refreshControllerRef.current?.abort();
    const controller = new AbortController();
    refreshControllerRef.current = controller;
    publicTrackingRepository.getPublicTracking(token, controller.signal).then(
      (tracking) => {
        if (!controller.signal.aborted) {
          setState({ loading: false, tracking, error: false });
        }
      },
      () => {
        // Keep current rendered snapshot if a background refresh transiently fails.
      },
    );
  }, [token]);

  useEffect(() => {
    return () => refreshControllerRef.current?.abort();
  }, []);

  const tracking = state.tracking;
  const isNonTerminal = Boolean(tracking && !TERMINAL_STATUSES.has(tracking.status));
  const liveTrackingActive = Boolean(tracking?.live_tracking_active && tracking.status === 'IN_TRANSIT');

  const { driverLocation, trail, signal, secondsSinceUpdate } = usePublicOrderLiveTracking({
    token,
    enabled: Boolean(tracking && isNonTerminal),
    liveTrackingActive,
    initialPosition: tracking?.driver_position ?? null,
    onStatusChange: silentRefresh,
  });

  function handleLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = searchInput.trim();
    if (!cleaned) return;
    router.push(`/track/${encodeURIComponent(cleaned)}`);
  }

  async function handleCopyOrderCode() {
    if (!tracking?.order_code || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(tracking.order_code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard denials in restricted browser contexts.
    }
  }

  const dateTime = new Intl.DateTimeFormat(intlLocale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  });

  const banner = tracking ? exceptionBannerKey(tracking.status) : null;
  const eta = tracking?.estimated_arrival_at ? Date.parse(tracking.estimated_arrival_at) : NaN;
  const windowLabel = tracking?.time_window_start && tracking?.time_window_end
    ? `${dateTime.format(new Date(tracking.time_window_start))} — ${dateTime.format(new Date(tracking.time_window_end))}`
    : tracking?.time_window_start
      ? dateTime.format(new Date(tracking.time_window_start))
      : tracking?.time_window_end
        ? dateTime.format(new Date(tracking.time_window_end))
        : t('Giao trong ngày theo tuyến');

  const progressTrackPercent =
    tracking && tracking.progress_step > 1
      ? Math.min(100, ((tracking.progress_step - 1) / (STEP_ITEMS.length - 1)) * 100)
      : 0;

  const hasMapData = Boolean(
    tracking && (tracking.pickup_position || tracking.stop_position || driverLocation),
  );

  const liveEtaMinutes =
    routeMetrics && routeMetrics.durationSeconds > 0
      ? Math.max(1, Math.round(routeMetrics.durationSeconds / 60))
      : null;

  const detailCards = tracking ? (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium text-slate-600">
              {t('Đơn vị vận chuyển')}:{' '}
              <span className="font-semibold text-slate-900">{tracking.carrier_name}</span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-slate-950">
                <span className="tabular-nums">{tracking.order_code}</span>
              </h1>
              <button
                type="button"
                onClick={handleCopyOrderCode}
                aria-label={t('Sao chép mã đơn')}
                title={t('Sao chép mã đơn')}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition-colors duration-150 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-950"
              >
                {copiedCode ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
          <OrderStatusBadge status={tracking.status} />
        </div>

        {/* Live GPS Telemetry Banner */}
        {liveTrackingActive && (
          <div
            aria-live="polite"
            className="mt-4 rounded-xl border border-blue-200/80 bg-blue-50/70 px-3.5 py-3 text-slate-900"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-blue-950">
                <Radio
                  className={cn(
                    'h-4 w-4 shrink-0',
                    signal === 'live'
                      ? 'text-emerald-600'
                      : signal === 'stale'
                        ? 'text-slate-500'
                        : 'text-amber-600',
                  )}
                  aria-hidden="true"
                />
                {signal === 'live'
                  ? t('Đang theo dõi vị trí tài xế trực tiếp')
                  : signal === 'stale'
                    ? t('Tín hiệu GPS tài xế tạm gián đoạn')
                    : signal === 'reconnecting'
                      ? t('Đang kết nối lại luồng GPS…')
                      : t('Đang chờ tín hiệu GPS từ tài xế…')}
              </span>
              {secondsSinceUpdate !== null && (
                <span className="text-[11px] font-medium tabular-nums text-slate-600">
                  {secondsSinceUpdate < 10
                    ? t('Vừa cập nhật')
                    : secondsSinceUpdate < 60
                      ? `${secondsSinceUpdate} ${t('giây trước')}`
                      : `${Math.floor(secondsSinceUpdate / 60)} ${t('phút trước')}`}
                </span>
              )}
            </div>

            {(routeMetrics || (driverLocation?.speed_kmh != null && driverLocation.speed_kmh >= 3)) && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-700">
                {routeMetrics && (
                  <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums text-slate-950">
                    <Navigation className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                    {routeMetrics.isLiveDriverLeg ? `${t('Cách điểm giao')} ` : ''}
                    {formatDistanceLabel(routeMetrics.distanceMeters)}
                    {tracking.disclose_eta && liveEtaMinutes !== null && (
                      <span className="text-[#17766c]"> · ~{liveEtaMinutes} {t('phút')}</span>
                    )}
                  </span>
                )}
                {driverLocation?.speed_kmh != null && driverLocation.speed_kmh >= 3 && (
                  <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold tabular-nums text-blue-700">
                    {Math.round(driverLocation.speed_kmh)} km/h
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {banner && (
          <div
            role="status"
            className={cn('mt-4 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm', banner.tone)}
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{t(banner.messageKey)}</p>
          </div>
        )}

        <div className="relative mt-5" aria-label={t('Tiến trình giao hàng')}>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-[12.5%] right-[12.5%] top-[15px] hidden h-0.5 bg-slate-200 sm:block"
          >
            <div
              className="h-full bg-[#17766c] transition-[width] duration-300 ease-out"
              style={{ width: `${progressTrackPercent}%` }}
            />
          </div>
          <ol className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {STEP_ITEMS.map((item) => {
              const reached = tracking.progress_step >= item.step;
              const current = tracking.progress_step === item.step;
              return (
                <li
                  key={item.step}
                  className={cn(
                    'relative flex flex-row items-center gap-2 rounded-xl border p-2.5 transition-colors duration-200 sm:flex-col sm:border-0 sm:bg-transparent sm:p-0 sm:text-center',
                    reached
                      ? 'border-[#17766c]/30 bg-[#17766c]/5 text-slate-950'
                      : 'border-slate-200 bg-slate-50/50 text-slate-500',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-xs font-semibold tabular-nums transition-colors duration-200',
                      reached
                        ? 'border-[#17766c] bg-[#17766c] text-white'
                        : 'border-slate-300 bg-white text-slate-500',
                      current && 'ring-4 ring-[#17766c]/20',
                    )}
                  >
                    {reached ? <Check className="h-4 w-4" /> : item.step}
                  </span>
                  <span
                    className={cn(
                      'text-xs leading-tight sm:mt-1',
                      reached ? 'font-semibold text-slate-900' : 'font-medium text-slate-500',
                    )}
                  >
                    {t(item.label)}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3.5 py-2.5 text-sm text-slate-700">
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#17766c]" aria-hidden="true" />
          <div className="space-y-0.5 text-xs sm:text-sm">
            {tracking.disclose_eta && Number.isFinite(eta) && (
              <p>
                {t('Dự kiến giao lúc')}{' '}
                <time dateTime={new Date(eta).toISOString()} className="font-semibold tabular-nums text-slate-950">
                  {dateTime.format(eta)}
                </time>
              </p>
            )}
            {(!tracking.disclose_eta || !Number.isFinite(eta) || tracking.time_window_start || tracking.time_window_end) && (
              <p>
                {t('Khung giờ giao dự kiến')}:{' '}
                <span className="font-semibold tabular-nums text-slate-950">{windowLabel}</span>
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Route Origin -> Destination Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <MapPin className="h-4 w-4 text-[#17766c]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-950">{t('Thông tin giao nhận')}</h2>
        </div>

        <div className="relative mt-4 space-y-4">
          <div
            aria-hidden="true"
            className="absolute bottom-4 left-[7px] top-4 w-px border-l border-dashed border-slate-300"
          />

          <div className="relative flex gap-3">
            <span
              aria-hidden="true"
              className="mt-1 h-4 w-4 shrink-0 rounded-full border-2 border-white bg-[#0f766e] ring-2 ring-[#0f766e]/20"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-slate-500">{t('Điểm lấy hàng')} · {tracking.masked_sender_name}</p>
              <p className="mt-0.5 text-sm font-semibold text-slate-900">{tracking.masked_pickup_area}</p>
            </div>
          </div>

          <div className="relative flex gap-3">
            <span
              aria-hidden="true"
              className={cn(
                'mt-1 h-4 w-4 shrink-0 rounded-full border-2 border-white ring-2',
                tracking.status === 'DELIVERED'
                  ? 'bg-[#059669] ring-[#059669]/20'
                  : 'bg-[#e11d48] ring-[#e11d48]/20',
              )}
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-slate-500">
                {t('Người nhận')} · {tracking.masked_recipient_name} ·{' '}
                <span className="tabular-nums">{tracking.masked_recipient_phone}</span>
              </p>
              <p className="mt-0.5 text-sm font-semibold text-slate-900">{tracking.masked_delivery_area}</p>
            </div>
          </div>
        </div>

        <p className="mt-4 flex items-center gap-1.5 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#17766c]" aria-hidden="true" />
          <span>{t('Thông tin cá nhân đã được ẩn một phần để bảo mật')}</span>
        </p>
      </section>

      {/* Package Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Package className="h-4 w-4 text-[#17766c]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-950">{t('Thông tin kiện hàng')}</h2>
        </div>
        <dl className="mt-3.5 space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-xs text-slate-500">{t('Phân loại')}</dt>
              <dd className="mt-0.5 font-medium text-slate-900">
                {t(PACKAGE_CATEGORY_LABEL[tracking.package_category] ?? 'Bưu kiện')}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">{t('Khối lượng')}</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-slate-900">
                {tracking.weight_kg} kg
              </dd>
            </div>
          </div>
          {tracking.package_description && (
            <div>
              <dt className="text-xs text-slate-500">{t('Mô tả kiện hàng')}</dt>
              <dd className="mt-0.5 break-words font-medium text-slate-900">
                {tracking.package_description}
              </dd>
            </div>
          )}
        </dl>
      </section>

      {/* Proof of delivery photo */}
      {tracking.latest_proof_url && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-950">{t('Ảnh bằng chứng giao hàng')}</h2>
          <a
            href={tracking.latest_proof_url}
            target="_blank"
            rel="noopener noreferrer"
            className="group mt-3 inline-block cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-slate-50 transition-colors hover:border-slate-300"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={tracking.latest_proof_url}
              alt={t('Ảnh bằng chứng giao hàng')}
              className="max-h-60 w-auto object-cover transition-transform duration-200 group-hover:scale-[1.02]"
            />
            <span className="inline-flex w-full items-center justify-center gap-1.5 border-t border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#17766c]">
              {t('Mở ảnh gốc')}
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </span>
          </a>
        </section>
      )}

      {/* Chronological Journey Timeline */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="border-b border-slate-100 pb-3 text-sm font-semibold text-slate-950">
          {t('Hành trình đơn hàng')}
        </h2>
        {tracking.milestones.length === 0 ? (
          <p className="py-4 text-sm text-slate-500">{t('Chưa có cập nhật hành trình nào.')}</p>
        ) : (
          <ol className="mt-4 space-y-4">
            {tracking.milestones.map((milestone, index) => (
              <li key={milestone.id} className="relative flex gap-3.5">
                {index < tracking.milestones.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="absolute left-[9px] top-5 h-[calc(100%+6px)] w-px bg-slate-200"
                  />
                )}
                <span
                  aria-hidden="true"
                  className={cn(
                    'relative mt-1 h-[19px] w-[19px] shrink-0 rounded-full border-2',
                    index === 0
                      ? 'border-[#17766c] bg-[#17766c]/20 ring-4 ring-[#17766c]/10'
                      : 'border-slate-300 bg-white',
                  )}
                />
                <div className="min-w-0 flex-1 pb-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className={cn('text-sm font-semibold', index === 0 ? 'text-slate-950' : 'text-slate-800')}>
                      {milestone.title}
                    </p>
                    <time
                      dateTime={milestone.occurred_at}
                      className="text-xs tabular-nums text-slate-500"
                    >
                      {dateTime.format(new Date(milestone.occurred_at))}
                    </time>
                  </div>
                  {milestone.description && (
                    <p className="mt-1 text-xs leading-5 text-slate-600">{milestone.description}</p>
                  )}
                  {milestone.proof_url && (
                    <a
                      href={milestone.proof_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-[#17766c] hover:underline"
                    >
                      {t('Xem ảnh xác nhận')}
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  ) : null;

  return (
    <div className="min-h-dvh bg-[#f7f9f8] text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-2.5 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between lg:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#17766c] text-white">
              <Truck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-bold tracking-tight text-slate-950">SwiftRoute</p>
              <p className="text-xs text-slate-600">
                {tracking?.carrier_name ? `${tracking.carrier_name} · ${t('Theo dõi đơn hàng')}` : t('Tra cứu vận đơn')}
              </p>
            </div>
          </div>

          <form onSubmit={handleLookup} className="flex w-full gap-2 sm:max-w-xs">
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={t('Nhập mã tra cứu vận đơn…')}
              aria-label={t('Mã tra cứu')}
              className="h-9 bg-slate-50 font-mono text-xs"
            />
            <Button
              type="submit"
              size="sm"
              className="h-9 shrink-0 cursor-pointer bg-[#17766c] text-white hover:bg-[#136058]"
            >
              <Search className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {t('Tra cứu')}
            </Button>
          </form>
        </div>
      </header>

      {state.loading && (
        <main className="mx-auto max-w-5xl px-4 py-6 sm:py-8">
          <div className="grid gap-5 lg:grid-cols-[420px_minmax(0,1fr)]" role="status">
            <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
              <div className="h-7 w-48 animate-pulse rounded-sm bg-slate-200" />
              <div className="grid grid-cols-2 gap-3">
                <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
                <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
              </div>
              <div className="h-32 animate-pulse rounded-xl bg-slate-100" />
              <p className="text-center text-xs text-slate-500">
                {t('Đang tải thông tin vận đơn…')}
              </p>
            </div>
            <div className="h-[420px] animate-pulse rounded-2xl border border-slate-200 bg-slate-200/70" />
          </div>
        </main>
      )}

      {!state.loading && (state.error || !tracking) && (
        <main className="mx-auto max-w-3xl px-4 py-8">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 text-center sm:p-10">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
              <AlertTriangle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="mt-4 text-lg font-semibold text-slate-950">
              {t('Không tìm thấy thông tin vận đơn')}
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
              {t('Liên kết theo dõi không hợp lệ hoặc đơn hàng đã quá thời hạn tra cứu công khai.')}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {t('Vui lòng kiểm tra lại mã tra cứu từ người gửi hoặc thử tải lại trang.')}
            </p>
            <div className="mt-5">
              <Button
                variant="outline"
                size="sm"
                className="cursor-pointer"
                onClick={() => {
                  setState({ loading: true, error: false });
                  setAttempt((value) => value + 1);
                }}
              >
                {t('Thử lại')}
              </Button>
            </div>
          </section>
        </main>
      )}

      {!state.loading && tracking && hasMapData && (
        <main className="mx-auto flex w-full max-w-[1600px] flex-col lg:grid lg:h-[calc(100dvh-57px)] lg:grid-cols-[430px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)]">
          <section
            aria-label={t('Bản đồ theo dõi đơn hàng')}
            className="order-1 h-[52dvh] min-h-[340px] max-h-[520px] w-full shrink-0 border-b border-slate-200 lg:order-2 lg:h-full lg:max-h-none lg:border-b-0 lg:border-l"
          >
            <PublicTrackingMap
              orderCode={tracking.order_code}
              status={tracking.status}
              pickup={tracking.pickup_position}
              delivery={tracking.stop_position}
              pickupArea={tracking.masked_pickup_area}
              deliveryArea={tracking.masked_delivery_area}
              driverLocation={driverLocation}
              driverTrail={trail}
              signal={signal}
              secondsSinceUpdate={secondsSinceUpdate}
              discloseEta={tracking.disclose_eta}
              onRouteMetricsChange={setRouteMetrics}
            />
          </section>

          <aside className="order-2 relative z-10 -mt-4 rounded-t-3xl bg-[#f7f9f8] px-4 pb-10 pt-5 lg:order-1 lg:mt-0 lg:overflow-y-auto lg:rounded-none lg:p-5">
            {detailCards}
          </aside>
        </main>
      )}

      {!state.loading && tracking && !hasMapData && (
        <main className="mx-auto max-w-3xl px-4 py-6 sm:py-8">
          {detailCards}
        </main>
      )}
    </div>
  );
}
