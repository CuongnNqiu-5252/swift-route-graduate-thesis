'use client';

import { useLocale } from '@/i18n/provider';

import {
  createCircleFeatureCollection,
  getCircleBounds,
} from '@/components/settings/delivery-zone-geometry';
import type { TenantDeliveryZone } from '@/domain/entities/delivery-zone.entity';
import { goongMapsClient, type MapPlacePrediction } from '@/infrastructure/maps/goong-maps.client';
import { isRequestCancelled } from '@/lib/api';
import { Loader2, LocateFixed, MapPin, Search } from 'lucide-react';
import {
  AttributionControl,
  type GeoJSONSource,
  Map as MapLibreMap,
  Marker as MapLibreMarker,
  NavigationControl,
  setWorkerUrl,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useCallback, useEffect, useId, useRef, useState } from 'react';

if (typeof window !== 'undefined') {
  setWorkerUrl('/maplibre-gl-worker.mjs');
}

export interface LocationMapPickerProps {
  lat: number;
  lng: number;
  address?: string;
  mapLabel?: string;
  onChange: (lat: number, lng: number, address?: string) => void;
  onResolvingChange?: (resolving: boolean) => void;
  deliveryZone?: TenantDeliveryZone | null;
  zoneStatus?: 'inside' | 'warn' | 'blocked' | null;
  hasSelection?: boolean;
}

const ZONE_CIRCLE_SOURCE_ID = 'picker-delivery-zone-circle';
const ZONE_CIRCLE_FILL_LAYER_ID = 'picker-delivery-zone-circle-fill';
const ZONE_CIRCLE_LINE_LAYER_ID = 'picker-delivery-zone-circle-line';

function markerColorForZoneStatus(zoneStatus?: 'inside' | 'warn' | 'blocked' | null): string {
  if (zoneStatus === 'inside') return '#15803d';
  if (zoneStatus === 'warn') return '#d97706';
  if (zoneStatus === 'blocked') return '#dc2626';
  return '#2563eb';
}

export default function LocationMapPickerInner({
  lat,
  lng,
  address,
  mapLabel,
  onChange,
  onResolvingChange,
  deliveryZone,
  zoneStatus,
  hasSelection,
}: LocationMapPickerProps) {
  const { t } = useLocale();
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const selectedMarker = useRef<MapLibreMarker | null>(null);
  const mapLoadedRef = useRef(false);
  const zoneFittedRef = useRef(false);
  const latestCoordinates = useRef({ lat, lng });
  const deliveryZoneRef = useRef(deliveryZone);
  const hasSelectionRef = useRef(hasSelection);
  const onChangeRef = useRef(onChange);
  const onResolvingChangeRef = useRef(onResolvingChange);
  const selectionRequest = useRef<AbortController | null>(null);
  const resultsList = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState(address ?? '');
  const [predictions, setPredictions] = useState<MapPlacePrediction[]>([]);
  const [noResults, setNoResults] = useState(false);
  const [searching, setSearching] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [searchEnabled, setSearchEnabled] = useState(false);
  const generatedId = useId();
  const sessionToken = useRef(generatedId);
  const mapKey = process.env.NEXT_PUBLIC_GOONG_MAP_KEY;

  useEffect(() => () => selectionRequest.current?.abort(), []);

  useEffect(() => {
    onChangeRef.current = onChange;
    onResolvingChangeRef.current = onResolvingChange;
  }, [onChange, onResolvingChange]);

  useEffect(() => {
    hasSelectionRef.current = hasSelection;
  }, [hasSelection]);

  const syncZoneOverlay = useCallback((zone: TenantDeliveryZone | null | undefined) => {
    const instance = map.current;
    if (!instance || !mapLoadedRef.current) return;

    const hasActiveZone = Boolean(
      zone?.configured &&
      zone.is_active &&
      zone.center_lat !== null &&
      zone.center_lng !== null &&
      zone.radius_km !== null,
    );

    if (!hasActiveZone || !zone || zone.center_lat === null || zone.center_lng === null || zone.radius_km === null) {
      if (instance.getLayer(ZONE_CIRCLE_FILL_LAYER_ID)) {
        instance.setLayoutProperty(ZONE_CIRCLE_FILL_LAYER_ID, 'visibility', 'none');
      }
      if (instance.getLayer(ZONE_CIRCLE_LINE_LAYER_ID)) {
        instance.setLayoutProperty(ZONE_CIRCLE_LINE_LAYER_ID, 'visibility', 'none');
      }
      return;
    }

    const circleData = createCircleFeatureCollection(zone.center_lat, zone.center_lng, zone.radius_km);
    const zoneColor = zone.enforcement_mode === 'STRICT_BLOCK' ? '#17766c' : '#d97706';

    const existingSource = instance.getSource(ZONE_CIRCLE_SOURCE_ID) as GeoJSONSource | undefined;
    if (existingSource) {
      existingSource.setData(circleData);
    } else {
      instance.addSource(ZONE_CIRCLE_SOURCE_ID, {
        type: 'geojson',
        data: circleData,
      });
      instance.addLayer({
        id: ZONE_CIRCLE_FILL_LAYER_ID,
        type: 'fill',
        source: ZONE_CIRCLE_SOURCE_ID,
        paint: {
          'fill-color': zoneColor,
          'fill-opacity': 0.12,
        },
      });
      instance.addLayer({
        id: ZONE_CIRCLE_LINE_LAYER_ID,
        type: 'line',
        source: ZONE_CIRCLE_SOURCE_ID,
        paint: {
          'line-color': zoneColor,
          'line-width': 2,
          'line-dasharray': [2, 2],
        },
      });
    }

    if (instance.getLayer(ZONE_CIRCLE_FILL_LAYER_ID)) {
      instance.setPaintProperty(ZONE_CIRCLE_FILL_LAYER_ID, 'fill-color', zoneColor);
      instance.setLayoutProperty(ZONE_CIRCLE_FILL_LAYER_ID, 'visibility', 'visible');
    }
    if (instance.getLayer(ZONE_CIRCLE_LINE_LAYER_ID)) {
      instance.setPaintProperty(ZONE_CIRCLE_LINE_LAYER_ID, 'line-color', zoneColor);
      instance.setLayoutProperty(ZONE_CIRCLE_LINE_LAYER_ID, 'visibility', 'visible');
    }

    if (!zoneFittedRef.current && hasSelectionRef.current === false) {
      const bounds = getCircleBounds(zone.center_lat, zone.center_lng, zone.radius_km);
      instance.fitBounds(bounds, { padding: 40, maxZoom: 14, duration: 0 });
      zoneFittedRef.current = true;
    }
  }, []);

  useEffect(() => {
    deliveryZoneRef.current = deliveryZone;
    syncZoneOverlay(deliveryZone);
  }, [deliveryZone, syncZoneOverlay]);

  useEffect(() => {
    const markerElement = selectedMarker.current?.getElement();
    if (markerElement) {
      markerElement.style.background = markerColorForZoneStatus(zoneStatus);
    }
  }, [zoneStatus]);

  useEffect(() => {
    latestCoordinates.current = { lat, lng };
    selectedMarker.current?.setLngLat([lng, lat]);
    if (map.current && map.current.loaded()) {
      if (hasSelection === false && deliveryZoneRef.current?.configured && deliveryZoneRef.current.is_active) {
        if (!zoneFittedRef.current) {
          map.current.setCenter([lng, lat]);
        }
      } else {
        map.current.easeTo({ center: [lng, lat], zoom: Math.max(map.current.getZoom(), 15), duration: 500 });
      }
    }
  }, [hasSelection, lat, lng]);

  const beginSelection = useCallback(() => {
    selectionRequest.current?.abort();
    const controller = new AbortController();
    selectionRequest.current = controller;
    setPredictions([]);
    setNoResults(false);
    setSearchEnabled(false);
    setSearching(false);
    setResolving(true);
    setError(null);
    onResolvingChangeRef.current?.(true);
    return controller;
  }, []);

  const finishSelection = useCallback((controller: AbortController) => {
    if (controller.signal.aborted) return;
    selectionRequest.current = null;
    setResolving(false);
    onResolvingChangeRef.current?.(false);
  }, []);

  const resolveCoordinates = useCallback(async (nextLat: number, nextLng: number) => {
    const controller = beginSelection();
    setQuery('');
    onChangeRef.current(nextLat, nextLng);
    try {
      const address = await goongMapsClient.reverseGeocode(nextLat, nextLng, controller.signal);
      if (controller.signal.aborted) return;
      if (!address?.trim()) throw new Error(t('Không xác định được địa chỉ.'));
      setQuery(address);
      onChangeRef.current(nextLat, nextLng, address);
    } catch {
      if (!controller.signal.aborted) setError(t('Hãy nhập địa chỉ cho vị trí đã ghim.'));
    } finally {
      finishSelection(controller);
    }
  }, [beginSelection, finishSelection, t]);

  useEffect(() => {
    if (!mapContainer.current || map.current || !mapKey) return;

    const instance = new MapLibreMap({
      container: mapContainer.current,
      style: `https://tiles.goong.io/assets/goong_map_web.json?api_key=${encodeURIComponent(mapKey)}`,
      center: [latestCoordinates.current.lng, latestCoordinates.current.lat],
      zoom: 14,
      attributionControl: false,
    });
    const marker = new MapLibreMarker({ color: '#2563eb', scale: 0.65, draggable: true });
    marker.getElement().setAttribute('aria-label', mapLabel ? t('Điểm giao hàng đã chọn') : t('Điểm lấy hàng đã chọn'));
    marker.setLngLat([latestCoordinates.current.lng, latestCoordinates.current.lat]).addTo(instance);

    instance.addControl(new NavigationControl({ showCompass: false }), 'top-left');
    instance.addControl(new AttributionControl({ compact: true, customAttribution: '© Goong' }), 'bottom-right');
    instance.on('click', ({ lngLat }) => void resolveCoordinates(lngLat.lat, lngLat.wrap().lng));
    instance.on('load', () => {
      mapLoadedRef.current = true;
      setMapError(null);
      syncZoneOverlay(deliveryZoneRef.current);
    });
    instance.on('error', () => setMapError(t('Không tải được nền bản đồ Goong. Hãy kiểm tra Map Key hoặc kết nối mạng.')));
    marker.on('dragend', () => {
      const point = marker.getLngLat();
      void resolveCoordinates(point.lat, point.wrap().lng);
    });

    map.current = instance;
    selectedMarker.current = marker;
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(mapContainer.current);

    return () => {
      mapLoadedRef.current = false;
      zoneFittedRef.current = false;
      resize.disconnect();
      marker.remove();
      instance.remove();
      selectedMarker.current = null;
      map.current = null;
    };
  }, [mapKey, mapLabel, resolveCoordinates, syncZoneOverlay, t]);

  useEffect(() => {
    if (!searchEnabled || query.trim().length < 3) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const results = await goongMapsClient.searchPlaces(query, { lat, lng }, sessionToken.current, controller.signal);
        if (!controller.signal.aborted) {
          setPredictions(results);
          setNoResults(results.length === 0);
        }
      } catch (cause) {
        if (!controller.signal.aborted && !isRequestCancelled(cause)) {
          setError(cause instanceof Error ? cause.message : t("Không thể tìm địa chỉ."));
        }
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [lat, lng, query, searchEnabled, t]);

  async function choosePrediction(prediction: MapPlacePrediction) {
    const controller = beginSelection();
    try {
      const detail = await goongMapsClient.getPlaceDetail(prediction.place_id, sessionToken.current, controller.signal);
      if (controller.signal.aborted) return;
      if (!detail) throw new Error(t("Không lấy được vị trí đã chọn."));
      const resolvedAddress = detail.address || prediction.description;
      setQuery(resolvedAddress);
      onChangeRef.current(detail.lat, detail.lng, resolvedAddress);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : t("Không lấy được vị trí đã chọn."));
      }
    } finally {
      finishSelection(controller);
    }
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) return setError(t("Trình duyệt không hỗ trợ định vị."));
    const controller = beginSelection();
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (!controller.signal.aborted) void resolveCoordinates(coords.latitude, coords.longitude);
      },
      () => {
        if (controller.signal.aborted) return;
        setError(t("Không lấy được vị trí hiện tại. Hãy kiểm tra quyền định vị."));
        finishSelection(controller);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  return <div className="relative bg-slate-100">
    <div className="relative z-10 flex gap-2 border-b border-slate-200 bg-white p-2.5">
      <div className="relative min-w-0 flex-1">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" />
        <input type="search" autoComplete="off" value={query} readOnly={resolving}
          onChange={(event) => {
            setQuery(event.target.value);
            setPredictions([]);
            setNoResults(false);
            setError(null);
            setSearching(false);
            setSearchEnabled(event.target.value.trim().length >= 3);
          }}
          onFocus={() => { if (!resolving && query.trim().length >= 3) setSearchEnabled(true); }}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === 'ArrowDown')) {
              event.preventDefault();
              resultsList.current?.querySelector('button')?.focus();
            }
          }}
          placeholder={t('Tìm số nhà, tên đường hoặc địa điểm')} aria-label={t('Tìm địa chỉ trên bản đồ')}
          className="h-10 w-full rounded-sm border border-slate-300 bg-white pl-9 pr-10 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
        {(searching || resolving) && <Loader2 aria-label={t("Đang xác định địa chỉ")} className="absolute right-3 top-3 h-4 w-4 animate-spin text-blue-600" />}
        {predictions.length > 0 && <ul ref={resultsList} aria-label={t('Gợi ý địa chỉ')} className="absolute mt-2 max-h-56 w-full overflow-y-auto rounded-sm border border-slate-200 bg-white py-1 shadow-lg">
          {predictions.map((prediction) => <li key={prediction.place_id}><button type="button" onClick={() => void choosePrediction(prediction)} className="flex w-full gap-3 px-3 py-2.5 text-left hover:bg-slate-50 focus:bg-slate-50 focus:outline-none"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" /><span className="min-w-0"><span className="block truncate text-sm font-medium text-slate-900">{prediction.structured_formatting?.main_text || prediction.description}</span>{prediction.structured_formatting?.secondary_text && <span className="block truncate text-xs text-slate-600">{prediction.structured_formatting.secondary_text}</span>}</span></button></li>)}
        </ul>}
      </div>
      <button type="button" onClick={useCurrentLocation} title={t("Dùng vị trí hiện tại")} aria-label={t("Dùng vị trí hiện tại")} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-200"><LocateFixed className="h-4 w-4" /></button>
    </div>
    {mapKey ? <div ref={mapContainer} className="h-64 w-full sm:h-80" aria-label={mapLabel ?? t('Bản đồ chọn điểm lấy hàng')} /> : (
      <p className="px-3 py-4 text-sm text-slate-600">{t('Bản đồ chưa được cấu hình. Bạn vẫn có thể tìm địa chỉ.')}</p>
    )}
    <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-slate-200 bg-white px-3 py-2 text-xs">
      <span role="status" className={error || mapError ? 'text-rose-700' : 'text-slate-600'}>{error || (resolving
        ? t('Đang lấy địa chỉ từ vị trí đã chọn…')
        : noResults
          ? t('Không tìm thấy gợi ý. Hãy thử thêm phường hoặc tỉnh thành.')
          : mapError || (mapKey ? t('Bấm vào bản đồ hoặc kéo ghim để chọn vị trí.') : null))}</span>
      <span className="shrink-0 tabular-nums text-slate-500">{lat.toFixed(6)}, {lng.toFixed(6)}</span>
    </div>
  </div>;
}
