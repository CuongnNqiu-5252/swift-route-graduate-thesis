import gsap from 'gsap';
import type { LngLatBounds, Map as MapLibreMap, PaddingOptions, Popup } from 'maplibre-gl';
import { LngLat } from 'maplibre-gl';

const NO_PADDING = { top: 0, right: 0, bottom: 0, left: 0 };
const ROUTE_ZOOM_LIMIT = 15.5;
const OVERVIEW_ZOOM_MARGIN = 0.9;
const POINT_ZOOM = 16.5;
const REDUCED_CAMERA_DURATION = 420;

interface CameraMotionOptions {
  padding?: PaddingOptions;
  interactive?: boolean;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function easeMapCamera(
  map: MapLibreMap,
  center: LngLat,
  zoom: number,
  padding: PaddingOptions,
  duration: number,
  interactive: boolean,
): void {
  const targetZoom = Math.max(map.getMinZoom(), Math.min(zoom, map.getMaxZoom()));
  const currentPadding = map.getPadding();
  if (
    Math.abs(map.getZoom() - targetZoom) < 0.01
    && map.getCenter().distanceTo(center) < 0.5
    && currentPadding.top === padding.top && currentPadding.right === padding.right
    && currentPadding.bottom === padding.bottom && currentPadding.left === padding.left
  ) {
    map.stop();
    return;
  }
  // Keep direct map navigation visible even when MapLibre would skip an automatic transition.
  map.easeTo({
    center,
    zoom: targetZoom,
    padding,
    duration: interactive && prefersReducedMotion() ? REDUCED_CAMERA_DURATION : duration,
    essential: interactive,
  });
}

export function animateMapToBounds(
  map: MapLibreMap,
  bounds: LngLatBounds,
  { padding = NO_PADDING, overview = false, interactive = false }: CameraMotionOptions & { overview?: boolean } = {},
): void {
  if (bounds.isEmpty()) return;

  // Replace the previous view's inset so the detail panel is counted only once.
  const camera = map.cameraForBounds(bounds, { padding, maxZoom: ROUTE_ZOOM_LIMIT, absolutePadding: true });
  if (!camera?.center || typeof camera.zoom !== 'number' || !Number.isFinite(camera.zoom)) return;

  // Leave room around the overview even when it contains just one route.
  const zoom = camera.zoom - (overview ? OVERVIEW_ZOOM_MARGIN : 0);
  easeMapCamera(map, LngLat.convert(camera.center), zoom, padding, overview ? 500 : 700, interactive);
}

export function animateMapToPoint(
  map: MapLibreMap,
  [lng, lat]: [number, number],
  { zoom, padding = NO_PADDING, interactive = false }: CameraMotionOptions & { zoom?: number } = {},
): void {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
  easeMapCamera(map, new LngLat(lng, lat), zoom ?? Math.max(map.getZoom(), POINT_ZOOM), padding, 650, interactive);
}

/**
 * Staggers a lightweight GSAP pop-in on the selected route's stop markers.
 */
export function animateStopMarkersPop(pins: HTMLElement[], settledScale = 1.12): gsap.core.Tween | null {
  if (prefersReducedMotion() || pins.length === 0) return null;
  return gsap.fromTo(
    pins,
    { scale: 0.72, opacity: 0.55 },
    {
      scale: settledScale,
      opacity: 1,
      duration: 0.34,
      stagger: { each: 0.04, from: 'start' },
      ease: 'back.out(1.7)',
      overwrite: 'auto',
    },
  );
}

/**
 * Attaches a crisp GSAP pop-up entrance whenever a MapLibre Popup opens.
 */
export function attachPopupAnimation(popup: Popup): Popup {
  popup.on('open', () => {
    if (prefersReducedMotion()) return;
    const content = popup.getElement()?.querySelector<HTMLElement>('.maplibregl-popup-content');
    if (!content) return;
    gsap.fromTo(
      content,
      { y: 6, scale: 0.94, opacity: 0 },
      { y: 0, scale: 1, opacity: 1, duration: 0.22, ease: 'back.out(1.5)', overwrite: 'auto' },
    );
  });
  return popup;
}

/**
 * Plays a single subtle GSAP focus pulse on the route's glow layer when selected.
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
    duration: 0.32,
    ease: 'power2.out',
  }).to(proxy, {
    width: settledWidth,
    opacity: settledOpacity,
    duration: 0.38,
    ease: 'power2.inOut',
  });
  return tl;
}
