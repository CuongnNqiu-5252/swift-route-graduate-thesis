import type { AssistantAttachment } from '@/components/assistant/assistant-dnd';
import type { MapOverviewRoute } from '@/domain/entities/routing.entity';

export function buildStopAttachments(
  routes: MapOverviewRoute[],
  orderIds: ReadonlySet<string>,
): AssistantAttachment[] {
  const items: AssistantAttachment[] = [];
  for (const route of routes) {
    for (const stop of route.stops) {
      if (!orderIds.has(stop.id) || !stop.order?.order_code) continue;
      items.push({
        type: 'order',
        id: stop.order.id || stop.id,
        code: stop.order.order_code,
        label: stop.order.delivery_address,
        plan_id: route.id,
      });
    }
  }
  return items;
}
