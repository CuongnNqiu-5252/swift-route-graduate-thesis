import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import type { FeatureCollection, Polygon } from 'geojson';
import { Marker, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import {
  attachEntityToAssistant,
  findAssistantDropTarget,
  notifyAssistantPointerDrag,
  setAssistantDragState,
  type AssistantAttachment,
} from '@/components/assistant/assistant-dnd';
import type { MapOverviewRoute } from '@/domain/entities/routing.entity';
import { useLocale } from '@/i18n/provider';
import { DispatchDragPreview } from './dispatch-drag-preview';
import { buildStopAttachments } from './dispatch-stop-attachments';

export type MapStopTarget = { planId: string; stopId?: string };
export type MapDraggedOrders = { orderIds: string[]; sourcePlanId: string };
export type MapStopDrop = MapDraggedOrders & { target: MapStopTarget };
export type MapSelectionArea = { polygon: Polygon; orderIds: string[] };

export interface DispatchMapEditControls {
  drawing: boolean;
  areas: readonly MapSelectionArea[];
  selectedIds: ReadonlySet<string>;
  editableIds: ReadonlySet<string>;
  onSelection: (ids: ReadonlySet<string>) => void;
  onAreaSelection: (area: MapSelectionArea) => void;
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
const AREA_COLOR = '#0f766e';
const FINISH_BUTTON = '[data-dispatch-finish-area]';
type Coordinate = [number, number];

function drawAreas(map: MapLibreMap, areas: readonly MapSelectionArea[], vertices: Coordinate[], cursor?: Coordinate) {
  const data: FeatureCollection = { type: 'FeatureCollection', features: [] };
  for (const { polygon } of areas) {
    data.features.push({ type: 'Feature', properties: {}, geometry: polygon });
    for (const point of polygon.coordinates[0].slice(0, -1)) {
      data.features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: point } });
    }
  }
  for (const point of vertices) {
    data.features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: point } });
  }
  const line = cursor ? [...vertices, cursor] : vertices;
  if (line.length >= 3) {
    data.features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...line, line[0]]] } });
  } else if (line.length === 2) {
    data.features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
  }
  map.getSource<GeoJSONSource>(SOURCE)?.setData(data);
}

function canvasPoint(canvas: HTMLCanvasElement, event: MouseEvent): Coordinate {
  const { left, top } = canvas.getBoundingClientRect();
  return [event.clientX - left, event.clientY - top];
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
  const draftVertices = useRef<Coordinate[]>([]);
  const showAreas = Boolean(controls?.drawing || controls?.areas.length);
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
    if (!showAreas) return;
    map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: FILL, type: 'fill', source: SOURCE, paint: { 'fill-color': AREA_COLOR, 'fill-opacity': 0.16 } });
    map.addLayer({ id: OUTLINE, type: 'line', source: SOURCE, paint: { 'line-color': AREA_COLOR, 'line-width': 2.5 } });
    map.addLayer({ id: VERTICES, type: 'circle', source: SOURCE, paint: { 'circle-color': '#fff', 'circle-radius': 4.5, 'circle-stroke-color': AREA_COLOR, 'circle-stroke-width': 2 } });
    return () => {
      if (!map.getStyle()) return;
      for (const layer of [VERTICES, OUTLINE, FILL]) {
        if (map.getLayer(layer)) map.removeLayer(layer);
      }
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [map, showAreas, styleVersion]);

  useEffect(() => {
    if (showAreas) drawAreas(map, controls?.areas ?? [], controls?.drawing ? draftVertices.current : []);
  }, [map, showAreas, styleVersion, controls?.areas, controls?.drawing]);

  useEffect(() => {
    if (!controls?.drawing) return;
    const root = map.getContainer();
    const canvas = map.getCanvas();
    const restoreZoom = map.doubleClickZoom.isEnabled();
    const vertices = draftVertices.current;
    let press: Coordinate | null = null;
    let finishMarker: Marker | undefined;
    map.doubleClickZoom.disable();
    canvas.style.cursor = 'crosshair';

    const finishButton = document.createElement('button');
    finishButton.type = 'button';
    finishButton.dataset.dispatchFinishArea = '';
    finishButton.setAttribute('aria-label', latest.current.t('Hoàn tất vùng chọn'));
    finishButton.className = 'z-50 grid size-9 cursor-pointer place-items-center rounded-full border-2 border-white bg-teal-700 text-lg font-bold text-white shadow-md hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800';
    finishButton.textContent = '✓';

    function onClick(event: MouseEvent) {
      if ((event.target as Element | null)?.closest(`.maplibregl-control-container, .maplibregl-popup, ${FINISH_BUTTON}`)) return;
      event.stopImmediatePropagation();
      const point = canvasPoint(canvas, event);
      if (event.detail !== 1 || (press && Math.hypot(point[0] - press[0], point[1] - press[1]) > 5)) return;
      const location = map.unproject(point);
      if (vertices.some((vertex) => map.project(vertex).dist(map.project(location)) <= 4)) return;
      const vertex = location.toArray();
      vertices.push(vertex);
      drawAreas(map, latest.current.controls?.areas ?? [], vertices);
      if (vertices.length >= 3) {
        finishMarker ??= new Marker({ element: finishButton }).setLngLat(vertex).addTo(map);
        finishMarker.setLngLat(vertex);
      }
    }

    function onFinish(event: MouseEvent) {
      event.stopPropagation();
      const current = latest.current;
      if (!current.controls?.drawing || vertices.length < 3) return;
      const polygon: Polygon = { type: 'Polygon', coordinates: [[...vertices, vertices[0]]] };
      const orderIds = current.routes.flatMap((route) =>
        route.stops
          .filter((stop) => booleanPointInPolygon([stop.location.lng, stop.location.lat], polygon))
          .map((stop) => stop.id),
      );
      current.controls.onAreaSelection({ polygon, orderIds });
    }

    function onDown(event: PointerEvent) { press = canvasPoint(canvas, event); }
    function onMove(event: MouseEvent) {
      if (!vertices.length) return;
      const cursor = (event.target as Element | null)?.closest(FINISH_BUTTON)
        ? undefined : map.unproject(canvasPoint(canvas, event)).toArray();
      drawAreas(map, latest.current.controls?.areas ?? [], vertices, cursor);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      latest.current.controls?.onDrawingEnd();
    }
    root.addEventListener('click', onClick, true);
    root.addEventListener('pointerdown', onDown, true);
    root.addEventListener('mousemove', onMove);
    finishButton.addEventListener('click', onFinish);
    document.addEventListener('keydown', onKey, true);
    return () => {
      vertices.length = 0;
      finishMarker?.remove();
      finishButton.removeEventListener('click', onFinish);
      canvas.style.cursor = '';
      if (restoreZoom) map.doubleClickZoom.enable();
      root.removeEventListener('click', onClick, true);
      root.removeEventListener('pointerdown', onDown, true);
      root.removeEventListener('mousemove', onMove);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [map, controls?.drawing]);

  // Unified pointer drag from the map:
  // - Drag any stop pin or any route polyline directly into the AI assistant (drawer, launcher, or floating dock).
  // - When a stop is editable, dragging onto another route / stop still moves or swaps stops as before.
  useEffect(() => {
    const root = map.getContainer();
    const canvas = map.getCanvas();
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
    let areaCursor = false;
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
      const { left, top } = canvas.getBoundingClientRect();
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
    }

    function pauseMapPan() {
      restorePan = map.dragPan.isEnabled();
      if (restorePan) map.dragPan.disable();
    }

    function findArea(event: MouseEvent) {
      const { controls: currentControls } = latest.current;
      if (!currentControls || currentControls.drawing || !currentControls.areas.length) return;
      const point = map.unproject(canvasPoint(canvas, event)).toArray();
      return currentControls.areas.findLast(({ polygon, orderIds }) =>
        orderIds.some((id) => currentControls.selectedIds.has(id)) && booleanPointInPolygon(point, polygon));
    }

    function updateAreaCursor(event: MouseEvent) {
      if (drag?.active) return;
      const overArea = event.target === canvas && Boolean(findArea(event));
      if (overArea) canvas.style.cursor = 'grab';
      else if (areaCursor && canvas.style.cursor === 'grab') canvas.style.cursor = '';
      areaCursor = overArea;
    }

    function onDown(event: PointerEvent) {
      if (drag) return;
      suppressClick = false;
      if (!event.isPrimary || event.button !== 0) return;
      const { controls: currentControls, routes: currentRoutes, selectedRouteId: activeRouteId, t: tr } = latest.current;
      if (currentControls?.drawing) return;

      const targetEl = event.target as Element | null;
      if (targetEl?.closest('.maplibregl-control-container') || targetEl?.closest('.maplibregl-popup')) return;

      const pin = targetEl?.closest<HTMLElement>('[data-dispatch-map-stop]');
      const stopId = pin?.dataset.dispatchMapStop;
      const area = targetEl === canvas || pin ? findArea(event) : undefined;
      if (area && currentControls) {
        const orderIds = area.orderIds.filter((id) => currentControls.selectedIds.has(id));
        const route = currentRoutes.find((item) => item.stops.some((stop) => stop.id === orderIds[0]));
        if (!route) return;
        const attachments = buildStopAttachments(currentRoutes, new Set(orderIds));
        const editable = orderIds.every((id) => currentControls.editableIds.has(id));
        if (!editable && !attachments.length) return;
        pauseMapPan();
        drag = {
          kind: 'order',
          editable,
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          captureEl: canvas,
          active: false,
          orderIds,
          sourcePlanId: route.id,
          attachments,
          color: AREA_COLOR,
          label: `${orderIds.length} ${tr('đơn hàng')}`,
        };
        return;
      }

      if (pin && stopId) {
        const route = currentRoutes.find((item) => item.id === pin.dataset.dispatchMapPlan);
        if (!route) return;
        const orderIds = currentControls?.selectedIds.has(stopId) ? [...currentControls.selectedIds] : [stopId];
        const editable = Boolean(currentControls && orderIds.every((id) => currentControls.editableIds.has(id)));
        const attachments = buildStopAttachments(currentRoutes, new Set(orderIds));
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

      if (targetEl !== canvas || !map.getStyle()) return;
      const layerIds = currentRoutes.map((route) => `overview-hit-${route.id}`).filter((id) => map.getLayer(id));
      if (layerIds.length === 0) return;
      const features = map.queryRenderedFeatures(canvasPoint(canvas, event), { layers: layerIds });
      if (features.length === 0) return;
      const preferred = (activeRouteId ? features.find((item) => item.properties?.planId === activeRouteId) : undefined) ?? features[0];
      const planId = preferred?.properties?.planId as string | undefined;
      const route = planId ? currentRoutes.find((item) => item.id === planId) : undefined;
      if (!route) return;

      pauseMapPan();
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
        if (drag.captureEl !== canvas) pauseMapPan();
        map.stop();
        try {
          drag.captureEl.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic or detached pointers can safely continue via document listeners.
        }
        document.body.style.cursor = 'grabbing';
        if (drag.captureEl !== canvas) {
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
      if (drag.captureEl !== canvas) {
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
    root.addEventListener('mousemove', updateAreaCursor);
    root.addEventListener('click', onClick, true);
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onCancel, true);
    root.addEventListener('lostpointercapture', onCancel, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      clearDrag();
      if (areaCursor && canvas.style.cursor === 'grab') canvas.style.cursor = '';
      root.removeEventListener('pointerdown', onDown, true);
      root.removeEventListener('mousemove', updateAreaCursor);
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
