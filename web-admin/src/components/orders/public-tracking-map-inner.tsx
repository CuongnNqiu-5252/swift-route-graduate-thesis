'use client';

import type { PublicTrackingSignal } from '@/application/hooks/use-public-order-live-tracking';
import { useRoadRoute } from '@/application/hooks/use-road-route';
import {
  BASEMAP_OPTIONS,
  ROUTE_ARROW_IMAGE_ID,
  ensureRouteDirectionArrowImage,
  resolveBasemapStyle,
  type MapBasemapId,
} from '@/components/dispatch/route-map-styles';
import type { OrderStatus } from '@/domain/entities/order.entity';
import { useLocale } from '@/i18n/provider';
import type {
  PublicDriverLocation,
  PublicGeoPoint,
} from '@/infrastructure/repositories/public-tracking.repository';
import { cn } from '@/lib/utils';
import {
  AlertTriangle,
  Layers,
  LoaderCircle,
  LocateFixed,
  Maximize2,
  Navigation,
} from 'lucide-react';
import type { GeoJSONSource } from 'maplibre-gl';
import {
  AttributionControl,
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PublicTrackingMapProps } from './public-tracking-map';

if (typeof window !== 'undefined') {
  setWorkerUrl('/maplibre-gl-worker.mjs');
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ROUTE_RECALC_MIN_METERS = 60;
const ROUTE_RECALC_MIN_MS = 15_000;
const DRIVER_ANIMATION_MS = 850;
const PUBLIC_BASEMAP_OPTIONS = BASEMAP_OPTIONS.filter((opt) => opt.id !== 'osm');

function haversineMeters(a: PublicGeoPoint, b: PublicGeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * sinLng * sinLng;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function shortestAngleTarget(current: number, next: number): number {
  const delta = ((((next - current) % 360) + 540) % 360) - 180;
  return current + delta;
}

function createSvgIcon(kind: 'pickup' | 'delivery' | 'delivered' | 'scooter'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', kind === 'scooter' ? '18' : '16');
  svg.setAttribute('height', kind === 'scooter' ? '18' : '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [key, val] of Object.entries(attrs)) {
      el.setAttribute(key, val);
    }
    svg.appendChild(el);
  };

  if (kind === 'pickup') {
    add('path', { d: 'M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z' });
    add('path', { d: 'M12 22V12' });
    add('path', { d: 'm3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7' });
  } else if (kind === 'delivered') {
    add('path', { d: 'M20 6 9 17l-5-5' });
  } else if (kind === 'delivery') {
    add('path', { d: 'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0' });
    add('circle', { cx: '12', cy: '10', r: '3' });
  } else {
    add('circle', { cx: '5.5', cy: '17.5', r: '3' });
    add('circle', { cx: '18.5', cy: '17.5', r: '3' });
    add('path', { d: 'M15 6h2.5l1.5 6' });
    add('path', { d: 'M8.5 17.5h4.5l3-6.5H10l-2 3.5' });
  }
  return svg;
}

function buildStopMarkerElement(options: {
  kind: 'pickup' | 'delivery' | 'delivered';
  label: string;
  pulse?: boolean;
}) {
  const container = document.createElement('div');
  container.style.position = 'relative';
  container.style.display = 'inline-flex';
  container.style.alignItems = 'center';
  container.style.justifyContent = 'center';
  container.style.zIndex = options.kind === 'pickup' ? '14' : '16';

  if (options.pulse) {
    const pulse = document.createElement('span');
    pulse.className = 'swift-public-stop-pulse';
    pulse.setAttribute('aria-hidden', 'true');
    container.appendChild(pulse);
  }

  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'swift-public-stop-pin';
  pin.setAttribute('aria-label', options.label);
  pin.title = options.label;
  pin.style.background =
    options.kind === 'pickup'
      ? '#0f766e'
      : options.kind === 'delivered'
        ? '#059669'
        : '#e11d48';
  pin.appendChild(createSvgIcon(options.kind));
  container.appendChild(pin);

  return container;
}

function buildPopupContent(title: string, detail: string) {
  const root = document.createElement('div');
  root.style.maxWidth = '230px';
  const heading = document.createElement('p');
  heading.textContent = title;
  Object.assign(heading.style, {
    margin: '0',
    fontSize: '13px',
    fontWeight: '700',
    color: '#0f172a',
  });
  const body = document.createElement('p');
  body.textContent = detail;
  Object.assign(body.style, {
    margin: '4px 0 0',
    fontSize: '12px',
    lineHeight: '17px',
    color: '#475569',
  });
  root.append(heading, body);
  return root;
}

interface LiveDriverMarkerHandle {
  marker: Marker;
  updateState: (options: {
    signal: PublicTrackingSignal;
    speedKmh?: number | null;
    bearing?: number | null;
    label: string;
  }) => void;
  setDisplayLngLat: (lng: number, lat: number) => void;
  setHeadingDeg: (bearing: number | null) => void;
  destroy: () => void;
}

function createLiveDriverMarkerHandle(
  map: MapLibreMap,
  initialLocation: PublicDriverLocation,
  signal: PublicTrackingSignal,
  label: string,
): LiveDriverMarkerHandle {
  const container = document.createElement('div');
  container.className = 'swift-public-driver-marker';

  const pulse = document.createElement('span');
  pulse.className = 'swift-public-driver-pulse';
  pulse.setAttribute('aria-hidden', 'true');

  const anchor = document.createElement('span');
  anchor.className = 'swift-public-driver-anchor';
  anchor.setAttribute('aria-hidden', 'true');

  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'swift-public-driver-pin';

  const heading = document.createElement('span');
  heading.className = 'swift-public-driver-heading';
  heading.setAttribute('aria-hidden', 'true');
  const headingArrow = document.createElement('span');
  headingArrow.className = 'swift-public-driver-heading-arrow';
  heading.appendChild(headingArrow);

  pin.append(heading, createSvgIcon('scooter'));

  const chip = document.createElement('span');
  chip.className = 'swift-public-driver-chip';
  chip.setAttribute('aria-hidden', 'true');
  const chipDot = document.createElement('span');
  Object.assign(chipDot.style, {
    width: '6px',
    height: '6px',
    borderRadius: '9999px',
    background: '#10b981',
    flexShrink: '0',
  });
  const chipText = document.createElement('span');
  chip.append(chipDot, chipText);

  container.append(pulse, anchor, pin, chip);

  const marker = new Marker({ element: container, anchor: 'bottom' })
    .setLngLat([initialLocation.lng, initialLocation.lat])
    .setPopup(
      new Popup({ offset: 22, closeButton: false }).setDOMContent(
        buildPopupContent(label, 'Vị trí phương tiện đang được cập nhật trực tiếp'),
      ),
    )
    .addTo(map);

  const updateState: LiveDriverMarkerHandle['updateState'] = ({
    signal: nextSignal,
    speedKmh,
    bearing,
    label: nextLabel,
  }) => {
    container.dataset.signal = nextSignal;
    const isStale = nextSignal === 'stale';
    const isWarning = nextSignal === 'waiting' || nextSignal === 'reconnecting';
    const accent = isStale ? '#64748b' : isWarning ? '#d97706' : '#2563eb';
    const dotColor = nextSignal === 'live' ? '#10b981' : isWarning ? '#f59e0b' : '#64748b';

    container.style.setProperty('--public-driver-accent', accent);
    container.style.setProperty('--public-driver-pulse', dotColor);
    chipDot.style.background = dotColor;

    pin.setAttribute('aria-label', nextLabel);
    pin.title = nextLabel;

    const showSpeed = typeof speedKmh === 'number' && Number.isFinite(speedKmh) && speedKmh >= 3;
    chipText.textContent = showSpeed ? `Tài xế · ${Math.round(speedKmh)} km/h` : 'Tài xế';

    if (typeof bearing === 'number' && Number.isFinite(bearing)) {
      heading.style.opacity = isStale ? '0.45' : '1';
    } else {
      heading.style.opacity = '0';
    }
  };

  const setDisplayLngLat = (lng: number, lat: number) => {
    marker.setLngLat([lng, lat]);
  };

  const setHeadingDeg = (bearing: number | null) => {
    if (bearing === null || !Number.isFinite(bearing)) {
      heading.style.opacity = '0';
      return;
    }
    heading.style.transform = `rotate(${Math.round(bearing)}deg)`;
  };

  updateState({
    signal,
    speedKmh: initialLocation.speed_kmh,
    bearing: initialLocation.bearing,
    label,
  });
  setHeadingDeg(initialLocation.bearing ?? null);

  return {
    marker,
    updateState,
    setDisplayLngLat,
    setHeadingDeg,
    destroy: () => marker.remove(),
  };
}

function formatFreshnessText(
  signal: PublicTrackingSignal,
  secondsSinceUpdate: number | null,
  t: (text: string) => string,
): string {
  if (signal === 'reconnecting') return t('Đang kết nối lại luồng trực tiếp…');
  if (signal === 'waiting') return t('Đang chờ tín hiệu GPS từ tài xế…');
  if (secondsSinceUpdate === null) {
    return signal === 'live' ? t('Đang cập nhật trực tiếp') : t('Đang theo dõi tuyến');
  }
  if (secondsSinceUpdate < 10) return t('Vừa cập nhật');
  if (secondsSinceUpdate < 60) return `${secondsSinceUpdate} ${t('giây trước')}`;
  const mins = Math.floor(secondsSinceUpdate / 60);
  return `${mins} ${t('phút trước')}`;
}

function formatDistanceLabel(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.max(50, Math.round(meters / 10) * 10)} m`;
}

function isTransitStatus(status: OrderStatus): boolean {
  return status === 'IN_TRANSIT';
}

export default function PublicTrackingMapInner({
  orderCode,
  status,
  pickup,
  delivery,
  pickupArea,
  deliveryArea,
  driverLocation,
  driverTrail,
  signal,
  secondsSinceUpdate,
  discloseEta,
  onRouteMetricsChange,
}: PublicTrackingMapProps) {
  const { t } = useLocale();
  const mapKey = process.env.NEXT_PUBLIC_GOONG_MAP_KEY;

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const staticMarkersRef = useRef<Marker[]>([]);
  const driverHandleRef = useRef<LiveDriverMarkerHandle | null>(null);
  const driverDisplayPosRef = useRef<[number, number] | null>(null);
  const driverDisplayBearingRef = useRef<number | null>(null);
  const driverAnimRafRef = useRef<number | null>(null);
  const lastValidCoordsRef = useRef<[number, number][]>([]);
  const initialFitDoneRef = useRef(false);
  const followDriverRef = useRef(false);

  const [basemap, setBasemap] = useState<MapBasemapId>(mapKey ? 'streets' : 'osm');
  const [styleVersion, setStyleVersion] = useState(0);
  const [followDriver, setFollowDriver] = useState(false);
  const [mapError, setMapError] = useState('');
  const [routedDriverOrigin, setRoutedDriverOrigin] = useState<{
    lat: number;
    lng: number;
    updatedAt: number;
  } | null>(null);

  const isLiveTransit = isTransitStatus(status);
  const hasDriverLocation = Boolean(isLiveTransit && driverLocation);

  useEffect(() => {
    followDriverRef.current = followDriver;
  }, [followDriver]);

  // Throttle Goong Directions API origins so rapid GPS ticks keep smooth marker glide without quota spikes.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!isLiveTransit || !driverLocation) {
        setRoutedDriverOrigin(null);
        return;
      }
      const now = Date.now();
      setRoutedDriverOrigin((current) => {
        if (!current) {
          return { lat: driverLocation.lat, lng: driverLocation.lng, updatedAt: now };
        }
        const movedMeters = haversineMeters(
          { lat: current.lat, lng: current.lng },
          { lat: driverLocation.lat, lng: driverLocation.lng },
        );
        if (movedMeters >= ROUTE_RECALC_MIN_METERS || now - current.updatedAt >= ROUTE_RECALC_MIN_MS) {
          return { lat: driverLocation.lat, lng: driverLocation.lng, updatedAt: now };
        }
        return current;
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [driverLocation, isLiveTransit]);

  const activeRoutePoints = useMemo(() => {
    if (!delivery) return [];
    const origin =
      isLiveTransit && routedDriverOrigin
        ? { lat: routedDriverOrigin.lat, lng: routedDriverOrigin.lng }
        : pickup;
    if (!origin) return [];
    return [origin, delivery];
  }, [delivery, isLiveTransit, pickup, routedDriverOrigin]);

  const route = useRoadRoute(activeRoutePoints, activeRoutePoints.length === 2);

  useEffect(() => {
    if (route.coordinates.length > 1) {
      lastValidCoordsRef.current = route.coordinates;
    }
  }, [route.coordinates]);

  useEffect(() => {
    if (!onRouteMetricsChange) return;
    if (route.distanceMeters > 0 && route.durationSeconds > 0 && activeRoutePoints.length === 2) {
      onRouteMetricsChange({
        distanceMeters: route.distanceMeters,
        durationSeconds: route.durationSeconds,
        isLiveDriverLeg: Boolean(isLiveTransit && routedDriverOrigin),
      });
      return;
    }
    if (activeRoutePoints.length < 2) {
      onRouteMetricsChange(null);
    }
  }, [
    activeRoutePoints.length,
    isLiveTransit,
    onRouteMetricsChange,
    route.distanceMeters,
    route.durationSeconds,
    routedDriverOrigin,
  ]);

  const fitFullRoute = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const bounds = new LngLatBounds();
    let count = 0;
    if (pickup) {
      bounds.extend([pickup.lng, pickup.lat]);
      count += 1;
    }
    if (delivery) {
      bounds.extend([delivery.lng, delivery.lat]);
      count += 1;
    }
    if (isLiveTransit && driverLocation) {
      bounds.extend([driverLocation.lng, driverLocation.lat]);
      count += 1;
    }
    if (count === 0) return;

    setFollowDriver(false);
    const applyFit = () => {
      if (count === 1) {
        const single = (isLiveTransit && driverLocation) || delivery || pickup;
        if (single) {
          map.easeTo({ center: [single.lng, single.lat], zoom: 14.5, duration: 500 });
        }
        return;
      }
      map.fitBounds(bounds, {
        padding: { top: 84, right: 56, bottom: 56, left: 56 },
        maxZoom: 16,
        duration: 550,
      });
    };
    if (map.loaded()) applyFit();
    else map.once('load', applyFit);
  }, [delivery, driverLocation, isLiveTransit, pickup]);

  // Initialize MapLibre instance
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const initialCenter: [number, number] = driverLocation
      ? [driverLocation.lng, driverLocation.lat]
      : delivery
        ? [delivery.lng, delivery.lat]
        : pickup
          ? [pickup.lng, pickup.lat]
          : [106.660172, 10.762622];

    const initialStyle = resolveBasemapStyle(mapKey ? basemap : 'osm', mapKey ?? '');
    const map = new MapLibreMap({
      container: containerRef.current,
      style: initialStyle,
      center: initialCenter,
      zoom: 13.5,
      attributionControl: false,
    });

    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(
      new AttributionControl({ compact: true, customAttribution: mapKey ? '© Goong' : '© OpenStreetMap' }),
      'bottom-right',
    );

    map.on('load', () => {
      ensureRouteDirectionArrowImage(map);
      setMapError('');
      setStyleVersion((v) => v + 1);
    });
    map.on('error', () => {
      setBasemap((current) => {
        if (current !== 'osm') {
          map.setStyle(resolveBasemapStyle('osm', ''));
          return 'osm';
        }
        setMapError('Không tải được nền bản đồ. Vui lòng thử lại.');
        return current;
      });
    });
    map.on('dragstart', () => {
      if (followDriverRef.current) {
        setFollowDriver(false);
      }
    });

    mapRef.current = map;
    const resize = new ResizeObserver(() => map.resize());
    resize.observe(containerRef.current);

    return () => {
      resize.disconnect();
      if (driverAnimRafRef.current !== null) {
        window.cancelAnimationFrame(driverAnimRafRef.current);
        driverAnimRafRef.current = null;
      }
      staticMarkersRef.current.forEach((m) => m.remove());
      staticMarkersRef.current = [];
      driverHandleRef.current?.destroy();
      driverHandleRef.current = null;
      map.remove();
      mapRef.current = null;
      initialFitDoneRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch basemap cleanly
  const handleSelectBasemap = (nextBasemap: MapBasemapId) => {
    const map = mapRef.current;
    if (!map || nextBasemap === basemap || (!mapKey && nextBasemap !== 'osm')) return;
    setBasemap(nextBasemap);
    map.once('style.load', () => {
      ensureRouteDirectionArrowImage(map);
      setStyleVersion((v) => v + 1);
    });
    map.setStyle(resolveBasemapStyle(nextBasemap, mapKey ?? ''));
  };

  // Static pickup & delivery markers + initial bounds framing
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    staticMarkersRef.current.forEach((m) => m.remove());
    staticMarkersRef.current = [];

    if (pickup) {
      const pickupMarker = new Marker({
        element: buildStopMarkerElement({
          kind: 'pickup',
          label: `${t('Điểm lấy hàng')}: ${pickupArea}`,
        }),
      })
        .setLngLat([pickup.lng, pickup.lat])
        .setPopup(
          new Popup({ offset: 18, closeButton: false }).setDOMContent(
            buildPopupContent(t('Điểm lấy hàng'), `${pickupArea}${orderCode ? ` · ${orderCode}` : ''}`),
          ),
        )
        .addTo(map);
      staticMarkersRef.current.push(pickupMarker);
    }

    if (delivery) {
      const delivered = status === 'DELIVERED';
      const deliveryMarker = new Marker({
        element: buildStopMarkerElement({
          kind: delivered ? 'delivered' : 'delivery',
          label: `${delivered ? t('Đã giao hàng') : t('Điểm giao hàng')}: ${deliveryArea}`,
          pulse: isLiveTransit,
        }),
      })
        .setLngLat([delivery.lng, delivery.lat])
        .setPopup(
          new Popup({ offset: 18, closeButton: false }).setDOMContent(
            buildPopupContent(
              delivered ? t('Đã giao hàng') : t('Điểm giao hàng'),
              `${deliveryArea}${orderCode ? ` · ${orderCode}` : ''}`,
            ),
          ),
        )
        .addTo(map);
      staticMarkersRef.current.push(deliveryMarker);
    }

    if (!initialFitDoneRef.current && (pickup || delivery || driverLocation)) {
      initialFitDoneRef.current = true;
      fitFullRoute();
    }
  }, [delivery, deliveryArea, driverLocation, fitFullRoute, isLiveTransit, orderCode, pickup, pickupArea, status, t]);

  // Smooth interpolated live driver marker + heading rotation
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!isLiveTransit || !driverLocation) {
      if (driverAnimRafRef.current !== null) {
        window.cancelAnimationFrame(driverAnimRafRef.current);
        driverAnimRafRef.current = null;
      }
      driverHandleRef.current?.destroy();
      driverHandleRef.current = null;
      driverDisplayPosRef.current = null;
      driverDisplayBearingRef.current = null;
      return;
    }

    const label = driverLocation.speed_kmh && driverLocation.speed_kmh >= 3
      ? `${t('Tài xế đang giao')} · ${Math.round(driverLocation.speed_kmh)} km/h`
      : t('Tài xế đang giao');

    if (!driverHandleRef.current) {
      driverHandleRef.current = createLiveDriverMarkerHandle(map, driverLocation, signal, label);
      driverDisplayPosRef.current = [driverLocation.lng, driverLocation.lat];
      driverDisplayBearingRef.current = driverLocation.bearing ?? null;
      if (!initialFitDoneRef.current) {
        initialFitDoneRef.current = true;
        fitFullRoute();
      }
      return;
    }

    const handle = driverHandleRef.current;
    handle.updateState({
      signal,
      speedKmh: driverLocation.speed_kmh,
      bearing: driverLocation.bearing,
      label,
    });

    const targetPos: [number, number] = [driverLocation.lng, driverLocation.lat];
    const startPos = driverDisplayPosRef.current ?? targetPos;
    const startBearing = driverDisplayBearingRef.current;
    const rawTargetBearing =
      typeof driverLocation.bearing === 'number' && Number.isFinite(driverLocation.bearing)
        ? driverLocation.bearing
        : null;
    const targetBearing =
      rawTargetBearing !== null
        ? startBearing !== null
          ? shortestAngleTarget(startBearing, rawTargetBearing)
          : rawTargetBearing
        : null;

    if (driverAnimRafRef.current !== null) {
      window.cancelAnimationFrame(driverAnimRafRef.current);
      driverAnimRafRef.current = null;
    }

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion) {
      driverDisplayPosRef.current = targetPos;
      handle.setDisplayLngLat(targetPos[0], targetPos[1]);
      if (targetBearing !== null) {
        driverDisplayBearingRef.current = ((targetBearing % 360) + 360) % 360;
        handle.setHeadingDeg(driverDisplayBearingRef.current);
      }
    } else {
      const startedAt = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / DRIVER_ANIMATION_MS);
        const eased = 1 - Math.pow(1 - progress, 3);
        const lng = startPos[0] + (targetPos[0] - startPos[0]) * eased;
        const lat = startPos[1] + (targetPos[1] - startPos[1]) * eased;
        driverDisplayPosRef.current = [lng, lat];
        handle.setDisplayLngLat(lng, lat);

        if (targetBearing !== null) {
          const base = startBearing ?? targetBearing;
          const currentBearing = base + (targetBearing - base) * eased;
          driverDisplayBearingRef.current = currentBearing;
          handle.setHeadingDeg(currentBearing);
        }

        if (progress < 1) {
          driverAnimRafRef.current = window.requestAnimationFrame(tick);
        } else {
          driverAnimRafRef.current = null;
          if (targetBearing !== null) {
            driverDisplayBearingRef.current = ((targetBearing % 360) + 360) % 360;
          }
        }
      };
      driverAnimRafRef.current = window.requestAnimationFrame(tick);
    }

    if (followDriverRef.current) {
      map.easeTo({
        center: targetPos,
        duration: reduceMotion ? 0 : 700,
      });
    }
  }, [driverLocation, fitFullRoute, isLiveTransit, signal, t]);

  // Draw context line, breadcrumb trail, and active road route (with directional chevrons)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const fallbackCoords: [number, number][] = activeRoutePoints.map((pt) => [pt.lng, pt.lat]);
    const activeCoords =
      route.coordinates.length > 1
        ? route.coordinates
        : lastValidCoordsRef.current.length > 1 && isLiveTransit
          ? lastValidCoordsRef.current
          : fallbackCoords;

    const contextCoords: [number, number][] =
      isLiveTransit && pickup && driverLocation
        ? [
            [pickup.lng, pickup.lat],
            [driverLocation.lng, driverLocation.lat],
          ]
        : [];

    const trailCoords: [number, number][] =
      isLiveTransit && driverTrail.length >= 2 ? driverTrail : [];

    const upsertLine = (
      sourceId: string,
      layerId: string,
      coords: [number, number][],
      paint: Record<string, unknown>,
      beforeId?: string,
    ) => {
      if (coords.length < 2) {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
        return;
      }
      const data = {
        type: 'Feature' as const,
        properties: {},
        geometry: { type: 'LineString' as const, coordinates: coords },
      };
      const existing = map.getSource(sourceId);
      if (existing) {
        (existing as GeoJSONSource).setData(data);
      } else {
        map.addSource(sourceId, { type: 'geojson', data });
        map.addLayer(
          {
            id: layerId,
            type: 'line',
            source: sourceId,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint,
          },
          beforeId,
        );
      }
    };

    const syncLayers = () => {
      if (!map.isStyleLoaded()) return;

      upsertLine('public-context-leg', 'public-context-leg-line', contextCoords, {
        'line-color': '#94a3b8',
        'line-width': 3,
        'line-dasharray': [2, 2],
        'line-opacity': 0.78,
      });

      upsertLine('public-driver-trail', 'public-driver-trail-line', trailCoords, {
        'line-color': '#60a5fa',
        'line-width': 4,
        'line-opacity': 0.58,
      });

      const routeColor =
        status === 'DELIVERED'
          ? '#059669'
          : isLiveTransit && driverLocation
            ? '#2563eb'
            : '#17766c';
      const isRoadMatched = route.coordinates.length > 1 || lastValidCoordsRef.current.length > 1;

      upsertLine(
        'public-active-route-casing',
        'public-active-route-casing-line',
        activeCoords,
        {
          'line-color': '#ffffff',
          'line-width': 8.5,
          'line-opacity': 0.94,
        },
      );

      upsertLine(
        'public-active-route',
        'public-active-route-line',
        activeCoords,
        {
          'line-color': routeColor,
          'line-width': 5,
          'line-opacity': 0.94,
          'line-dasharray': isRoadMatched ? [1, 0] : [2, 2],
        },
      );

      if (map.getLayer('public-active-route-line')) {
        map.setPaintProperty('public-active-route-line', 'line-color', routeColor);
        map.setPaintProperty(
          'public-active-route-line',
          'line-dasharray',
          isRoadMatched ? [1, 0] : [2, 2],
        );
      }

      if (isLiveTransit && activeCoords.length >= 2 && map.hasImage(ROUTE_ARROW_IMAGE_ID)) {
        const arrowData = {
          type: 'Feature' as const,
          properties: {},
          geometry: { type: 'LineString' as const, coordinates: activeCoords },
        };
        const arrowSrc = map.getSource('public-active-route-arrows');
        if (arrowSrc) {
          (arrowSrc as GeoJSONSource).setData(arrowData);
        } else {
          map.addSource('public-active-route-arrows', { type: 'geojson', data: arrowData });
          map.addLayer({
            id: 'public-active-route-arrows-layer',
            type: 'symbol',
            source: 'public-active-route-arrows',
            layout: {
              'symbol-placement': 'line',
              'symbol-spacing': 76,
              'icon-image': ROUTE_ARROW_IMAGE_ID,
              'icon-size': 0.65,
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
          });
        }
      } else {
        if (map.getLayer('public-active-route-arrows-layer')) {
          map.removeLayer('public-active-route-arrows-layer');
        }
        if (map.getSource('public-active-route-arrows')) {
          map.removeSource('public-active-route-arrows');
        }
      }
    };

    if (map.isStyleLoaded()) {
      syncLayers();
    } else {
      map.once('idle', syncLayers);
    }
    return () => {
      map.off('idle', syncLayers);
    };
  }, [
    activeRoutePoints,
    driverLocation,
    driverTrail,
    isLiveTransit,
    pickup,
    route.coordinates,
    status,
    styleVersion,
  ]);

  const handleToggleFollow = () => {
    if (!driverLocation || !mapRef.current) return;
    setFollowDriver((prev) => {
      const next = !prev;
      if (next && mapRef.current) {
        mapRef.current.easeTo({
          center: [driverLocation.lng, driverLocation.lat],
          zoom: Math.max(mapRef.current.getZoom(), 15),
          duration: 500,
        });
      }
      return next;
    });
  };

  const etaMinutes =
    route.durationSeconds > 0 ? Math.max(1, Math.round(route.durationSeconds / 60)) : null;

  return (
    <div className="relative h-full min-h-[340px] w-full overflow-hidden bg-slate-100">
      <div
        ref={containerRef}
        className="h-full w-full"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
        aria-label={t('Bản đồ theo dõi vị trí tài xế trực tiếp')}
      />

      {/* Top-left floating live telemetry card */}
      <div className="pointer-events-none absolute start-3 top-3 z-10 max-w-[calc(100%-5.5rem)]">
        <div className="pointer-events-auto rounded-2xl border border-slate-200/95 bg-white/95 px-3.5 py-2.5 text-slate-900 shadow-[0_8px_24px_rgb(15_23_42/0.12)]">
          <div className="flex flex-wrap items-center gap-2">
            {isLiveTransit ? (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                  signal === 'live'
                    ? 'bg-emerald-50 text-emerald-800'
                    : signal === 'stale'
                      ? 'bg-slate-100 text-slate-700'
                      : 'bg-amber-50 text-amber-800',
                )}
              >
                {signal === 'reconnecting' ? (
                  <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      signal === 'live'
                        ? 'animate-pulse bg-emerald-500'
                        : signal === 'stale'
                          ? 'bg-slate-400'
                          : 'bg-amber-500',
                    )}
                    aria-hidden="true"
                  />
                )}
                <span>
                  {signal === 'live'
                    ? t('GPS trực tiếp')
                    : signal === 'stale'
                      ? t('Tín hiệu tạm gián đoạn')
                      : signal === 'reconnecting'
                        ? t('Đang kết nối lại')
                        : t('Đang chờ tài xế')}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                <Navigation className="h-3 w-3 text-[#17766c]" aria-hidden="true" />
                <span>{t('Lộ trình đơn hàng')}</span>
              </span>
            )}

            {isLiveTransit && (
              <span className="text-[11px] font-medium tabular-nums text-slate-600">
                {formatFreshnessText(signal, secondsSinceUpdate, t)}
              </span>
            )}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-700">
            {route.isLoading && activeRoutePoints.length === 2 ? (
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[#2563eb]" aria-hidden="true" />
                {t('Đang tính đường đi…')}
              </span>
            ) : route.distanceMeters > 0 ? (
              <span className="font-semibold tabular-nums text-slate-950">
                {isLiveTransit && driverLocation ? t('Còn') + ' ' : ''}
                {formatDistanceLabel(route.distanceMeters)}
                {discloseEta && etaMinutes !== null && (
                  <span className="font-semibold text-[#17766c]"> · ~{etaMinutes} {t('phút')}</span>
                )}
              </span>
            ) : (
              <span className="text-slate-600">
                {isLiveTransit && !driverLocation
                  ? t('Đang chờ tọa độ từ thiết bị tài xế')
                  : t('Đang hiển thị điểm lấy và điểm giao')}
              </span>
            )}

            {isLiveTransit &&
              driverLocation?.speed_kmh !== null &&
              driverLocation?.speed_kmh !== undefined &&
              driverLocation.speed_kmh >= 3 && (
                <span className="rounded-md bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-blue-700">
                  {Math.round(driverLocation.speed_kmh)} km/h
                </span>
              )}
          </div>
        </div>
      </div>

      {/* Bottom-left compact legend */}
      <div className="pointer-events-none absolute bottom-3 start-3 z-10 hidden sm:block">
        <div className="flex items-center gap-3 rounded-full border border-slate-200/90 bg-white/95 px-3 py-1.5 text-[11px] font-medium text-slate-700 shadow-sm">
          {pickup && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#0f766e]" aria-hidden="true" />
              {t('Lấy hàng')}
            </span>
          )}
          {hasDriverLocation && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#2563eb]" aria-hidden="true" />
              {t('Tài xế')}
            </span>
          )}
          {delivery && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className={cn(
                  'h-2.5 w-2.5 rounded-full',
                  status === 'DELIVERED' ? 'bg-[#059669]' : 'bg-[#e11d48]',
                )}
                aria-hidden="true"
              />
              {status === 'DELIVERED' ? t('Đã giao') : t('Điểm giao')}
            </span>
          )}
        </div>
      </div>

      {/* Bottom-right quick controls (Follow Driver, Fit Route, Basemap) */}
      <div className="absolute bottom-8 end-3 z-10 flex flex-col items-end gap-2">
        {hasDriverLocation && (
          <button
            type="button"
            onClick={handleToggleFollow}
            aria-pressed={followDriver}
            aria-label={t('Theo sát vị trí tài xế')}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold shadow-md transition-colors duration-150',
              followDriver
                ? 'border-[#2563eb] bg-[#2563eb] text-white hover:bg-[#1d4ed8]'
                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50',
            )}
          >
            <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{followDriver ? t('Đang bám tài xế') : t('Theo dõi tài xế')}</span>
          </button>
        )}

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={fitFullRoute}
            aria-label={t('Xem toàn bộ hành trình')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-md transition-colors duration-150 hover:bg-slate-50"
          >
            <Maximize2 className="h-3.5 w-3.5 text-[#17766c]" aria-hidden="true" />
            <span className="hidden sm:inline">{t('Toàn tuyến')}</span>
          </button>

          {mapKey && (
            <div
              className="inline-flex items-center rounded-full border border-slate-200 bg-white p-0.5 shadow-md"
              role="group"
              aria-label={t('Chọn nền bản đồ')}
            >
              <span className="px-1.5 text-slate-500" aria-hidden="true">
                <Layers className="h-3.5 w-3.5" />
              </span>
              {PUBLIC_BASEMAP_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => handleSelectBasemap(option.id)}
                  className={cn(
                    'cursor-pointer rounded-full px-2 py-1 text-[11px] font-semibold transition-colors duration-150',
                    basemap === option.id
                      ? 'bg-[#17766c] text-white'
                      : 'text-slate-600 hover:text-slate-950',
                  )}
                >
                  {t(option.label)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {mapError && (
        <div
          role="alert"
          className="absolute inset-x-3 bottom-3 z-20 flex items-center gap-2 rounded-xl border border-rose-200 bg-white px-3.5 py-2 text-xs font-medium text-rose-700 shadow-lg"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{mapError}</span>
        </div>
      )}
    </div>
  );
}
