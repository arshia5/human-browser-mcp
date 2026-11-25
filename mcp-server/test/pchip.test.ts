import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pchip } from '../src/models/pchip.ts';
const fx = JSON.parse(readFileSync(new URL('../fixtures/pchip.json', import.meta.url), 'utf8'));
test('pchip matches scipy fixtures', () => {
  for (const f of fx) {
    const got = pchip(f.x, f.y, f.q);
    for (let i = 0; i < got.length; i++) assert.ok(Math.abs(got[i] - f.expected[i]) < 1e-9, `idx ${i}: ${got[i]} vs ${f.expected[i]}`);
  }
});
test('pchip rejects non-increasing x', () => assert.throws(() => pchip([0, 0, 1], [0, 1, 2], [0.5])));
test('pchip two points is linear', () => assert.deepEqual(Array.from(pchip([0, 2], [0, 4], [1])), [2]));
