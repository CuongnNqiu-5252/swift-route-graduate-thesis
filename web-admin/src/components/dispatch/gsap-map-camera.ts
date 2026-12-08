import gsap from 'gsap';
import type { LngLatBounds, Map as MapLibreMap, PaddingOptions } from 'maplibre-gl';
import { LngLat } from 'maplibre-gl';

export type MapCameraMode = 'initial' | 'focus' | 'switch' | 'overview' | 'point';

export interface MapCameraPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface CameraProxy {
  lng: number;
  lat: number;
  zoom: number;
  padTop: number;
  padRight: number;
  padBottom: number;
  padLeft: number;
}

interface CameraSession {
  active: gsap.core.Animation | null;
  bound: boolean;
}

const sessions = new WeakMap<MapLibreMap, CameraSession>();
const USER_CANCEL_EVENTS = [
  'mousedown',
  'touchstart',
  'wheel',
  'dragstart',
  'boxzoomstart',
  'rotatestart',
] as const;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function normalizePadding(padding?: PaddingOptions): MapCameraPadding {
  return {
    top: padding?.top ?? 0,
    right: padding?.right ?? 0,
    bottom: padding?.bottom ?? 0,
    left: padding?.left ?? 0,
  };
}

function getSession(map: MapLibreMap): CameraSession {
  let session = sessions.get(map);
  if (!session) {
    session = { active: null, bound: false };
    sessions.set(map, session);
  }
  if (!session.bound) {
    session.bound = true;
    const cancel = () => {
      if (session?.active) {
        session.active.kill();
        session.active = null;
      }
    };
    for (const eventName of USER_CANCEL_EVENTS) {
      map.on(eventName, cancel);
    }
    map.once('remove', () => {
      cancel();
      sessions.delete(map);
    });
  }
  return session;
}

/** Immediately stops any running GSAP camera transition on this map instance. */
export function cancelMapCameraAnimation(map: MapLibreMap | null | undefined): void {
  if (!map) return;
  const session = sessions.get(map);
  if (session?.active) {
    session.active.kill();
    session.active = null;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function animateCameraState(
  map: MapLibreMap,
  target: { lng: number; lat: number; zoom: number; padding: MapCameraPadding },
  mode: MapCameraMode,
): void {
  const session = getSession(map);
  if (session.active) {
    session.active.kill();
    session.active = null;
  }

  // Stop any residual native MapLibre easing before GSAP takes over.
  map.stop();

  const applyJump = (proxy: CameraProxy) => {
    if (!map.getStyle()) return;
    map.jumpTo({
      center: [proxy.lng, proxy.lat],
      zoom: proxy.zoom,
      padding: {
        top: proxy.padTop,
        right: proxy.padRight,
        bottom: proxy.padBottom,
        left: proxy.padLeft,
      },
    });
  };

  if (prefersReducedMotion()) {
    applyJump({
      lng: target.lng,
      lat: target.lat,
      zoom: target.zoom,
      padTop: target.padding.top,
      padRight: target.padding.right,
      padBottom: target.padding.bottom,
      padLeft: target.padding.left,
    });
    return;
  }

  const currentCenter = map.getCenter();
  const currentPadding = normalizePadding(map.getPadding());
  const proxy: CameraProxy = {
    lng: currentCenter.lng,
    lat: currentCenter.lat,
    zoom: map.getZoom(),
    padTop: currentPadding.top,
    padRight: currentPadding.right,
    padBottom: currentPadding.bottom,
    padLeft: currentPadding.left,
  };

  // Measure screen-space travel so switching between distant routes uses a
  // restrained pull-out arc that preserves spatial orientation.
  const currentPx = map.project(currentCenter);
  const targetPx = map.project([target.lng, target.lat]);
  const travelPx = Math.hypot(targetPx.x - currentPx.x, targetPx.y - currentPx.y);
  const container = map.getContainer();
  const viewportSpan = Math.max(1, Math.max(container.clientWidth, container.clientHeight));
  const travelRatio = travelPx / viewportSpan;

  const shouldUseArc = (mode === 'switch' || mode === 'point' || mode === 'focus')
    && travelRatio > 0.55
    && proxy.zoom >= 11.8;

  const onUpdate = () => applyJump(proxy);
  const onComplete = () => {
    if (session.active === animation) {
      session.active = null;
    }
  };

  let animation: gsap.core.Animation;

  if (shouldUseArc) {
    const pullBackDelta = clamp(0.65 + (travelRatio - 0.55) * 0.45, 0.7, 1.55);
    const arcZoom = Math.max(10.2, Math.min(proxy.zoom, target.zoom) - pullBackDelta);
    const midLng = proxy.lng + (target.lng - proxy.lng) * 0.45;
    const midLat = proxy.lat + (target.lat - proxy.lat) * 0.45;
    const midPad = {
      top: proxy.padTop + (target.padding.top - proxy.padTop) * 0.45,
      right: proxy.padRight + (target.padding.right - proxy.padRight) * 0.45,
      bottom: proxy.padBottom + (target.padding.bottom - proxy.padBottom) * 0.45,
      left: proxy.padLeft + (target.padding.left - proxy.padLeft) * 0.45,
    };

    const tl = gsap.timeline({ onUpdate, onComplete });
    tl.to(proxy, {
      lng: midLng,
      lat: midLat,
      zoom: arcZoom,
      padTop: midPad.top,
      padRight: midPad.right,
      padBottom: midPad.bottom,
      padLeft: midPad.left,
      duration: 0.36,
      ease: 'power2.inOut',
    }).to(proxy, {
      lng: target.lng,
      lat: target.lat,
      zoom: target.zoom,
      padTop: target.padding.top,
      padRight: target.padding.right,
      padBottom: target.padding.bottom,
      padLeft: target.padding.left,
      duration: 0.58,
      ease: 'power3.out',
    });
    animation = tl;
  } else {
    const duration = mode === 'overview'
      ? 0.72
      : mode === 'initial'
        ? 0.52
        : 0.76;
    const ease = mode === 'overview'
      ? 'power3.inOut'
      : mode === 'initial'
        ? 'power2.out'
        : 'power3.out';

    animation = gsap.to(proxy, {
      lng: target.lng,
      lat: target.lat,
      zoom: target.zoom,
      padTop: target.padding.top,
      padRight: target.padding.right,
      padBottom: target.padding.bottom,
      padLeft: target.padding.left,
      duration,
      ease,
      onUpdate,
      onComplete,
    });
  }

  session.active = animation;
}

/**
 * Smoothly frames a geographic bounding box using GSAP camera choreography.
 * Automatically zooms in to focus a selected route, pulls back slightly when
 * jumping between distant routes, or zooms out cleanly for overview mode.
 */
export function animateMapToBounds(
  map: MapLibreMap,
  bounds: LngLatBounds,
  options: {
    padding?: PaddingOptions;
    maxZoom?: number;
    mode?: MapCameraMode;
  } = {},
): void {
  if (bounds.isEmpty()) return;
  const padding = normalizePadding(options.padding);
  const maxZoom = options.maxZoom ?? 15.5;
  const camera = map.cameraForBounds(bounds, { padding, maxZoom });
  if (!camera?.center || typeof camera.zoom !== 'number' || !Number.isFinite(camera.zoom)) {
    return;
  }
  const center = LngLat.convert(camera.center);
  animateCameraState(
    map,
    {
      lng: center.lng,
      lat: center.lat,
      zoom: Math.min(camera.zoom, maxZoom),
      padding,
    },
    options.mode ?? 'focus',
  );
}

/**
 * Smoothly zooms and centers onto a specific coordinate (e.g. a delivery stop or depot)
 * with GSAP easing, respecting right-panel padding so the target stays unobscured.
 */
export function animateMapToPoint(
  map: MapLibreMap,
  point: [number, number],
  options: {
    zoom?: number;
    padding?: PaddingOptions;
    mode?: MapCameraMode;
  } = {},
): void {
  const [lng, lat] = point;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
  const padding = normalizePadding(options.padding);
  const targetZoom = options.zoom ?? Math.max(map.getZoom(), 15.8);
  animateCameraState(
    map,
    { lng, lat, zoom: targetZoom, padding },
    options.mode ?? 'point',
  );
}

/**
 * Plays a single subtle GSAP focus pulse on the route's glow layer when selected
 * so the highlighted corridor settles cleanly after the camera locks on.
 */
export function animateRouteFocusGlow(
  map: MapLibreMap,
  glowLayerId: string,
  settledWidth = 22,
  settledOpacity = 0.45,
): gsap.core.Timeline | null {
  if (prefersReducedMotion() || !map.getStyle() || !map.getLayer(glowLayerId)) {
    return null;
  }
  const proxy = { width: 15, opacity: 0.12 };
  const tl = gsap.timeline({
    onUpdate: () => {
      if (!map.getStyle() || !map.getLayer(glowLayerId)) {
        tl.kill();
        return;
      }
      map.setPaintProperty(glowLayerId, 'line-width', proxy.width);
      map.setPaintProperty(glowLayerId, 'line-opacity', proxy.opacity);
    },
  });
  tl.to(proxy, {
    width: settledWidth + 7,
    opacity: Math.min(0.68, settledOpacity + 0.18),
    duration: 0.34,
    ease: 'power2.out',
  }).to(proxy, {
    width: settledWidth,
    opacity: settledOpacity,
    duration: 0.42,
    ease: 'power2.inOut',
  });
  return tl;
}
