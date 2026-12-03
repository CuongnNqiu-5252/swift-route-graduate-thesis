import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previewMapStopDrop } from '../src/application/dispatch-stop-order.ts';

function plan(id, stops) {
  return { plan_id: id, ordered_stop_ids: stops };
}

test('dropping a stop on a different draft marker keeps that draft’s existing stops', () => {
  const blue = plan('blue', ['E', 'F', 'B']);
  const green = plan('green', ['A']);

  const edit = previewMapStopDrop(blue, green, ['B'], 'A');

  assert.deepEqual(edit, { orderIds: ['B'], sourceIds: ['E', 'F'], targetIds: ['A', 'B'] });
});

test('the map preview shows route membership while leaving the final order for the server', () => {
  const blue = plan('blue', ['E', 'F', 'B']);
  const green = plan('green', ['A', 'C', 'D']);

  const edit = previewMapStopDrop(blue, green, ['B'], 'D');

  assert.deepEqual(edit, { orderIds: ['B'], sourceIds: ['E', 'F'], targetIds: ['A', 'C', 'D', 'B'] });
});

test('dropping on a marker within the same route exchanges the two stops', () => {
  const green = plan('green', ['A', 'B', 'C']);

  const edit = previewMapStopDrop(green, green, ['A'], 'C');

  assert.deepEqual(edit.sourceIds, ['C', 'B', 'A']);
  assert.deepEqual(edit.targetIds, ['C', 'B', 'A']);
  assert.deepEqual(green.ordered_stop_ids, ['A', 'B', 'C']);
});
