import type { OrderStatus, PackageCategory } from '@/domain/entities/order.entity';
import api, { streamSse, type StreamOptions } from '@/lib/api';

export interface PublicGeoPoint {
  lat: number;
  lng: number;
}

export interface PublicDriverLocation {
  lat: number;
  lng: number;
  accuracy_m?: number | null;
  speed_mps?: number | null;
  speed_kmh?: number | null;
  bearing?: number | null;
  recorded_at: string;
  sequence?: number;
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

export interface PublicOrderTrackingData {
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
  pickup_position?: PublicGeoPoint | null;
  stop_position?: PublicGeoPoint | null;
  driver_position?: PublicDriverLocation | null;
  live_tracking_active: boolean;
  disclose_eta: boolean;
  latest_proof_url?: string | null;
  created_at: string;
  updated_at: string;
  milestones: PublicTrackingMilestone[];
}

function mapGeoPoint(raw: unknown): PublicGeoPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as { lat?: unknown; lng?: unknown };
  const lat = Number(candidate.lat);
  const lng = Number(candidate.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function mapNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function mapDriverLocation(raw: unknown): PublicDriverLocation | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  const lat = Number(candidate.lat);
  const lng = Number(candidate.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const speedMps = mapNullableNumber(candidate.speedMps ?? candidate.speed_mps);
  const speedKmh = mapNullableNumber(candidate.speedKmh ?? candidate.speed_kmh)
    ?? (speedMps !== null ? speedMps * 3.6 : null);
  return {
    lat,
    lng,
    accuracy_m: mapNullableNumber(candidate.accuracyM ?? candidate.accuracy_m),
    speed_mps: speedMps,
    speed_kmh: speedKmh,
    bearing: mapNullableNumber(candidate.bearing),
    recorded_at: String(candidate.recordedAt ?? candidate.recorded_at ?? ''),
    sequence: mapNullableNumber(candidate.sequence) ?? undefined,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapPublicMilestone(raw: any): PublicTrackingMilestone {
  return {
    id: String(raw?.id ?? ''),
    event_type: String(raw?.eventType ?? raw?.event_type ?? ''),
    title: String(raw?.title ?? ''),
    description: raw?.description ?? null,
    status: raw?.status ?? null,
    proof_url: raw?.proofUrl ?? raw?.proof_url ?? null,
    occurred_at: String(raw?.occurredAt ?? raw?.occurred_at ?? ''),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapPublicTracking(raw: any): PublicOrderTrackingData {
  const rawMilestones = Array.isArray(raw?.milestones) ? raw.milestones : [];
  const status = (raw?.status ?? 'READY_FOR_DISPATCH') as OrderStatus;
  return {
    tracking_token: String(raw?.trackingToken ?? raw?.tracking_token ?? ''),
    order_code: String(raw?.orderCode ?? raw?.order_code ?? ''),
    carrier_name: String(raw?.carrierName ?? raw?.carrier_name ?? 'SwiftRoute Express'),
    status,
    progress_step: Number(raw?.progressStep ?? raw?.progress_step ?? 1),
    masked_sender_name: String(raw?.maskedSenderName ?? raw?.masked_sender_name ?? '—'),
    masked_pickup_area: String(raw?.maskedPickupArea ?? raw?.masked_pickup_area ?? '—'),
    masked_recipient_name: String(raw?.maskedRecipientName ?? raw?.masked_recipient_name ?? '—'),
    masked_recipient_phone: String(raw?.maskedRecipientPhone ?? raw?.masked_recipient_phone ?? '—'),
    masked_delivery_area: String(raw?.maskedDeliveryArea ?? raw?.masked_delivery_area ?? '—'),
    package_category: (raw?.packageCategory ?? raw?.package_category ?? 'PARCEL') as PackageCategory,
    package_description: raw?.packageDescription ?? raw?.package_description ?? null,
    weight_kg: Number(raw?.weightKg ?? raw?.weight_kg ?? 0),
    time_window_start: raw?.timeWindowStart ?? raw?.time_window_start ?? null,
    time_window_end: raw?.timeWindowEnd ?? raw?.time_window_end ?? null,
    estimated_arrival_at: raw?.estimatedArrivalAt ?? raw?.estimated_arrival_at ?? null,
    pickup_position: mapGeoPoint(raw?.pickupPosition ?? raw?.pickup_position),
    stop_position: mapGeoPoint(raw?.stopPosition ?? raw?.stop_position),
    driver_position: mapDriverLocation(raw?.driverPosition ?? raw?.driver_position),
    live_tracking_active: Boolean(
      raw?.liveTrackingActive ?? raw?.live_tracking_active ?? status === 'IN_TRANSIT',
    ),
    disclose_eta: Boolean(raw?.discloseEta ?? raw?.disclose_eta ?? true),
    latest_proof_url: raw?.latestProofUrl ?? raw?.latest_proof_url ?? null,
    created_at: String(raw?.createdAt ?? raw?.created_at ?? ''),
    updated_at: String(raw?.updatedAt ?? raw?.updated_at ?? ''),
    milestones: rawMilestones.map(mapPublicMilestone),
  };
}

export const publicTrackingRepository = {
  async getPublicTracking(trackingToken: string, signal?: AbortSignal): Promise<PublicOrderTrackingData> {
    const { data } = await api.get<unknown>(
      `/public/tracking/${encodeURIComponent(trackingToken.trim())}`,
      { signal },
    );
    return mapPublicTracking(data);
  },

  streamPublicTracking(trackingToken: string, options: StreamOptions): Promise<void> {
    return streamSse(
      `/public/tracking/${encodeURIComponent(trackingToken.trim())}/stream`,
      options,
    );
  },
};
