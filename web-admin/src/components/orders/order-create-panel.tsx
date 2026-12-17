'use client';

import { useLocale } from '@/i18n/provider';

import LocationMapPicker from '@/components/locations/location-map-picker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CustomSelect } from '@/components/ui/select';
import type { DeliveryZoneCheckResult, TenantDeliveryZone } from '@/domain/entities/delivery-zone.entity';
import { ORDER_PRIORITY_LABEL, type Order, type OrderPriority } from '@/domain/entities/order.entity';
import { PickupLocation } from '@/domain/entities/pickup-location.entity';
import { deliveryZoneRepository } from '@/infrastructure/repositories/delivery-zone.repository';
import { CustomFieldRenderer } from './custom-field-renderer';
import { invalidFieldValue, sameFieldValue, type CustomField, type CustomFieldValues } from '@/domain/entities/custom-field.entity';
import { customFieldRepository } from '@/infrastructure/repositories/custom-field.repository';
import { orderRepository, type UpdateOrderPayload } from '@/infrastructure/repositories/order.repository';
import { pickupLocationRepository } from '@/infrastructure/repositories/pickup-location.repository';
import { formatVNDateTimeInput, parseVNDateTimeInput } from '@/lib/utils';
import { AlertTriangle, CheckCircle2, Clock, Loader2, MapPin, Phone, Scale, ShieldAlert, User } from 'lucide-react';
import { FormEvent, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';

export function OrderCreatePanel({
  order,
  onSaved,
  onClose,
  inModal = false,
}: {
  order?: Order;
  onSaved: (saved: Order) => void;
  onClose: () => void;
  inModal?: boolean;
}) {
  const { t } = useLocale();
  const editing = order !== undefined;
  const [fields, setFields] = useState<CustomField[]>();
  const [fieldsError, setFieldsError] = useState('');
  const [fieldsRevision, setFieldsRevision] = useState(0);
  const [customValues, setCustomValues] = useState<CustomFieldValues>({});
  const [uploads, setUploads] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    customFieldRepository.list(controller.signal).then(
      (items) => { if (!controller.signal.aborted) setFields(items.filter((field) => field.active)); },
      (error) => { if (!controller.signal.aborted) setFieldsError(error.message || 'Không tải được trường tùy chỉnh.'); },
    );
    return () => controller.abort();
  }, [fieldsRevision]);
  const [locations, setLocations] = useState<PickupLocation[]>([]);
  const [pickupId, setPickupId] = useState('');
  const [recipient, setRecipient] = useState(order?.customer_name ?? '');
  const [phone, setPhone] = useState(order?.recipient_phone ?? '');
  const [email, setEmail] = useState(order?.recipient_email ?? '');
  const [address, setAddress] = useState(order?.delivery_address ?? '');
  const [lat, setLat] = useState(order?.delivery_lat ?? 10.03);
  const [lng, setLng] = useState(order?.delivery_lng ?? 105.78);
  const [showDeliveryMap, setShowDeliveryMap] = useState(false);
  const deliveryMapId = useId();
  const deliveryAddressId = useId();
  const [weight, setWeight] = useState(order ? String(order.weight_kg) : '1');
  const [serviceDuration, setServiceDuration] = useState(order ? String(order.service_duration_minutes) : '');
  const [priority, setPriority] = useState<OrderPriority>(order?.priority ?? 'NORMAL');
  const [appointmentStart, setAppointmentStart] = useState(() => formatVNDateTimeInput(order?.time_window_start));
  const [appointmentEnd, setAppointmentEnd] = useState(() => formatVNDateTimeInput(order?.time_window_end));
  const [busy, setBusy] = useState(false);
  const [resolvingAddress, setResolvingAddress] = useState(false);
  const [locationSelected, setLocationSelected] = useState(false);
  const [deliveryZone, setDeliveryZone] = useState<TenantDeliveryZone | null>(null);
  const [zoneCheck, setZoneCheck] = useState<DeliveryZoneCheckResult | null>(null);
  const [checkingZone, setCheckingZone] = useState(false);
  const [zoneCheckError, setZoneCheckError] = useState<string | null>(null);

  const locationSelectedRef = useRef(false);
  const lastCheckedCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const zoneCheckSeqRef = useRef(0);

  async function verifyDeliveryZone(
    nextLat: number,
    nextLng: number,
    zone: TenantDeliveryZone | null,
  ) {
    if (!zone?.configured || !zone.is_active) {
      setZoneCheck(null);
      setZoneCheckError(null);
      setCheckingZone(false);
      return;
    }

    const seq = ++zoneCheckSeqRef.current;
    setCheckingZone(true);
    setZoneCheckError(null);
    try {
      const result = await deliveryZoneRepository.checkMyLocation(nextLat, nextLng);
      if (zoneCheckSeqRef.current !== seq) return;
      setZoneCheck(result);
    } catch {
      if (zoneCheckSeqRef.current !== seq) return;
      setZoneCheck(null);
      setZoneCheckError(t("Không kiểm tra trước được phạm vi giao hàng; máy chủ sẽ xác thực khi tạo đơn."));
    } finally {
      if (zoneCheckSeqRef.current === seq) {
        setCheckingZone(false);
      }
    }
  }

  useEffect(() => {
    if (editing) return;
    let active = true;
    Promise.all([
      pickupLocationRepository.getPickupLocations('ACTIVE'),
      deliveryZoneRepository.getMyZone().catch(() => null),
    ])
      .then(([data, zone]) => {
        if (!active) return;
        setLocations(data);
        const chosen = data.find((location) => location.is_default) || data[0];
        if (chosen) setPickupId(chosen.id);

        setDeliveryZone(zone);
        if (!locationSelectedRef.current) {
          if (zone?.configured && zone.is_active && zone.center_lat !== null && zone.center_lng !== null) {
            setLat(zone.center_lat);
            setLng(zone.center_lng);
          } else if (chosen) {
            setLat(chosen.lat);
            setLng(chosen.lng);
          }
        } else if (lastCheckedCoordsRef.current) {
          void verifyDeliveryZone(lastCheckedCoordsRef.current.lat, lastCheckedCoordsRef.current.lng, zone);
        }
      })
      .catch(() => {
        if (active) toast.error(t("Không tải được điểm lấy hàng"));
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, t]);

  const activeZone = Boolean(deliveryZone?.configured && deliveryZone.is_active);
  const isBlockedByZone = Boolean(activeZone && zoneCheck && !zoneCheck.allowed);
  const zoneStatus: 'inside' | 'warn' | 'blocked' | null =
    !locationSelected || !activeZone || !zoneCheck
      ? null
      : zoneCheck.in_zone
        ? 'inside'
        : zoneCheck.allowed
          ? 'warn'
          : 'blocked';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || uploads || !fields || resolvingAddress) return;
    const pickup = locations.find((location) => location.id === pickupId);
    if (!editing) {
      if (!pickup) return toast.error(t("Hãy chọn điểm lấy hàng."));
      if (!locationSelected) return toast.error(t("Hãy tìm địa chỉ hoặc đặt ghim tại điểm giao."));
      if (checkingZone) return;
      if (isBlockedByZone) {
        return toast.error(zoneCheck?.message || t("Địa chỉ giao hàng nằm ngoài phạm vi phục vụ của doanh nghiệp."));
      }
    }
    if ((!editing || locationSelected) && !address.trim()) {
      return toast.error(t('Chưa xác định được địa chỉ giao hàng.'));
    }

    const hasAppointment = Boolean(appointmentStart || appointmentEnd);
    const appointmentChanged = appointmentStart !== formatVNDateTimeInput(order?.time_window_start)
      || appointmentEnd !== formatVNDateTimeInput(order?.time_window_end);
    const start = parseVNDateTimeInput(appointmentStart);
    const end = parseVNDateTimeInput(appointmentEnd);
    if ((!editing || appointmentChanged) && hasAppointment
      && (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)) {
      return toast.error(t('Chọn đủ giờ hẹn và đặt giờ kết thúc sau giờ bắt đầu.'));
    }

    const duration = serviceDuration === '' ? undefined : Number(serviceDuration);
    if (duration !== undefined && (!Number.isInteger(duration) || duration < 0 || duration > 2147483647)) {
      return toast.error(t('Thời gian dừng phải là số nguyên từ 0 phút.'));
    }
    if (order && Number(weight) !== order.weight_kg && (!Number.isFinite(Number(weight)) || Number(weight) <= 0)) {
      return toast.error(t('Khối lượng phải lớn hơn 0.'));
    }

    for (const field of fields) {
      const supplied = Object.hasOwn(customValues, field.id);
      if (order && !supplied) continue;
      const value = supplied ? customValues[field.id] : field.config.defaultValue;
      if (order && sameFieldValue(value, order.custom_fields?.[field.id])) continue;
      if (invalidFieldValue(field, value, order?.custom_fields?.[field.id])) return toast.error('Kiểm tra giá trị của trường ' + field.label + '.');
    }
    setBusy(true);
    try {
      if (order) {
        const payload: UpdateOrderPayload = {};
        const changes = Object.fromEntries(Object.entries(customValues).filter(
          ([id, value]) => !sameFieldValue(value, order.custom_fields?.[id]),
        ));
        if (Object.keys(changes).length) payload.customFields = changes;
        if (recipient.trim() !== (order.customer_name ?? '')) payload.recipientName = recipient.trim();
        if (phone.trim() !== (order.recipient_phone ?? '')) payload.recipientPhone = phone.trim();
        if (email.trim() !== (order.recipient_email ?? '')) payload.recipientEmail = email.trim();
        if (locationSelected && (address.trim() !== order.delivery_address
          || lat !== order.delivery_lat || lng !== order.delivery_lng)) {
          payload.deliveryLocation = { deliveryAddress: address.trim(), deliveryLat: lat, deliveryLng: lng };
        }
        if (Number(weight) !== order.weight_kg) payload.weightKg = Number(weight);
        if (duration !== order.service_duration_minutes) payload.serviceDurationMinutes = duration;
        if (priority !== order.priority) payload.priority = priority;
        if (appointmentChanged) {
          if (hasAppointment) {
            payload.timeWindowStart = new Date(start).toISOString();
            payload.timeWindowEnd = new Date(end).toISOString();
          } else {
            payload.clearTimeWindow = true;
          }
        }
        if (Object.keys(payload).length === 0) {
          onClose();
          return;
        }
        const saved = await orderRepository.updateOrder(order.id, payload);
        toast.success(t('Đã cập nhật đơn hàng'));
        onSaved(saved);
        return;
      }
      if (!pickup) return;
      const created = await orderRepository.createOrder({
        customFields: customValues,
        recipientName: recipient,
        recipientPhone: phone,
        recipientEmail: email,
        pickupLocationId: pickup.id,
        pickupLat: pickup.lat,
        pickupLng: pickup.lng,
        pickupAddress: pickup.address,
        deliveryLat: lat,
        deliveryLng: lng,
        deliveryAddress: address.trim(),
        timeWindowStart: hasAppointment ? new Date(start).toISOString() : null,
        timeWindowEnd: hasAppointment ? new Date(end).toISOString() : null,
        weightKg: Number(weight),
        serviceDurationMinutes: duration,
        packageCategory: 'PARCEL',
        priority,
      });
      if (activeZone && zoneCheck && !zoneCheck.in_zone && zoneCheck.allowed) {
        toast.warning(t("Đã tạo đơn. Điểm giao nằm ngoài vùng phục vụ."));
      } else {
        toast.success(t("Đã tạo đơn hàng"));
      }
      onSaved(created);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t(editing ? 'Không thể cập nhật đơn hàng' : 'Không thể tạo đơn'));
    } finally {
      setBusy(false);
    }
  }

  const deliveryMap = (
    <LocationMapPicker
      lat={lat}
      lng={lng}
      address={address}
      mapLabel={t('Bản đồ chọn điểm giao hàng')}
      deliveryZone={deliveryZone}
      zoneStatus={zoneStatus}
      hasSelection={editing || locationSelected}
      onResolvingChange={setResolvingAddress}
      onChange={(nextLat, nextLng, resolvedAddress) => {
        locationSelectedRef.current = true;
        setLat(nextLat);
        setLng(nextLng);
        setLocationSelected(true);
        setAddress(resolvedAddress ?? '');
        const prev = lastCheckedCoordsRef.current;
        if (!editing && (!prev || prev.lat !== nextLat || prev.lng !== nextLng)) {
          lastCheckedCoordsRef.current = { lat: nextLat, lng: nextLng };
          void verifyDeliveryZone(nextLat, nextLng, deliveryZone);
        }
      }}
    />
  );

  return <form onSubmit={submit} className={editing ? 'w-full' : inModal ? 'grid gap-5 lg:grid-cols-[0.85fr_1.15fr]' : 'grid gap-5 border-y border-slate-200 bg-slate-50 p-5 lg:grid-cols-[0.8fr_1.2fr]'}>
    <div className="space-y-4">
      {!inModal && (
        <div>
          <h2 className="text-lg font-bold text-slate-950">{t("Tạo đơn hàng")}</h2>
        </div>
      )}
      {order ? (
        <Input label={t('Điểm lấy hàng')} readOnly value={order.pickup_location_name || order.pickup_address} />
      ) : <label className="block text-xs font-semibold text-slate-700">{t("Điểm lấy hàng")}
        <CustomSelect
          required
          value={pickupId}
          placeholder={t("Chọn kho")}
          onValueChange={setPickupId}
          className="mt-1"
          options={locations.map((location) => ({ value: location.id, label: location.name }))}
        />
      </label>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label={t("Người nhận")}
          leadingIcon={<User size={16} />}
          required
          value={recipient}
          onChange={(event) => setRecipient(event.target.value)}
        />
        <Input
          label={t("Số điện thoại")}
          type="tel"
          leadingIcon={<Phone size={16} />}
          required
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
      </div>
      <Input
        label={t('Email người nhận')}
        type="email"
        maxLength={255}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-slate-900">{t('Khung giờ giao hàng')}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label={t('Bắt đầu khung giờ hẹn')}
            type="datetime-local"
            value={appointmentStart}
            onChange={(event) => setAppointmentStart(event.target.value)}
          />
          <Input
            label={t('Kết thúc khung giờ hẹn')}
            type="datetime-local"
            min={appointmentStart || undefined}
            value={appointmentEnd}
            onChange={(event) => setAppointmentEnd(event.target.value)}
          />
        </div>
      </fieldset>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <label htmlFor={deliveryAddressId} className="text-xs font-semibold text-slate-700">{t('Địa chỉ giao')}</label>
          {editing && (
            <Button type="button" size="sm" variant="outline" className="min-h-10"
              aria-expanded={showDeliveryMap} aria-controls={deliveryMapId}
              disabled={busy || resolvingAddress} onClick={() => setShowDeliveryMap((shown) => !shown)}>
              <MapPin size={15} aria-hidden="true" />
              {t(showDeliveryMap ? 'Ẩn bản đồ' : 'Chọn trên bản đồ')}
            </Button>
          )}
        </div>
        <textarea id={deliveryAddressId} required={!editing || locationSelected}
          readOnly={busy || resolvingAddress || (editing && !locationSelected)} rows={editing ? 2 : 3}
          maxLength={500} value={address} onChange={(event) => setAddress(event.target.value)}
          placeholder={t('Địa chỉ sẽ tự điền sau khi chọn vị trí trên bản đồ')}
          className="block w-full resize-none rounded-sm border border-slate-300 bg-white px-3 py-2 text-sm font-medium read-only:bg-slate-50" />
        {editing && (
          <div id={deliveryMapId} hidden={!showDeliveryMap} inert={busy}
            className="overflow-hidden rounded-lg border border-slate-200">
            {showDeliveryMap && deliveryMap}
          </div>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label={t("Tổng khối lượng, kg")}
          leadingIcon={<Scale size={16} />}
          required
          min={editing ? '0' : '0.1'}
          step={editing ? 'any' : '0.1'}
          type="number"
          value={weight}
          onChange={(event) => setWeight(event.target.value)}
          className="tabular-nums"
        />
        <div>
          <Input
            label={t('Thời gian dừng, phút')}
            leadingIcon={<Clock size={16} />}
            type="number"
            min="0"
            max="2147483647"
            step="1"
            value={serviceDuration}
            required={editing}
            placeholder="5"
            onChange={(event) => setServiceDuration(event.target.value)}
            className="tabular-nums"
          />
        </div>
        <label className="block text-xs font-semibold text-slate-700">{t("Mức độ ưu tiên")}
          <CustomSelect
            value={priority}
            onValueChange={(next) => setPriority(next as OrderPriority)}
            className="mt-1"
            options={(['NORMAL', 'HIGH', 'URGENT'] as OrderPriority[]).map((item) => ({
              value: item,
              label: t(ORDER_PRIORITY_LABEL[item]),
            }))}
          />
        </label>
      </div>
      {!editing && <div className={`flex items-center gap-2 text-xs ${locationSelected ? 'text-emerald-700' : 'text-amber-700'}`}>
        {locationSelected ? <CheckCircle2 className="h-4 w-4" /> : <MapPin className="h-4 w-4" />}
        {locationSelected ? `Đã xác định tọa độ ${lat.toFixed(6)}, ${lng.toFixed(6)}` : t("Chưa chọn điểm giao trên bản đồ")}
      </div>}
      {activeZone && deliveryZone && (
        <div
          className={`rounded-sm border px-3 py-2 text-xs ${!locationSelected
              ? 'border-slate-200 bg-white text-slate-600'
              : checkingZone
                ? 'border-slate-200 bg-white text-slate-600'
                : zoneCheckError
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : zoneCheck?.in_zone
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : zoneCheck?.allowed
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
        >
          {!locationSelected ? (
            <p>
              {t("Phạm vi giao hàng đang bật:")}{' '}
              <span className="font-semibold tabular-nums">
                {deliveryZone.radius_km?.toFixed(1)} km
              </span>{' '}
              ({deliveryZone.enforcement_mode === 'STRICT_BLOCK' ? t("Chặn ngoài vùng") : t("Chỉ cảnh báo")})
            </p>
          ) : checkingZone ? (
            <p className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t("Đang kiểm tra phạm vi giao hàng…")}
            </p>
          ) : zoneCheckError ? (
            <p>{zoneCheckError}</p>
          ) : zoneCheck ? (
            <div className="flex items-start gap-2">
              {zoneCheck.in_zone ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              ) : zoneCheck.allowed ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              ) : (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
              )}
              <span>{zoneCheck.message}</span>
            </div>
          ) : null}
        </div>
      )}
      {fieldsError ? <div role="alert" className="space-y-2 text-sm text-rose-700">
        <p>{fieldsError}</p>
        <Button type="button" variant="outline" onClick={() => { setFieldsError(''); setFieldsRevision((value) => value + 1); }}>{t('Thử lại')}</Button>
      </div> : !fields ? <p role="status" className="text-sm text-slate-600">{t('Đang tải trường tùy chỉnh…')}</p> :
        fields.length > 0 && <fieldset disabled={busy} className="space-y-4 border-t border-slate-200 pt-4">
          <legend className="text-sm font-semibold text-slate-900">{t('Trường tùy chỉnh')}</legend>
          {fields.map((field) => (
            <CustomFieldRenderer key={field.id} field={field} fieldId={field.id}
              value={Object.hasOwn(customValues, field.id) ? customValues[field.id] : order ? order.custom_fields?.[field.id] : field.config.defaultValue}
              required={field.required && (!order || Object.hasOwn(customValues, field.id))}
              onUpload={(active) => setUploads((count) => count + (active ? 1 : -1))}
              onChange={(value) => setCustomValues((current) => ({ ...current, [field.id]: value }))} />
          ))}
        </fieldset>}
      <div className="flex gap-2">
        <Button
          type="submit"
          className="cursor-pointer"
          disabled={busy || uploads > 0 || !fields || resolvingAddress || (!editing && (checkingZone || !locationSelected || isBlockedByZone))}
        >
          {editing ? t(busy ? 'Đang lưu…' : 'Lưu thay đổi') : busy
            ? t("Đang tạo…")
            : resolvingAddress
              ? t("Đang lấy địa chỉ…")
              : checkingZone
                ? t("Đang kiểm tra vùng…")
                : t("Tạo đơn")}
        </Button>
        <Button type="button" variant="outline" className="cursor-pointer" disabled={busy} onClick={onClose}>
          {t(editing ? 'Hủy' : 'Đóng')}
        </Button>
      </div>
    </div>
    {!editing && <div inert={busy} className={inModal ? 'self-start overflow-hidden rounded-xl border border-slate-200 bg-white lg:sticky lg:top-0' : 'overflow-hidden rounded-xl border border-slate-200 bg-white'}>
      {deliveryMap}
    </div>}
  </form>;
}
