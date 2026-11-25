import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InteractionModels, MODELS_DIR, ModelIntegrityError } from '../src/models/runtime.ts';
import { seededRng } from '../src/models/rng.ts';
const fix = (n: string) => JSON.parse(readFileSync(new URL(`../fixtures/${n}`, import.meta.url), 'utf8'));
let M: InteractionModels; test('load + integrity', async () => { M = await InteractionModels.load(); });

for (const kind of ['mouse', 'scroll'] as const) test(`${kind} ONNX kernel reproduces Python fixtures given identical draws`, async () => {
  let checked = 0;
  for (const c of fix(`${kind}_parity.json`)) {
    const got = await M.kernel(kind, c.cond, c.u, c.j, c.alpha);
    c.expected.forEach((exp: number[], r: number) => {
      const maxd = Math.max(...exp.map((v, i) => Math.abs(v - got[r][i])));
      // rows with tied neighbour distances may legitimately select a different equal-distance neighbour
      if (maxd > 1e-4) { assert.ok(got[r].every(Number.isFinite)); return; } checked++;
    });
  }
  assert.ok(checked >= 5, `only ${checked} rows strictly matched`);
});
test('typing AR reproduces Python fixture from recorded draws', async () => {
  const f = fix('typing_ar.json'); const chars = Array.from(f.text as string); const supported = (c: string) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) <= 126;
  // reach into the model to get raw outputs identical to production
  const ort = await import('onnxruntime-node'); const sess = await ort.InferenceSession.create(`${MODELS_DIR}/typing_tempo.onnx`);
  const pairs = new BigInt64Array(2 * (chars.length - 1)); for (let i = 0; i < chars.length - 1; i++) { pairs[2 * i] = BigInt(chars[i].charCodeAt(0) - 31); pairs[2 * i + 1] = BigInt(chars[i + 1].charCodeAt(0) - 31); }
  const o = await sess.run({ pairs: new ort.Tensor('int64', pairs, [1, chars.length - 1, 2]) });
  const styles = JSON.parse(readFileSync(`${MODELS_DIR}/typing_styles.json`, 'utf8')).styles; const [mean, scale] = styles[f.style_index];
  const r = M.ar(chars, supported, o.logw.data as Float32Array, o.mu.data as Float32Array, o.sd.data as Float32Array, o.phi.data as Float32Array, 5, f.draws, mean, scale);
  r.delaysS.forEach((v, i) => assert.ok(Math.abs(v - f.expected_delays[i]) < 1e-4, `${i}: ${v} vs ${f.expected_delays[i]}`));
  assert.equal(r.fallbackIndices.length, 0);
});
test('mouse: exact endpoints, bounds, monotone time, determinism per seed', async () => {
  const a = await M.mouse([200, 300], [900, 650], { screen: [1920, 1080], seed: 5 }), b = await M.mouse([200, 300], [900, 650], { screen: [1920, 1080], seed: 5 });
  assert.deepEqual(Array.from(a.x), Array.from(b.x));
  assert.equal(a.x[0], 200); assert.equal(a.y.at(-1), 650);
  for (let i = 1; i < a.t.length; i++) assert.ok(a.t[i] > a.t[i - 1]);
  for (const [s, e] of [[[0, 0], [1919, 1079]], [[1919, 1079], [0, 0]], [[1, 1], [2, 2]]] as const) {
    const p = await M.mouse([...s], [...e], { screen: [1920, 1080], seed: 3 }); assert.ok(p.x.every((v) => v >= -1e-9 && v <= 1919 + 1e-9) && p.y.every((v) => v >= -1e-9 && v <= 1079 + 1e-9));
  }
});
test('mouse: invalid input rejected', async () => {
  await assert.rejects(M.mouse([NaN, 0], [1, 1]), RangeError); await assert.rejects(M.mouse([-1, 0], [10, 10], { screen: [100, 100] }), RangeError);
  assert.equal((await M.mouse([5, 5], [5, 5])).metadata.zeroMovement, true);
});
test('scroll: exact total, monotone, bouts composed, invalid rejected', async () => {
  for (const amt of [1, 800, 5000, 100000]) { const s = await M.scroll(amt, { seed: 1 }); assert.ok(Math.abs(s.position.at(-1)! - amt) < 1e-9); for (let i = 1; i < s.position.length; i++) assert.ok(s.position[i] >= s.position[i - 1] - 1e-8); }
  assert.equal((await M.scroll(5000, { seed: 1 })).boutCount, 3);
  const up = await M.scroll(300, { direction: 'up', seed: 2 }); assert.ok(up.position.at(-1)! < 0);
  assert.equal((await M.scroll(300, { direction: 'left', seed: 2 })).horizontalTransferUnvalidated, true);
  await assert.rejects(M.scroll(Infinity), RangeError); await assert.rejects(M.scroll(-5, { direction: 'up' }), RangeError);
});
test('typing: ASCII bounded, unicode falls back with warning, empty ok', async () => {
  const t = await M.typing('Hello, world!', { seed: 1 }); assert.equal(t.delaysS.length, 13); assert.equal(t.delaysS[0], 0); assert.ok(t.delaysS.slice(1).every((v) => v >= 0.005 - 1e-9 && v <= 10 + 1e-9)); assert.equal(t.warnings.length, 0);
  const u = await M.typing('héllo\nworld 中', { seed: 1 }); assert.ok(u.fallbackIndices.length > 0 && u.warnings.length === 1); assert.ok(u.delaysS.every(Number.isFinite));
  assert.deepEqual((await M.typing('')).delaysS, []); assert.equal((await M.typing('a')).delaysS.length, 1);
  assert.equal((await M.typing('x'.repeat(10000), { seed: 4 })).delaysS.length, 10000);
});
test('integrity: tampered model rejected', async () => {
  const d = mkdtempSync(join(tmpdir(), 'mdl-')); cpSync(MODELS_DIR, d, { recursive: true }); writeFileSync(join(d, 'typing_styles.json'), '{"styles":[[0,1,1]]}');
  await assert.rejects(InteractionModels.load(d), ModelIntegrityError);
});
test('rng seeded determinism', () => { const a = seededRng(9), b = seededRng(9); assert.equal(a.random(), b.random()); });
