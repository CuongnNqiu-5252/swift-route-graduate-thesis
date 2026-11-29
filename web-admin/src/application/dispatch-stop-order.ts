import type { DispatchPlanRecord } from '@/domain/entities/routing.entity';

export function previewMapStopDrop(
  source: DispatchPlanRecord,
  target: DispatchPlanRecord,
  draggedStopIds: readonly string[],
  targetStopId?: string,
) {
  const moving = new Set(draggedStopIds);
  const sourceIds = [...source.ordered_stop_ids];
  const orderIds = sourceIds.filter((id) => moving.has(id));
  if (orderIds.length === 0 || orderIds.length !== moving.size) return null;

  if (source.plan_id === target.plan_id) {
    if (orderIds.length !== 1 || !targetStopId || moving.has(targetStopId)) return null;
    const sourceIndex = sourceIds.indexOf(orderIds[0]);
    const targetIndex = sourceIds.indexOf(targetStopId);
    if (targetIndex < 0) return null;
    sourceIds[sourceIndex] = targetStopId;
    sourceIds[targetIndex] = orderIds[0];
    return { orderIds, sourceIds, targetIds: sourceIds };
  }

  return {
    orderIds,
    sourceIds: sourceIds.filter((id) => !moving.has(id)),
    targetIds: [...target.ordered_stop_ids, ...orderIds],
  };
}
