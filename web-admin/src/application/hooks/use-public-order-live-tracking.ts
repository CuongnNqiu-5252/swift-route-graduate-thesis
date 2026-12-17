'use client';

import {
  publicTrackingRepository,
  type PublicDriverLocation,
} from '@/infrastructure/repositories/public-tracking.repository';
import { isRequestCancelled } from '@/lib/api';
import { useEffect, useRef, useState } from 'react';

export type PublicTrackingSignal = 'idle' | 'waiting' | 'live' | 'stale' | 'reconnecting';

const STALE_THRESHOLD_MS = 60_000;
const TRAIL_MAX_POINTS = 120;
const TRAIL_MIN_DISTANCE_METERS = 4;

function haversineMeters(a: [number, number], b: [number, number]): number {
  const [lng1, lat1] = a;
  const [lng2, lat2] = b;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * sinLng * sinLng;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function appendTrailPoint(trail: [number, number][], lng: number, lat: number): [number, number][] {
  const nextPoint: [number, number] = [lng, lat];
  const last = trail[trail.length - 1];
  if (last && haversineMeters(last, nextPoint) < TRAIL_MIN_DISTANCE_METERS) {
    return trail;
  }
  const updated = [...trail, nextPoint];
  return updated.length > TRAIL_MAX_POINTS ? updated.slice(updated.length - TRAIL_MAX_POINTS) : updated;
}

function parseTimestamp(raw?: string | null): Date | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export interface UsePublicOrderLiveTrackingOptions {
  token: string;
  enabled: boolean;
  liveTrackingActive: boolean;
  initialPosition?: PublicDriverLocation | null;
  onStatusChange?: (nextStatus?: string) => void;
}

export function usePublicOrderLiveTracking({
  token,
  enabled,
  liveTrackingActive,
  initialPosition,
  onStatusChange,
}: UsePublicOrderLiveTrackingOptions) {
  const [sseLocation, setSseLocation] = useState<PublicDriverLocation | null>(null);
  const [sseTrail, setSseTrail] = useState<[number, number][]>([]);
  const [sseLastUpdate, setSseLastUpdate] = useState<Date | null>(null);
  const [sseSignal, setSseSignal] = useState<PublicTrackingSignal>('waiting');
  const [nowTick, setNowTick] = useState<number | null>(null);
  const [prevToken, setPrevToken] = useState(token);
  const [prevLiveActive, setPrevLiveActive] = useState(liveTrackingActive);

  const onStatusChangeRef = useRef(onStatusChange);
  const lastSequenceRef = useRef<number | null>(null);
  const liveActiveRef = useRef(liveTrackingActive);

  if (token !== prevToken || liveTrackingActive !== prevLiveActive) {
    setPrevToken(token);
    setPrevLiveActive(liveTrackingActive);
    setSseLocation(null);
    setSseTrail([]);
    setSseLastUpdate(null);
    setSseSignal(enabled && liveTrackingActive ? 'waiting' : 'idle');
  }

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    liveActiveRef.current = liveTrackingActive;
    if (!liveTrackingActive) {
      lastSequenceRef.current = null;
    }
  }, [liveTrackingActive]);

  useEffect(() => {
    lastSequenceRef.current = null;
  }, [token]);

  // Periodically refresh relative age so freshness labels stay accurate
  useEffect(() => {
    if (!liveTrackingActive) return;
    const kick = window.setTimeout(() => setNowTick(Date.now()), 0);
    const interval = window.setInterval(() => {
      setNowTick(Date.now());
    }, 5_000);
    return () => {
      window.clearTimeout(kick);
      window.clearInterval(interval);
    };
  }, [liveTrackingActive, sseLastUpdate, initialPosition]);

  useEffect(() => {
    if (!token || !enabled) return;

    let disposed = false;
    const controller = new AbortController();
    let staleTimer: number | undefined;

    const scheduleFreshness = (timestamp: Date) => {
      if (staleTimer) window.clearTimeout(staleTimer);
      const remaining = STALE_THRESHOLD_MS - (Date.now() - timestamp.getTime());
      if (!Number.isFinite(remaining) || remaining <= 0) {
        setSseSignal('stale');
        return;
      }
      setSseSignal('live');
      staleTimer = window.setTimeout(() => {
        if (!disposed) setSseSignal('stale');
      }, remaining);
    };

    const onEvent = (eventName: string, data: string) => {
      if (disposed) return;

      if (eventName === 'connected') {
        try {
          const payload = JSON.parse(data) as { live_tracking_active?: boolean };
          if (payload.live_tracking_active === false) {
            setSseSignal('idle');
            return;
          }
        } catch {
          // ignore malformed metadata
        }
        setSseSignal((current) =>
          current === 'live' ? current : liveActiveRef.current ? 'waiting' : 'idle',
        );
        return;
      }

      if (eventName === 'status_update') {
        try {
          const payload = JSON.parse(data) as { status?: string; live_tracking_active?: boolean };
          if (payload.live_tracking_active === false) {
            setSseLocation(null);
            setSseTrail([]);
            setSseSignal('idle');
          }
          onStatusChangeRef.current?.(payload.status);
        } catch {
          onStatusChangeRef.current?.();
        }
        return;
      }

      if (eventName !== 'location_update' && eventName !== 'location_snapshot') return;

      try {
        const payload = JSON.parse(data) as PublicDriverLocation & { sequence?: number };
        if (!Number.isFinite(payload.lat) || !Number.isFinite(payload.lng)) return;

        if (typeof payload.sequence === 'number' && Number.isFinite(payload.sequence)) {
          if (lastSequenceRef.current !== null && payload.sequence <= lastSequenceRef.current) {
            return;
          }
          lastSequenceRef.current = payload.sequence;
        }

        const nextLocation: PublicDriverLocation = {
          lat: payload.lat,
          lng: payload.lng,
          accuracy_m: payload.accuracy_m ?? null,
          speed_mps: payload.speed_mps ?? null,
          speed_kmh:
            typeof payload.speed_kmh === 'number'
              ? payload.speed_kmh
              : typeof payload.speed_mps === 'number'
                ? payload.speed_mps * 3.6
                : null,
          bearing: typeof payload.bearing === 'number' ? payload.bearing : null,
          recorded_at: payload.recorded_at || new Date().toISOString(),
          sequence: payload.sequence,
        };

        setSseLocation(nextLocation);
        setSseTrail((current) => appendTrailPoint(current, nextLocation.lng, nextLocation.lat));

        const timestamp = parseTimestamp(nextLocation.recorded_at) ?? new Date();
        setSseLastUpdate(timestamp);
        setNowTick(Date.now());
        scheduleFreshness(timestamp);
      } catch {
        // ignore invalid event payload
      }
    };

    const connect = async () => {
      while (!disposed) {
        try {
          await publicTrackingRepository.streamPublicTracking(token, {
            signal: controller.signal,
            onEvent,
          });
        } catch (error) {
          if (disposed || isRequestCancelled(error) || controller.signal.aborted) return;
          if (staleTimer) window.clearTimeout(staleTimer);
          if (liveActiveRef.current) {
            setSseSignal('reconnecting');
          }
        }
        if (disposed || controller.signal.aborted) return;
        await new Promise((resolve) => window.setTimeout(resolve, 3_000));
      }
    };

    void connect();

    return () => {
      disposed = true;
      controller.abort();
      if (staleTimer) window.clearTimeout(staleTimer);
    };
  }, [enabled, token]);

  if (!liveTrackingActive) {
    return {
      driverLocation: null,
      trail: [] as [number, number][],
      lastUpdate: null,
      signal: 'idle' as PublicTrackingSignal,
      secondsSinceUpdate: null,
    };
  }

  const initialDate = parseTimestamp(initialPosition?.recorded_at);
  const useInitial =
    Boolean(initialPosition) &&
    (!sseLocation || (initialDate !== null && sseLastUpdate !== null && initialDate > sseLastUpdate));

  const driverLocation = useInitial ? (initialPosition ?? null) : sseLocation;
  const lastUpdate = useInitial ? initialDate : sseLastUpdate;
  const trail =
    sseTrail.length > 0
      ? sseTrail
      : driverLocation
        ? ([[driverLocation.lng, driverLocation.lat]] as [number, number][])
        : [];

  const secondsSinceUpdate =
    lastUpdate && nowTick !== null
      ? Math.max(0, Math.floor((nowTick - lastUpdate.getTime()) / 1_000))
      : null;

  let effectiveSignal: PublicTrackingSignal = sseSignal;
  if (sseSignal === 'waiting' && driverLocation) {
    effectiveSignal =
      secondsSinceUpdate !== null && secondsSinceUpdate * 1000 < STALE_THRESHOLD_MS
        ? 'live'
        : 'stale';
  }

  return {
    driverLocation,
    trail,
    lastUpdate,
    signal: effectiveSignal,
    secondsSinceUpdate,
  };
}
