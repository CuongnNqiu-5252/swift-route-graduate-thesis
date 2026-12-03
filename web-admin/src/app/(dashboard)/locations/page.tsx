'use client';

import { useLocale } from '@/i18n/provider';

import { useAuth } from '@/application/contexts/auth-context';
import { AccessDeniedNotice } from '@/components/auth/permission-guard';
import LocationMapPicker from '@/components/locations/location-map-picker';
import PickupLocationsMap from '@/components/locations/pickup-locations-map';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Input } from '@/components/ui/input';
import { StatusIndicator } from '@/components/ui/status-indicator';
import {
  PICKUP_LOCATION_STATUS_LABEL,
  PickupLocation,
  PickupLocationStatus,
} from '@/domain/entities/pickup-location.entity';
import { pickupLocationRepository } from '@/infrastructure/repositories/pickup-location.repository';
import {
  Building2,
  Edit2,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

const messageFrom = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

export default function PickupLocationsPage() {
  const { t } = useLocale();
  const { hasPermission } = useAuth();
  const [locations, setLocations] = useState<PickupLocation[]>([]);
  const [statusFilter, setStatusFilter] = useState<PickupLocationStatus | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingLoc, setEditingLoc] = useState<PickupLocation | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PickupLocation | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState<string>('10.0300');
  const [lng, setLng] = useState<string>('105.7800');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [showCoordinates, setShowCoordinates] = useState(false);
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [resolvingAddress, setResolvingAddress] = useState(false);

  const fetchLocations = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await pickupLocationRepository.getPickupLocations(statusFilter);
      setLocations(data);
    } catch (error: unknown) {
      toast.error(messageFrom(error, t("Không thể tải danh sách điểm lấy hàng.")));
    } finally {
      setIsLoading(false);
    }
  }, [statusFilter, t]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { void fetchLocations(); });
    return () => window.cancelAnimationFrame(frame);
  }, [fetchLocations]);

  const openCreateModal = () => {
    setEditingLoc(null);
    setName('');
    setAddress('');
    setLat('10.0300');
    setLng('105.7800');
    setContactName('');
    setContactPhone('');
    setIsDefault(locations.length === 0);
    setLocationConfirmed(false);
    setModalOpen(true);
  };

  const openEditModal = (loc: PickupLocation) => {
    setEditingLoc(loc);
    setName(loc.name);
    setAddress(loc.address);
    setLat(loc.lat.toString());
    setLng(loc.lng.toString());
    setContactName(loc.contact_name || '');
    setContactPhone(loc.contact_phone || '');
    setIsDefault(loc.is_default);
    setLocationConfirmed(true);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingLoc(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const latNum = parseFloat(lat);
    const lngNum = parseFloat(lng);

    if (!locationConfirmed) {
      toast.error(t("Hãy tìm địa chỉ hoặc đặt ghim tại đúng điểm lấy hàng."));
      return;
    }

    if (isNaN(latNum) || latNum < -90 || latNum > 90) {
      toast.error(t("Vĩ độ (Latitude) phải nằm trong khoảng [-90, 90]"));
      return;
    }
    if (isNaN(lngNum) || lngNum < -180 || lngNum > 180) {
      toast.error(t("Kinh độ (Longitude) phải nằm trong khoảng [-180, 180]"));
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingLoc) {
        await pickupLocationRepository.updatePickupLocation(editingLoc.id, {
          name,
          address,
          lat: latNum,
          lng: lngNum,
          contactName: contactName || undefined,
          contactPhone: contactPhone || undefined,
          isDefault,
        });
        toast.success(t("Cập nhật điểm lấy hàng thành công!"));
      } else {
        await pickupLocationRepository.createPickupLocation({
          name,
          address,
          lat: latNum,
          lng: lngNum,
          contactName: contactName || undefined,
          contactPhone: contactPhone || undefined,
          isDefault,
        });
        toast.success(t("Đã thêm điểm lấy hàng thành công!"));
      }
      closeModal();
      fetchLocations();
    } catch (error: unknown) {
      toast.error(messageFrom(error, t("Có lỗi xảy ra.")));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSetDefault = async (id: string) => {
    try {
      await pickupLocationRepository.setDefaultLocation(id);
      toast.success(t("Đã đặt làm điểm lấy hàng mặc định!"));
      fetchLocations();
    } catch (error: unknown) {
      toast.error(messageFrom(error, t("Không thể đặt mặc định.")));
    }
  };

  const handleDelete = async (loc: PickupLocation) => {
    try {
      await pickupLocationRepository.deletePickupLocation(loc.id);
      toast.success(t("Đã ngừng hoạt động điểm lấy hàng."));
      fetchLocations();
      return true;
    } catch (error: unknown) {
      toast.error(messageFrom(error, t("Không thể ngừng hoạt động điểm lấy hàng.")));
      return false;
    }
  };

  if (!hasPermission('hub:read')) {
    return <AccessDeniedNotice requiredPermission="hub:read" />;
  }

  const canManageLocations = hasPermission('hub:manage');

  return (
    <div className="space-y-6 p-6">
      {deleteTarget && (
        <ConfirmationDialog
          title={t('Ngừng hoạt động điểm lấy hàng')}
          description={`${t('Xác nhận ngừng hoạt động điểm lấy hàng:')} ${deleteTarget.name}`}
          confirmLabel={t('Xác nhận ngừng hoạt động')}
          destructive
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => handleDelete(deleteTarget)}
        />
      )}
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <MapPin className="h-7 w-7 text-blue-600" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">{t("Điểm lấy hàng & Kho")}</h1>
          </div>
          <p className="mt-1 text-sm text-gray-500">
            {t("Khai báo và quản lý các địa điểm xuất phát đơn hàng (cửa hàng, chi nhánh, kho bãi) của doanh nghiệp.")}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => fetchLocations()} className="gap-2">
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
            {t("Làm mới")}
          </Button>
          {canManageLocations && (
            <Button onClick={openCreateModal} className="gap-2 bg-blue-600 hover:bg-blue-700">
              <Plus className="h-4 w-4" />
              {t("Thêm điểm lấy hàng")}
            </Button>
          )}
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center justify-between border-b border-gray-200 pb-3">
        <div className="flex gap-2">
          <button
            onClick={() => setStatusFilter(undefined)}
            className={`rounded-sm px-3 py-1.5 text-sm font-medium transition-colors ${statusFilter === undefined ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-100'
              }`}
          >
            {t("Tất cả (")}{locations.length})
          </button>
          <button
            onClick={() => setStatusFilter('ACTIVE')}
            className={`rounded-sm px-3 py-1.5 text-sm font-medium transition-colors ${statusFilter === 'ACTIVE' ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-100'
              }`}
          >
            {t("Đang hoạt động (")}{locations.filter((l) => l.status === 'ACTIVE').length})
          </button>
          <button
            onClick={() => setStatusFilter('INACTIVE')}
            className={`rounded-sm px-3 py-1.5 text-sm font-medium transition-colors ${statusFilter === 'INACTIVE' ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-100'
              }`}
          >
            {t("Ngừng hoạt động (")}{locations.filter((l) => l.status === 'INACTIVE').length})
          </button>
        </div>
      </div>

      {locations.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-labelledby="locations-map-title">
          <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
            <div>
              <h2 id="locations-map-title" className="font-semibold text-slate-950">{t("Bản đồ kho và điểm lấy hàng")}</h2>
              <p className="mt-1 text-sm text-slate-500">{t("Theo dõi toàn bộ địa điểm xuất phát đơn hàng của doanh nghiệp trên cùng một bản đồ.")}</p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium text-slate-600">
              <span>{locations.filter((location) => location.status === 'ACTIVE').length}{" "}{t("đang hoạt động")}</span>
              <span>{locations.filter((location) => location.is_default).length > 0 ? t("Đã chọn điểm mặc định") : t("Chưa có điểm mặc định")}</span>
            </div>
          </div>
          <div className="border-y border-slate-200">
            <PickupLocationsMap locations={locations} />
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 text-xs text-slate-500">
            <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-blue-600" aria-hidden="true" />{t("Đang hoạt động")}</span>
            <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-slate-500" aria-hidden="true" />{t("Ngừng hoạt động")}</span>
            <span>{t("Ghim lớn hơn là điểm lấy hàng mặc định.")}</span>
          </div>
        </section>
      )}

      {/* Locations Table */}
      <Card className="overflow-hidden border-slate-200 shadow-none">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">{t("Tên điểm lấy hàng")}</th>
                  <th className="px-4 py-3 font-medium">{t("Địa chỉ & Tọa độ")}</th>
                  <th className="px-4 py-3 font-medium">{t("Người liên hệ")}</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">{t("Trạng thái")}</th>
                  <th className="px-4 py-3 text-right font-medium whitespace-nowrap">{t("Thao tác")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-400">
                      {t("Đang tải danh sách điểm lấy hàng...")}
                    </td>
                  </tr>
                ) : locations.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-400">
                      {t("Chưa có điểm lấy hàng nào. Bấm &quot;Thêm điểm lấy hàng&quot; để tạo điểm đầu tiên.")}
                    </td>
                  </tr>
                ) : (
                  locations.map((loc) => (
                    <tr key={loc.id} className="transition-colors hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Building2 className="h-4 w-4 shrink-0 text-slate-400" />
                          <div>
                            <div className="flex items-center gap-2 font-medium text-slate-900">
                              <span>{loc.name}</span>
                              {loc.is_default && (
                                <span className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                  {t("Mặc định")}
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-xs text-slate-400">ID: {loc.id.substring(0, 8)}</span>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="max-w-md">
                          <p className="line-clamp-1 font-medium text-slate-800">{loc.address}</p>
                          <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-400">
                            {loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}
                          </p>
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="text-sm">
                          {loc.contact_name ? (
                            <div className="flex items-center gap-1.5 text-slate-800">
                              <User className="h-3.5 w-3.5 text-slate-400" />
                              <span>{loc.contact_name}</span>
                            </div>
                          ) : (
                            <span className="text-xs italic text-slate-400">{t("Chưa khai báo")}</span>
                          )}
                          {loc.contact_phone && (
                            <div className="mt-0.5 flex items-center gap-1.5 text-xs tabular-nums text-slate-500">
                              <Phone className="h-3 w-3 text-slate-400" />
                              <span>{loc.contact_phone}</span>
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusIndicator tone={loc.status === 'ACTIVE' ? 'success' : 'neutral'}>
                          {t(PICKUP_LOCATION_STATUS_LABEL[loc.status])}
                        </StatusIndicator>
                      </td>

                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {canManageLocations && (
                          <div className="flex items-center justify-end gap-2">
                            {!loc.is_default && loc.status === 'ACTIVE' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                title={t("Đặt làm mặc định")}
                                onClick={() => handleSetDefault(loc.id)}
                                className="h-8 px-2 text-amber-600 hover:text-amber-700 hover:bg-amber-50"
                              >
                                <Star className="h-4 w-4" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              title={t("Chỉnh sửa")}
                              onClick={() => openEditModal(loc)}
                              className="h-8 px-2 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            {loc.status === 'ACTIVE' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                title={t("Ngừng hoạt động")}
                                onClick={() => setDeleteTarget(loc)}
                                className="h-8 px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h2 className="text-lg font-bold text-gray-900">
                {editingLoc ? t("Chỉnh sửa điểm lấy hàng") : t("Thêm điểm lấy hàng mới")}
              </h2>
              <button onClick={closeModal} className="text-gray-400 hover:text-gray-600">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 grid gap-6 lg:grid-cols-[1fr_1.15fr]">
              <div className="space-y-4">
                <Input
                  type="text"
                  label={t("Tên điểm lấy hàng / kho")}
                  leadingIcon={<Building2 size={16} />}
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("Ví dụ: Kho Tổng Cần Thơ, Chi nhánh Ninh Kiều")}
                />

                <Input
                  type="text"
                  label={t("Địa chỉ chi tiết")}
                  leadingIcon={<MapPin size={16} />}
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={t("Ví dụ: 123 Đường 3/2, P. Xuân Khánh, Q. Ninh Kiều, Cần Thơ")}
                />

                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <LocationMapPicker
                    lat={Number(lat)}
                    lng={Number(lng)}
                    address={address}
                    onResolvingChange={setResolvingAddress}
                    onChange={(nextLat, nextLng, resolvedAddress) => {
                      setLat(nextLat.toFixed(6));
                      setLng(nextLng.toFixed(6));
                      setLocationConfirmed(true);
                      if (resolvedAddress) setAddress(resolvedAddress);
                    }}
                  />
                </div>

                <button type="button" onClick={() => setShowCoordinates((value) => !value)} className="text-left text-xs font-semibold text-blue-700 underline underline-offset-4">
                  {showCoordinates ? t("Ẩn tọa độ nâng cao") : t("Hiện tọa độ nâng cao")}
                </button>

                {showCoordinates && <div className="grid grid-cols-2 gap-3">
                  <Input
                    type="number"
                    label={t("Vĩ độ (Latitude)")}
                    step="0.000001"
                    required
                    value={lat}
                    onChange={(e) => setLat(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                  <Input
                    type="number"
                    label={t("Kinh độ (Longitude)")}
                    step="0.000001"
                    required
                    value={lng}
                    onChange={(e) => setLng(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>}

                <div className="grid grid-cols-2 gap-3">
                  <Input
                    type="text"
                    label={t("Người liên hệ")}
                    leadingIcon={<User size={16} />}
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder={t("Mặc định theo tên doanh nghiệp")}
                  />
                  <Input
                    type="tel"
                    label={t("Số điện thoại liên hệ")}
                    leadingIcon={<Phone size={16} />}
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder={t("Mặc định theo SĐT doanh nghiệp")}
                  />
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <input
                    type="checkbox"
                    id="isDefaultCheckbox"
                    checked={isDefault}
                    onChange={(e) => setIsDefault(e.target.checked)}
                    className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  <label htmlFor="isDefaultCheckbox" className="text-sm font-medium text-gray-700">
                    {t("Đặt làm điểm lấy hàng mặc định của doanh nghiệp")}
                  </label>
                </div>

              </div>
              <div className="space-y-4">
                <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                  <p className="font-semibold text-slate-900">{t("Cách chọn vị trí")}</p>
                  <p className="mt-1">{t("Điền địa chỉ để lưu thông tin hiển thị, sau đó đặt ghim chính xác trên bản đồ. Tài xế sẽ được dẫn tới chính tọa độ này.")}</p>
                </div>
                <div className="flex justify-end gap-3 border-t border-gray-100 pt-4">
                  <Button type="button" variant="outline" onClick={closeModal}>
                    {t("Hủy")}
                  </Button>
                  <Button
                    type="submit"
                    disabled={isSubmitting || resolvingAddress || !locationConfirmed}
                    className="bg-blue-600 hover:bg-blue-700"
                  >
                    {isSubmitting ? t("Đang lưu...") : resolvingAddress ? t("Đang lấy địa chỉ...") : t("Lưu điểm lấy hàng")}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
