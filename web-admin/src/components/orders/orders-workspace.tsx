'use client';

import { useLocale } from '@/i18n/provider';

import { useAuth } from '@/application/contexts/auth-context';
import { useDrivers } from '@/application/hooks/use-drivers';
import { useOrderPage } from '@/application/hooks/use-order-page';
import { AccessDeniedNotice } from '@/components/auth/permission-guard';
import { OrderCreatePanel } from '@/components/orders/order-create-panel';
import { OrderImportAddressQueue, OrderImportPanel, type OpenPendingAddressEditor } from '@/components/orders/order-import-panel';
import { OrderTable } from '@/components/orders/order-table';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Modal } from '@/components/ui/modal';
import { CustomSelect } from '@/components/ui/select';
import {
  isOrderDeletable,
  isOrderReadyForPlanning,
  ORDER_PRIORITY_LABEL,
  type Order,
  type OrderPriority,
  type OrderStatus,
} from '@/domain/entities/order.entity';
import {
  orderRepository,
  type OrderSortDirection,
  type OrderSortField,
} from '@/infrastructure/repositories/order.repository';
import { pickupLocationRepository } from '@/infrastructure/repositories/pickup-location.repository';
import { ApiError } from '@/lib/api';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ArrowUpDown,
  ChevronDown,
  FileSpreadsheet,
  Flag,
  ListFilter,
  PackageSearch,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Warehouse,
  X
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

const STATUS_OPTIONS: { label: string; value?: OrderStatus }[] = [
  { label: 'Mọi trạng thái' },
  { label: 'Chờ điều phối', value: 'READY_FOR_DISPATCH' },
  { label: 'Đã lên lịch', value: 'PLANNED' },
  { label: 'Đang giao', value: 'IN_TRANSIT' },
  { label: 'Đã giao', value: 'DELIVERED' },
  { label: 'Sự cố', value: 'FAILED' },
  { label: 'Đang hoàn kho', value: 'RETURNING' },
  { label: 'Chuyển hoàn', value: 'RETURNED' },
  { label: 'Đã hủy', value: 'CANCELLED' },
];

const VALID_STATUSES = new Set<OrderStatus>(
  STATUS_OPTIONS.map((option) => option.value).filter((value): value is OrderStatus => Boolean(value)),
);
const PENDING_ADDRESS_FILTER = 'NEEDS_ADDRESS';
const ORDER_BATCH_LIMIT = 200;

function parseOrderStatusParam(value: string | null): OrderStatus | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toUpperCase() as OrderStatus;
  return VALID_STATUSES.has(normalized) ? normalized : undefined;
}

interface OrdersWorkspaceProps {
  embedded?: boolean;
  refreshRevision?: number;
  onPlanOrders?: (orderIds: string[]) => Promise<string[] | undefined>;
  isPlanningOrders?: boolean;
  ordersPlannedFromAll?: ReadonlySet<string>;
  onOrdersChanged?: () => void;
  onStopDurationChanged?: () => void;
  addOrderContainer?: HTMLDivElement | null;
  onEditPendingAddress?: OpenPendingAddressEditor;
}

export function OrdersWorkspace({
  embedded = false, refreshRevision = 0, onPlanOrders, isPlanningOrders = false, ordersPlannedFromAll,
  onOrdersChanged, onStopDurationChanged, addOrderContainer, onEditPendingAddress,
}: OrdersWorkspaceProps) {
  const { t } = useLocale();
  const { hasPermission, user } = useAuth();
  const searchParams = useSearchParams();
  const activeStatus = parseOrderStatusParam(searchParams.get('status'));
  const { drivers } = useDrivers();
  const [entryPanel, setEntryPanel] = useState<'create' | 'import' | null>(null);
  const canAddOrder = hasPermission('order:create');
  const canDeleteOrders = hasPermission('order:delete');
  const canUpdatePriorities = user?.role !== 'DRIVER' && hasPermission('order:update');
  const [batchSelection, setBatchSelection] = useState(() => new Map<string, Order>());
  const [batchPending, setBatchPending] = useState(false);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [batchDeleteError, setBatchDeleteError] = useState<string>();
  const [showPendingAddresses, setShowPendingAddresses] = useState(false);
  const [importRevision, setImportRevision] = useState(0);
  const [selectedId, setSelectedId] = useState('');
  const [query, setQuery] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [sortBy, setSortBy] = useState<OrderSortField>('created_at');
  const [sortDir, setSortDir] = useState<OrderSortDirection>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const [warehouseOptions, setWarehouseOptions] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    let active = true;
    pickupLocationRepository.getPickupLocations()
      .then((locations) => {
        if (active) setWarehouseOptions(locations.map(({ id, name }) => ({ value: id, label: name })));
      })
      .catch(() => { });
    return () => { active = false; };
  }, []);

  const normalizedQuery = normalizeSearch(query);
  const driverIds = useMemo(() => normalizedQuery ? drivers
    .filter((driver) => [driver.name, driver.vehicle_plate].some((value) => normalizeSearch(value).includes(normalizedQuery)))
    .flatMap((driver) => [driver.user_id, driver.id].filter(Boolean)) : [], [drivers, normalizedQuery]);
  const filters = useMemo(() => ({
    page: page - 1,
    size: pageSize,
    status: activeStatus,
    query: query.trim(),
    pickupLocationId: warehouseFilter,
    driverIds,
    sortBy,
    sortDir,
  }), [activeStatus, driverIds, page, pageSize, query, sortBy, sortDir, warehouseFilter]);
  const { data, isLoading, error, refetch } = useOrderPage(filters, refreshRevision);
  const paginatedOrders = data?.orders.content ?? [];
  const totalOrders = data?.orders.total_elements ?? 0;
  const totalPages = Math.max(1, data?.orders.total_pages ?? 1);
  const statusCounts = data?.status_counts;
  const allOrders = statusCounts ? Object.values(statusCounts).reduce((sum, count) => sum + count, 0) : undefined;
  const ordersOnPage = new Map(paginatedOrders.map((order) => [order.id, order]));
  const batchOrders = Array.from(batchSelection.values(), (order) => ordersOnPage.get(order.id) ?? order);
  const batchIds = Array.from(batchSelection.keys());
  const batchBusy = batchPending || isPlanningOrders;
  const batchReady = batchOrders.every(isOrderReadyForPlanning);
  const batchDeletable = batchOrders.every(isOrderDeletable);
  const clearBatchSelection = () => setBatchSelection(new Map());
  const canSelectOrder = (order: Order) => (
    ((Boolean(onPlanOrders) || canUpdatePriorities) && isOrderReadyForPlanning(order))
    || (canDeleteOrders && isOrderDeletable(order))
  );

  const updateBatchSelection = (orders: Order[], checked: boolean) => {
    const next = new Map(batchSelection);
    for (const order of orders) {
      if (checked && canSelectOrder(order)) next.set(order.id, order);
      else next.delete(order.id);
    }
    if (next.size > ORDER_BATCH_LIMIT) {
      toast.error(t('Chỉ chọn tối đa {count} đơn mỗi lần.').replace('{count}', String(ORDER_BATCH_LIMIT)));
      return;
    }
    setBatchSelection(next);
  };
  const selectedIndexOnPage = paginatedOrders.findIndex((order) => order.id === selectedId);
  const selected = paginatedOrders[selectedIndexOnPage];

  useEffect(() => {
    if (data && page > totalPages) {
      queueMicrotask(() => setPage((current) => Math.min(current, totalPages)));
    }
  }, [data, page, totalPages]);

  useEffect(() => {
    if (!ordersPlannedFromAll?.size) return;
    queueMicrotask(() => setBatchSelection((current) => {
      const remaining = [...current].filter(([id]) => !ordersPlannedFromAll.has(id));
      return remaining.length === current.size ? current : new Map(remaining);
    }));
  }, [ordersPlannedFromAll]);

  const isDelivering = selected?.status === 'IN_TRANSIT';
  const isTracking = isDelivering && Boolean(selected?.assigned_driver_id);
  // const showDeliveryRoute = isDelivering || selected?.status === 'PLANNED' || selected?.status === 'READY_FOR_DISPATCH';
  // const tracking = useOrderLiveTracking(
  //   isTracking ? selected?.id : undefined,
  //   isTracking ? selected?.assigned_driver_id : undefined,
  // );
  const selectedDriver = drivers.find(
    (driver) => driver.id === selected?.assigned_driver_id || driver.user_id === selected?.assigned_driver_id,
  );
  const selectedDriverName = selected?.assigned_driver_name || selectedDriver?.name;

  const handleDeleteOrder = async (order: Order) => {
    try {
      await orderRepository.deleteOrder(order.id);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        void refetch();
        toast.error(t(error.message));
      } else {
        toast.error(t('Không thể xóa đơn hàng. Vui lòng thử lại.'));
      }
      return false;
    }

    setSelectedId((current) => current === order.id ? '' : current);
    setBatchSelection((current) => {
      const next = new Map(current);
      next.delete(order.id);
      return next;
    });
    void refetch();
    onOrdersChanged?.();
    toast.success(t('Đã xóa đơn hàng'));
    return true;
  };

  const handleUpdatePriority = async (orderId: string, nextPriority: OrderPriority) => {
    try {
      await orderRepository.updateOrderPriority(orderId, nextPriority);
      void refetch();
      onOrdersChanged?.();
      toast.success(t("Đã cập nhật mức độ ưu tiên"));
    } catch {
      toast.error(t("Không thể cập nhật mức độ ưu tiên"));
    }
  };

  const copyOrderCode = (code: string) => {
    navigator.clipboard?.writeText(code);
    toast.success(t("Đã sao chép mã đơn"));
  };

  const selectStatus = (nextStatus?: OrderStatus) => {
    setShowPendingAddresses(false);
    clearBatchSelection();
    setSelectedId('');
    const url = new URL(window.location.href);
    const params = url.searchParams;
    if (nextStatus) {
      params.set('status', nextStatus);
    } else {
      params.delete('status');
    }
    window.history.replaceState(null, '', url);
    setPage(1);
  };

  const handleBatchPlanning = async () => {
    if (!onPlanOrders || batchBusy || !batchReady || batchIds.length === 0) return;
    const unplannedIds = await onPlanOrders(batchIds);
    if (!unplannedIds) return;
    const unplanned = new Set(unplannedIds);
    setBatchSelection((current) => new Map([...current].filter(([id]) => unplanned.has(id))));
    void refetch();
  };

  const handleBatchMutation = async (action: 'delete' | OrderPriority) => {
    if (batchBusy || batchIds.length === 0) return false;
    setBatchPending(true);
    setBatchDeleteError(undefined);
    try {
      if (action === 'delete') {
        await orderRepository.deleteOrders(batchIds);
        setSelectedId('');
        clearBatchSelection();
        toast.success(t('Đã xóa {count} đơn').replace('{count}', String(batchIds.length)));
      } else {
        await orderRepository.updateOrderPriorities(batchIds, action);
        toast.success(t('Đã đổi mức ưu tiên cho {count} đơn').replace('{count}', String(batchIds.length)));
      }
      void refetch();
      onOrdersChanged?.();
      return true;
    } catch (failure) {
      let message = action === 'delete'
        ? t('Không thể xóa lô đơn. Vui lòng thử lại.')
        : t('Không thể đổi mức ưu tiên cho lô đơn.');
      if (failure instanceof ApiError && failure.status === 409) {
        void refetch();
        message = t(failure.message);
        if (Array.isArray(failure.data)) {
          const blockedIds = new Set(failure.data);
          const blockedCodes = batchOrders.filter(({ id }) => blockedIds.has(id))
            .map(({ id, order_code }) => order_code || id);
          if (blockedCodes.length) {
            message += ' ' + t('Đơn bị chặn: {codes}').replace('{codes}', blockedCodes.join(', '));
          }
        }
      }
      if (action === 'delete') setBatchDeleteError(message);
      else toast.error(message);
      return false;
    } finally {
      setBatchPending(false);
    }
  };

  if (!hasPermission('order:read')) {
    return <AccessDeniedNotice requiredPermission="order:read" />;
  }

  const refreshButton = (
    <Button
      type="button"
      variant={embedded ? 'ghost' : 'outline'}
      size="sm"
      className={embedded ? 'size-11 shrink-0 cursor-pointer p-0 sm:size-9' : 'min-h-11 cursor-pointer sm:min-h-9'}
      aria-label={t('Làm mới')}
      title={embedded ? t('Làm mới') : undefined}
      onClick={() => {
        setImportRevision((value) => value + 1);
        void refetch();
      }}
      isLoading={isLoading}
    >
      {(!embedded || !isLoading) && <RefreshCw size={14} aria-hidden="true" />}
      {!embedded && t('Làm mới')}
    </Button>
  );

  const addOrderButton = canAddOrder && (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button type="button" variant={embedded ? 'outline' : 'default'} size="sm"
          className="min-h-11 cursor-pointer whitespace-nowrap sm:min-h-9">
          <Plus size={15} aria-hidden="true" />
          {t('Thêm đơn')}
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6}
          className="z-50 min-w-40 rounded-sm bg-white p-1 text-sm text-slate-800 shadow-lg ring-1 ring-slate-200">
          <DropdownMenu.Item onSelect={() => setEntryPanel('create')}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded px-3 outline-none data-highlighted:bg-slate-100 sm:min-h-9">
            <Plus size={16} aria-hidden="true" />
            {t('Tạo đơn')}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => setEntryPanel('import')}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded px-3 outline-none data-highlighted:bg-slate-100 sm:min-h-9">
            <FileSpreadsheet size={16} aria-hidden="true" />
            {t('Nhập đơn từ Excel')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );

  const statusSelect = (
    <CustomSelect
      aria-label={t('Lọc theo trạng thái')}
      value={showPendingAddresses && canAddOrder ? PENDING_ADDRESS_FILTER : activeStatus ?? ''}
      leadingIcon={<ListFilter size={15} aria-hidden="true" />}
      onValueChange={(value) => {
        if (value === PENDING_ADDRESS_FILTER) {
          clearBatchSelection();
          setShowPendingAddresses(true);
        } else {
          selectStatus(parseOrderStatusParam(value));
        }
      }}
      options={[
        ...STATUS_OPTIONS.map(({ label, value }) => ({ value: value ?? '', label: t(label) })),
        ...(canAddOrder ? [{ value: PENDING_ADDRESS_FILTER, label: t('Cần bổ sung địa chỉ') }] : []),
      ]}
    />
  );

  return (
    <div className="min-w-0 space-y-3">
      {embedded ? (addOrderContainer && createPortal(addOrderButton, addOrderContainer)) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold text-slate-950">{t('Quản lý đơn hàng')}</h1>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {refreshButton}
            {addOrderButton}
          </div>
        </div>
      )}

      <Modal
        open={entryPanel === 'create' && canAddOrder}
        onOpenChange={(open) => { if (!open) setEntryPanel(null); }}
        title={t('Tạo đơn hàng')}
        description={t('Nhập người nhận, sau đó tìm hoặc đặt ghim tại điểm giao.')}
        className="max-w-5xl"
        bodyClassName="p-5 sm:p-6"
      >
        {entryPanel === 'create' && canAddOrder && (
          <OrderCreatePanel
            inModal
            onSaved={() => {
              setEntryPanel(null);
              void refetch();
              onOrdersChanged?.();
            }}
            onClose={() => setEntryPanel(null)}
          />
        )}
      </Modal>
      <Modal
        open={entryPanel === 'import' && canAddOrder}
        onOpenChange={(open) => { if (!open) setEntryPanel(null); }}
        title={t('Nhập đơn từ Excel')}
        className="max-w-4xl"
        bodyClassName="p-5 sm:p-6"
      >
        {entryPanel === 'import' && canAddOrder && (
          <OrderImportPanel
            inModal
            onImported={() => {
              setImportRevision((value) => value + 1);
              void refetch();
              onOrdersChanged?.();
            }}
          />
        )}
      </Modal>

      {confirmBatchDelete && canDeleteOrders && (
        <ConfirmationDialog
          title={t('Xóa {count} đơn').replace('{count}', String(batchOrders.length))}
          description={t('Các đơn sau sẽ bị xóa vĩnh viễn.')}
          confirmLabel={t('Xóa đơn')}
          destructive
          onCancel={() => setConfirmBatchDelete(false)}
          onConfirm={() => handleBatchMutation('delete')}
        >
          <ul className="mt-3 flex max-h-24 flex-wrap gap-x-4 gap-y-1 overflow-y-auto rounded-sm bg-slate-50 px-3 py-2 text-sm text-slate-800">
            {batchOrders.map(({ id, order_code }) => <li key={id}>{order_code || id}</li>)}
          </ul>
          {batchDeleteError && <p role="alert" className="mt-3 text-sm text-rose-700">{batchDeleteError}</p>}
        </ConfirmationDialog>
      )}

      {showPendingAddresses && canAddOrder ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="w-full sm:w-52">{statusSelect}</div>
            {embedded && refreshButton}
          </div>
          <OrderImportAddressQueue revision={importRevision} onEditAddress={onEditPendingAddress} onCompleted={() => {
            setImportRevision((value) => value + 1);
            void refetch();
            onOrdersChanged?.();
          }} />
        </div>
      ) : (
        <>
          {/* Unified Search & Warehouse Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex w-full flex-wrap items-center gap-2 sm:flex-1">
              <div className="relative min-w-0 basis-full sm:max-w-md sm:min-w-56 sm:flex-1">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  size={16}
                />
                <input
                  type="text"
                  role="searchbox"
                  maxLength={200}
                  enterKeyHint="search"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(1);
                    clearBatchSelection();
                  }}
                  placeholder={t("Tìm mã đơn, người nhận, địa chỉ, tài xế, biển số…")}
                  aria-label={t("Tìm kiếm đơn hàng")}
                  className="h-10 w-full rounded-sm border border-slate-300 bg-white pl-9 pr-9 text-sm text-slate-950 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setPage(1);
                      clearBatchSelection();
                    }}
                    aria-label={t("Xóa nội dung tìm kiếm")}
                    className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>

              <div className="w-[calc(50%-0.25rem)] sm:w-44">{statusSelect}</div>

              {warehouseOptions.length > 0 && (
                <div className="w-[calc(50%-0.25rem)] sm:w-44">
                  <CustomSelect
                    aria-label={t("Lọc theo kho lấy hàng")}
                    value={warehouseFilter}
                    leadingIcon={<Warehouse size={15} aria-hidden="true" />}
                    onValueChange={(next) => {
                      setWarehouseFilter(next);
                      setPage(1);
                      clearBatchSelection();
                    }}
                    options={[
                      { value: '', label: `${t("Tất cả kho lấy")} · ${warehouseOptions.length}` },
                      ...warehouseOptions.map((item) => ({ value: item.value, label: item.label })),
                    ]}
                  />
                </div>
              )}

              <div className="w-[calc(50%-0.25rem)] sm:w-52">
                <CustomSelect
                  aria-label={t("Sắp xếp đơn theo ngày")}
                  value={`${sortBy}:${sortDir}`}
                  leadingIcon={<ArrowUpDown size={15} aria-hidden="true" />}
                  onValueChange={(next) => {
                    const [nextField, nextDir] = next.split(':') as [OrderSortField, OrderSortDirection];
                    setSortBy(nextField);
                    setSortDir(nextDir);
                    setPage(1);
                    setSelectedId('');
                  }}
                  options={[
                    { value: 'created_at:desc', label: t('Mới tạo') },
                    { value: 'created_at:asc', label: t('Tạo lâu nhất') },
                    { value: 'updated_at:desc', label: t('Mới cập nhật') },
                    { value: 'updated_at:asc', label: t('Cập nhật lâu nhất') },
                    { value: 'time_window_start:asc', label: t('Hẹn giao sớm') },
                    { value: 'time_window_start:desc', label: t('Hẹn giao muộn') },
                  ]}
                />
              </div>

              {(query || activeStatus || warehouseFilter || sortBy !== 'created_at' || sortDir !== 'desc') && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    selectStatus(undefined);
                    setWarehouseFilter('');
                    setSortBy('created_at');
                    setSortDir('desc');
                    setPage(1);
                    setSelectedId('');
                  }}
                  className="self-start text-xs font-medium text-blue-600 hover:text-blue-800 sm:self-center"
                >
                  {t("Xóa bộ lọc")}
                </button>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-between gap-1">
              <p role="status" className="text-xs tabular-nums text-slate-500 sm:text-sm">
                {isLoading
                  ? t("Đang tải đơn hàng…")
                  : error ? "—" : `${t("Hiển thị")} ${paginatedOrders.length} / ${totalOrders} ${t("đơn")}`}
              </p>
              {embedded && refreshButton}
            </div>
          </div>

          {error && (
            <p role="alert" className="text-sm text-rose-700">
              {t("Không tải được danh sách đơn. Hãy thử làm mới.")}
            </p>
          )}

          {!isLoading && !error && allOrders === 0 ? (
            <div className="flex min-h-60 flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50/50 text-center">
              <PackageSearch className="text-slate-400" size={28} />
              <p className="mt-3 font-medium text-slate-900">{t("Chưa có đơn hàng nào trong hệ thống")}</p>
              {canAddOrder && (
                <p className="mt-1 text-sm text-slate-600">{t('Mở Thêm đơn để tạo đơn lẻ hoặc nhập nhiều đơn từ CSV.')}</p>
              )}
            </div>
          ) : (
            /* Main Workspace: Table on the left, Contextual Route Inspector on the right when an order is selected */
            <div
              className={`grid items-start gap-4 ${selected ? 'grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]' : 'grid-cols-[minmax(0,1fr)]'
                }`}
            >
              {/* Orders Table + Pagination */}
              <Card className="overflow-hidden border-slate-200 shadow-none">
                <CardContent className="p-0">
                  {batchOrders.length > 0 && (
                    <div role="group" aria-label={t('Thao tác hàng loạt')}
                      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-teal-100 bg-teal-50/70 px-3 py-1">
                      <span role="status" className="text-sm font-medium tabular-nums text-teal-900">
                        {t('Đã chọn {count} đơn').replace('{count}', String(batchOrders.length))}
                      </span>
                      <div className="flex items-center gap-1">
                        {onPlanOrders && (
                          <Button type="button" variant="ghost" size="sm"
                            className="size-11 cursor-pointer p-0 text-teal-800 hover:bg-teal-100 sm:size-8"
                            aria-label={t('Lập tuyến các đơn đã chọn')} title={t('Lập tuyến các đơn đã chọn')}
                            disabled={batchBusy || !batchReady} onClick={() => void handleBatchPlanning()}>
                            <Play size={16} aria-hidden="true" />
                          </Button>
                        )}
                        {canUpdatePriorities && (
                          <DropdownMenu.Root modal={false}>
                            <DropdownMenu.Trigger asChild>
                              <Button type="button" variant="ghost" size="sm"
                                className="size-11 cursor-pointer p-0 hover:bg-teal-100 sm:size-8"
                                aria-label={t('Đổi mức ưu tiên')} title={t('Đổi mức ưu tiên')}
                                disabled={batchBusy || !batchReady}>
                                <Flag size={16} aria-hidden="true" />
                              </Button>
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Portal>
                              <DropdownMenu.Content align="end" sideOffset={5}
                                className="z-50 min-w-36 rounded-sm bg-white p-1 text-sm text-slate-800 shadow-lg ring-1 ring-slate-200">
                                {(Object.keys(ORDER_PRIORITY_LABEL) as OrderPriority[]).map((priority) => (
                                  <DropdownMenu.Item key={priority} onSelect={() => void handleBatchMutation(priority)}
                                    className="flex min-h-11 cursor-pointer items-center rounded px-3 outline-none data-highlighted:bg-slate-100 sm:min-h-9">
                                    {t(ORDER_PRIORITY_LABEL[priority])}
                                  </DropdownMenu.Item>
                                ))}
                              </DropdownMenu.Content>
                            </DropdownMenu.Portal>
                          </DropdownMenu.Root>
                        )}
                        {canDeleteOrders && (
                          <Button type="button" variant="ghost" size="sm"
                            className="size-11 cursor-pointer p-0 text-rose-700 hover:bg-rose-50 sm:size-8"
                            aria-label={t('Xóa các đơn đã chọn')} title={t('Xóa các đơn đã chọn')}
                            disabled={batchBusy || !batchDeletable}
                            onClick={() => { setBatchDeleteError(undefined); setConfirmBatchDelete(true); }}>
                            <Trash2 size={16} aria-hidden="true" />
                          </Button>
                        )}
                        <Button type="button" variant="ghost" size="sm"
                          className="size-11 cursor-pointer p-0 hover:bg-teal-100 sm:size-8"
                          aria-label={t('Bỏ chọn tất cả')} title={t('Bỏ chọn tất cả')}
                          disabled={batchBusy} onClick={clearBatchSelection}>
                          <X size={16} aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  )}
                  <OrderTable
                    orders={paginatedOrders}
                    isLoading={isLoading}
                    drivers={drivers}
                    selection={(onPlanOrders || canUpdatePriorities || canDeleteOrders) ? {
                      ids: new Set(batchIds),
                      disabled: batchBusy,
                      canSelect: canSelectOrder,
                      update: updateBatchSelection,
                    } : undefined}
                    showOrderDetails
                    selectedId={selected?.id}
                    onDeleteOrder={canDeleteOrders ? handleDeleteOrder : undefined}
                    onUpdatePriority={canAddOrder ? handleUpdatePriority : undefined}
                    onOrderUpdated={() => {
                      void refetch();
                      onOrdersChanged?.();
                      onStopDurationChanged?.();
                    }}
                    sortBy={sortBy}
                    sortDir={sortDir}
                    onSortChange={(nextField, nextDir) => {
                      setSortBy(nextField);
                      setSortDir(nextDir);
                      setPage(1);
                      setSelectedId('');
                    }}
                    pagination={{
                      page,
                      pageSize,
                      totalOrders,
                      totalPages,
                      onPageChange: (nextPage) => {
                        setSelectedId('');
                        setPage(nextPage);
                      },
                      onPageSizeChange: (nextSize) => {
                        setSelectedId('');
                        setPageSize(nextSize);
                        setPage(1);
                      },
                      onClearSelection: () => setSelectedId(''),
                    }}
                  />
                </CardContent>
              </Card>

            </div>
          )}
        </>
      )}
    </div>
  );
}

function TrackingSignal({
  signal,
  lastUpdate,
  accuracy,
  assigned,
}: {
  signal: 'waiting' | 'live' | 'stale' | 'reconnecting';
  lastUpdate?: Date;
  accuracy?: number;
  assigned: boolean;
}) {
  const { t, intlLocale } = useLocale();
  if (!assigned) {
    return <p className="text-xs text-slate-500">{t("Đơn hàng chưa được phân công tài xế")}</p>;
  }
  const presentation =
    signal === 'live'
      ? ['bg-emerald-500', t("Đang nhận GPS trực tiếp")]
      : signal === 'stale'
        ? ['bg-amber-500', t("Tín hiệu GPS đã cũ")]
        : signal === 'reconnecting'
          ? ['bg-rose-500', t("Đang kết nối lại luồng GPS")]
          : ['bg-slate-400', t("Đang chờ vị trí mới từ tài xế")];
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="flex items-center gap-2 font-medium text-slate-800">
        <span className={`h-2 w-2 rounded-full ${presentation[0]}`} />
        {presentation[1]}
      </span>
      {lastUpdate && (
        <span className="text-slate-500">
          {lastUpdate.toLocaleTimeString(intlLocale)}
          {accuracy != null ? ` · ±${Math.round(accuracy)}m` : ''}
        </span>
      )}
    </div>
  );
}

function normalizeSearch(value?: string) {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}
