'use client';

import type { TrackingSignal } from '@/application/hooks/use-order-live-tracking';
import {
  DispatchDepot,
  MapDriverMarker,
  MapOverviewRoute,
  MapPlanHighlight,
  OptimizationStop,
} from '@/domain/entities/routing.entity';
import { useLocale } from '@/i18n/provider';
import { LoadingSkeleton } from '@/components/ui/loading-skeleton';
import dynamic from 'next/dynamic';
import type { DispatchMapEditControls, MapStopTarget } from './dispatch-map-editing';
import type { MapFocusRequest } from './dispatch-map-focus';
import type { DeliveryPoint } from './delivery-address-editor';

export interface RouteMapProps {
  depot: DispatchDepot | null;
  depots?: DispatchDepot[];
  overviewRoutes?: MapOverviewRoute[];
  selectedOverviewRouteId?: string | null;
  highlightedPlan?: MapPlanHighlight | null;
  filterKey?: string;
  showDeliveryStops?: boolean;
  showPlanDetails?: boolean;
  isPlansOpen?: boolean;
  onSelectOverviewRoute?: (planId: string) => void;
  onFocusOverviewStop?: (planId: string, stop: OptimizationStop) => void;
  onClearOverviewSelection?: () => void;
  onHoverOverviewPlan?: (highlight: MapPlanHighlight | null) => void;
  fleetDrivers?: MapDriverMarker[];
  fleetOrigin?: MapDriverMarker;
  driver?: [number, number];
  driverName?: string;
  driverVehicle?: string;
  driverVehicleType?: string;
  driverAvatarPath?: string;
  driverBearing?: number;
  trackingSignal?: TrackingSignal;
  editControls?: DispatchMapEditControls;
  dropTarget?: MapStopTarget | null;
  dropCandidatePlanIds?: ReadonlySet<string>;
  focusRequest?: MapFocusRequest | null;
  deliveryPointPicker?: {
    point?: DeliveryPoint;
    picking: boolean;
    onPick: (point: DeliveryPoint) => void;
  };
}

const DynamicRouteMap = dynamic(() => import('./route-map-inner'), {
  ssr: false,
  loading: function MapLoading() {
    const { t } = useLocale();
    return <LoadingSkeleton label={t('Đang tải bản đồ điều phối...')} variant="map" className="h-full w-full" />;
  },
});

export function RouteMap(props: RouteMapProps) {
  return <DynamicRouteMap {...props} />;
}
