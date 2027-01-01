import { test } from 'node:test'; import assert from 'node:assert/strict';
import { safeRestore } from '../dist/index.js';

test('longest tag first, whole words only, one pass', () => {
  assert.equal(safeRestore('TAG_10 TAG_1', { TAG_1: 'a', TAG_10: 'b' }), 'b a');
  assert.equal(safeRestore('Anna Ann', { Ann: 'X' }), 'Anna X');
  assert.equal(safeRestore('A_1', { A_1: 'B_1', B_1: 'z' }), 'B_1');
  assert.equal(safeRestore('K_1', new Map([['K_1', '$& $1']])), '$& $1');
  assert.equal(safeRestore('constructor', { x: 'y' }), 'constructor');
});
test('never list, bad input and JSON escaping', () => {
  assert.equal(safeRestore('[A] [B]', { '[A]': '1', '[B]': '2' }, { never: ['[B]'] }), '1 [B]');
  for (const bad of [{ '': 'x' }, { ' ': 'x' }, { a: 1 }]) assert.throws(() => safeRestore('a', bad), { code: 'BAD_TAG' });
  const out = safeRestore(JSON.stringify({ a: '<N "1">' }), { '<N "1">': 'Ann "A" Lee\n' }); assert.equal(JSON.parse(out).a, 'Ann "A" Lee\n');
});
test('thousands of tags stay fast', () => { const t = performance.now(); safeRestore('K_1 '.repeat(5e4), Object.fromEntries(Array.from({ length: 2e4 }, (_, i) => ['K_' + i, 'v']))); assert.ok(performance.now() - t < 1500); });
