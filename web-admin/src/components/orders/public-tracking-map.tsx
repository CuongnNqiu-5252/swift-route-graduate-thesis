'use client';

import type { PublicTrackingSignal } from '@/application/hooks/use-public-order-live-tracking';
import type { OrderStatus } from '@/domain/entities/order.entity';
import type {
  PublicDriverLocation,
  PublicGeoPoint,
} from '@/infrastructure/repositories/public-tracking.repository';
import dynamic from 'next/dynamic';

export interface PublicRouteMetrics {
  distanceMeters: number;
  durationSeconds: number;
  isLiveDriverLeg: boolean;
}

export interface PublicTrackingMapProps {
  orderCode: string;
  status: OrderStatus;
  pickup?: PublicGeoPoint | null;
  delivery?: PublicGeoPoint | null;
  pickupArea: string;
  deliveryArea: string;
  driverLocation?: PublicDriverLocation | null;
  driverTrail: [number, number][];
  signal: PublicTrackingSignal;
  secondsSinceUpdate: number | null;
  discloseEta: boolean;
  onRouteMetricsChange?: (metrics: PublicRouteMetrics | null) => void;
}

export default dynamic<PublicTrackingMapProps>(
  () => import('./public-tracking-map-inner'),
  {
    ssr: false,
    loading: () => (
      <div
        className="flex h-full min-h-[340px] w-full items-center justify-center bg-slate-100"
        role="status"
        aria-label="Đang tải bản đồ theo dõi"
      >
        <div className="flex flex-col items-center gap-2 text-slate-500">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-[#17766c]" />
          <span className="text-xs font-medium">Đang khởi tạo bản đồ trực tiếp…</span>
        </div>
      </div>
    ),
  },
);
