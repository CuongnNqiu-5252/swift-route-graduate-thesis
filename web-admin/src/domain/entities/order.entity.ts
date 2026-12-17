export type OrderStatus =
  | 'READY_FOR_DISPATCH'
  | 'PLANNED'
  | 'IN_TRANSIT'
  | 'DELIVERED'
  | 'FAILED'
  | 'RETURNING'
  | 'CANCELLED'
  | 'RETURNED';

export type PackageCategory = 'DOCUMENT' | 'PARCEL' | 'FRAGILE' | 'PERISHABLE';

export type OrderPriority = 'NORMAL' | 'HIGH' | 'URGENT';

export const ORDER_PRIORITY_LABEL: Record<OrderPriority, string> = {
  NORMAL: 'Bình thường',
  HIGH: 'Ưu tiên cao',
  URGENT: 'Khẩn cấp',
};

export const ORDER_PRIORITY_BADGE: Record<OrderPriority, string> = {
  NORMAL: 'border border-slate-200 bg-slate-100 text-slate-700',
  HIGH: 'border border-amber-200 bg-amber-50 text-amber-800',
  URGENT: 'border border-rose-200 bg-rose-50 text-rose-800',
};

import type { CustomField, CustomFieldValues } from './custom-field.entity';

export interface Order {
  custom_fields?: CustomFieldValues;
  custom_field_definitions?: CustomField[];
  id: string;
  order_code: string;
  external_order_code?: string | null;
  tracking_token?: string;
  tenant_id: string;
  tenant_name?: string;
  customer_id: string;
  customer_name?: string;
  sender_name?: string;
  sender_phone?: string;
  recipient_phone?: string;
  recipient_email?: string;
  pickup_location_id?: string;
  pickup_location_name?: string;
  pickup_address: string;
  delivery_address: string;
  pickup_lat: number;
  pickup_lng: number;
  delivery_lat: number;
  delivery_lng: number;
  package_category: PackageCategory;
  priority: OrderPriority;
  service_duration_minutes: number;
  weight_kg: number;
  status: OrderStatus;
  notes?: string;
  time_window_start?: string;
  time_window_end?: string;
  assigned_driver_id?: string;
  assigned_driver_name?: string;
  dispatch_plan_id?: string | null;
  total_amount?: number;
  created_at: string;
  updated_at: string;
}

export function isEditableOrderStatus(status: OrderStatus): boolean {
  return status === 'READY_FOR_DISPATCH' || status === 'PLANNED';
}

export function isOrderReadyForPlanning(order: Order): boolean {
  return order.status === 'READY_FOR_DISPATCH' && !order.dispatch_plan_id;
}

export function isOrderDeletable(order: Order): boolean {
  return isOrderReadyForPlanning(order) || (order.status === 'CANCELLED' && !order.dispatch_plan_id);
}

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  READY_FOR_DISPATCH: 'Sẵn sàng điều phối',
  PLANNED: 'Đã lên lịch',
  IN_TRANSIT: 'Đang giao',
  DELIVERED: 'Đã giao',
  FAILED: 'Sự cố / Thất bại',
  RETURNING: 'Đang hoàn về kho',
  CANCELLED: 'Đã huỷ',
  RETURNED: 'Đã chuyển hoàn',
};

export const ORDER_STATUS_COLOR: Record<OrderStatus, string> = {
  READY_FOR_DISPATCH: 'bg-slate-100 text-slate-700',
  PLANNED: 'bg-slate-100 text-slate-700',
  IN_TRANSIT: 'bg-slate-100 text-slate-700',
  DELIVERED: 'bg-slate-100 text-slate-700',
  FAILED: 'bg-slate-100 text-slate-700',
  RETURNING: 'bg-slate-100 text-slate-700',
  CANCELLED: 'bg-slate-100 text-slate-500',
  RETURNED: 'bg-slate-100 text-slate-700',
};

export type OrderTimelineCategory =
  | 'STATUS'
  | 'DELIVERY'
  | 'INCIDENT';

export interface OrderTimelineEvent {
  id: string;
  event_type: string;
  category: OrderTimelineCategory | string;
  title: string;
  description?: string | null;
  status?: string | null;
  from_status?: string | null;
  to_status?: string | null;
  actor_id?: string | null;
  actor_role?: string | null;
  proof_url?: string | null;
  evidence_urls: string[];
  occurred_at: string;
  metadata?: Record<string, unknown>;
}

export interface DeliveryProof {
  attempt_id: string;
  attempt_number: number | null;
  outcome: string;
  actual_recipient_name: string | null;
  has_signature: boolean;
  photo_url: string | null;
  notes: string | null;
  confirmed_at: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface OrderTimeline {
  order_id: string;
  order_code: string;
  tracking_token?: string | null;
  current_status: OrderStatus;
  assigned_driver_id?: string | null;
  dispatch_plan_id?: string | null;
  latest_proof_url?: string | null;
  created_at: string;
  updated_at: string;
  events: OrderTimelineEvent[];
  delivery_proofs: DeliveryProof[];
}

export interface PublicTrackingMilestone {
  id: string;
  event_type: string;
  title: string;
  description?: string | null;
  status?: string | null;
  proof_url?: string | null;
  occurred_at: string;
}

export interface PublicOrderTracking {
  tracking_token: string;
  order_code: string;
  carrier_name: string;
  status: OrderStatus;
  progress_step: number;
  masked_sender_name: string;
  masked_pickup_area: string;
  masked_recipient_name: string;
  masked_recipient_phone: string;
  masked_delivery_area: string;
  package_category: PackageCategory;
  package_description?: string | null;
  weight_kg: number;
  time_window_start?: string | null;
  time_window_end?: string | null;
  estimated_arrival_at?: string | null;
  latest_proof_url?: string | null;
  created_at: string;
  updated_at: string;
  milestones: PublicTrackingMilestone[];
}
