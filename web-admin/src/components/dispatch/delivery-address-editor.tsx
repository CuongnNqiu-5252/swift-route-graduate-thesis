'use client';

import { Button } from '@/components/ui/button';
import { useLocale } from '@/i18n/provider';
import { goongMapsClient, type MapPlacePrediction } from '@/infrastructure/maps/goong-maps.client';
import type { ImportAddress, PendingAddress } from '@/infrastructure/repositories/order-import.repository';
import { MapPin, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

export type DeliveryPoint = { lat: number; lng: number; address?: string };

export function DeliveryAddressEditor({
  row, center, point, picking, saving, onSelect, onPickingChange, onConfirm, onClose,
}: {
  row: PendingAddress;
  center?: Pick<DeliveryPoint, 'lat' | 'lng'>;
  point?: DeliveryPoint;
  picking: boolean;
  saving: boolean;
  onSelect: (point: DeliveryPoint) => void;
  onPickingChange: (picking: boolean) => void;
  onConfirm: (address: ImportAddress) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const [query, setQuery] = useState(row.deliveryAddress ?? '');
  const [searchOpen, setSearchOpen] = useState(true);
  const [search, setSearch] = useState<{ term: string; matches: MapPlacePrediction[]; session: string; failed?: boolean }>();
  const [choosing, setChoosing] = useState(false);
  const [pinAddress, setPinAddress] = useState<{ point: DeliveryPoint; address: string }>();
  const [editedAddress, setEditedAddress] = useState<{ point: DeliveryPoint; address: string }>();
  const [error, setError] = useState('');

  const term = query.trim();
  const searching = searchOpen && term.length >= 3;
  const results = searching && search?.term === term ? search : undefined;
  const manualPin = point && !point.address ? point : undefined;
  const selectedAddress = point?.address ?? (editedAddress && editedAddress.point === point
    ? editedAddress.address : pinAddress && pinAddress.point === point ? pinAddress.address : '');
  const resolvingPin = Boolean(manualPin && pinAddress?.point !== manualPin);
  const centerLat = center?.lat;
  const centerLng = center?.lng;

  useEffect(() => {
    headingRef.current?.focus();
    return () => detailRequest.current?.abort();
  }, []);

  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const session = crypto.randomUUID();
    const center = centerLat !== undefined && centerLng !== undefined ? { lat: centerLat, lng: centerLng } : undefined;
    const timer = window.setTimeout(() => {
      void goongMapsClient.searchPlaces(term, center, session, controller.signal).then(
        (matches) => { if (!controller.signal.aborted) setSearch({ term, matches, session }); },
        () => { if (!controller.signal.aborted) setSearch({ term, matches: [], session, failed: true }); },
      );
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [centerLat, centerLng, searching, term]);

  useEffect(() => {
    if (!manualPin) return;
    const controller = new AbortController();
    const finish = (address: string) => {
      if (!controller.signal.aborted) setPinAddress({ point: manualPin, address });
    };
    void goongMapsClient.reverseGeocode(manualPin.lat, manualPin.lng, controller.signal)
      .then((address) => finish(address?.trim() ?? ''), () => finish(''));
    return () => controller.abort();
  }, [manualPin]);

  function cancelDetail() {
    detailRequest.current?.abort();
    setChoosing(false);
  }

  async function choosePrediction(prediction: MapPlacePrediction, session: string) {
    cancelDetail();
    const controller = new AbortController();
    detailRequest.current = controller;
    onPickingChange(false);
    setChoosing(true);
    setError('');
    try {
      const place = await goongMapsClient.getPlaceDetail(prediction.place_id, session, controller.signal);
      if (controller.signal.aborted) return;
      const address = place?.address.trim() || prediction.description.trim();
      if (!place || !(Math.abs(place.lat) <= 90 && Math.abs(place.lng) <= 180) || !address || address.length > 500) {
        setError('Không lấy được vị trí đã chọn.');
        return;
      }
      onSelect({ lat: place.lat, lng: place.lng, address });
      setSearchOpen(false);
    } catch {
      if (!controller.signal.aborted) setError('Không lấy được vị trí đã chọn.');
    } finally {
      if (!controller.signal.aborted) setChoosing(false);
    }
  }

  const canConfirm = Boolean(point && selectedAddress.trim() && selectedAddress.trim().length <= 500 && !picking && !choosing && !saving);

  return (
    <aside aria-labelledby={headingId}
      className="absolute inset-x-2 bottom-2 top-[53%] z-30 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white shadow-sm md:inset-y-3 md:left-3 md:right-auto md:w-[21.5rem]">
      <form onSubmit={async (event) => {
        event.preventDefault();
        if (!point || !canConfirm) return;
        setError('');
        try {
          await onConfirm({ deliveryAddress: selectedAddress.trim(), deliveryLat: point.lat, deliveryLng: point.lng });
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Không thể tạo vận đơn. Vui lòng thử lại.');
        }
      }}>
        <header className="flex items-start justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h2 id={headingId} ref={headingRef} tabIndex={-1} className="text-base font-semibold text-slate-950 focus:outline-none">
              {t('Bổ sung địa chỉ')}
            </h2>
            <p className="mt-0.5 break-words text-xs text-slate-600">{row.externalOrderCode} · {row.recipientName}</p>
          </div>
          <Button type="button" variant="ghost" size="sm" aria-label={t('Đóng')} onClick={onClose} disabled={saving}
            className="size-10 shrink-0 p-0"><X size={17} aria-hidden="true" /></Button>
        </header>

        <div className="space-y-2 px-4 py-3">
          <label className="block text-sm font-medium text-slate-900">
            {t('Tìm địa chỉ giao hàng')}
            <span className="relative mt-1 block">
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute start-3 top-3 text-slate-500" />
              <input type="search" value={query} maxLength={500} disabled={saving} autoComplete="off"
                className="min-h-10 w-full rounded-md border border-slate-300 bg-white pe-3 ps-9 text-sm font-normal focus-visible:outline-2 focus-visible:outline-teal-700"
                onFocus={() => setSearchOpen(true)} onChange={(event) => {
                  cancelDetail();
                  onPickingChange(false);
                  setQuery(event.target.value);
                  setSearchOpen(true);
                  setError('');
                }} onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    resultsRef.current?.querySelector('button')?.focus();
                  }
                }} />
            </span>
          </label>
          {searching && (!results || choosing) && <p role="status" className="text-xs text-slate-600">{t('Đang xác định địa chỉ')}</p>}
          {results?.failed && <p role="status" className="text-xs text-red-700">{t('Không thể tra địa chỉ. Hãy thử lại hoặc chọn vị trí trên bản đồ.')}</p>}
          {results && !results.failed && results.matches.length === 0 && (
            <p role="status" className="text-xs text-slate-600">{t('Không tìm thấy gợi ý. Hãy thử thêm phường hoặc tỉnh thành.')}</p>
          )}
          {results && results.matches.length > 0 && (
            <ul ref={resultsRef} aria-label={t('Gợi ý địa chỉ')} className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
              {results.matches.map((prediction) => (
                <li key={prediction.place_id}>
                  <button type="button" disabled={choosing || saving}
                    className="flex min-h-11 w-full items-start gap-2 px-2.5 py-2 text-start text-sm text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60"
                    onClick={() => void choosePrediction(prediction, results.session)}>
                    <MapPin size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-slate-500" />
                    <span className="min-w-0 break-words">{prediction.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Button type="button" size="sm" variant={picking ? 'default' : 'outline'} aria-pressed={picking} disabled={saving}
            onClick={() => {
              cancelDetail();
              setSearchOpen(false);
              setError('');
              onPickingChange(!picking);
            }}>
            <MapPin size={15} aria-hidden="true" />{t(picking ? 'Hủy chọn trên bản đồ' : 'Chọn trên bản đồ')}
          </Button>
          {picking && <p role="status" className="text-xs text-slate-700">{t('Bấm vào bản đồ để đặt ghim điểm giao.')}</p>}
        </div>

        <div className="space-y-2 border-t border-slate-200 px-4 py-3">
          {manualPin ? (
            <label className="block text-sm font-medium text-slate-900">
              {t('Địa chỉ đã chọn')}
              <input value={selectedAddress} maxLength={500} disabled={saving} placeholder={t('Nhập địa chỉ cho vị trí đã ghim')}
                className="mt-1 min-h-10 w-full rounded-md border border-slate-300 px-3 text-sm font-normal focus-visible:outline-2 focus-visible:outline-teal-700"
                onChange={(event) => setEditedAddress({ point: manualPin, address: event.target.value })} />
            </label>
          ) : (
            <div aria-live="polite">
              <p className="text-sm font-medium text-slate-900">{t('Địa chỉ đã chọn')}</p>
              <p className="mt-1 break-words text-sm text-slate-700">{selectedAddress || t('Chưa chọn điểm giao.')}</p>
            </div>
          )}
          {manualPin && resolvingPin && <p role="status" className="text-xs text-slate-600">{t('Đang xác định địa chỉ')}</p>}
          {point && <p className="text-xs tabular-nums text-slate-600">{point.lat.toFixed(6)}, {point.lng.toFixed(6)}</p>}
          {error && <p role="alert" className="text-sm text-red-700">{t(error)}</p>}
          <Button type="submit" size="sm" className="min-h-10 w-full bg-teal-700 hover:bg-teal-800"
            disabled={!canConfirm} isLoading={saving}>{t('Xác nhận điểm giao')}</Button>
        </div>
      </form>
    </aside>
  );
}
