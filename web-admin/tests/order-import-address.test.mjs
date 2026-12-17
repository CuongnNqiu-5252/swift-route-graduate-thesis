import assert from 'node:assert/strict';
import test from 'node:test';
import { selectOrderImportAddress } from '../src/application/order-import-address.ts';

const first = { place_id: 'first', description: '225 Đường 3/2, Quận 10, Hồ Chí Minh' };
const second = { place_id: 'second', description: '225 Đường 3 Tháng 2, Tân An, Cần Thơ' };

test('ranks a unique exact address above the top Goong suggestion', () => {
  assert.deepEqual(selectOrderImportAddress('225 đường 3 tháng 2; Tân An  Cần Thơ', [first, second], true), {
    candidate: second,
    isSuggestion: false,
  });
});

test('takes the highest-ranked Goong suggestion when no address matches exactly', () => {
  assert.deepEqual(selectOrderImportAddress('225 đường 3/2', [first, second], true), {
    candidate: first,
    isSuggestion: true,
  });
  assert.equal(selectOrderImportAddress('225 đường 3/2', [], true), null);
  assert.equal(selectOrderImportAddress('225 đường 3/2', [first, second], false), null);
});

test('keeps the first of multiple exact matches reviewable as a suggestion', () => {
  const duplicate = { ...second, place_id: 'duplicate' };
  assert.deepEqual(selectOrderImportAddress(second.description, [first, second, duplicate], true), {
    candidate: second,
    isSuggestion: true,
  });
  assert.equal(selectOrderImportAddress(second.description, [first, second, duplicate], false), null);
});
