import {
  ASSISTANT_FOCUS_EVENT,
  consumePendingMapFocus,
  type AssistantFocusTarget,
} from '@/components/assistant/assistant-dnd';
import type { Order } from '@/domain/entities/order.entity';
import type { DispatchPlanRecord, MapOverviewRoute } from '@/domain/entities/routing.entity';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { LngLatBounds, Marker } from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import { animateMapToBounds, animateMapToPoint } from './gsap-map-camera';

/** One camera request for the map. `nonce` changes on every request so repeated focuses still fire. */
export interface MapFocusRequest {
  nonce: number;
  /** Frame the whole route when no precise point is known. */
  routeId?: string;
  /** [lng, lat] of the stop or unassigned delivery address to center on. */
  point?: [number, number];
  /** Optional code badge shown on the temporary focus marker (e.g. unassigned `DH-...` order). */
  label?: string;
}

export type FocusResolution =
  | { status: 'found'; planId: string; stopId?: string; point?: [number, number] }
  | { status: 'unassigned'; order: Order; point: [number, number] }
  | { status: 'missing' };

const normalize = (value?: string | null) => value?.trim().toUpperCase() ?? '';

function orderPoint(order: Order): [number, number] | undefined {
  return Number.isFinite(order.delivery_lat) && Number.isFinite(order.delivery_lng)
    ? [order.delivery_lng, order.delivery_lat]
    : undefined;
}

function findPlan(plans: DispatchPlanRecord[], target: AssistantFocusTarget): DispatchPlanRecord | undefined {
  const ids = [target.plan_id, target.type === 'route' ? target.id : null].filter(Boolean);
  return plans.find((plan) => ids.includes(plan.plan_id))
    ?? (target.type === 'route' && target.code
      ? plans.find((plan) => normalize(plan.route_code) === normalize(target.code))
      : undefined);
}

/** Maps an AI table row (route/order id or code) onto the plans and orders loaded in the dispatch page. */
export function resolveFocusTarget(
  target: AssistantFocusTarget,
  plans: DispatchPlanRecord[],
  orders: Order[],
): FocusResolution {
  if (target.type === 'route') {
    const plan = findPlan(plans, target);
    return plan ? { status: 'found', planId: plan.plan_id } : { status: 'missing' };
  }

  const order = orders.find((item) => (target.id && item.id === target.id)
    || (target.code && normalize(item.order_code) === normalize(target.code)));
  const plan = (order && (plans.find((item) => item.plan_id === order.dispatch_plan_id)
    ?? plans.find((item) => item.ordered_stop_ids?.includes(order.id))))
    ?? findPlan(plans, target);
  const point = order && orderPoint(order);

  if (plan) {
    const isStop = Boolean(order && plan.ordered_stop_ids?.includes(order.id));
    return { status: 'found', planId: plan.plan_id, stopId: isStop ? order?.id : undefined, point };
  }
  return order && point ? { status: 'unassigned', order, point } : { status: 'missing' };
}

/**
 * Page side: listens for "focus on map" requests coming from AI tables, including one staged
 * before this page mounted. `ready` must turn true once plans and orders are loaded.
 */
export function useAssistantMapFocus(ready: boolean, onFocus: (target: AssistantFocusTarget) => void) {
  const handler = useRef(onFocus);
  useEffect(() => {
    handler.current = onFocus;
  }, [onFocus]);

  useEffect(() => {
    const listener = (event: Event) => handler.current((event as CustomEvent<AssistantFocusTarget>).detail);
    window.addEventListener(ASSISTANT_FOCUS_EVENT, listener);
    return () => window.removeEventListener(ASSISTANT_FOCUS_EVENT, listener);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const pending = consumePendingMapFocus();
    if (pending) handler.current(pending);
  }, [ready]);
}

function pulseElement(label?: string): HTMLElement {
  // MapLibre owns the outer element's transform, so the animation lives on inner spans.
  const container = document.createElement('div');
  container.className = 'pointer-events-none relative size-14';
  container.style.zIndex = '40';
  const ping = document.createElement('span');
  ping.className = 'absolute inset-0 rounded-full bg-teal-500/40 motion-safe:animate-ping';
  const ring = document.createElement('span');
  ring.className = 'absolute inset-2 rounded-full border-[3px] border-teal-700 bg-teal-500/20';
  container.append(ping, ring);
  if (label) {
    const dot = document.createElement('span');
    dot.className = 'absolute inset-5 rounded-full border-2 border-white bg-teal-700 shadow-md';
    const badge = document.createElement('span');
    badge.className = 'absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border border-teal-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-white shadow-md';
    badge.textContent = label;
    container.append(dot, badge);
  }
  return container;
}

const PULSE_MS = 5000;

/** Map side: eases the camera to the requested stop (with a short pulse) or frames the whole route. */
export function useMapFocusCamera(
  map: MapLibreMap | null,
  request: MapFocusRequest | null | undefined,
  routes: MapOverviewRoute[],
  reserveDetails: boolean,
) {
  const latest = useRef({ routes, reserveDetails });
  useEffect(() => {
    latest.current = { routes, reserveDetails };
  }, [routes, reserveDetails]);

  useEffect(() => {
    if (!map || !request) return;
    let pulse: Marker | undefined;
    let timer: number | undefined;

    const run = () => {
      map.resize();
      const { routes: current, reserveDetails: reserve } = latest.current;
      // Keep the focused point clear of the route detail card that docks on the right.
      const padding = reserve && map.getContainer().clientWidth >= 640
        ? { top: 64, left: 56, bottom: 56, right: 440 }
        : { top: 56, left: 40, bottom: 40, right: 40 };
      if (request.point) {
        animateMapToPoint(map, request.point, {
          zoom: Math.max(map.getZoom(), 16),
          padding,
          mode: 'point',
        });
        pulse = new Marker({ element: pulseElement(request.label) }).setLngLat(request.point).addTo(map);
        timer = window.setTimeout(() => pulse?.remove(), PULSE_MS);
        return;
      }
      const route = current.find((item) => item.id === request.routeId);
      if (!route) return;
      const bounds = new LngLatBounds();
      bounds.extend([route.depot.lng, route.depot.lat]);
      for (const stop of route.stops) bounds.extend([stop.location.lng, stop.location.lat]);
      if (route.roadCoordinates) {
        for (const coord of route.roadCoordinates) bounds.extend(coord);
      }
      animateMapToBounds(map, bounds, { padding, maxZoom: 15.5, mode: 'overview' });
    };

    // Run on the next animation frame so it supersedes any default fitBounds from the same commit.
    const frameId = window.requestAnimationFrame(run);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(timer);
      pulse?.remove();
    };
  }, [map, request]);
}
