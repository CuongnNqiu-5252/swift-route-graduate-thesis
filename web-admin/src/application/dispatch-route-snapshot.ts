import { decode } from '@googlemaps/polyline-codec';
import type { Order } from '@/domain/entities/order.entity';
import type { DispatchPlanRecord, LocationPoint, OptimizationStop } from '@/domain/entities/routing.entity';

type PlanSnapshot = Pick<DispatchPlanRecord, 'ordered_stop_ids' | 'route_waypoints'>;

interface Waypoint {
  stop_id: string;
  location?: LocationPoint & { address?: string };
  cumulative_distance_km?: number;
  estimated_arrival_minutes?: number;
  late_by_minutes?: number;
  inbound_polyline?: string;
}

function readPlanWaypoints(plan: PlanSnapshot): Waypoint[] {
  const ids = plan.ordered_stop_ids ?? [];
  if (!plan.route_waypoints || ids.length === 0) return [];
  try {
    const waypoints: unknown = JSON.parse(plan.route_waypoints);
    if (Array.isArray(waypoints) && waypoints.length === ids.length
      && waypoints.every((point, index) => point?.stop_id === ids[index])) {
      return waypoints;
    }
  } catch {
    // Saved waypoint data is optional for legacy routes.
  }
  return [];
}

export function readDispatchMapStops(plan: PlanSnapshot, orders: ReadonlyMap<string, Order>, fallbackLabel: string) {
  const waypoints = readPlanWaypoints(plan);
  const stops = (plan.ordered_stop_ids ?? []).flatMap<OptimizationStop>((id, index) => {
    const point = waypoints[index];
    const order = orders.get(id);
    const lat = point?.location?.lat ?? order?.delivery_lat;
    const lng = point?.location?.lng ?? order?.delivery_lng;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    return [{
      id,
      location: { lat, lng },
      order: {
        id,
        delivery_address: point?.location?.address || order?.delivery_address || fallbackLabel,
        order_code: order?.order_code || id.slice(0, 8),
      },
    }];
  });
  return { stops, roadCoordinates: stops.length === waypoints.length ? decodeMeasuredRoad(waypoints) : undefined };
}

function decodeMeasuredRoad(waypoints: readonly Waypoint[]) {
  try {
    const coordinates: [number, number][] = [];
    for (const waypoint of waypoints) {
      if (typeof waypoint.inbound_polyline !== 'string') return undefined;
      if (!waypoint.inbound_polyline) continue;

      const leg = decode(waypoint.inbound_polyline, 5);
      if (leg.length < 2 || leg.some(([lat, lng]) => !Number.isFinite(lat) || !Number.isFinite(lng)
        || Math.abs(lat) > 90 || Math.abs(lng) > 180)) return undefined;

      for (const [lat, lng] of leg) {
        const previous = coordinates.at(-1);
        if (previous?.[0] !== lng || previous?.[1] !== lat) coordinates.push([lng, lat]);
      }
    }
    return coordinates.length > 1 ? coordinates : undefined;
  } catch {
    return undefined;
  }
}

type WaypointTiming = { eta?: number; cumulativeDistanceKm?: number; lateBy?: number };

export function readPlanStopTimings(plan: PlanSnapshot) {
  const timings = new Map<string, WaypointTiming>();
  let previousEta = 0;
  for (const point of readPlanWaypoints(plan)) {
    const arrival = point.estimated_arrival_minutes;
    const eta = typeof arrival === 'number' && Number.isFinite(arrival) && arrival >= previousEta ? arrival : undefined;
    const distance = point.cumulative_distance_km;
    const lateBy = point.late_by_minutes;
    timings.set(point.stop_id, {
      eta,
      cumulativeDistanceKm: typeof distance === 'number' && Number.isFinite(distance) && distance >= 0 ? distance : undefined,
      lateBy: typeof lateBy === 'number' && Number.isFinite(lateBy) && lateBy >= 0 ? lateBy : undefined,
    });
    previousEta = eta ?? previousEta;
  }
  return timings;
}
