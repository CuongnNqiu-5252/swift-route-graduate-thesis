import type { TrackingSignal } from '@/application/hooks/use-order-live-tracking';
import {
  DEFAULT_DRIVER_AVATAR_URL,
  resolveCachedAvatarUrl,
} from '@/infrastructure/repositories/avatar.repository';

export interface DriverMapMarkerState {
  name?: string;
  vehicle?: string;
  vehicleType?: string;
  avatarPath?: string;
  signal: TrackingSignal;
  bearing?: number;
  selected?: boolean;
}

export interface DriverMapMarkerController {
  element: HTMLElement;
  update: (state: DriverMapMarkerState) => void;
  destroy: () => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function signalAccent(signal: TrackingSignal): string {
  switch (signal) {
    case 'live':
      return '#059669';
    case 'reconnecting':
    case 'waiting':
      return '#d97706';
    case 'stale':
    default:
      return '#64748b';
  }
}

function signalTextColor(signal: TrackingSignal): string {
  switch (signal) {
    case 'live':
      return '#047857';
    case 'reconnecting':
    case 'waiting':
      return '#b45309';
    case 'stale':
    default:
      return '#475569';
  }
}

function signalStatusText(signal: TrackingSignal): string {
  switch (signal) {
    case 'live':
      return 'Trực tuyến';
    case 'reconnecting':
      return 'Đang kết nối lại';
    case 'waiting':
      return 'Đang chờ tín hiệu';
    case 'stale':
    default:
      return 'Vị trí gần nhất';
  }
}

function shortDriverName(name?: string): string {
  const cleaned = (name ?? '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  if (!cleaned) return '';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length <= 2) return cleaned;
  return parts.slice(-2).join(' ');
}

function normalizeVehicleKind(vehicleType?: string, vehicleLabel?: string): 'motorcycle' | 'van' | 'car' {
  const raw = `${vehicleType ?? ''} ${vehicleLabel ?? ''}`.toUpperCase();
  if (raw.includes('VAN') || raw.includes('TRUCK') || raw.includes('TAI') || raw.includes('TẢI')) {
    return 'van';
  }
  if (raw.includes('CAR') || raw.includes('OTO') || raw.includes('Ô TÔ') || raw.includes('SEDAN')) {
    return 'car';
  }
  return 'motorcycle';
}

function createVehicleSvg(kind: 'motorcycle' | 'van' | 'car'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '11');
  svg.setAttribute('height', '11');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const add = (tag: string, attrs: Record<string, string>) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val);
    svg.appendChild(node);
  };

  if (kind === 'van') {
    // Compact delivery van silhouette (Lucide Truck geometry)
    add('path', { d: 'M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2' });
    add('path', { d: 'M15 18h2' });
    add('path', { d: 'M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14' });
    add('circle', { cx: '7', cy: '18', r: '2' });
    add('circle', { cx: '17', cy: '18', r: '2' });
  } else if (kind === 'car') {
    // Compact passenger car silhouette
    add('path', { d: 'M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9L18 10l-2-4H8L6 10l-2.5 1.1C2.7 11.3 2 12.1 2 13v3c0 .6.4 1 1 1h2' });
    add('circle', { cx: '7', cy: '17', r: '2' });
    add('circle', { cx: '17', cy: '17', r: '2' });
  } else {
    // Compact motorbike / courier silhouette
    add('circle', { cx: '5.5', cy: '17.5', r: '3' });
    add('circle', { cx: '18.5', cy: '17.5', r: '3' });
    add('path', { d: 'M15 6h2.5l1.5 6' });
    add('path', { d: 'M8.5 17.5h4.5l3-6.5H10l-2 3.5' });
  }

  return svg;
}

function bindAvatarImage(img: HTMLImageElement, avatarPath?: string): { cancel: () => void } {
  let cancelled = false;
  img.src = DEFAULT_DRIVER_AVATAR_URL;
  img.onerror = () => {
    if (img.src.endsWith(DEFAULT_DRIVER_AVATAR_URL)) return;
    img.src = DEFAULT_DRIVER_AVATAR_URL;
  };

  if (avatarPath) {
    void resolveCachedAvatarUrl(avatarPath).then((resolvedUrl) => {
      if (cancelled) return;
      img.src = resolvedUrl ?? DEFAULT_DRIVER_AVATAR_URL;
    });
  }

  return {
    cancel: () => {
      cancelled = true;
    },
  };
}

/**
 * Builds an interactive MapLibre driver marker inspired by Onfleet, Grab, and Ahamove:
 * circular driver avatar inside a teardrop pin anchored to exact GPS coordinates,
 * subtle live pulse, directional heading chevron when bearing is available,
 * vehicle type micro-badge, and a compact name chip.
 */
export function createDriverMapMarker(initial: DriverMapMarkerState): DriverMapMarkerController {
  const container = document.createElement('div');
  container.className = 'swift-driver-marker';

  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'swift-driver-pin';
  pin.dataset.markerPin = 'true';

  const headingRing = document.createElement('span');
  headingRing.className = 'swift-driver-heading';
  headingRing.setAttribute('aria-hidden', 'true');
  const headingArrow = document.createElement('span');
  headingArrow.className = 'swift-driver-heading-arrow';
  headingRing.append(headingArrow);

  const tail = document.createElement('span');
  tail.className = 'swift-driver-tail';
  tail.setAttribute('aria-hidden', 'true');

  const frame = document.createElement('span');
  frame.className = 'swift-driver-avatar-frame';

  const img = document.createElement('img');
  img.className = 'swift-driver-avatar-img';
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  frame.append(img);

  const vehicleBadge = document.createElement('span');
  vehicleBadge.className = 'swift-driver-vehicle-badge';
  vehicleBadge.setAttribute('aria-hidden', 'true');

  pin.append(headingRing, tail, frame, vehicleBadge);

  const anchor = document.createElement('span');
  anchor.className = 'swift-driver-anchor';
  anchor.setAttribute('aria-hidden', 'true');
  const pulse = document.createElement('span');
  pulse.className = 'swift-driver-anchor-pulse';
  const anchorDot = document.createElement('span');
  anchorDot.className = 'swift-driver-anchor-dot';
  anchor.append(pulse, anchorDot);

  const label = document.createElement('span');
  label.className = 'swift-driver-label';
  label.setAttribute('aria-hidden', 'true');
  const labelDot = document.createElement('span');
  labelDot.className = 'swift-driver-label-dot';
  const labelText = document.createElement('span');
  labelText.className = 'swift-driver-label-text';
  label.append(labelDot, labelText);

  container.append(pin, anchor, label);

  let currentAvatarPath: string | undefined = '__uninitialized__';
  let currentVehicleKind: 'motorcycle' | 'van' | 'car' | null = null;
  let avatarBinding: { cancel: () => void } | null = null;

  const update = (state: DriverMapMarkerState) => {
    const accent = signalAccent(state.signal);
    const isSelected = Boolean(state.selected);
    const size = isSelected ? '46px' : '40px';

    container.dataset.signal = state.signal;
    container.dataset.selected = String(isSelected);
    container.style.setProperty('--driver-accent', accent);
    container.style.setProperty('--driver-size', size);
    container.style.zIndex = isSelected ? '28' : state.signal === 'live' ? '22' : '18';

    const displayName = state.name?.trim() || 'Tài xế';
    pin.setAttribute('aria-label', `${displayName} · ${signalStatusText(state.signal)}`);
    pin.title = state.vehicle ? `${displayName} (${state.vehicle})` : displayName;

    const shortName = shortDriverName(state.name);
    if (shortName) {
      labelText.textContent = shortName;
      label.style.display = 'inline-flex';
    } else {
      label.style.display = 'none';
    }

    const hasBearing = typeof state.bearing === 'number' && Number.isFinite(state.bearing);
    if (hasBearing && state.signal === 'live') {
      headingRing.style.opacity = '1';
      headingRing.style.transform = `rotate(${Math.round(state.bearing!)}deg)`;
    } else {
      headingRing.style.opacity = '0';
    }

    const vehicleKind = normalizeVehicleKind(state.vehicleType, state.vehicle);
    if (vehicleKind !== currentVehicleKind) {
      currentVehicleKind = vehicleKind;
      vehicleBadge.replaceChildren(createVehicleSvg(vehicleKind));
    }

    if (state.avatarPath !== currentAvatarPath) {
      currentAvatarPath = state.avatarPath;
      avatarBinding?.cancel();
      avatarBinding = bindAvatarImage(img, state.avatarPath);
    }
  };

  update(initial);

  return {
    element: container,
    update,
    destroy: () => {
      avatarBinding?.cancel();
      avatarBinding = null;
    },
  };
}

export function buildDriverPopupContent(options: {
  name: string;
  vehicle?: string;
  lat: number;
  lng: number;
  signal: TrackingSignal;
  avatarPath?: string;
}): HTMLElement {
  const root = document.createElement('div');
  Object.assign(root.style, {
    minWidth: '210px',
    maxWidth: '256px',
    fontFamily: 'inherit',
  });

  const header = document.createElement('div');
  Object.assign(header.style, {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
  });

  const avatar = document.createElement('img');
  avatar.alt = '';
  avatar.decoding = 'async';
  Object.assign(avatar.style, {
    width: '38px',
    height: '38px',
    borderRadius: '9999px',
    objectFit: 'cover',
    flexShrink: '0',
    border: `2px solid ${signalAccent(options.signal)}`,
    background: '#e6f4f1',
  });
  bindAvatarImage(avatar, options.avatarPath);

  const info = document.createElement('div');
  Object.assign(info.style, { minWidth: '0', flex: '1' });

  const heading = document.createElement('p');
  heading.textContent = options.name;
  Object.assign(heading.style, {
    margin: '0',
    fontSize: '13px',
    fontWeight: '700',
    color: '#0f172a',
    lineHeight: '18px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  });

  const statusRow = document.createElement('div');
  Object.assign(statusRow.style, {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    marginTop: '2px',
    fontSize: '11px',
    fontWeight: '600',
    color: signalTextColor(options.signal),
  });

  const statusDot = document.createElement('span');
  Object.assign(statusDot.style, {
    width: '6px',
    height: '6px',
    borderRadius: '9999px',
    background: signalAccent(options.signal),
    display: 'inline-block',
  });

  const statusLabel = document.createElement('span');
  statusLabel.textContent = signalStatusText(options.signal);
  statusRow.append(statusDot, statusLabel);

  info.append(heading, statusRow);
  header.append(avatar, info);

  const meta = document.createElement('p');
  meta.textContent = `${options.vehicle ? `${options.vehicle} · ` : ''}${options.lat.toFixed(5)}, ${options.lng.toFixed(5)}`;
  Object.assign(meta.style, {
    margin: '8px 0 0',
    paddingTop: '7px',
    borderTop: '1px solid #e2e8f0',
    fontSize: '11px',
    lineHeight: '16px',
    color: '#475569',
    fontVariantNumeric: 'tabular-nums',
  });

  root.append(header, meta);
  return root;
}
