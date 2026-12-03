import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import type { FeatureCollection, Position } from 'geojson';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import {
  attachEntityToAssistant,
  findAssistantDropTarget,
  MAX_ASSISTANT_ATTACHMENTS,
  notifyAssistantPointerDrag,
  setAssistantDragState,
  type AssistantAttachment,
} from '@/components/assistant/assistant-dnd';
import type { MapOverviewRoute } from '@/domain/entities/routing.entity';
import { useLocale } from '@/i18n/provider';
import { DispatchDragPreview } from './dispatch-drag-preview';

export type MapStopTarget = { planId: string; stopId?: string };
export type MapDraggedOrders = { orderIds: string[]; sourcePlanId: string };
export type MapStopDrop = MapDraggedOrders & { target: MapStopTarget };

export interface DispatchMapEditControls {
  drawing: boolean;
  selectedIds: ReadonlySet<string>;
  editableIds: ReadonlySet<string>;
  onSelection: (ids: ReadonlySet<string>) => void;
  onDrawingEnd: () => void;
  onDragOrders: (orders: MapDraggedOrders | null) => void;
  onDragTarget: (target: MapStopTarget | null) => void;
  getDropError: (drop: MapStopDrop) => string | null;
  onDrop: (drop: MapStopDrop) => void;
}

const SOURCE = 'dispatch-polygon-selection';
const FILL = `${SOURCE}-fill`;
const OUTLINE = `${SOURCE}-outline`;
const VERTICES = `${SOURCE}-vertices`;
type Coordinate = [number, number];

function buildStopAttachments(
  routes: MapOverviewRoute[],
  orderIds: string[],
  fallbackPlanId: string,
): AssistantAttachment[] {
  const stopMap = new Map<string, { id: string; code: string; address?: string; planId: string }>();
  for (const route of routes) {
    for (const stop of route.stops) {
      if (stop.order?.order_code) {
        stopMap.set(stop.id, {
          id: stop.order.id || stop.id,
          code: stop.order.order_code,
          address: stop.order.delivery_address,
          planId: route.id,
        });
      }
    }
  }
  const items: AssistantAttachment[] = [];
  for (const id of orderIds) {
    const found = stopMap.get(id);
    if (!found) continue;
    items.push({
      type: 'order',
      id: found.id,
      code: found.code,
      label: found.address,
      plan_id: found.planId || fallbackPlanId,
    });
    if (items.length >= MAX_ASSISTANT_ATTACHMENTS) break;
  }
  return items;
}

export function DispatchMapEditing({
  map,
  styleVersion,
  routes,
  selectedRouteId,
  controls,
}: {
  map: MapLibreMap;
  styleVersion: number;
  routes: MapOverviewRoute[];
  selectedRouteId?: string | null;
  controls?: DispatchMapEditControls;
}) {
  const { t } = useLocale();
  const latest = useRef({ controls, routes, selectedRouteId, t });
  const [preview, setPreview] = useState<{
    x: number;
    y: number;
    color: string;
    label: string;
    kind: 'order' | 'route';
    overAssistant: boolean;
  } | null>(null);

  useEffect(() => {
    latest.current = { controls, routes, selectedRouteId, t };
  }, [controls, routes, selectedRouteId, t]);

  useEffect(() => {
    if (!controls?.drawing) return;
    const root = map.getContainer();
    const canvas = map.getCanvas();
    const restoreZoom = map.doubleClickZoom.isEnabled();
    const vertices: Coordinate[] = [];
    let press: { x: number; y: number } | null = null;
    map.doubleClickZoom.disable();
    canvas.style.cursor = 'crosshair';
    map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: FILL, type: 'fill', source: SOURCE, paint: { 'fill-color': '#0f766e', 'fill-opacity': 0.2 } });
    map.addLayer({ id: OUTLINE, type: 'line', source: SOURCE, paint: { 'line-color': '#0f766e', 'line-width': 2.5 } });
    map.addLayer({ id: VERTICES, type: 'circle', source: SOURCE, paint: { 'circle-color': '#0f766e', 'circle-radius': 4.5, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    root.dataset.drawingDispatchPolygon = 'true';

    function redraw(next?: Coordinate) {
      const line = next ? [...vertices, next] : vertices;
      const data: FeatureCollection = {
        type: 'FeatureCollection',
        features: vertices.map((point) => ({
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: point },
        })),
      };
      if (line.length >= 3) {
        data.features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...line, line[0]]] } });
      } else if (line.length === 2) {
        data.features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
      }
      map.getSource<GeoJSONSource>(SOURCE)?.setData(data);
    }

    function position(event: MouseEvent): Coordinate {
      const { left, top } = canvas.getBoundingClientRect();
      return map.unproject([event.clientX - left, event.clientY - top]).toArray();
    }

    function onClick(event: MouseEvent) {
      if ((event.target as Element | null)?.closest('.maplibregl-control-container')) return;
      event.stopImmediatePropagation();
      if (event.detail === 0 || (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5)) return;
      const point = position(event);
      const first = vertices[0];
      const closesPolygon = vertices.length >= 3 && (event.detail > 1 || (first && map.project(first).dist(map.project(point)) <= 12));
      if (!closesPolygon) {
        const last = vertices.at(-1);
        if (!last || map.project(last).dist(map.project(point)) > 4) vertices.push(point);
        redraw();
        return;
      }
      const ring: Position[] = [...vertices, vertices[0]];
      const polygon = { type: 'Polygon' as const, coordinates: [ring] };
      const current = latest.current;
      if (!current.controls) return;
      const selected = current.routes.flatMap((route) =>
        route.stops
          .filter((stop) => current.controls?.editableIds.has(stop.id) && booleanPointInPolygon([stop.location.lng, stop.location.lat], polygon))
          .map((stop) => stop.id),
      );
      current.controls.onSelection(new Set(selected));
      current.controls.onDrawingEnd();
    }

    function onDown(event: PointerEvent) { press = { x: event.clientX, y: event.clientY }; }
    function onMove(event: MouseEvent) { redraw(position(event)); }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      latest.current.controls?.onDrawingEnd();
    }
    root.addEventListener('click', onClick, true);
    root.addEventListener('pointerdown', onDown, true);
    root.addEventListener('mousemove', onMove);
    document.addEventListener('keydown', onKey, true);
    return () => {
      delete root.dataset.drawingDispatchPolygon;
      canvas.style.cursor = '';
      if (restoreZoom) map.doubleClickZoom.enable();
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('pointerdown', onDown, true);
      root.removeEventListener('mousemove', onMove);
      document.removeEventListener('keydown', onKey, true);
      if (!map.getStyle()) return;
      for (const layer of [VERTICES, OUTLINE, FILL]) {
        if (map.getLayer(layer)) map.removeLayer(layer);
      }
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [map, styleVersion, controls?.drawing]);

  // Unified pointer drag from the map:
  // - Drag any stop pin or any route polyline directly into the AI assistant (drawer, launcher, or floating dock).
  // - When a stop is editable, dragging onto another route / stop still moves or swaps stops as before.
  useEffect(() => {
    const root = map.getContainer();
    let drag: {
      kind: 'order' | 'route';
      editable: boolean;
      pointerId: number;
      x: number;
      y: number;
      captureEl: HTMLElement;
      active: boolean;
      orderIds: string[];
      sourcePlanId: string;
      attachments: AssistantAttachment[];
      color: string;
      label: string;
    } | null = null;
    let suppressClick = false;
    let restorePan = false;
    let panDisabledEarly = false;
    let lastTarget: MapStopTarget | null = null;

    function getMapRouteTarget(x: number, y: number): MapStopTarget | null {
      if (!drag || !drag.editable) return null;
      const hit = document.elementFromPoint(x, y);
      const row = hit?.closest<HTMLElement>('[data-dispatch-drop-plan]')?.dataset.dispatchDropPlan;
      if (row) return { planId: row };
      if (!hit || !root.contains(hit) || hit.closest('.maplibregl-control-container')) return null;
      const marker = hit.closest<HTMLElement>('[data-dispatch-map-stop]');
      if (marker?.dataset.dispatchMapPlan && !drag.orderIds.includes(marker.dataset.dispatchMapStop ?? '')) {
        return { planId: marker.dataset.dispatchMapPlan, stopId: marker.dataset.dispatchMapStop };
      }
      const layerIds = latest.current.routes.map((route) => `overview-hit-${route.id}`).filter((id) => map.getLayer(id));
      if (layerIds.length === 0) return null;
      const { left, top } = map.getCanvas().getBoundingClientRect();
      const feature = map
        .queryRenderedFeatures([x - left, y - top], { layers: layerIds })
        .find((item) => item.properties?.planId !== drag?.sourcePlanId);
      return feature?.properties?.planId ? { planId: feature.properties.planId } : null;
    }

    function setTarget(target: MapStopTarget | null) {
      if (target?.planId === lastTarget?.planId && target?.stopId === lastTarget?.stopId) return;
      lastTarget = target;
      latest.current.controls?.onDragTarget(target);
    }

    function restoreMapPan() {
      if (restorePan) {
        map.dragPan.enable();
        restorePan = false;
      }
      panDisabledEarly = false;
    }

    function onDown(event: PointerEvent) {
      suppressClick = false;
      if (!event.isPrimary || event.button !== 0) return;
      const { controls: currentControls, routes: currentRoutes, selectedRouteId: activeRouteId, t: tr } = latest.current;
      if (currentControls?.drawing) return;

      const targetEl = event.target as Element | null;
      if (targetEl?.closest('.maplibregl-control-container') || targetEl?.closest('.maplibregl-popup')) return;

      // 1. Pressed on an order stop marker pin on the map
      const pin = targetEl?.closest<HTMLElement>('[data-dispatch-map-stop]');
      const stopId = pin?.dataset.dispatchMapStop;
      if (pin && stopId) {
        const route = currentRoutes.find((item) => item.id === pin.dataset.dispatchMapPlan);
        if (!route) return;
        const editable = Boolean(currentControls?.editableIds.has(stopId));
        const orderIds = editable && currentControls?.selectedIds.has(stopId) ? [...currentControls.selectedIds] : [stopId];
        const attachments = buildStopAttachments(currentRoutes, orderIds, route.id);
        if (!editable && attachments.length === 0) return;
        event.stopPropagation();
        drag = {
          kind: 'order',
          editable,
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          captureEl: pin,
          active: false,
          orderIds,
          sourcePlanId: route.id,
          attachments,
          color: route.color,
          label:
            orderIds.length > 1
              ? `${orderIds.length} ${tr('đơn hàng')}`
              : route.stops.find((stop) => stop.id === stopId)?.order?.order_code ?? tr('Điểm giao hàng'),
        };
        return;
      }

      // 2. Pressed directly on a route polyline on the WebGL map canvas
      const canvas = map.getCanvas();
      if (targetEl !== canvas || !map.getStyle()) return;
      const layerIds = currentRoutes.map((route) => `overview-hit-${route.id}`).filter((id) => map.getLayer(id));
      if (layerIds.length === 0) return;
      const { left, top } = canvas.getBoundingClientRect();
      const features = map.queryRenderedFeatures([event.clientX - left, event.clientY - top], { layers: layerIds });
      if (features.length === 0) return;
      const preferred = (activeRouteId ? features.find((item) => item.properties?.planId === activeRouteId) : undefined) ?? features[0];
      const planId = preferred?.properties?.planId as string | undefined;
      const route = planId ? currentRoutes.find((item) => item.id === planId) : undefined;
      if (!route) return;

      // Disable map panning before MapLibre's mousedown handler fires so dragging a route never pans the map;
      // if the user releases without dragging, pointerup re-enables dragPan and lets normal click select the route.
      restorePan = map.dragPan.isEnabled();
      if (restorePan) {
        map.dragPan.disable();
        panDisabledEarly = true;
      }
      const routeAttachment: AssistantAttachment = {
        type: 'route',
        id: route.id,
        code: route.label,
        label: `${route.stops.length} ${tr('điểm giao')}${route.driverName ? ` · ${route.driverName}` : ''}`,
        plan_id: route.id,
      };
      drag = {
        kind: 'route',
        editable: false,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        captureEl: canvas,
        active: false,
        orderIds: [],
        sourcePlanId: route.id,
        attachments: [routeAttachment],
        color: route.color,
        label: route.label,
      };
    }

    function onMove(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
        drag.active = true;
        if (!panDisabledEarly) {
          restorePan = map.dragPan.isEnabled();
          if (restorePan) map.dragPan.disable();
        }
        map.stop();
        try {
          drag.captureEl.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic or detached pointers can safely continue via document listeners.
        }
        document.body.style.cursor = 'grabbing';
        if (drag.kind === 'order') {
          drag.captureEl.dataset.dispatchDragging = 'true';
        }
        if (drag.editable) {
          latest.current.controls?.onDragOrders({ orderIds: drag.orderIds, sourcePlanId: drag.sourcePlanId });
        }
        if (drag.attachments.length > 0) {
          setAssistantDragState(true, drag.attachments[0]);
        }
      }

      notifyAssistantPointerDrag({ x: event.clientX, y: event.clientY });
      const overAssistant = drag.attachments.length > 0 && Boolean(findAssistantDropTarget(event.clientX, event.clientY));
      setPreview({
        x: event.clientX,
        y: event.clientY,
        color: drag.color,
        label: drag.label,
        kind: drag.kind,
        overAssistant,
      });

      if (drag.editable && latest.current.controls) {
        if (overAssistant) {
          setTarget(null);
        } else {
          const target = getMapRouteTarget(event.clientX, event.clientY);
          setTarget(target && !latest.current.controls.getDropError({ ...drag, target }) ? target : null);
        }
      }
    }

    function clearDrag() {
      if (!drag?.active) {
        restoreMapPan();
        drag = null;
        return;
      }
      if (drag.kind === 'order') {
        delete drag.captureEl.dataset.dispatchDragging;
      }
      document.body.style.cursor = '';
      restoreMapPan();
      const hadAttachments = drag.attachments.length > 0;
      const wasEditable = drag.editable;
      drag = null;
      suppressClick = true;
      window.setTimeout(() => {
        suppressClick = false;
      }, 0);
      setPreview(null);
      if (wasEditable) {
        setTarget(null);
        latest.current.controls?.onDragOrders(null);
      }
      if (hadAttachments) {
        setAssistantDragState(false);
      }
    }

    function onUp(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const active = drag;
      if (!active.active) {
        clearDrag();
        return;
      }
      // Check assistant drop target BEFORE clearDrag() hides the floating drop dock.
      const droppedOnAssistant = active.attachments.length > 0 && Boolean(findAssistantDropTarget(event.clientX, event.clientY));
      const mapTarget = !droppedOnAssistant && active.editable && latest.current.controls ? getMapRouteTarget(event.clientX, event.clientY) : null;
      clearDrag();

      if (droppedOnAssistant) {
        attachEntityToAssistant(active.attachments, { open: true });
        return;
      }
      if (mapTarget && latest.current.controls) {
        latest.current.controls.onDrop({ orderIds: active.orderIds, sourcePlanId: active.sourcePlanId, target: mapTarget });
      }
    }

    function onCancel(event: PointerEvent) {
      if (drag?.pointerId === event.pointerId) clearDrag();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !drag?.active) return;
      event.preventDefault();
      clearDrag();
    }
    function onClick(event: MouseEvent) {
      if (!suppressClick || event.detail === 0) return;
      suppressClick = false;
      event.stopImmediatePropagation();
    }

    root.addEventListener('pointerdown', onDown, true);
    root.addEventListener('click', onClick, true);
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onCancel, true);
    root.addEventListener('lostpointercapture', onCancel, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      clearDrag();
      root.removeEventListener('pointerdown', onDown, true);
      root.removeEventListener('click', onClick, true);
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onCancel, true);
      root.removeEventListener('lostpointercapture', onCancel, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [map]);

  return preview && <DispatchDragPreview {...preview} />;
}
