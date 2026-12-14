import assert from 'node:assert/strict';
import test from 'node:test';
import { LngLat, LngLatBounds } from 'maplibre-gl';
import { animateMapToBounds, animateMapToPoint } from '../src/components/dispatch/gsap-map-camera.ts';

const bounds = new LngLatBounds([105.72, 10.01], [105.79, 10.05]);
const padding = { top: 64, left: 56, bottom: 56, right: 440 };

function camera(fitZoom, initialZoom) {
  const frames = [];
  let zoom = initialZoom;
  let center = new LngLat(105.75, 10.03);
  let insets = { top: 0, bottom: 0, left: 0, right: 0 };
  const move = (type, options) => {
    frames.push({ type, ...options });
    zoom = options.zoom;
    center = LngLat.convert(options.center);
    insets = options.padding;
  };
  return {
    frames,
    cameraForBounds: (_bounds, options) => ({ center: [105.75, 10.03], zoom: Math.min(options.maxZoom, fitZoom) }),
    getCenter: () => center,
    getZoom: () => zoom,
    getMinZoom: () => 0,
    getMaxZoom: () => 22,
    getPadding: () => insets,
    stop() {},
    easeTo: (options) => move('ease', options),
    flyTo: (options) => move('fly', options),
  };
}

test('even with one route, overview pulls back and repeated framing keeps the same zoom', () => {
  const map = camera(13.5, 13);
  animateMapToBounds(map, bounds, { overview: true });
  const overviewZoom = map.getZoom();
  animateMapToBounds(map, bounds, { padding });
  assert.equal(map.getZoom(), 13.5);
  assert.ok(map.getZoom() > overviewZoom);
  assert.deepEqual(map.frames.at(-1).padding, padding);
  animateMapToBounds(map, bounds, { overview: true });
  assert.equal(map.getZoom(), overviewZoom);
  animateMapToBounds(map, bounds, { overview: true });
  assert.equal(map.frames.length, 3);
  assert.ok(map.frames.every((frame) => frame.type === 'ease' && frame.duration > 0));
});

test('focusing a point keeps a fixed zoom and returning to the route zooms out', () => {
  const map = camera(14, 14);
  animateMapToPoint(map, [105.76, 10.04], { padding });
  const pointZoom = map.getZoom();
  assert.ok(pointZoom > 14);
  animateMapToPoint(map, [105.76, 10.04], { padding });
  assert.equal(map.frames.length, 1);
  animateMapToPoint(map, [105.77, 10.04], { padding });
  assert.equal(map.getZoom(), pointZoom);
  animateMapToBounds(map, bounds, { padding });
  assert.equal(map.getZoom(), 14);
});

test('point focus preserves a closer manual zoom', () => {
  const map = camera(14, 19);
  animateMapToPoint(map, [105.76, 10.04]);
  assert.equal(map.getZoom(), 19);
});

test('reduced motion keeps a shorter transition for explicit focus and overview actions', (t) => {
  const previousWindow = globalThis.window;
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });

  const map = camera(14, 13);
  animateMapToBounds(map, bounds, { padding, interactive: true });
  animateMapToPoint(map, [105.76, 10.04], { padding, interactive: true });
  animateMapToBounds(map, bounds, { overview: true, interactive: true });
  animateMapToBounds(map, bounds, { padding });

  const [routeFocus, pointFocus, overview, automaticFrame] = map.frames;
  for (const frame of [routeFocus, pointFocus, overview]) {
    assert.equal(frame.essential, true, 'MapLibre must animate an explicit camera action');
    assert.ok(frame.duration > 0 && frame.duration < automaticFrame.duration);
  }
  assert.equal(Boolean(automaticFrame.essential), false);
});
