import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { encode } = require('@googlemaps/polyline-codec');
const source = readFileSync(new URL('../src/application/dispatch-route-snapshot.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
});
const geometry = {};
new Function('require', 'exports', outputText)(require, geometry);
const { readDispatchMapStops, readPlanStopTimings } = geometry;

const depot = [10.001, 105.001];
const bend = [10.015, 105.003];
const a = [10.012, 105.009];
const b = [10.025, 105.01];
const saved = JSON.stringify([
  { stop_id: 'A', location: { lat: a[0], lng: a[1] }, estimated_arrival_minutes: 5, inbound_polyline: encode([depot, bend, a], 5) },
  { stop_id: 'A2', location: { lat: a[0], lng: a[1] }, estimated_arrival_minutes: 10, inbound_polyline: '' },
  { stop_id: 'B', location: { lat: b[0], lng: b[1] }, estimated_arrival_minutes: 14, inbound_polyline: encode([a, b], 5) },
]);
const plan = (ids, waypoints = saved) => ({ ordered_stop_ids: ids, route_waypoints: waypoints });
const map = (plan, orders = new Map()) => readDispatchMapStops(plan, orders, 'Delivery');

test('decodes the saved Routing Engine path in stop order, retaining its road bends', () => {
  const current = plan(['A', 'A2', 'B']);
  const { stops, roadCoordinates } = map(current);
  assert.deepEqual(stops.map((stop) => stop.id), ['A', 'A2', 'B']);
  assert.deepEqual(roadCoordinates,
    [depot, bend, a, b].map(([lat, lng]) => [lng, lat]));
  assert.equal(readPlanStopTimings(current).get('B').eta, 14);
});

test('falls back for legacy, incomplete or out-of-date route geometry', () => {
  assert.equal(map(plan(['B', 'A2', 'A'])).roadCoordinates, undefined);
  assert.equal(map(plan(['A'], '[{"stop_id":"A"}]')).roadCoordinates, undefined);
  assert.equal(map(plan(['A'], '[{"stop_id":"A","location":{"lat":10,"lng":105},"inbound_polyline":"!"}]')).roadCoordinates, undefined);
});

test('a stale snapshot cannot restore removed stops, their path or stop ETAs', () => {
  const current = plan(['A', 'C']);
  const orders = new Map([
    ['A', { delivery_lat: 10.05, delivery_lng: 105.05 }],
    ['C', { delivery_lat: 10.07, delivery_lng: 105.07 }],
  ]);
  const { stops, roadCoordinates } = map(current, orders);
  assert.deepEqual(stops.map((stop) => [stop.id, stop.location.lat]), [['A', 10.05], ['C', 10.07]]);
  assert.equal(roadCoordinates, undefined);
  assert.equal(readPlanStopTimings(current).size, 0);
});
