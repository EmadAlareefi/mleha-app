import test from 'node:test';
import assert from 'node:assert/strict';
import { shelfLabelMatches } from '../shelf-rules';

test('a scanned pickup label must be the exact replacement label', () => {
  assert.equal(shelfLabelMatches('0123', '123'), false);
  assert.equal(shelfLabelMatches('0123', '0123\r'), true);
  assert.equal(shelfLabelMatches('0123', undefined), false);
  assert.equal(shelfLabelMatches('', ''), false);
});
