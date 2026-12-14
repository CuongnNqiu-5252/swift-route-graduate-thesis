'use client';

import { LoadingSkeleton } from '@/components/ui/loading-skeleton';

import { useAuth } from '@/application/contexts/auth-context';
import {
  EMPTY_DISPATCH_MAP_FILTERS, filterDispatchMapRoutes, UNASSIGNED_DRIVER, UNKNOWN_WAREHOUSE,
  type DispatchMapFilters,
} from '@/application/dispatch-map-filters';
import { reportDispatchPlanning } from '@/application/dispatch-planning';
import { readDispatchMapStops } from '@/application/dispatch-route-snapshot';
import { previewMapStopDrop } from '@/application/dispatch-stop-order';
import { useDrivers } from '@/application/hooks/use-drivers';
import { useFleetLiveTracking } from '@/application/hooks/use-fleet-live-tracking';
import { useOrders } from '@/application/hooks/use-orders';
import { usePlanLiveTracking } from '@/application/hooks/use-plan-live-tracking';
import { AccessDeniedNotice } from '@/components/auth/permission-guard';
import { attachEntityToAssistant, type AssistantFocusTarget } from '@/components/assistant/assistant-dnd';
import type { MapDraggedOrders, MapSelectionArea, MapStopDrop, MapStopTarget } from '@/components/dispatch/dispatch-map-editing';
import { DeliveryAddressEditor, type DeliveryPoint } from '@/components/dispatch/delivery-address-editor';
import {
  resolveFocusTarget,
  useAssistantMapFocus,
  type MapFocusRequest,
} from '@/components/dispatch/dispatch-map-focus';
import { DispatchStopTimeline } from '@/components/dispatch/dispatch-stop-timeline';
import { buildStopAttachments } from '@/components/dispatch/dispatch-stop-attachments';
import { PlanApprovalPanel } from '@/components/dispatch/plan-approval-panel';
import { ResizableDispatchPanel } from '@/components/dispatch/resizable-dispatch-panel';
import { RouteMap } from '@/components/dispatch/route-map';
import { RouteMapFilters } from '@/components/dispatch/route-map-filters';
import { OrdersWorkspace } from '@/components/orders/orders-workspace';
import type { OpenPendingAddressEditor } from '@/components/orders/order-import-panel';
import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Order } from '@/domain/entities/order.entity';
import { PickupLocation } from '@/domain/entities/pickup-location.entity';
import {
  DispatchDepot,
  DispatchPlanRecord,
  MapDriverMarker,
  MapOverviewRoute,
  MapPlanHighlight,
} from '@/domain/entities/routing.entity';
import { useLocale } from '@/i18n/provider';
import { tenantUserAvatarPath } from '@/infrastructure/repositories/avatar.repository';
import { operationFlowRepository } from '@/infrastructure/repositories/operation-flow.repository';
import { orderImportRepository, type ImportAddress, type PendingAddress } from '@/infrastructure/repositories/order-import.repository';
import { orderRepository, type DraftStopRemoval } from '@/infrastructure/repositories/order.repository';
import { pickupLocationRepository } from '@/infrastructure/repositories/pickup-location.repository';
import { tenantSettingsRepository } from '@/infrastructure/repositories/tenant-settings.repository';
import { ApiError } from '@/lib/api';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Tabs from '@radix-ui/react-tabs';
import { ChevronDown, ClipboardList, Pentagon, Play, RefreshCw, Sparkles, Undo2, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

const ROUTE_COLORS = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2'];
const tabClass = 'inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 border-transparent px-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-950 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700 data-[state=active]:border-teal-700 data-[state=active]:text-slate-950 sm:px-3.5';

type PendingMapEdit = {
  sourcePlan: DispatchPlanRecord;
  sourceIds: string[];
};

type PendingAddressEdit = {
  row: PendingAddress;
  onSaved: (address: ImportAddress) => void;
  trigger: HTMLButtonElement;
  point?: DeliveryPoint;
  picking: boolean;
};

function isEditablePlan(plan: DispatchPlanRecord | undefined): plan is DispatchPlanRecord {
  return plan?.plan_status === 'DRAFT' && !plan.driver_id && typeof plan.version === 'number';
}

function setDispatchTab(tab: string) {
  const url = new URL(window.location.href);
  const next = tab === 'orders' ? tab : null;
  if (url.searchParams.get('tab') === next) return;
  if (next) url.searchParams.set('tab', next);
  else url.searchParams.delete('tab');
  window.history.replaceState(null, '', url);
}

export default function DispatchPage() {
  const { t } = useLocale();
  const { hasPermission, user } = useAuth();
  const canReadOrders = hasPermission('order:read');
  const canViewRoutes = hasPermission(['dispatch:read', 'dispatch:execute']);

  return (
    <Suspense fallback={<LoadingSkeleton label={t('Đang tải bản đồ điều phối...')} variant="map" className="min-h-48 flex-1" />}>
      {canViewRoutes ? (
        <DispatchWorkspace
          canReadOrders={canReadOrders}
          canExecute={user?.role !== 'DRIVER' && hasPermission('dispatch:execute')}
        />
      ) : canReadOrders ? (
        <div className="p-3 sm:p-4">
          <OrdersWorkspace />
        </div>
      ) : <AccessDeniedNotice requiredPermission="dispatch:read" />}
    </Suspense>
  );
}

function DispatchWorkspace({ canReadOrders, canExecute }: { canReadOrders: boolean; canExecute: boolean }) {
  const { locale, t } = useLocale();
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const activeTab = canReadOrders && searchParams.get('tab') === 'orders' ? 'orders' : 'routes';
  const { orders, isLoading: isLoadingOrders, refetch: fetchOrdersForMap } = useOrders();
  const { drivers } = useDrivers();
  const fleetTracking = useFleetLiveTracking();
  const [pickupLocations, setPickupLocations] = useState<PickupLocation[]>([]);
  const [fetchedPlans, setPlans] = useState<DispatchPlanRecord[]>([]);
  const [isLoadingPlans, setIsLoadingPlans] = useState(true);
  const [isTriggeringPlan, setIsTriggeringPlan] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [isPlanningPanelOpen, setIsPlanningPanelOpen] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState<Set<string>>(() => new Set());
  const [mapStopIds, setMapStopIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selectionAreas, setSelectionAreas] = useState<MapSelectionArea[]>([]);
  const [drawingPolygon, setDrawingPolygon] = useState(false);
  const [dropTarget, setDropTarget] = useState<MapStopTarget | null>(null);
  const [mapDrag, setMapDrag] = useState<MapDraggedOrders | null>(null);
  const [pendingMapEdit, setPendingMapEdit] = useState<PendingMapEdit | null>(null);
  const [mapTransfer, setMapTransfer] = useState<MapStopDrop | null>(null);
  const [draftStopRemoval, setDraftStopRemoval] = useState<DraftStopRemoval[] | null>(null);
  const editingStops = useRef(false);
  const planRequest = useRef(0);
  const initializedPlanLink = useRef(false);
  const [orderPageRevision, setOrderPageRevision] = useState(0);
  const isPlansOpen = isPlanningPanelOpen || activeTab === 'orders';
  const [highlightedPlan, setHighlightedPlan] = useState<MapPlanHighlight | null>(null);
  const [focusRequest, setFocusRequest] = useState<MapFocusRequest | null>(null);
  const [mapFilters, setMapFilters] = useState(EMPTY_DISPATCH_MAP_FILTERS);
  const [showDeliveryStops, setShowDeliveryStops] = useState(true);
  const [linkedPlanId, setLinkedPlanId] = useState<string | null>(null);
  const [maxOrdersPerDriver, setMaxOrdersPerDriver] = useState<number | undefined>(undefined);
  const [isPlanningMenuOpen, setIsPlanningMenuOpen] = useState(false);
  const [addOrderContainer, setAddOrderContainer] = useState<HTMLDivElement | null>(null);
  const [pendingAddressEdit, setPendingAddressEdit] = useState<PendingAddressEdit | null>(null);
  const [savingAddress, setSavingAddress] = useState(false);

  const selectDeliveryPoint = useCallback((point: DeliveryPoint) => {
    setPendingAddressEdit((current) => current ? { ...current, point, picking: false } : current);
  }, []);

  const plansButtonRef = useRef<HTMLButtonElement | null>(null);
  const planningInProgress = useRef(false);

  const refetchOrders = useCallback(async () => {
    await fetchOrdersForMap();
    setOrderPageRevision((revision) => revision + 1);
  }, [fetchOrdersForMap]);
  const plans = useMemo(() => {
    const ordersById = new Map(orders.map((order) => [order.id, order]));
    return fetchedPlans
      .map((plan) => {
        if (plan.plan_status !== 'DISPATCHED' || !plan.ordered_stop_ids?.length) return plan;
        const stops = plan.ordered_stop_ids.map((id) => ordersById.get(id));
        const hasFinishedReturn = stops.some((order) => order?.status === 'RETURNED');
        const allFinished = stops.every(
          (order) => order && ['DELIVERED', 'CANCELLED', 'RETURNED'].includes(order.status),
        );
        return hasFinishedReturn && allFinished ? { ...plan, plan_status: 'COMPLETED' as const } : plan;
      })
      .filter((plan) =>
        plan.plan_status === 'DRAFT'
        || plan.plan_status === 'APPROVED'
        || plan.plan_status === 'DISPATCHED',
      );
  }, [fetchedPlans, orders]);

  const selectedPlan = plans.find((plan) => plan.plan_id === selectedPlanId) ?? null;

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('swiftroute:assistant-plan', { detail: { planId: selectedPlanId ?? undefined } }));
    return () => {
      window.dispatchEvent(new CustomEvent('swiftroute:assistant-plan', { detail: {} }));
    };
  }, [selectedPlanId]);

  const selectedDriverId = selectedPlan?.driver_id ?? null;
  const isSelectedPlanDispatched = selectedPlan?.plan_status === 'DISPATCHED';

  const selectedDriver = useMemo(
    () =>
      selectedDriverId
        ? drivers.find(
          (driver) => driver.id === selectedDriverId || driver.user_id === selectedDriverId,
        )
        : undefined,
    [drivers, selectedDriverId],
  );

  const planTracking = usePlanLiveTracking(
    isSelectedPlanDispatched ? selectedPlan.plan_id : undefined,
    selectedDriverId,
  );

  const selectedDriverCachedPosition = useMemo<[number, number] | undefined>(() => {
    if (!selectedDriver || !isSelectedPlanDispatched) return undefined;
    const { current_lat: lat, current_lng: lng } = selectedDriver;
    if (
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      (lat !== 0 || lng !== 0)
    ) {
      return [lat, lng];
    }
    return undefined;
  }, [isSelectedPlanDispatched, selectedDriver]);

  const activeDriverPosition = isSelectedPlanDispatched
    ? (planTracking.position ?? selectedDriverCachedPosition)
    : undefined;

  const fleetDrivers = useMemo<MapDriverMarker[]>(() => {
    const excludedIds = new Set<string>();
    if (activeDriverPosition) {
      if (selectedDriverId) excludedIds.add(selectedDriverId);
      if (selectedDriver?.id) excludedIds.add(selectedDriver.id);
      if (selectedDriver?.user_id) excludedIds.add(selectedDriver.user_id);
    }

    const byDriverId = new Map<string, MapDriverMarker>();
    for (const [streamDriverId, live] of Object.entries(fleetTracking.positions)) {
      if (excludedIds.has(streamDriverId)) continue;
      const matched = drivers.find(
        (driver) => driver.user_id === streamDriverId || driver.id === streamDriverId,
      );
      if (matched && (excludedIds.has(matched.id) || excludedIds.has(matched.user_id))) continue;
      const markerKey = matched?.user_id || matched?.id || streamDriverId;
      const avatarUserId = matched?.user_id || streamDriverId;
      byDriverId.set(markerKey, {
        id: markerKey,
        userId: avatarUserId,
        position: live.position,
        name: matched?.name || t('Tài xế'),
        vehicle: matched?.vehicle_plate || matched?.vehicle_type,
        vehicleType: matched?.vehicle_type,
        avatarPath: tenantUserAvatarPath(matched?.tenant_id || user?.tenantId, avatarUserId),
        bearing: live.bearing,
        signal: live.signal,
      });
    }

    for (const driver of drivers) {
      const markerKey = driver.user_id || driver.id;
      if (!markerKey || excludedIds.has(markerKey) || excludedIds.has(driver.id) || byDriverId.has(markerKey)) {
        continue;
      }
      if (driver.onboarding_status !== 'ACTIVE') continue;
      const lat = driver.current_lat;
      const lng = driver.current_lng;
      if (
        typeof lat === 'number' &&
        typeof lng === 'number' &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        (lat !== 0 || lng !== 0)
      ) {
        byDriverId.set(markerKey, {
          id: markerKey,
          userId: driver.user_id,
          position: [lat, lng],
          name: driver.name || t('Tài xế'),
          vehicle: driver.vehicle_plate || driver.vehicle_type,
          vehicleType: driver.vehicle_type,
          avatarPath: tenantUserAvatarPath(driver.tenant_id || user?.tenantId, driver.user_id),
          signal: 'stale',
        });
      }
    }

    return Array.from(byDriverId.values());
  }, [activeDriverPosition, drivers, fleetTracking.positions, selectedDriver, selectedDriverId, t, user?.tenantId]);

  const loadPlans = useCallback(async () => {
    const request = ++planRequest.current;
    tenantSettingsRepository
      .getSettings()
      .then((s) => {
        if (request === planRequest.current) setMaxOrdersPerDriver(s.dispatch_config.max_orders_per_driver);
      })
      .catch(() => { });
    try {
      const list = await orderRepository.getDispatchPlans();
      if (request !== planRequest.current) return;
      setPlans(list);
      setPendingMapEdit((edit) => {
        if (!edit) return null;
        const stillCurrent = list.some((plan) => plan.plan_id === edit.sourcePlan.plan_id
          && plan.version === edit.sourcePlan.version && isEditablePlan(plan));
        return stillCurrent ? edit : null;
      });
      if (!initializedPlanLink.current) {
        initializedPlanLink.current = true;
        const params = new URLSearchParams(window.location.search);
        const requested = params.get('plan');
        if (requested && list.some((plan) => plan.plan_id === requested)) {
          setLinkedPlanId(requested);
          if (params.get('tab') !== 'orders') setIsPlanningPanelOpen(true);
          setSelectedPlanId((current) => current ?? requested);
        }
      }
      return list;
    } catch {
      // Keep existing state when endpoint is unreachable
    } finally {
      if (request === planRequest.current) setIsLoadingPlans(false);
    }
  }, []);

  useEffect(() => {
    function openPlan(event: Event) {
      const { planId } = (event as CustomEvent<{ planId: string }>).detail;
      setMapFilters(EMPTY_DISPATCH_MAP_FILTERS);
      setLinkedPlanId(planId);
      setSelectedPlanId(planId);
      setDispatchTab('routes');
      setIsPlanningPanelOpen(true);
      if (!plans.some((plan) => plan.plan_id === planId)) {
        void Promise.all([loadPlans(), refetchOrders()]);
      }
    }
    window.addEventListener('swiftroute:assistant-open-plan', openPlan);
    return () => window.removeEventListener('swiftroute:assistant-open-plan', openPlan);
  }, [loadPlans, plans, refetchOrders]);

  const applyFocusTarget = useCallback(
    (target: AssistantFocusTarget, planList: DispatchPlanRecord[], orderList: Order[]): boolean => {
      const resolution = resolveFocusTarget(target, planList, orderList);
      if (resolution.status === 'found') {
        setMapFilters(EMPTY_DISPATCH_MAP_FILTERS);
        if (resolution.stopId) setShowDeliveryStops(true);
        setDispatchTab('routes');
        setIsPlanningPanelOpen(false);
        setLinkedPlanId(resolution.planId);
        setSelectedPlanId(resolution.planId);
        setHighlightedPlan({ planId: resolution.planId, stopId: resolution.stopId });
        setFocusRequest((current) => ({
          nonce: (current?.nonce ?? 0) + 1,
          routeId: resolution.planId,
          point: resolution.point,
        }));
        return true;
      }
      if (resolution.status === 'unassigned') {
        setDispatchTab('routes');
        setIsPlanningPanelOpen(false);
        setSelectedPlanId(null);
        setHighlightedPlan(null);
        setFocusRequest((current) => ({
          nonce: (current?.nonce ?? 0) + 1,
          point: resolution.point,
          label: resolution.order.order_code,
        }));
        toast.info(
          locale === 'en'
            ? `Order ${resolution.order.order_code} is waiting for route assignment — located on map.`
            : `Đơn ${resolution.order.order_code} đang chờ lập tuyến — đã định vị trên bản đồ.`,
        );
        return true;
      }
      return false;
    },
    [locale],
  );

  const handleAssistantFocus = useCallback(
    (target: AssistantFocusTarget) => {
      if (!target || applyFocusTarget(target, plans, orders)) return;
      void Promise.all([loadPlans(), refetchOrders()]).then(([freshPlans]) => {
        if (freshPlans && applyFocusTarget(target, freshPlans, orders)) return;
        toast.info(
          locale === 'en'
            ? 'Could not locate this item on active dispatch routes.'
            : 'Không tìm thấy mục này trên các tuyến điều phối đang hoạt động.',
        );
      });
    },
    [applyFocusTarget, loadPlans, locale, orders, plans, refetchOrders],
  );

  useAssistantMapFocus(!isLoadingPlans && !isLoadingOrders, handleAssistantFocus);

  useEffect(() => {
    let active = true;
    pickupLocationRepository
      .getPickupLocations('ACTIVE')
      .then((locations) => {
        if (active) setPickupLocations(locations);
      })
      .catch(() => {
        if (active) setPickupLocations([]);
      });
    void Promise.resolve().then(() => {
      if (active) return loadPlans();
    });
    return () => {
      active = false;
      planRequest.current += 1;
    };
  }, [loadPlans]);

  useEffect(() => {
    if (!linkedPlanId || !isPlansOpen) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(`dispatch-plan-${linkedPlanId}`)?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [linkedPlanId, isPlansOpen, selectedPlan]);

  useEffect(() => {
    const refresh = () => {
      void loadPlans();
    };
    window.addEventListener('swiftroute:realtime-update', refresh);
    return () => {
      window.removeEventListener('swiftroute:realtime-update', refresh);
    };
  }, [loadPlans]);

  const fallbackDepot = useMemo<DispatchDepot | null>(() => {
    const location = pickupLocations.find((item) => item.is_default) || pickupLocations[0];
    return location
      ? {
        lat: location.lat,
        lng: location.lng,
        name: location.name,
        address: location.address,
        pickup_location_id: location.id,
      }
      : null;
  }, [pickupLocations]);

  const dispatchableOrders = orders.filter((order) => order.status === 'READY_FOR_DISPATCH' && !order.dispatch_plan_id);

  const handleTriggerPlanning = async (scope: 'SELECTED' | 'ALL') => {
    if (planningInProgress.current || (scope === 'SELECTED' && selectedOrderIds.size === 0)) return;
    setIsPlanningMenuOpen(false);
    planningInProgress.current = true;
    const orderIds = Array.from(selectedOrderIds);
    setHighlightedPlan(null);
    setIsTriggeringPlan(true);
    try {
      const result = scope === 'SELECTED'
        ? await orderRepository.triggerDispatchPlanning({ scope, orderIds })
        : await operationFlowRepository.runPlanning(null);
      if ('unplanned_order_ids' in result && result.unplanned_order_ids) {
        setSelectedOrderIds(new Set(result.unplanned_order_ids));
      }
      const [refreshedPlans] = await Promise.all([loadPlans(), refetchOrders()]);
      if (scope === 'ALL' && refreshedPlans && result.plan_ids.length > 0 && orderIds.length > 0) {
        const newPlanIds = new Set(result.plan_ids);
        const plannedOrderIds = new Set(refreshedPlans
          .filter((plan) => newPlanIds.has(plan.plan_id))
          .flatMap((plan) => plan.ordered_stop_ids ?? []));
        setSelectedOrderIds((current) => new Set([...current].filter((id) => !plannedOrderIds.has(id))));
      }
      const planId = reportDispatchPlanning(result, t);
      if (planId) {
        selectPlanFromPanel(planId);
        setLinkedPlanId(planId);
        setIsPlanningPanelOpen(true);
        setDispatchTab('routes');
      }
    } catch {
      toast.error(t('Không thể chạy lập kế hoạch. Vui lòng thử lại.'));
    } finally {
      planningInProgress.current = false;
      setIsTriggeringPlan(false);
    }
  };

  const handleReorderStops = async (plan: DispatchPlanRecord, orderedStopIds: string[]) => {
    if (typeof plan.version !== 'number' || editingStops.current) throw new Error(t('Hãy tải lại tuyến trước khi chỉnh sửa.'));
    editingStops.current = true;
    setEditingPlanId(plan.plan_id);
    try {
      const updated = await orderRepository.reorderDraftStops(plan.plan_id, plan.version, orderedStopIds);
      planRequest.current += 1;
      setPlans((current) => current.map((item) => item.plan_id === updated.plan_id
        && (item.version ?? 0) <= (updated.version ?? 0) ? updated : item));
      setPendingMapEdit(null);
      return updated;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setPendingMapEdit(null);
        await loadPlans();
        throw new Error(t('Không thể cập nhật điểm giao. Hãy thử tải lại kế hoạch.'));
      }
      if (error instanceof ApiError && (error.status === 409 || error.status === 400)) {
        setPendingMapEdit(null);
        await loadPlans();
        throw new Error(t(error.message || 'Tuyến đã thay đổi. Hãy kiểm tra lại trước khi di chuyển điểm.'));
      }
      throw error;
    } finally {
      editingStops.current = false;
      setEditingPlanId(null);
    }
  };

  const handleMoveStop = async (
    sourcePlan: DispatchPlanRecord,
    targetPlan: DispatchPlanRecord,
    orderIds: string[],
    targetIndex?: number,
  ) => {
    if (editingStops.current || !isEditablePlan(sourcePlan) || !isEditablePlan(targetPlan)) {
      throw new Error(t('Hãy tải lại tuyến trước khi chỉnh sửa.'));
    }
    const targetStopCount = targetPlan.ordered_stop_ids?.length ?? targetPlan.order_count;
    if (typeof maxOrdersPerDriver === 'number' && targetStopCount + orderIds.length > maxOrdersPerDriver) {
      throw new Error(t('Tuyến đích đã đạt số đơn gộp tối đa mỗi chuyến.'));
    }
    editingStops.current = true;
    setEditingPlanId(sourcePlan.plan_id);
    try {
      const result = await orderRepository.moveDraftStops({ sourcePlan, targetPlan, orderIds, targetIndex });
      planRequest.current += 1;
      setPlans((current) => current.flatMap((item) => {
        if (item.plan_id === sourcePlan.plan_id) {
          if (result.source_plan && (item.version ?? 0) > (result.source_plan.version ?? 0)) return [item];
          return result.source_plan ? [result.source_plan] : [];
        }
        if (item.plan_id === result.target_plan.plan_id
          && (item.version ?? 0) <= (result.target_plan.version ?? 0)) return [result.target_plan];
        return [item];
      }));
      setPendingMapEdit(null);
      setHighlightedPlan(null);
      if (selectedPlanId === sourcePlan.plan_id && !result.source_plan) {
        setSelectedPlanId(result.target_plan.plan_id);
      }
      await refetchOrders();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setPendingMapEdit(null);
        await loadPlans();
        throw new Error(t('Không thể cập nhật điểm giao. Hãy thử tải lại kế hoạch.'));
      }
      if (error instanceof ApiError && (error.status === 409 || error.status === 400)) {
        setPendingMapEdit(null);
        await loadPlans();
        throw new Error(t(error.message || 'Tuyến đã thay đổi. Hãy kiểm tra lại trước khi di chuyển điểm.'));
      }
      if (error instanceof ApiError && error.status === 422) {
        await loadPlans();
        throw new Error(t(error.message));
      }
      throw error;
    } finally {
      editingStops.current = false;
      setEditingPlanId(null);
    }
  };

  const handleApprovePlan = async (planId: string, driverId: string) => {
    try {
      await orderRepository.approveDispatchPlan(planId, driverId);
      toast.success(t('Đã gán tài xế'));
      await loadPlans();
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể phê duyệt kế hoạch');
      return false;
    }
  };

  const handleReassignDriver = async (plan: DispatchPlanRecord, driverId: string) => {
    try {
      await orderRepository.reassignDispatchDriver(plan, driverId);
      toast.success(t('Đã đổi tài xế'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('Không thể đổi tài xế'));
    }
    await loadPlans();
  };

  const handleDispatchPlan = async (planId: string) => {
    try {
      const updated = await orderRepository.dispatchApprovedPlan(planId);
      setSelectedPlanId(updated.plan_id);
      toast.success('Đã giao lộ trình cho tài xế');
      await Promise.all([loadPlans(), refetchOrders()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể giao lộ trình');
    }
  };

  const handleCancelPlan = async (planId: string, reason: string) => {
    try {
      await orderRepository.cancelDispatchPlan(planId, reason);
      toast.success('Đã hủy kế hoạch và hoàn trả đơn về hàng đợi');
      if (selectedPlan?.plan_id === planId) {
        setSelectedPlanId(null);
      }
      await Promise.all([loadPlans(), refetchOrders()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể hủy kế hoạch');
    }
  };

  const handleInsertOrderIntoPlan = async (planId: string, orderId: string) => {
    try {
      const updated = await orderRepository.insertOrderIntoPlan(planId, orderId);
      toast.success(t('Đã chèn đơn vào tuyến'));
      if (selectedPlan?.plan_id === planId) {
        setSelectedPlanId(updated.plan_id);
      }
      await Promise.all([loadPlans(), refetchOrders()]);
    } catch (err) {
      toast.error(t(err instanceof Error ? err.message : 'Không thể chèn đơn vào tuyến'));
    }
  };
  function getPlanDepot(
    plan: DispatchPlanRecord,
    orders: Order[],
    fallbackDepot: DispatchDepot | null,
    fallbackLabel: string,
  ): DispatchDepot | null {
    for (const orderId of plan.ordered_stop_ids ?? []) {
      const matchedOrder = orders.find((order) => order.id === orderId);
      if (!matchedOrder) continue;
      return {
        lat: matchedOrder.pickup_lat,
        lng: matchedOrder.pickup_lng,
        name: matchedOrder.pickup_location_name || fallbackLabel,
        address: matchedOrder.pickup_address,
        pickup_location_id: matchedOrder.pickup_location_id,
      };
    }
    return fallbackDepot;
  }
  const allDepots = useMemo<DispatchDepot[]>(
    () =>
      pickupLocations
        .filter((item) => item.status !== 'INACTIVE' && Number.isFinite(item.lat) && Number.isFinite(item.lng))
        .map((item) => ({
          lat: item.lat,
          lng: item.lng,
          name: item.name,
          address: item.address,
          pickup_location_id: item.id,
        })),
    [pickupLocations],
  );

  const depotForMap = useMemo<DispatchDepot | null>(
    () => (selectedPlan ? getPlanDepot(selectedPlan, orders, fallbackDepot, t('Điểm lấy hàng')) : fallbackDepot),
    [fallbackDepot, orders, selectedPlan, t],
  );
  const routeColors = useMemo(() => new Map([...plans]
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.plan_id.localeCompare(b.plan_id))
    .map((plan, index) => [
      plan.plan_id,
      ROUTE_COLORS[index] ?? `hsl(${Math.round(index * 137.508) % 360}, 64%, 39%)`,
    ])), [plans]);

  const mapRoutes = useMemo<MapOverviewRoute[]>(() => {
    const ordersById = new Map(orders.map((order) => [order.id, order]));
    return plans
      .map((plan): MapOverviewRoute | null => {
        const { stops, roadCoordinates } = readDispatchMapStops(plan, ordersById, t('Điểm giao hàng'));
        const planDepot = getPlanDepot(plan, orders, null, t('Điểm lấy hàng'));
        const depot = planDepot ?? fallbackDepot;
        if (!depot || stops.length === 0) return null;
        const driver = drivers.find((d) => d.id === plan.driver_id || d.user_id === plan.driver_id);
        return {
          id: plan.plan_id,
          label: plan.route_code || t('Tuyến'),
          status: plan.plan_status,
          color: routeColors.get(plan.plan_id) ?? ROUTE_COLORS[0],
          depot,
          stops,
          roadCoordinates,
          driverId: driver?.user_id || driver?.id || plan.driver_id || undefined,
          driverName: driver?.name,
          warehouseId: planDepot ? (planDepot.pickup_location_id || `location:${planDepot.lat.toFixed(5)}:${planDepot.lng.toFixed(5)}`) : undefined,
        };
      })
      .filter((item): item is MapOverviewRoute => item !== null);
  }, [drivers, fallbackDepot, orders, plans, routeColors, t]);
  const previewStopIds = useMemo(() => pendingMapEdit && new Map([
    [pendingMapEdit.sourcePlan.plan_id, pendingMapEdit.sourceIds],
  ]), [pendingMapEdit]);
  const previewPlans = useMemo(() => {
    if (!previewStopIds) return plans;
    return plans.map((plan) => {
      const ids = previewStopIds.get(plan.plan_id);
      return ids ? {
        ...plan, ordered_stop_ids: ids, order_count: ids.length, route_waypoints: null,
        estimated_duration_minutes: null, total_distance_km: null
      } : plan;
    });
  }, [plans, previewStopIds]);
  const overviewRoutes = useMemo(() => {
    const visible = filterDispatchMapRoutes(mapRoutes, mapFilters);
    if (!previewStopIds) return visible;
    const stops = new Map(mapRoutes.flatMap((route) => route.stops.map((stop) => [stop.id, stop] as const)));
    return visible.map((route) => {
      const ids = previewStopIds.get(route.id);
      return ids ? { ...route, stops: ids.flatMap((id) => stops.get(id) ?? []), roadCoordinates: undefined, isPreview: true } : route;
    });
  }, [mapRoutes, mapFilters, previewStopIds]);
  const mapFilterKey = Object.values(mapFilters).some(Boolean) ? JSON.stringify(mapFilters) : '';
  const plansById = useMemo(() => new Map(plans.map((plan) => [plan.plan_id, plan])), [plans]);
  const routesById = useMemo(() => new Map(mapRoutes.map((route) => [route.id, route])), [mapRoutes]);
  const stopPlanIds = useMemo(() => new Map(plans.flatMap((plan) =>
    (plan.ordered_stop_ids ?? []).map((id) => [id, plan.plan_id] as const))), [plans]);
  const lockedStopIds = useMemo(() => new Set(orders.filter((order) => order.assigned_driver_id
    || !['PLANNED', 'READY_FOR_DISPATCH'].includes(order.status)).map((order) => order.id)), [orders]);
  const editablePlanIds = useMemo(() => new Set(plans.filter((plan) => isEditablePlan(plan)
    && !(plan.ordered_stop_ids ?? []).some((id) => lockedStopIds.has(id))).map((plan) => plan.plan_id)), [lockedStopIds, plans]);
  const editableStopIds = useMemo(() => new Set(mapRoutes.flatMap((route) => editablePlanIds.has(route.id)
    ? route.stops.filter((stop) => stopPlanIds.get(stop.id) === route.id).map((stop) => stop.id) : [])),
    [editablePlanIds, mapRoutes, stopPlanIds]);
  const selectedMapStops = useMemo(() => new Set(overviewRoutes.flatMap((route) =>
    route.stops.filter((stop) => mapStopIds.has(stop.id)).map((stop) => stop.id))), [mapStopIds, overviewRoutes]);
  const removableStopIds = [...selectedMapStops].filter((id) => editableStopIds.has(id));
  const canRemoveSelectedStops = canExecute && !mapTransfer && editingPlanId === null && removableStopIds.length > 0;
  const selectedMapSources = new Set([...selectedMapStops].map((id) => stopPlanIds.get(id)));
  const selectedMapSource = selectedMapSources.size === 1 ? [...selectedMapSources][0] : undefined;
  const noStopsOnMap = !overviewRoutes.some((route) => route.stops.length > 0);
  const selectionAttachments = useMemo(() => buildStopAttachments(overviewRoutes, selectedMapStops), [overviewRoutes, selectedMapStops]);

  function getDropError({ sourcePlanId, orderIds, target }: MapStopDrop): string | null {
    if (pendingMapEdit || editingPlanId !== null || !canExecute) return t('Hãy lưu hoặc hoàn tác thay đổi trước khi chỉnh sửa tiếp.');
    if (orderIds.length === 0 || !orderIds.every((id) => stopPlanIds.get(id) === sourcePlanId)) return t('Chỉ có thể chuyển nhóm đơn thuộc cùng một tuyến.');
    if (!editablePlanIds.has(sourcePlanId) || !editablePlanIds.has(target.planId)
      || (target.stopId && stopPlanIds.get(target.stopId) !== target.planId)) {
      return t('Chỉ có thể chỉnh sửa tuyến nháp chưa gán tài xế và các điểm giao chưa khóa.');
    }
    if (sourcePlanId === target.planId) {
      return orderIds.length === 1 && target.stopId && !orderIds.includes(target.stopId)
        ? null : t('Hãy thả nhóm đơn sang tuyến khác, hoặc thả một đơn lên điểm giao khác để đổi chỗ.');
    }
    if (routesById.get(sourcePlanId)?.warehouseId !== routesById.get(target.planId)?.warehouseId) {
      return t('Chỉ có thể chuyển đơn giữa các tuyến cùng điểm lấy hàng');
    }
    const targetPlan = plansById.get(target.planId);
    const targetStopCount = targetPlan?.ordered_stop_ids?.length ?? targetPlan?.order_count ?? 0;
    if (typeof maxOrdersPerDriver === 'number' && targetStopCount + orderIds.length > maxOrdersPerDriver) {
      return t('Tuyến đích đã đạt số đơn gộp tối đa mỗi chuyến.');
    }
    return null;
  }

  function stageMapEdit(drop: MapStopDrop) {
    if (mapTransfer) return;
    const problem = getDropError(drop);
    if (problem) { toast.error(problem); return; }
    const sourcePlan = plansById.get(drop.sourcePlanId);
    const targetPlan = plansById.get(drop.target.planId);
    if (!sourcePlan || !targetPlan) return;
    if (sourcePlan.plan_id !== targetPlan.plan_id) {
      setMapTransfer(drop);
      return;
    }
    const edit = previewMapStopDrop(sourcePlan, targetPlan, drop.orderIds, drop.target.stopId);
    if (!edit) return;
    setPendingMapEdit({ sourcePlan, sourceIds: edit.sourceIds });
    setMapStopIds((current) => new Set([...current, ...edit.orderIds]));
  }

  const selectedMapOrders = selectedMapSource && !drawingPolygon ? { sourcePlanId: selectedMapSource, orderIds: [...selectedMapStops] } : null;
  const transferTarget = mapTransfer ? plansById.get(mapTransfer.target.planId) : undefined;
  const movingMapOrders = mapDrag ?? selectedMapOrders;
  const dropCandidatePlanIds = new Set(movingMapOrders ? plans.filter((plan) => plan.plan_id !== movingMapOrders.sourcePlanId
    && !getDropError({ ...movingMapOrders, target: { planId: plan.plan_id } })).map((plan) => plan.plan_id) : []);

  async function confirmMapTransfer() {
    if (!mapTransfer || editingStops.current) return false;
    const problem = getDropError(mapTransfer);
    const sourcePlan = plansById.get(mapTransfer.sourcePlanId);
    if (problem || !sourcePlan || !transferTarget) {
      toast.error(problem ?? t('Hãy tải lại tuyến trước khi chỉnh sửa.'));
      return false;
    }
    try {
      await handleMoveStop(sourcePlan, transferTarget, mapTransfer.orderIds);
      setMapStopIds((current) => new Set([...current, ...mapTransfer.orderIds]));
      toast.success(t('Đã lưu thay đổi tuyến.'));
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Không thể lưu thay đổi tuyến.'));
      return false;
    }
  }

  function prepareDraftStopRemoval() {
    if (!canRemoveSelectedStops || editingStops.current) return;
    const grouped = new Map<string, DraftStopRemoval>();
    for (const orderId of removableStopIds) {
      const planId = stopPlanIds.get(orderId);
      const plan = planId ? plansById.get(planId) : undefined;
      if (!plan || typeof plan.version !== 'number') return;
      const group = grouped.get(plan.plan_id);
      if (group) group.orderIds.push(orderId);
      else grouped.set(plan.plan_id, { planId: plan.plan_id, expectedVersion: plan.version, orderIds: [orderId] });
    }
    setDraftStopRemoval([...grouped.values()]);
  }

  async function confirmDraftStopRemoval() {
    if (!draftStopRemoval || editingStops.current || !canExecute) return false;
    editingStops.current = true;
    setEditingPlanId(draftStopRemoval[0].planId);
    try {
      const result = await orderRepository.removeDraftStops(draftStopRemoval);
      const updatedPlans = new Map(result.updated_plans.map((plan) => [plan.plan_id, plan]));
      const removedPlanIds = new Set(result.removed_plan_ids);
      const removedOrderIds = new Set(draftStopRemoval.flatMap(({ orderIds }) => orderIds));
      planRequest.current += 1;
      setPlans((current) => current.flatMap((plan) => {
        if (removedPlanIds.has(plan.plan_id)) return [];
        const updated = updatedPlans.get(plan.plan_id);
        return [updated && (updated.version ?? 0) >= (plan.version ?? 0) ? updated : plan];
      }));
      setSelectedPlanId((current) => current && removedPlanIds.has(current) ? null : current);
      setLinkedPlanId((current) => current && removedPlanIds.has(current) ? null : current);
      setHighlightedPlan((current) => current && (removedPlanIds.has(current.planId)
        || (current.stopId && removedOrderIds.has(current.stopId))) ? null : current);
      setFocusRequest((current) => current?.routeId && draftStopRemoval.some(({ planId }) => planId === current.routeId)
        ? null : current);
      setMapStopIds((current) => new Set([...current].filter((id) => !removedOrderIds.has(id))));
      setSelectionAreas((current) => current.map((area) => ({
        ...area, orderIds: area.orderIds.filter((id) => !removedOrderIds.has(id)),
      })).filter((area) => area.orderIds.length > 0));
      await refetchOrders();
      toast.success(t('Đã đưa đơn về hàng chờ điều phối.'));
      return true;
    } catch (error) {
      if (error instanceof ApiError && [400, 404, 409].includes(error.status ?? 0)) {
        await Promise.all([loadPlans(), refetchOrders()]);
        setDraftStopRemoval(null);
        toast.error(t('Tuyến đã thay đổi. Hãy kiểm tra lại vùng đã chọn.'));
      } else {
        toast.error(t('Không thể gỡ đơn khỏi tuyến. Vui lòng thử lại.'));
      }
      return false;
    } finally {
      editingStops.current = false;
      setEditingPlanId(null);
    }
  }

  async function saveMapEdit() {
    if (!pendingMapEdit || editingStops.current) return;
    const { sourcePlan, sourceIds } = pendingMapEdit;
    try {
      await handleReorderStops(sourcePlan, sourceIds);
      toast.success(t('Đã lưu thay đổi tuyến.'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Không thể lưu thay đổi tuyến.'));
    }
  }

  function addMapSelectionArea(area: MapSelectionArea) {
    setSelectionAreas((current) => [...current, area]);
    setMapStopIds((current) => new Set([...current, ...area.orderIds]));
    setDrawingPolygon(false);
  }

  function clearMapSelection() {
    setSelectionAreas([]);
    setMapStopIds(new Set());
  }

  function toggleMapStop(id: string) {
    if (!editableStopIds.has(id)) return;
    setMapStopIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const onTimelineDragTarget = useCallback((planId: string | null) => setDropTarget(planId ? { planId } : null), []);
  const filterDrivers = new Map(drivers.map((driver) => [driver.user_id || driver.id, driver.name]));
  const filterWarehouses = new Map(pickupLocations.map((pickup) => [pickup.id, pickup.name]));
  for (const route of mapRoutes) {
    const driverKey = route.driverId ?? UNASSIGNED_DRIVER;
    const warehouseKey = route.warehouseId ?? UNKNOWN_WAREHOUSE;
    if (!filterDrivers.has(driverKey)) {
      filterDrivers.set(driverKey, route.driverId ? `${t('Tài xế')} #${route.driverId.slice(0, 8)}` : t('Chưa gán tài xế'));
    }
    if (!filterWarehouses.has(warehouseKey)) {
      filterWarehouses.set(warehouseKey, route.warehouseId ? route.depot.name : t('Kho chưa xác định'));
    }
  }
  const visibleFleetDrivers = useMemo(() => {
    if (!mapFilterKey) return fleetDrivers;
    const matchingDriverIds = new Set(overviewRoutes.map((route) => route.driverId));
    return fleetDrivers.filter((driver) => matchingDriverIds.has(driver.id));
  }, [mapFilterKey, fleetDrivers, overviewRoutes]);
  const visibleSelectedPlan = selectedPlan && overviewRoutes.some((route) => route.id === selectedPlan.plan_id)
    ? selectedPlan : null;
  const visibleHighlight = highlightedPlan && overviewRoutes.some((route) => route.id === highlightedPlan.planId)
    ? highlightedPlan : null;
  const selectedOrderCount = selectedOrderIds.size;
  const updatePlanningSelection = (selection: Order[], checked: boolean) => {
    setSelectedOrderIds((current) => {
      const next = new Set(current);
      for (const order of selection) {
        if (checked) next.add(order.id);
        else next.delete(order.id);
      }
      return next;
    });
  };
  const changeMapFilters = (filters: DispatchMapFilters) => {
    setMapFilters(filters);
    setFocusRequest(null);
    setSelectedPlanId(null);
    setHighlightedPlan(null);
  };
  const selectPlanFromPanel = (planId: string | null) => {
    if (planId && mapFilterKey && !overviewRoutes.some((route) => route.id === planId)) {
      setMapFilters(EMPTY_DISPATCH_MAP_FILTERS);
    }
    setFocusRequest(null);
    setSelectedPlanId(planId);
  };
  const closePlansPanel = () => {
    setHighlightedPlan(null);
    setIsPlanningMenuOpen(false);
    setDispatchTab('routes');
    setIsPlanningPanelOpen(false);
    plansButtonRef.current?.focus();
  };
  const openAddressEditor: OpenPendingAddressEditor = (row, onSaved, trigger) => {
    setDrawingPolygon(false);
    setHighlightedPlan(null);
    setMapDrag(null);
    setDropTarget(null);
    setFocusRequest(null);
    setPendingAddressEdit({ row, onSaved, trigger, picking: false });
  };
  function closeAddressEditor() {
    const trigger = pendingAddressEdit?.trigger;
    setPendingAddressEdit(null);
    window.requestAnimationFrame(() => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else plansButtonRef.current?.focus({ preventScroll: true });
    });
  }
  async function confirmDeliveryAddress(address: ImportAddress) {
    if (!pendingAddressEdit || savingAddress) return;
    setSavingAddress(true);
    try {
      await orderImportRepository.complete(pendingAddressEdit.row.externalOrderCode, address);
      pendingAddressEdit.onSaved(address);
      closeAddressEditor();
    } finally {
      setSavingAddress(false);
    }
  }
  const selectedPlanTimeline = selectedPlan && (!mapFilterKey || visibleSelectedPlan) && (
    <DispatchStopTimeline
      key={selectedPlan.plan_id}
      plan={previewPlans.find((plan) => plan.plan_id === selectedPlan.plan_id) ?? selectedPlan}
      depot={depotForMap}
      stops={overviewRoutes.find((route) => route.id === selectedPlan.plan_id)?.stops ?? []}
      orders={orders}
      driver={selectedDriver}
      routeColor={routeColors.get(selectedPlan.plan_id)}
      highlightedStopId={highlightedPlan?.planId === selectedPlan.plan_id ? highlightedPlan.stopId : undefined}
      selectedStopIds={selectedMapStops}
      editableStopIds={canExecute && !pendingMapEdit ? editableStopIds : undefined}
      onToggleStop={toggleMapStop}
      onHighlightStop={(stopId) =>
        setHighlightedPlan(stopId ? { planId: selectedPlan.plan_id, stopId } : null)
      }
      onFocusStop={(stop) => {
        setHighlightedPlan({ planId: selectedPlan.plan_id, stopId: stop.id });
        setFocusRequest((current) => ({
          nonce: (current?.nonce ?? 0) + 1,
          routeId: selectedPlan.plan_id,
          point: [stop.location.lng, stop.location.lat],
        }));
      }}
      onFocusDepot={(depot) => {
        setFocusRequest((current) => ({
          nonce: (current?.nonce ?? 0) + 1,
          routeId: selectedPlan.plan_id,
          point: [depot.lng, depot.lat],
        }));
      }}
      onFitRoute={() => {
        setHighlightedPlan(null);
        setFocusRequest((current) => ({
          nonce: (current?.nonce ?? 0) + 1,
          routeId: selectedPlan.plan_id,
        }));
      }}
      onClose={() => {
        setFocusRequest(null);
        setSelectedPlanId(null);
      }}
    />
  );

  const planningButton = canExecute ? (
    <DropdownMenu.Root modal={false} open={isPlanningMenuOpen} onOpenChange={setIsPlanningMenuOpen}>
      <DropdownMenu.Trigger asChild>
        <Button type="button" size="sm" isLoading={isTriggeringPlan}
          className="min-h-11 cursor-pointer whitespace-nowrap bg-teal-700 text-white hover:bg-teal-800 sm:min-h-9">
          {!isTriggeringPlan && <Play size={14} aria-hidden="true" />}
          {t('Lập tuyến')}
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} collisionPadding={8}
          className="z-50 min-w-60 rounded-sm bg-white p-1 text-sm text-slate-800 shadow-lg ring-1 ring-slate-200">
          <DropdownMenu.Item onSelect={() => { void handleTriggerPlanning('ALL'); }}
            className="flex min-h-11 cursor-pointer items-center rounded px-3 outline-none data-highlighted:bg-slate-100 sm:min-h-9">
            {t('Lập tuyến tất cả đơn hàng')}
          </DropdownMenu.Item>
          <DropdownMenu.Item disabled={selectedOrderCount === 0} onSelect={() => { void handleTriggerPlanning('SELECTED'); }}
            className="flex min-h-11 cursor-pointer items-center rounded px-3 outline-none data-disabled:cursor-not-allowed data-disabled:opacity-40 data-highlighted:bg-slate-100 sm:min-h-9">
            {t('Lập tuyến các đơn đã chọn')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  ) : null;

  return (
    <div className="flex min-w-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && (isPlansOpen || pendingAddressEdit)
          && event.target instanceof Node && event.currentTarget.contains(event.target)) {
          if (pendingAddressEdit) {
            event.preventDefault();
            if (!savingAddress) closeAddressEditor();
          } else closePlansPanel();
        }
      }}>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3 py-1.5 sm:px-4">
        <h1 className="text-xl font-semibold text-slate-950">{t('Điều phối & bản đồ')}</h1>
        <Button
          variant="ghost"
          size="sm"
          className="min-h-11 min-w-11 shrink-0 px-2.5"
          aria-label={t('Làm mới dữ liệu')}
          title={t('Làm mới dữ liệu')}
          onClick={() => {
            void Promise.all([refetchOrders(), loadPlans()]);
          }}
          isLoading={isLoadingOrders || isLoadingPlans}
        >
          {!(isLoadingOrders || isLoadingPlans) && <RefreshCw size={16} aria-hidden="true" />}
        </Button>
      </header>

      <section
        aria-label={t('Bản đồ điều phối theo đường phố')}
        className="relative isolate min-h-[26rem] flex-1 overflow-hidden bg-slate-100"
      >
        {!pendingAddressEdit && <div className="pointer-events-none absolute left-2 right-14 top-2 z-20 flex flex-wrap items-center gap-2 sm:left-3 sm:top-3 [&>*]:pointer-events-auto">
          <Button
            ref={plansButtonRef}
            type="button"
            variant={isPlansOpen ? 'default' : 'outline'}
            size="sm"
            className="min-h-11 gap-2 rounded-xl px-3.5 shadow-lg backdrop-blur-md transition-all"
            aria-expanded={isPlansOpen}
            aria-controls="dispatch-tool-plans"
            onClick={isPlansOpen ? closePlansPanel : () => setIsPlanningPanelOpen(true)}
          >
            <ClipboardList size={16} aria-hidden="true" />
            <span>{t(canReadOrders ? 'Tuyến & đơn hàng' : 'Kế hoạch')}</span>
            {plans.length > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none tabular-nums ${isPlansOpen ? 'bg-white/20 text-white' : 'bg-[#17766c]/10 text-[#17766c]'
                  }`}
              >
                {plans.length}
              </span>
            )}
          </Button>
          {!isPlansOpen && <RouteMapFilters
            filters={mapFilters}
            drivers={filterDrivers}
            warehouses={filterWarehouses}
            showDeliveryStops={showDeliveryStops}
            visibleCount={overviewRoutes.length}
            totalCount={mapRoutes.length}
            onChange={changeMapFilters}
            onShowDeliveryStopsChange={(visible) => {
              setShowDeliveryStops(visible);
              if (!visible) {
                setHighlightedPlan(null);
                setDrawingPolygon(false);
                clearMapSelection();
              }
            }}
          />}
          {canExecute && <Button type="button" variant={drawingPolygon ? 'default' : 'outline'} size="sm"
            className="min-h-11 min-w-11 gap-2 rounded-xl px-0 shadow-lg sm:px-3.5"
            title={t('Chọn theo vùng')}
            aria-pressed={drawingPolygon}
            disabled={!drawingPolygon && (!showDeliveryStops || noStopsOnMap || Boolean(pendingMapEdit) || editingPlanId !== null)}
            onClick={() => { setHighlightedPlan(null); setDrawingPolygon(!drawingPolygon); }}>
            <Pentagon size={16} aria-hidden="true" /><span className="sr-only sm:not-sr-only">{t('Chọn theo vùng')}</span>
          </Button>}
          {canExecute && !drawingPolygon && (selectedMapStops.size > 0 || selectionAreas.length > 0 || pendingMapEdit) && (
            <div role="group" aria-label={t('Thao tác với đơn đã chọn')}
              className="flex max-w-full flex-wrap items-center gap-x-1 gap-y-1 rounded-xl border border-slate-200 bg-white px-2 py-1 shadow-lg">
              <span role="status" className="px-2 text-sm font-semibold tabular-nums text-slate-800">
                {pendingMapEdit ? t('Thay đổi tuyến chưa lưu') : `${t('Đã chọn')} ${selectedMapStops.size} ${t('đơn hàng')}`}
              </span>
              <span aria-hidden="true" className="h-6 w-px shrink-0 bg-slate-200" />
              {pendingMapEdit ? <>
                <Button type="button" size="sm" variant="ghost" className="min-h-9 cursor-pointer gap-1.5" disabled={editingPlanId !== null}
                  onClick={() => setPendingMapEdit(null)}><Undo2 size={14} aria-hidden="true" />{t('Hoàn tác')}</Button>
                <Button type="button" size="sm" className="min-h-9 cursor-pointer" isLoading={editingPlanId !== null}
                  onClick={() => void saveMapEdit()}>{t('Lưu thay đổi')}</Button>
              </> : <>
                {selectionAreas.length > 0 && <Button type="button" size="sm" variant="ghost"
                  className="min-h-9 cursor-pointer px-2 text-rose-700 hover:text-rose-800"
                  disabled={!canRemoveSelectedStops} onClick={prepareDraftStopRemoval}>{t('Gỡ khỏi tuyến')}</Button>}
                <Button type="button" size="sm" variant="ghost" className="min-h-9 cursor-pointer gap-1.5 text-teal-800"
                  disabled={!selectionAttachments.length} onClick={() => attachEntityToAssistant(selectionAttachments)}>
                  <Sparkles size={14} aria-hidden="true" />{t('Hỏi AI')}
                </Button>
                <Button type="button" size="sm" variant="ghost" className="min-h-9 cursor-pointer gap-1"
                  onClick={clearMapSelection}><X size={14} aria-hidden="true" />{t('Bỏ chọn')}</Button>
              </>}
            </div>
          )}
        </div>}

        <div className={pendingAddressEdit ? 'absolute inset-x-0 top-0 bottom-[48%] md:bottom-0 md:left-[23rem]' : 'absolute inset-0'}>
          <RouteMap
            depot={depotForMap ?? mapRoutes[0]?.depot ?? null}
            depots={allDepots}
            fleetDrivers={visibleFleetDrivers}
            fleetOrigin={fleetDrivers[0]}
            driver={!mapFilterKey || visibleSelectedPlan ? activeDriverPosition : undefined}
            driverName={selectedDriver?.name}
            driverVehicle={selectedDriver?.vehicle_plate || selectedDriver?.vehicle_type}
            driverVehicleType={selectedDriver?.vehicle_type}
            driverAvatarPath={tenantUserAvatarPath(
              selectedDriver?.tenant_id || user?.tenantId,
              selectedDriver?.user_id || selectedDriverId,
            )}
            driverBearing={planTracking.bearing}
            trackingSignal={planTracking.signal}
            overviewRoutes={overviewRoutes}
            selectedOverviewRouteId={visibleSelectedPlan?.plan_id}
            highlightedPlan={visibleHighlight}
            filterKey={mapFilterKey}
            showDeliveryStops={showDeliveryStops}
            showPlanDetails={Boolean(visibleSelectedPlan) && !isPlansOpen}
            isPlansOpen={isPlansOpen || Boolean(pendingAddressEdit)}
            dropTarget={dropTarget}
            dropCandidatePlanIds={mapDrag ? dropCandidatePlanIds : undefined}
            focusRequest={pendingAddressEdit ? null : focusRequest}
            deliveryPointPicker={pendingAddressEdit ? {
              point: pendingAddressEdit.point, picking: pendingAddressEdit.picking, onPick: selectDeliveryPoint,
            } : undefined}
            editControls={canExecute && !pendingAddressEdit ? {
              drawing: drawingPolygon,
              areas: selectionAreas,
              selectedIds: selectedMapStops,
              editableIds: pendingMapEdit || editingPlanId !== null ? new Set() : editableStopIds,
              onSelection: setMapStopIds,
              onAreaSelection: addMapSelectionArea,
              onDrawingEnd: () => setDrawingPolygon(false),
              onDragOrders: setMapDrag,
              onDragTarget: setDropTarget,
              getDropError,
              onDrop: stageMapEdit,
            } : undefined}
            onHoverOverviewPlan={pendingAddressEdit ? undefined : setHighlightedPlan}
            onSelectOverviewRoute={pendingAddressEdit ? undefined : (planId) => {
              setFocusRequest(null);
              setSelectedPlanId((current) => (current === planId ? null : planId));
            }}
            onClearOverviewSelection={pendingAddressEdit ? undefined : () => {
              setFocusRequest(null);
              setSelectedPlanId(null);
            }}
          />
          {!isPlansOpen && selectedPlanTimeline}
        </div>

        {pendingAddressEdit && <DeliveryAddressEditor
          row={pendingAddressEdit.row}
          center={depotForMap ?? mapRoutes[0]?.depot}
          point={pendingAddressEdit.point}
          picking={pendingAddressEdit.picking}
          saving={savingAddress}
          onSelect={selectDeliveryPoint}
          onPickingChange={(picking) => setPendingAddressEdit((current) => current ? { ...current, picking } : current)}
          onConfirm={confirmDeliveryAddress}
          onClose={closeAddressEditor}
        />}

        <ResizableDispatchPanel open={isPlansOpen && !pendingAddressEdit}
          reserveMapControls={!drawingPolygon && (selectedMapStops.size > 0 || selectionAreas.length > 0 || Boolean(pendingMapEdit))}>
          <Tabs.Root value={activeTab} onValueChange={(tab) => {
            setHighlightedPlan(null);
            setIsPlanningMenuOpen(false);
            setIsPlanningPanelOpen(true);
            setDispatchTab(tab);
          }} className="@container flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-x-2 border-b border-slate-200 px-2 sm:px-3">
              <Tabs.List aria-label={t('Kế hoạch điều phối')} className="mr-auto flex items-center gap-1">
                <Tabs.Trigger value="routes" className={tabClass}>
                  {locale === 'en' ? 'Routes' : 'Tuyến đường'}
                  <span className="text-xs tabular-nums text-slate-600">{plans.length}</span>
                </Tabs.Trigger>
                {canReadOrders && <Tabs.Trigger value="orders" className={tabClass}>
                  {t('Đơn hàng')}
                  {selectedOrderCount > 0 && <span className="text-xs tabular-nums text-teal-800">{selectedOrderCount}</span>}
                </Tabs.Trigger>}
              </Tabs.List>
              {activeTab === 'orders' ? (
                <div className="order-last ml-auto hidden w-full items-center justify-end gap-2 pb-1 has-[button]:flex @min-[30rem]:order-none @min-[30rem]:w-auto @min-[30rem]:py-1">
                  <div ref={setAddOrderContainer} className="empty:hidden" />
                  {planningButton}
                </div>
              ) : planningButton && <div className="py-1">{planningButton}</div>}
              <Button type="button" variant="ghost" size="sm" className="size-11 shrink-0 cursor-pointer p-0 sm:size-9"
                onClick={closePlansPanel} aria-label={t('Thu gọn')} title={t('Thu gọn')}>
                <X size={17} aria-hidden="true" />
              </Button>
            </div>

            <Tabs.Content value="routes" forceMount className="min-h-0 flex-1 overflow-hidden data-[state=inactive]:hidden">
              <PlanApprovalPanel
                key={linkedPlanId ?? 'default'}
                plans={previewPlans}
                drivers={drivers}
                orders={orders}
                routeColors={routeColors}
                eligibleOrders={dispatchableOrders}
                canExecute={canExecute}
                isLoading={isLoadingPlans}
                selectedPlanId={selectedPlanId}
                highlightedPlan={highlightedPlan}
                onSelectPlan={selectPlanFromPanel}
                onHighlightPlan={setHighlightedPlan}
                onApprovePlan={handleApprovePlan}
                onReassignDriver={handleReassignDriver}
                onDispatchPlan={handleDispatchPlan}
                onCancelPlan={handleCancelPlan}
                onInsertOrderIntoPlan={handleInsertOrderIntoPlan}
                onReorderStops={handleReorderStops}
                onMoveStop={(plan, orderId, targetPlanId, index) => {
                  const problem = getDropError({ sourcePlanId: plan.plan_id, orderIds: [orderId], target: { planId: targetPlanId } });
                  if (problem) return Promise.reject(new Error(problem));
                  return handleMoveStop(plan, plansById.get(targetPlanId)!, [orderId], index);
                }}
                selectedStopIds={selectedMapStops}
                onToggleStop={toggleMapStop}
                dropTargetPlanId={dropTarget?.planId}
                onDragTarget={onTimelineDragTarget}
                canDropOn={(sourceId, targetId) => {
                  const orderId = plansById.get(sourceId)?.ordered_stop_ids?.[0];
                  return Boolean(orderId && !getDropError({ sourcePlanId: sourceId, orderIds: [orderId], target: { planId: targetId } }));
                }}
                mapEditPending={Boolean(pendingMapEdit) || drawingPolygon}
                editablePlanIds={editablePlanIds}
                dropCandidatePlanIds={dropCandidatePlanIds}
                onMoveMapSelection={selectedMapOrders ? (planId) => stageMapEdit({ ...selectedMapOrders, target: { planId } }) : undefined}
                editingPlanId={editingPlanId}
                maxOrdersPerDriver={maxOrdersPerDriver}
              />
            </Tabs.Content>
            {canReadOrders && isPlansOpen && (
              <Tabs.Content value="orders" forceMount className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2.5 data-[state=inactive]:hidden sm:p-4">
                <OrdersWorkspace embedded refreshRevision={orderPageRevision} onOrdersChanged={fetchOrdersForMap}
                  onEditPendingAddress={openAddressEditor}
                  onStopDurationChanged={() => void loadPlans()}
                  addOrderContainer={activeTab === 'orders' ? addOrderContainer : null}
                  selection={canExecute ? {
                    ids: selectedOrderIds,
                    disabled: isTriggeringPlan,
                    update: updatePlanningSelection,
                  } : undefined}
                />
              </Tabs.Content>
            )}
          </Tabs.Root>
        </ResizableDispatchPanel>
      </section>
      {mapTransfer && (
        <ConfirmationDialog
          title={t('Chuyển đơn sang tuyến khác?')}
          description={t('Tuyến đích sẽ được tối ưu lại. Thứ tự các điểm giao hiện có có thể thay đổi.')}
          cancelLabel={t('Hủy')}
          confirmLabel={t('Xác nhận')}
          onCancel={() => setMapTransfer(null)}
          onConfirm={confirmMapTransfer}
        >
          <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800">
            {mapTransfer.orderIds.length} {t('đơn hàng')}
            {transferTarget && <> <span aria-hidden="true">→</span> {transferTarget.route_code || t('Tuyến')}</>}
          </p>
        </ConfirmationDialog>
      )}
      {draftStopRemoval && (
        <ConfirmationDialog
          title={t('Gỡ khỏi tuyến?')}
          description={`${draftStopRemoval.reduce((count, plan) => count + plan.orderIds.length, 0)} ${t('đơn từ tuyến nháp sẽ về hàng chờ.')}`}
          cancelLabel={t('Hủy')}
          confirmLabel={t('Gỡ khỏi tuyến')}
          onCancel={() => setDraftStopRemoval(null)}
          onConfirm={confirmDraftStopRemoval}
        />
      )}
    </div>
  );
}
