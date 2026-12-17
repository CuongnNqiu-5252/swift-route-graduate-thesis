import type { DispatchPlanRecord } from '@/domain/entities/routing.entity';

const zone = 'Asia/Ho_Chi_Minh';
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' });

export function getPlanStartTime(plan: DispatchPlanRecord, nowMs?: number): number | undefined {
  const dispatchedMs = plan.dispatched_at ? Date.parse(plan.dispatched_at) : NaN;
  if (Number.isFinite(dispatchedMs)) return dispatchedMs;

  const createdMs = plan.created_at ? Date.parse(plan.created_at) : NaN;
  if (!Number.isFinite(createdMs)) return undefined;

  if (plan.plan_status === 'DRAFT' || plan.plan_status === 'APPROVED') {
    const referenceMs = nowMs !== undefined && Number.isFinite(nowMs) ? nowMs : Date.now();
    return Math.max(createdMs, referenceMs);
  }
  return createdMs;
}

export function clockMinutes(ms: number): number {
  const [hours, minutes] = clock.format(ms).split(':').map(Number);
  return hours * 60 + minutes;
}

export function dispatchDay(ms: number): string {
  return day.format(ms);
}

export function formatClockMinute(totalMinutes: number): string {
  const minutes = Math.round(totalMinutes);
  const wrapped = minutes % 1440;
  const time = `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
  return minutes >= 1440 ? `${time} (+${Math.floor(minutes / 1440)})` : time;
}
