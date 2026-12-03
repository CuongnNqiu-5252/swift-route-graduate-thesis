'use client';

import type { TrackingSignal } from '@/application/hooks/use-order-live-tracking';
import { useRoadRoute } from '@/application/hooks/use-road-route';
import {
  attachEntityToAssistant,
  MAX_ASSISTANT_ATTACHMENTS,
  setAssistantDragState,
  writeAssistantDragData,
  type AssistantAttachment,
} from '@/components/assistant/assistant-dnd';
import {
  DispatchDepot,
  MapDriverMarker,
  MapOverviewRoute,
  MapPlanHighlight,
} from '@/domain/entities/routing.entity';
import { useLocale } from '@/i18n/provider';
import { GripVertical, MapPinned, Package, Route } from 'lucide-react';
import type { GeoJSONSource, MapMouseEvent } from 'maplibre-gl';
import { AttributionControl, LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, Popup, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AskAiButton, AskAiChip, askAiDragProps, orderAttachment, useAskAiCopy } from './ask-ai-controls';
import { DispatchMapEditing, type DispatchMapEditControls } from './dispatch-map-editing';
import { useMapFocusCamera } from './dispatch-map-focus';
import type { RouteMapProps } from './route-map';
import { RouteMapLayers, TRAFFIC_LAYER_ID } from './route-map-layers';
import {
  ensureRouteDirectionArrowImage,
  ROUTE_ARROW_IMAGE_ID,
  resolveBasemapStyle,
  type MapBasemapId,
} from './route-map-styles';


if (typeof window !== 'undefined') {
  setWorkerUrl('/maplibre-gl-worker.mjs');
}
const EMPTY_OVERVIEW_ROUTES: MapOverviewRoute[] = [];
const EMPTY_LEGS: readonly (number | null)[] = [];

function markerElement(
  label: string,
  tone: 'depot' | 'stop' | 'driver' | 'origin',
  signal: TrackingSignal = 'live',
  customColor?: string,
) {
  // MapLibre owns the transform of the outer element for positioning, so every
  // visual effect (scale, ring, colors) must be applied to the inner pin only.
  const container = document.createElement('div');
  const element = document.createElement('button');
  element.type = 'button';
  element.dataset.markerPin = 'true';
  element.textContent = label;
  element.setAttribute(
    'aria-label',
    tone === 'depot'
      ? 'Xem kho xuất phát'
      : tone === 'driver'
        ? 'Vị trí tài xế trực tiếp'
        : tone === 'origin'
          ? 'Điểm bắt đầu giả lập'
          : `Xem điểm giao ${label}`,
  );
  const isLiveDriver = tone === 'driver' && signal === 'live';
  const background = tone === 'depot'
    ? '#0f172a'
    : tone === 'driver'
      ? (isLiveDriver ? '#059669' : '#64748b')
      : tone === 'origin'
        ? '#0284c7'
        : (customColor || '#dc2626');
  Object.assign(element.style, {
    width: tone === 'depot' ? '36px' : tone === 'driver' || tone === 'origin' ? '34px' : '30px',
    height: tone === 'depot' ? '36px' : tone === 'driver' || tone === 'origin' ? '34px' : '30px',
    borderRadius: tone === 'depot' ? '11px' : '50%',
    border: '3px solid white',
    background,
    color: 'white',
    fontSize: '12px',
    fontWeight: '800',
    fontVariantNumeric: 'tabular-nums',
    boxShadow: isLiveDriver
      ? '0 0 0 6px rgb(5 150 105 / 26%), 0 6px 18px rgb(15 23 42 / 34%)'
      : '0 6px 18px rgb(15 23 42 / 30%)',
    cursor: 'pointer',
    transition: 'transform 120ms ease, box-shadow 120ms ease, opacity 120ms ease',
    transformOrigin: 'center',
  });
  container.style.zIndex = isLiveDriver ? '20' : tone === 'driver' ? '18' : tone === 'origin' ? '15' : '10';
  container.append(element);
  return container;
}

/** Returns the visual pin inside a marker element created by markerElement(). */
function markerPin(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('[data-marker-pin]') ?? container;
}

function animateLngLat(
  from: [number, number],
  target: [number, number],
  onFrame: (position: [number, number]) => void,
  onDone: () => void,
): number | null {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    onFrame(target);
    onDone();
    return null;
  }
  const startedAt = performance.now();
  const duration = 850;
  let rafId = 0;
  const tick = (now: number) => {
    const progress = Math.min(1, (now - startedAt) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    onFrame([
      from[0] + (target[0] - from[0]) * eased,
      from[1] + (target[1] - from[1]) * eased,
    ]);
    if (progress < 1) {
      rafId = window.requestAnimationFrame(tick);
    } else {
      onDone();
    }
  };
  rafId = window.requestAnimationFrame(tick);
  return rafId;
}

function createPopupSvgIcon(paths: string[], size = 12): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

const SPARKLES_PATHS = [
  'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z',
  'M20 3v4',
  'M22 5h-4',
];

const GRIP_PATHS = [
  'M9 5h.01',
  'M9 12h.01',
  'M9 19h.01',
  'M15 5h.01',
  'M15 12h.01',
  'M15 19h.01',
];

function popupContent(
  title: string,
  body: string,
  meta: string,
  aiAction?: { item: AssistantAttachment; askLabel: string; dragHint: string },
) {
  const root = document.createElement('div');
  root.style.maxWidth = '260px';
  const heading = document.createElement('p');
  heading.textContent = title;
  Object.assign(heading.style, { fontWeight: '750', color: '#0f172a', fontVariantNumeric: 'tabular-nums' });
  const description = document.createElement('p');
  description.textContent = body;
  Object.assign(description.style, { marginTop: '5px', fontSize: '12px', lineHeight: '18px', color: '#475569' });
  const detail = document.createElement('p');
  detail.textContent = meta;
  Object.assign(detail.style, {
    marginTop: '7px',
    fontSize: '11px',
    fontWeight: '650',
    color: '#1d4ed8',
    fontVariantNumeric: 'tabular-nums',
  });
  root.append(heading, description, detail);

  if (aiAction) {
    const actions = document.createElement('div');
    Object.assign(actions.style, {
      marginTop: '8px',
      paddingTop: '8px',
      borderTop: '1px solid #e2e8f0',
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: '6px',
    });

    const chip = document.createElement('span');
    chip.draggable = true;
    chip.title = aiAction.dragHint;
    Object.assign(chip.style, {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      borderRadius: '6px',
      border: '1px solid #cbd5e1',
      background: '#f8fafc',
      padding: '3px 6px',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: '11px',
      fontWeight: '600',
      fontVariantNumeric: 'tabular-nums',
      color: '#0f172a',
      cursor: 'grab',
      userSelect: 'none',
    });
    chip.append(createPopupSvgIcon(GRIP_PATHS, 11), document.createTextNode(aiAction.item.code));
    chip.addEventListener('pointerdown', (event) => event.stopPropagation());
    chip.addEventListener('mousedown', (event) => event.stopPropagation());
    chip.addEventListener('dragstart', (event) => {
      event.stopPropagation();
      if (event.dataTransfer) writeAssistantDragData(event.dataTransfer, aiAction.item);
    });
    chip.addEventListener('dragend', () => setAssistantDragState(false));

    const askBtn = document.createElement('button');
    askBtn.type = 'button';
    Object.assign(askBtn.style, {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      borderRadius: '6px',
      border: '1px solid #99f6e4',
      background: '#f0fdfa',
      padding: '3px 8px',
      fontSize: '11px',
      fontWeight: '600',
      color: '#115e59',
      cursor: 'pointer',
    });
    askBtn.append(createPopupSvgIcon(SPARKLES_PATHS, 11), document.createTextNode(aiAction.askLabel));
    askBtn.addEventListener('pointerdown', (event) => event.stopPropagation());
    askBtn.addEventListener('mousedown', (event) => event.stopPropagation());
    askBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      attachEntityToAssistant(aiAction.item);
    });

    actions.append(chip, askBtn);
    root.append(actions);
  }
  return root;
}

const EMPTY_FLEET_DRIVERS: MapDriverMarker[] = [];
interface OverviewRoadLineProps {
  map: MapLibreMap;
  styleVersion: number;
  route: MapOverviewRoute;
  isSelected: boolean;
  hasSelection: boolean;
  showDeliveryStops: boolean;
  showRouteDirection: boolean;
  highlightedStopId?: string;
  onSelect?: (planId: string) => void;
  onHover?: (highlight: MapPlanHighlight | null) => void;
  editControls?: DispatchMapEditControls;
  dropTarget?: boolean;
  dropCandidate?: boolean;
  askCopy: { ask: string; dragHint: string };
}

function OverviewRoadLine({
  map,
  styleVersion,
  route,
  isSelected,
  hasSelection,
  showDeliveryStops,
  showRouteDirection,
  highlightedStopId,
  onSelect,
  onHover,
  editControls,
  dropTarget = false,
  dropCandidate = false,
  askCopy,
}: OverviewRoadLineProps) {
  const points = useMemo(
    () =>
      [route.depot, ...route.stops.map((stop) => stop.location)]
        .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng)),
    [route.depot, route.stops],
  );

  const measuredCoordinates = route.roadCoordinates;
  const road = useRoadRoute(points, !measuredCoordinates && !route.isPreview);

  const sourceId = `overview-source-${route.id}`;
  const glowLayerId = `overview-glow-${route.id}`;
  const layerId = `overview-layer-${route.id}`;
  const casingLayerId = `overview-casing-${route.id}`;
  const arrowLayerId = `overview-arrow-${route.id}`;
  const hitLayerId = `overview-hit-${route.id}`;

  const onSelectRef = useRef(onSelect);
  const onHoverRef = useRef(onHover);
  const editRef = useRef(editControls);
  const stopMarkers = useRef<Marker[]>([]);
  useEffect(() => {
    onSelectRef.current = onSelect;
    onHoverRef.current = onHover;
    editRef.current = editControls;
  }, [editControls, onHover, onSelect]);

  // Draw stop markers for this plan cluster
  useEffect(() => {
    if (!showDeliveryStops) return;
    const markers = route.stops.map((stop, index) => {
      const element = markerElement(
        String(index + 1),
        'stop',
        'live',
        route.color,
      );
      const pin = markerPin(element);
      pin.dataset.dispatchMapStop = stop.id;
      pin.dataset.dispatchMapPlan = route.id;
      pin.className = 'data-[dispatch-dragging=true]:opacity-40! motion-reduce:transition-none!';
      element.addEventListener('click', (event) => {
        const editing = editRef.current;
        if (editing?.editableIds.has(stop.id)) {
          const ids = new Set(editing.selectedIds);
          if (ids.has(stop.id)) ids.delete(stop.id);
          else if (event.ctrlKey || event.metaKey) ids.add(stop.id);
          else { ids.clear(); ids.add(stop.id); }
          editing.onSelection(ids);
          return;
        }
        onSelectRef.current?.(route.id);
      });
      element.addEventListener('mouseenter', () => {
        if (editRef.current?.drawing) return;
        onHoverRef.current?.({ planId: route.id, stopId: stop.id });
      });
      element.addEventListener('mouseleave', () => {
        onHoverRef.current?.(null);
      });
      const aiAction = stop.order?.order_code
        ? {
            item: orderAttachment(stop.order, route.id),
            askLabel: askCopy.ask,
            dragHint: askCopy.dragHint,
          }
        : undefined;
      return new Marker({ element })
        .setLngLat([stop.location.lng, stop.location.lat])
        .setPopup(
          new Popup({ offset: 20, closeButton: false }).setDOMContent(
            popupContent(
              `${route.label} · Điểm ${index + 1}`,
              stop.order?.delivery_address ?? 'Chưa có địa chỉ',
              [
                stop.order?.order_code ? `Đơn ${stop.order.order_code}` : null,
                route.driverName ? `TX ${route.driverName}` : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Điểm giao hàng',
              aiAction,
            ),
          ),
        )
        .addTo(map);
    });
    stopMarkers.current = markers;
    return () => {
      markers.forEach((marker) => marker.remove());
      stopMarkers.current = [];
    };
  }, [askCopy.ask, askCopy.dragHint, map, route, showDeliveryStops]);

  useEffect(() => {
    stopMarkers.current.forEach((marker, index) => {
      const element = marker.getElement();
      const pin = markerPin(element);
      const isStopHighlighted = route.stops[index].id === highlightedStopId;
      const isStopSelected = editControls?.selectedIds.has(route.stops[index].id);
      const editable = editControls?.editableIds.has(route.stops[index].id);
      const emphasized = isStopHighlighted || isStopSelected;
      if (editable || isStopSelected) pin.setAttribute('aria-pressed', String(Boolean(isStopSelected)));
      else pin.removeAttribute('aria-pressed');
      pin.style.cursor = editControls?.drawing ? 'crosshair' : editable ? 'grab' : 'pointer';
      pin.style.touchAction = editable && !editControls?.drawing ? 'none' : '';
      element.style.zIndex = emphasized ? '35' : isSelected ? '20' : '10';
      pin.style.opacity = hasSelection && !isSelected && !emphasized ? '0.35' : '1';
      pin.style.transform = emphasized ? 'scale(1.38)' : isSelected ? 'scale(1.12)' : 'scale(1)';
      pin.style.outline = emphasized ? '2px solid #0f172a' : '';
      pin.style.outlineOffset = emphasized ? '2px' : '';
      pin.style.boxShadow = emphasized
        ? `0 0 0 7px ${route.color}4d, 0 0 0 2.5px #ffffff, 0 8px 22px rgb(15 23 42 / 38%)`
        : isSelected
          ? `0 0 0 3px ${route.color}33, 0 6px 18px rgb(15 23 42 / 32%)`
          : '0 4px 14px rgb(15 23 42 / 24%)';
    });
  }, [map, route, isSelected, hasSelection, highlightedStopId, showDeliveryStops, editControls]);

  // 3. Initialize Source, luminous glow Layer, casing, line Layer, and wider transparent hit Layer
  useEffect(() => {
    if (!map.getStyle()) return;
    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [],
        },
      });
    }

    if (!map.getLayer(glowLayerId)) {
      map.addLayer({
        id: glowLayerId,
        type: 'line',
        source: sourceId,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': route.color,
          'line-width': 20,
          'line-blur': 9,
          'line-opacity': 0,
        },
      });
    }

    if (!map.getLayer(casingLayerId)) {
      map.addLayer({
        id: casingLayerId,
        type: 'line',
        source: sourceId,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 },
      });
    }

    if (!map.getLayer(layerId)) {
      map.addLayer({
        id: layerId,
        type: 'line',
        source: sourceId,
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': route.color,
          'line-width': 5,
          'line-opacity': 0.88,
        },
      });
    }

    ensureRouteDirectionArrowImage(map);
    if (!map.getLayer(arrowLayerId) && map.hasImage(ROUTE_ARROW_IMAGE_ID)) {
      map.addLayer({
        id: arrowLayerId,
        type: 'symbol',
        source: sourceId,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 60,
          'icon-image': ROUTE_ARROW_IMAGE_ID,
          'icon-size': 0.72,
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-keep-upright': false,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          visibility: 'visible',
        },
        paint: {
          'icon-opacity': 0.95,
        },
      });
    }

    if (!map.getLayer(hitLayerId)) {
      map.addLayer({
        id: hitLayerId,
        type: 'line',
        source: sourceId,
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': route.color,
          'line-width': 20,
          'line-opacity': 0,
        },
      });
    }

    const handleClick = (event: MapMouseEvent) => {
      if (editRef.current?.drawing || (event.originalEvent.target as Element | null)?.closest('[data-dispatch-map-stop]')) return;
      onSelectRef.current?.(route.id);
    };
    const handleMouseEnter = () => {
      if (editRef.current?.drawing) return;
      map.getCanvas().style.cursor = 'pointer';
      onHoverRef.current?.({ planId: route.id });
    };
    const handleMouseLeave = () => {
      if (editRef.current?.drawing) return;
      map.getCanvas().style.cursor = '';
      onHoverRef.current?.(null);
    };

    map.on('click', hitLayerId, handleClick);
    map.on('mouseenter', hitLayerId, handleMouseEnter);
    map.on('mouseleave', hitLayerId, handleMouseLeave);

    return () => {
      if (!map.getStyle()) return;
      map.off('click', hitLayerId, handleClick);
      map.off('mouseenter', hitLayerId, handleMouseEnter);
      map.off('mouseleave', hitLayerId, handleMouseLeave);
      map.getCanvas().style.cursor = '';

      if (map.getLayer(hitLayerId)) {
        map.removeLayer(hitLayerId);
      }
      if (map.getLayer(arrowLayerId)) {
        map.removeLayer(arrowLayerId);
      }
      if (map.getLayer(layerId)) {
        map.removeLayer(layerId);
      }
      if (map.getLayer(casingLayerId)) {
        map.removeLayer(casingLayerId);
      }
      if (map.getLayer(glowLayerId)) {
        map.removeLayer(glowLayerId);
      }
      if (map.getSource(sourceId)) {
        map.removeSource(sourceId);
      }
    };
  }, [map, styleVersion, sourceId, glowLayerId, layerId, casingLayerId, arrowLayerId, hitLayerId, route.id, route.color]);

  // 4. Update color, glow, width & opacity when route.color or selection/hover changes
  useEffect(() => {
    if (!map.getStyle() || !map.getLayer(layerId)) return;
    map.setPaintProperty(layerId, 'line-color', route.color);
    map.setPaintProperty(layerId, 'line-width', dropTarget ? 10 : isSelected ? 7.5 : dropCandidate ? 6 : hasSelection ? 3.5 : 5);
    map.setPaintProperty(layerId, 'line-opacity', dropTarget || isSelected || dropCandidate ? 1 : hasSelection ? 0.28 : 0.88);
    if (map.getLayer(glowLayerId)) {
      map.setPaintProperty(glowLayerId, 'line-color', route.color);
      map.setPaintProperty(glowLayerId, 'line-width', isSelected ? 22 : 16);
      map.setPaintProperty(glowLayerId, 'line-opacity', isSelected ? 0.45 : 0);
    }
    if (map.getLayer(casingLayerId)) {
      map.setPaintProperty(casingLayerId, 'line-width', dropTarget ? 14 : isSelected ? 11.5 : dropCandidate ? 10 : hasSelection ? 5.5 : 8);
      map.setPaintProperty(casingLayerId, 'line-opacity', isSelected || dropCandidate ? 0.96 : hasSelection ? 0.28 : 0.9);
    }
    if (map.getLayer(arrowLayerId)) {
      map.setLayoutProperty(arrowLayerId, 'visibility', showRouteDirection ? 'visible' : 'none');
      map.setLayoutProperty(arrowLayerId, 'icon-size', isSelected ? 0.88 : hasSelection ? 0.62 : 0.72);
      map.setPaintProperty(arrowLayerId, 'icon-opacity', isSelected ? 1 : hasSelection ? 0.3 : 0.95);
    }
    if (isSelected) {
      if (map.getLayer(glowLayerId)) map.moveLayer(glowLayerId);
      if (map.getLayer(casingLayerId)) map.moveLayer(casingLayerId);
      map.moveLayer(layerId);
      if (map.getLayer(arrowLayerId)) map.moveLayer(arrowLayerId);
      if (map.getLayer(hitLayerId)) map.moveLayer(hitLayerId);
    }
  }, [map, styleVersion, glowLayerId, layerId, casingLayerId, arrowLayerId, hitLayerId, route.color, isSelected, hasSelection, showRouteDirection, dropTarget, dropCandidate]);

  // 5. Update GeoJSON using street coordinates or straight-line fallback
  useEffect(() => {
    if (!map.getStyle()) return;
    const source = map.getSource(sourceId) as GeoJSONSource | undefined;
    if (!source) return;

    const streetCoordinates = measuredCoordinates ?? (!road.error && road.coordinates.length > 1 ? road.coordinates : undefined);
    const coordinates: [number, number][] = streetCoordinates ?? points.map((point) => [point.lng, point.lat]);

    const geojson = {
      type: 'FeatureCollection' as const,
      features: coordinates.length > 1
        ? [{
          type: 'Feature' as const,
          properties: {
            planId: route.id,
          },
          geometry: {
            type: 'LineString' as const,
            coordinates,
          },
        }]
        : [],
    };

    source.setData(geojson);
    if (map.getLayer(layerId)) {
      map.setPaintProperty(layerId, 'line-dasharray', streetCoordinates ? [1, 0] : [2, 2]);
    }
  }, [map, styleVersion, sourceId, layerId, route.id, measuredCoordinates, points, road.coordinates, road.error]);

  return null;
}
export default function RouteMapInner({
  depot,
  depots,
  overviewRoutes = EMPTY_OVERVIEW_ROUTES,
  showPlanDetails = false,
  isPlansOpen = false,
  selectedOverviewRouteId = null,
  highlightedPlan,
  filterKey = '',
  showDeliveryStops = true,
  onSelectOverviewRoute,
  onHoverOverviewPlan,
  fleetDrivers = EMPTY_FLEET_DRIVERS,
  fleetOrigin,
  driver,
  driverName,
  driverVehicle,
  trackingSignal = 'waiting',
  editControls,
  dropTarget,
  dropCandidatePlanIds,
  focusRequest,
}: RouteMapProps) {
  const { locale, t } = useLocale();
  const askCopy = useAskAiCopy();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const driverMarkerRef = useRef<Marker | null>(null);
  const fleetMarkersRef = useRef<Map<string, { marker: Marker; animationFrame: number | null; displayed: [number, number] }>>(new Map());
  const driverAnimationFrameRef = useRef<number | null>(null);
  const displayedDriverRef = useRef<[number, number] | null>(null);
  const styleReadyRef = useRef(false);
  const framedViewRef = useRef('');
  const [readyMap, setReadyMap] = useState<MapLibreMap | null>(null);
  const [mapError, setMapError] = useState('');
  const [basemap, setBasemap] = useState<MapBasemapId>('streets');
  const [showRouteDirection, setShowRouteDirection] = useState(true);
  const [styleVersion, setStyleVersion] = useState(0);
  const appliedBasemapRef = useRef<MapBasemapId>('streets');
  const translateRef = useRef(t);
  useEffect(() => {
    translateRef.current = t;
  }, [t]);
  const mapKey = process.env.NEXT_PUBLIC_GOONG_MAP_KEY;
  const firstFleetDriver = fleetOrigin ?? fleetDrivers[0];
  const firstOverviewDepot = overviewRoutes[0]?.depot;
  const hasMapOrigin = Boolean(depot) || Boolean(firstFleetDriver) || Boolean(firstOverviewDepot);
  const initialCenterRef = useRef<[number, number] | null>(null);

  useEffect(() => {
    if (depot) {
      initialCenterRef.current = [depot.lng, depot.lat];
    } else if (firstFleetDriver) {
      initialCenterRef.current = [firstFleetDriver.position[1], firstFleetDriver.position[0]];
    } else if (firstOverviewDepot) {
      initialCenterRef.current = [firstOverviewDepot.lng, firstOverviewDepot.lat];
    } else {
      initialCenterRef.current = null;
    }
  }, [depot, firstFleetDriver, firstOverviewDepot]);
  useEffect(() => {
    const initialCenter = initialCenterRef.current;
    if (!containerRef.current || mapRef.current || !mapKey || !hasMapOrigin || !initialCenter) return;
    styleReadyRef.current = false;
    framedViewRef.current = '';
    const map = new MapLibreMap({
      container: containerRef.current,
      style: resolveBasemapStyle(appliedBasemapRef.current, mapKey),
      center: initialCenter, zoom: 13, attributionControl: false,
    });
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new AttributionControl({ compact: true, customAttribution: '© Goong' }), 'bottom-right');
    map.on('style.load', () => {
      styleReadyRef.current = true;
      ensureRouteDirectionArrowImage(map);
      setMapError('');
      setReadyMap(map);
      setStyleVersion((version) => version + 1);
    });
    map.on('styleimagemissing', (e) => {
      if (!e.id || map.hasImage(e.id)) return;
      map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });

    map.on('remove', () => setReadyMap((current) => current === map ? null : current));
    map.on('load', () => {
      styleReadyRef.current = true;
      setMapError('');
    });
    map.on('error', (e) => {
      if ('sourceId' in e && e.sourceId === TRAFFIC_LAYER_ID) return;
      if ('name' in e.error && e.error.name === 'AbortError') return;
      console.warn('[Dispatch map] MapLibre reported a map error', {
        basemap: appliedBasemapRef.current,
        status: 'status' in e.error ? e.error.status : undefined,
      });
      setMapError(
        appliedBasemapRef.current === 'osm'
          ? translateRef.current('Không tải được nền bản đồ OpenStreetMap. Kiểm tra kết nối mạng hoặc chuyển sang nền khác.')
          : translateRef.current('Không tải được nền bản đồ Goong. Kiểm tra Map Key và kết nối mạng.'),
      );
    });
    mapRef.current = map;
    const resize = new ResizeObserver(() => map.resize());
    resize.observe(containerRef.current);
    const fleetMarkers = fleetMarkersRef.current;
    return () => {
      resize.disconnect();
      styleReadyRef.current = false;
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      if (driverAnimationFrameRef.current !== null) {
        window.cancelAnimationFrame(driverAnimationFrameRef.current);
        driverAnimationFrameRef.current = null;
      }
      driverMarkerRef.current?.remove();
      driverMarkerRef.current = null;
      fleetMarkers.forEach((entry) => {
        if (entry.animationFrame !== null) {
          window.cancelAnimationFrame(entry.animationFrame);
        }
        entry.marker.remove();
      });
      fleetMarkers.clear();
      displayedDriverRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [hasMapOrigin, mapKey]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapKey || appliedBasemapRef.current === basemap) return;
    appliedBasemapRef.current = basemap;
    styleReadyRef.current = false;
    setMapError('');
    map.setStyle(resolveBasemapStyle(basemap, mapKey));
  }, [basemap, mapKey]);

  // Static depot + delivery stop markers & camera bounds (supports both single selected plan and multi-plan overview)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];

    if (overviewRoutes.length > 0) {
      const selectedRoute = selectedOverviewRouteId
        ? overviewRoutes.find((item) => item.id === selectedOverviewRouteId)
        : undefined;
      const bounds = new LngLatBounds();
      const uniqueDepots = new Map<string, DispatchDepot>();

      for (const item of overviewRoutes) {
        const isSelected = selectedRoute?.id === item.id;
        const depotKey = `${item.depot.lat.toFixed(5)}:${item.depot.lng.toFixed(5)}`;
        if ((!filterKey || item.warehouseId) && !uniqueDepots.has(depotKey)) {
          uniqueDepots.set(depotKey, item.depot);
        }
        if (!selectedRoute || isSelected) {
          if (!filterKey || item.warehouseId) bounds.extend([item.depot.lng, item.depot.lat]);
          for (const stop of item.stops) bounds.extend([stop.location.lng, stop.location.lat]);
        }
      }
      if (!filterKey && depots && depots.length > 0) {
        for (const extraDepot of depots) {
          const depotKey = `${extraDepot.lat.toFixed(5)}:${extraDepot.lng.toFixed(5)}`;
          if (!uniqueDepots.has(depotKey)) {
            uniqueDepots.set(depotKey, extraDepot);
          }
        }
      }

      const depotMarkers: Marker[] = [];
      for (const uniqueDepot of uniqueDepots.values()) {
        depotMarkers.push(
          new Marker({ element: markerElement('K', 'depot') })
            .setLngLat([uniqueDepot.lng, uniqueDepot.lat])
            .setPopup(
              new Popup({ offset: 22, closeButton: false }).setDOMContent(
                popupContent(uniqueDepot.name, uniqueDepot.address, t('Kho xuất phát')),
              ),
            )
            .addTo(map),
        );
      }

      markersRef.current = depotMarkers;
      if (!bounds.isEmpty()) {
        const view = JSON.stringify([filterKey, selectedOverviewRouteId, showPlanDetails, bounds.toArray()]);
        const frame = () => {
          if (framedViewRef.current === view) return;
          framedViewRef.current = view;
          map.resize();
          const padding = selectedRoute && showPlanDetails && map.getContainer().clientWidth >= 640
            ? { top: 64, left: 56, bottom: 56, right: 440 }
            : { top: 56, left: 40, bottom: 40, right: 40 };
          map.fitBounds(bounds, { padding, maxZoom: 15, duration: 550 });
        };
        if (styleReadyRef.current || map.loaded()) frame();
        else map.once('load', frame);
        return () => {
          map.off('load', frame);
        };
      }
      return;
    }

    if (filterKey) {
      framedViewRef.current = '';
      map.stop();
      return;
    }

    // No plan to show yet: render all active tenant depots (falling back to single default depot).
    const idleDepots = new Map<string, DispatchDepot>();
    if (depots && depots.length > 0) {
      for (const d of depots) {
        idleDepots.set(`${d.lat.toFixed(5)}:${d.lng.toFixed(5)}`, d);
      }
    } else if (depot) {
      idleDepots.set(`${depot.lat.toFixed(5)}:${depot.lng.toFixed(5)}`, depot);
    }
    if (idleDepots.size === 0) return;

    const depotList = Array.from(idleDepots.values());
    markersRef.current = depotList.map((d) =>
      new Marker({ element: markerElement('K', 'depot') })
        .setLngLat([d.lng, d.lat])
        .setPopup(
          new Popup({ offset: 22, closeButton: false }).setDOMContent(
            popupContent(d.name, d.address, t('Kho xuất phát')),
          ),
        )
        .addTo(map),
    );

    const view = JSON.stringify(depotList.map((d) => [d.lng, d.lat]));
    const frame = () => {
      if (framedViewRef.current === view) return;
      framedViewRef.current = view;
      if (depotList.length === 1) {
        map.easeTo({ center: [depotList[0].lng, depotList[0].lat], zoom: 15, duration: 450 });
      } else {
        const bounds = new LngLatBounds();
        for (const d of depotList) bounds.extend([d.lng, d.lat]);
        map.fitBounds(bounds, { padding: { top: 64, left: 64, bottom: 64, right: 64 }, maxZoom: 15, duration: 450 });
      }
    };
    if (styleReadyRef.current || map.loaded()) frame(); else map.once('load', frame);
    return () => { map.off('load', frame); };
  }, [depot, depots, filterKey, overviewRoutes, selectedOverviewRouteId, showPlanDetails, t]);

  useMapFocusCamera(readyMap, focusRequest, overviewRoutes, Boolean(selectedOverviewRouteId) && showPlanDetails);

  // Smooth real-time driver marker update (runs every second on SSE location_update)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!driver || !Number.isFinite(driver[0]) || !Number.isFinite(driver[1])) {
      if (driverAnimationFrameRef.current !== null) {
        window.cancelAnimationFrame(driverAnimationFrameRef.current);
        driverAnimationFrameRef.current = null;
      }
      driverMarkerRef.current?.remove();
      driverMarkerRef.current = null;
      displayedDriverRef.current = null;
      return;
    }
    const [lat, lng] = driver;
    const popup = popupContent(
      driverName || t("Vị trí tài xế"),
      `${driverVehicle ? `${driverVehicle} · ` : ''}Toạ độ ${lat.toFixed(5)}, ${lng.toFixed(5)}`,
      trackingSignal === 'live' ? 'GPS trực tiếp từ ứng dụng tài xế' : 'Vị trí gần nhất nhận từ tài xế',
    );
    if (!driverMarkerRef.current) {
      driverMarkerRef.current = new Marker({ element: markerElement('TX', 'driver', trackingSignal) })
        .setLngLat([lng, lat])
        .setPopup(new Popup({ offset: 22, closeButton: false }).setDOMContent(popup))
        .addTo(map);
      displayedDriverRef.current = [lng, lat];
    } else {
      driverMarkerRef.current.getPopup()?.setDOMContent(popup);
      if (driverAnimationFrameRef.current !== null) {
        window.cancelAnimationFrame(driverAnimationFrameRef.current);
      }

      const target: [number, number] = [lng, lat];
      const currentLngLat = driverMarkerRef.current.getLngLat();
      const from = displayedDriverRef.current ?? [currentLngLat.lng, currentLngLat.lat];
      driverAnimationFrameRef.current = animateLngLat(
        from,
        target,
        (position) => {
          driverMarkerRef.current?.setLngLat(position);
          displayedDriverRef.current = position;
        },
        () => {
          driverAnimationFrameRef.current = null;
        },
      );
    }
  }, [driver, driverName, driverVehicle, trackingSignal, hasMapOrigin, t]);

  // Real-time markers for all streaming drivers in the tenant fleet
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const entries = fleetMarkersRef.current;
    const activeIds = new Set<string>();

    for (const item of fleetDrivers) {
      const [lat, lng] = item.position;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      activeIds.add(item.id);
      const signal = item.signal ?? 'live';
      const popup = popupContent(
        item.name || t("Tài xế"),
        `${item.vehicle ? `${item.vehicle} · ` : ''}Toạ độ ${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        signal === 'live' ? 'GPS trực tiếp từ ứng dụng tài xế' : 'Vị trí gần nhất nhận từ tài xế',
      );
      const existing = entries.get(item.id);
      if (!existing) {
        const marker = new Marker({ element: markerElement('TX', 'driver', signal) })
          .setLngLat([lng, lat])
          .setPopup(new Popup({ offset: 22, closeButton: false }).setDOMContent(popup))
          .addTo(map);
        entries.set(item.id, { marker, animationFrame: null, displayed: [lng, lat] });
      } else {
        existing.marker.getPopup()?.setDOMContent(popup);
        const el = markerPin(existing.marker.getElement());
        el.style.background = signal === 'live' ? '#059669' : '#64748b';
        el.style.boxShadow = signal === 'live'
          ? '0 0 0 6px rgb(5 150 105 / 26%), 0 6px 18px rgb(15 23 42 / 34%)'
          : '0 6px 18px rgb(15 23 42 / 30%)';

        if (existing.animationFrame !== null) {
          window.cancelAnimationFrame(existing.animationFrame);
        }
        const target: [number, number] = [lng, lat];
        const currentLngLat = existing.marker.getLngLat();
        const from = existing.displayed ?? [currentLngLat.lng, currentLngLat.lat];
        if (from[0] !== target[0] || from[1] !== target[1]) {
          existing.animationFrame = animateLngLat(
            from,
            target,
            (position) => {
              existing.marker.setLngLat(position);
              existing.displayed = position;
            },
            () => {
              existing.animationFrame = null;
            },
          );
        } else {
          existing.animationFrame = null;
        }
      }
    }

    for (const [id, existing] of entries.entries()) {
      if (!activeIds.has(id)) {
        if (existing.animationFrame !== null) {
          window.cancelAnimationFrame(existing.animationFrame);
        }
        existing.marker.remove();
        entries.delete(id);
      }
    }
  }, [fleetDrivers, hasMapOrigin, t]);

  const [lingeringHighlight, setLingeringHighlight] = useState<MapPlanHighlight | null>(null);
  const cardHoveredRef = useRef(false);
  const lingerTimerRef = useRef<number | null>(null);

  const clearLingerTimer = useCallback(() => {
    if (lingerTimerRef.current !== null) {
      window.clearTimeout(lingerTimerRef.current);
      lingerTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearLingerTimer(), [clearLingerTimer]);

  const handleMapHover = useCallback(
    (next: MapPlanHighlight | null) => {
      onHoverOverviewPlan?.(next);
      clearLingerTimer();
      if (next) {
        setLingeringHighlight(next);
      } else if (!cardHoveredRef.current) {
        lingerTimerRef.current = window.setTimeout(() => setLingeringHighlight(null), 2600);
      }
    },
    [clearLingerTimer, onHoverOverviewPlan],
  );

  const selectedOverviewRoute = selectedOverviewRouteId
    ? overviewRoutes.find((item) => item.id === selectedOverviewRouteId)
    : undefined;

  const effectiveHighlight = highlightedPlan
    ?? (lingeringHighlight && overviewRoutes.some((item) => item.id === lingeringHighlight.planId) ? lingeringHighlight : null);
  const activeRoute = (effectiveHighlight?.planId
    ? overviewRoutes.find((item) => item.id === effectiveHighlight.planId)
    : undefined) ?? selectedOverviewRoute;

  const activeRouteAttachment = useMemo<AssistantAttachment | null>(
    () =>
      activeRoute
        ? {
            type: 'route',
            id: activeRoute.id,
            code: activeRoute.label,
            label: `${activeRoute.stops.length} ${t('điểm giao')}${activeRoute.driverName ? ` · ${activeRoute.driverName}` : ''}`,
            plan_id: activeRoute.id,
          }
        : null,
    [activeRoute, t],
  );

  const selectedStopAttachments = useMemo<AssistantAttachment[]>(() => {
    if (!editControls || editControls.selectedIds.size === 0) return [];
    const items: AssistantAttachment[] = [];
    for (const route of overviewRoutes) {
      for (const stop of route.stops) {
        if (editControls.selectedIds.has(stop.id) && stop.order?.order_code) {
          items.push(orderAttachment(stop.order, route.id));
          if (items.length >= MAX_ASSISTANT_ATTACHMENTS) return items;
        }
      }
    }
    return items;
  }, [editControls, overviewRoutes]);

  const activeStopAttachment = useMemo<AssistantAttachment | null>(() => {
    if (!effectiveHighlight?.stopId || !activeRoute) return null;
    const stop = activeRoute.stops.find((item) => item.id === effectiveHighlight.stopId);
    return stop?.order?.order_code ? orderAttachment(stop.order, activeRoute.id) : null;
  }, [activeRoute, effectiveHighlight]);
  const layerStops = useMemo(
    () => selectedOverviewRoute?.stops.map((stop) => stop.location) ?? [],
    [selectedOverviewRoute],
  );
  const noMatchingRoutes = Boolean(filterKey) && overviewRoutes.length === 0;
  if (!hasMapOrigin) return <div className="flex h-full items-center justify-center bg-slate-50 px-6 text-center"><div className="max-w-sm"><MapPinned className="mx-auto text-blue-700" size={28} /><p role="status" className="mt-4 font-semibold text-slate-900">{noMatchingRoutes ? t('Không có tuyến phù hợp với bộ lọc.') : t('Chưa có kho xuất phát')}</p>{!noMatchingRoutes && <p className="mt-1 text-sm leading-6 text-slate-600">{t('Chọn đơn hoặc thiết lập kho mặc định để bắt đầu lập tuyến.')}</p>}</div></div>;
  if (!mapKey) return <div role="alert" className="flex h-full items-center justify-center bg-slate-100 px-6 text-center text-sm text-rose-700">{t("Chưa cấu hình NEXT_PUBLIC_GOONG_MAP_KEY cho Web Admin.")}</div>;

  function retryBasemap() {
    const map = mapRef.current;
    if (!map || !mapKey) return;
    styleReadyRef.current = false;
    setMapError('');
    map.setStyle(resolveBasemapStyle(appliedBasemapRef.current, mapKey), { diff: false });
  }

  const totalOverviewStops = overviewRoutes.reduce((sum, item) => sum + item.stops.length, 0);
  const isOverviewMode = overviewRoutes.length > 0;

  return <div className="relative isolate h-full w-full overflow-hidden bg-slate-100">
    <div
      ref={containerRef}
      className="h-full w-full"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      aria-label={t("Bản đồ điều phối theo đường phố")}
    />
    {mapError && (
      <div className="absolute left-2 right-16 top-2 z-10 max-w-sm rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-900 shadow-sm sm:left-3">
        <p role="status">{mapError}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={retryBasemap}
            className="min-h-9 rounded-md border border-slate-300 px-2.5 font-medium hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-700">
            {t('Thử lại')}
          </button>
          {basemap !== 'osm' && (
            <button type="button" onClick={() => setBasemap('osm')}
              className="min-h-9 rounded-md border border-slate-300 px-2.5 font-medium hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-700">
              {t('Đổi sang OpenStreetMap')}
            </button>
          )}
        </div>
      </div>
    )}
    <div
      aria-hidden={isPlansOpen}
      className={`pointer-events-none absolute inset-x-2 bottom-4 z-10 flex items-end justify-between gap-2 transition-all duration-200 sm:inset-x-3 ${
        isPlansOpen ? 'translate-y-2 opacity-0' : 'translate-y-0 opacity-100'
      }`}
    >
      <div
        onPointerEnter={() => {
          cardHoveredRef.current = true;
          clearLingerTimer();
        }}
        onPointerLeave={() => {
          cardHoveredRef.current = false;
          if (!highlightedPlan) {
            clearLingerTimer();
            lingerTimerRef.current = window.setTimeout(() => setLingeringHighlight(null), 800);
          }
        }}
        className={`${isPlansOpen ? 'pointer-events-none' : 'pointer-events-auto'} min-w-0 max-w-xl rounded-xl border border-slate-200/90 bg-white/95 px-3.5 py-2 text-slate-950 shadow-lg backdrop-blur-md`}
      >
        <div className="flex items-center gap-2 text-sm font-semibold tabular-nums">
          <Route className="shrink-0 text-[#17766c]" size={16} aria-hidden="true" />
          {selectedOverviewRoute
            ? `${selectedOverviewRoute.label} · ${selectedOverviewRoute.stops.length} ${t('điểm giao')}`
            : isOverviewMode
              ? `${overviewRoutes.length} ${t('kế hoạch đang hiển thị')}`
              : noMatchingRoutes ? t('Không có tuyến phù hợp với bộ lọc.') : t('Theo dõi đội xe trực tiếp')}
        </div>
        <p className="mt-1 text-xs leading-5 tabular-nums text-slate-600">
          {selectedOverviewRoute
            ? `${selectedOverviewRoute.driverName ? `${selectedOverviewRoute.driverName} · ` : ''}${t('Bấm vào tuyến khác để chuyển hoặc Đóng để xem tất cả')}`
            : isOverviewMode
              ? `${totalOverviewStops} ${t('điểm giao')}${fleetDrivers.length > 0 ? ` · ${fleetDrivers.length} ${t('tài xế trực tuyến')}` : ''} · ${t('Bấm vào tuyến để xem chi tiết')}`
              : noMatchingRoutes ? t('Đổi hoặc xóa bộ lọc để xem tuyến.') : `${fleetDrivers.length} ${t('tài xế đang trực tuyến')}`}
        </p>
        {(activeRouteAttachment || selectedStopAttachments.length > 0 || activeStopAttachment) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2">
            {activeRouteAttachment && (
              <div className="inline-flex min-w-0 items-center gap-1">
                <AskAiChip item={activeRouteAttachment} />
                <AskAiButton items={activeRouteAttachment} className="h-6 px-2 text-[11px]" />
              </div>
            )}
            {selectedStopAttachments.length > 1 ? (
              <div className="inline-flex min-w-0 items-center gap-1">
                <span
                  {...askAiDragProps(selectedStopAttachments)}
                  title={askCopy.dragHint}
                  className="inline-flex min-w-0 cursor-grab select-none items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-slate-950 transition-colors duration-150 hover:border-slate-300 hover:bg-slate-50 active:cursor-grabbing motion-reduce:transition-none"
                >
                  <GripVertical size={12} className="shrink-0 text-slate-500" aria-hidden="true" />
                  <Package size={12} className="shrink-0 text-slate-500" aria-hidden="true" />
                  <span className="truncate">
                    {locale === 'en'
                      ? `${selectedStopAttachments.length} orders (${selectedStopAttachments.slice(0, 2).map((i) => i.code).join(', ')}${selectedStopAttachments.length > 2 ? '…' : ''})`
                      : `${selectedStopAttachments.length} đơn (${selectedStopAttachments.slice(0, 2).map((i) => i.code).join(', ')}${selectedStopAttachments.length > 2 ? '…' : ''})`}
                  </span>
                </span>
                <AskAiButton items={selectedStopAttachments} className="h-6 px-2 text-[11px]" />
              </div>
            ) : selectedStopAttachments.length === 1 ? (
              <div className="inline-flex min-w-0 items-center gap-1">
                <AskAiChip item={selectedStopAttachments[0]} />
                <AskAiButton items={selectedStopAttachments[0]} className="h-6 px-2 text-[11px]" />
              </div>
            ) : activeStopAttachment ? (
              <div className="inline-flex min-w-0 items-center gap-1">
                <AskAiChip item={activeStopAttachment} />
                <AskAiButton items={activeStopAttachment} className="h-6 px-2 text-[11px]" />
              </div>
            ) : null}
          </div>
        )}
      </div>
      {readyMap && <RouteMapLayers
        map={readyMap}
        styleVersion={styleVersion}
        basemap={basemap}
        onBasemapChange={setBasemap}
        showRouteDirection={showRouteDirection}
        onShowRouteDirectionChange={setShowRouteDirection}
        stops={layerStops}
        plannedLegs={EMPTY_LEGS}
        firstStopIndex={0}
        showStopMarkers={showDeliveryStops}
      />}
    </div>
    {readyMap && overviewRoutes.map((overviewRoute) => (
      <OverviewRoadLine
        key={overviewRoute.id}
        map={readyMap}
        styleVersion={styleVersion}
        route={overviewRoute}
        isSelected={(dropTarget?.planId ?? highlightedPlan?.planId ?? selectedOverviewRouteId) === overviewRoute.id}
        hasSelection={Boolean(dropTarget || highlightedPlan || selectedOverviewRoute)}
        showDeliveryStops={showDeliveryStops}
        showRouteDirection={showRouteDirection}
        highlightedStopId={dropTarget?.planId === overviewRoute.id ? dropTarget.stopId : highlightedPlan?.planId === overviewRoute.id ? highlightedPlan.stopId : undefined}
        editControls={editControls}
        dropTarget={dropTarget?.planId === overviewRoute.id}
        dropCandidate={dropCandidatePlanIds?.has(overviewRoute.id)}
        askCopy={askCopy}
        onSelect={onSelectOverviewRoute}
        onHover={handleMapHover}
      />
    ))}
    {readyMap && editControls && <DispatchMapEditing map={readyMap} styleVersion={styleVersion} routes={overviewRoutes} controls={editControls} />}

  </div>;
}
