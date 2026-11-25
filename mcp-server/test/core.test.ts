import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Budget, withRetry } from '../src/core/bounds.ts';
import { InputMutex } from '../src/core/mutex.ts';
import { StateMachine } from '../src/core/state.ts';
import { AutomationError } from '../src/core/result.ts';
import * as C from '../src/core/coords.ts';
import { SimulationProvider } from '../src/native/simProvider.ts';
import { InputController } from '../src/native/controller.ts';

const code = async (p: Promise<unknown>) => { try { await p; return 'none'; } catch (e: any) { return e.code ?? e.constructor.name; } };
const lim = (o: Partial<Budget['limits']> = {}) => ({ deadlineMs: 2000, maxActions: 5, maxRetries: 2, maxIterations: 10, ...o });

test('budget: deadline aborts sleep', async () => { const b = new Budget(lim({ deadlineMs: 50 })); assert.equal(await code(b.sleep(1000)), 'DEADLINE_EXCEEDED'); b.dispose(); });
test('budget: cancel aborts guard and sleep', async () => { const b = new Budget(lim()); const p = b.guard(new Promise(() => {})); b.cancel(); assert.equal(await code(p), 'CANCELLED'); b.dispose(); });
test('budget: action/iteration/retry limits', () => {
  const b = new Budget(lim({ maxActions: 2, maxIterations: 2, maxRetries: 1 })); b.action(); b.action(); assert.throws(() => b.action(), { code: 'MAX_ACTIONS_EXCEEDED' });
  b.tick(); b.tick(); assert.throws(() => b.tick(), { code: 'MAX_ACTIONS_EXCEEDED' }); b.retry(); assert.throws(() => b.retry(), { code: 'MAX_RETRIES_EXCEEDED' }); b.dispose();
});
test('budget: invalid limits rejected', () => assert.throws(() => new Budget(lim({ deadlineMs: 0 })), { code: 'INVALID_ARGUMENT' }));
test('retry: non-idempotent never retried; idempotent bounded', async () => {
  let n = 0; const b = new Budget(lim({ maxRetries: 2 }));
  assert.equal(await code(withRetry(b, false, async () => { n++; throw new Error('x'); }, () => true)), 'Error'); assert.equal(n, 1);
  n = 0; assert.equal(await code(withRetry(b, true, async () => { n++; throw new Error('x'); }, () => true)), 'MAX_RETRIES_EXCEEDED'); assert.equal(n, 3); b.dispose();
});
test('mutex: serializes, FIFO, cancels queued, queue bound', async () => {
  const m = new InputMutex(), order: number[] = []; const r1 = await m.acquire();
  const p2 = m.run(undefined, async () => { order.push(2); }), p3 = m.run(undefined, async () => { order.push(3); });
  const ac = new AbortController(); const p4 = m.acquire(ac.signal); ac.abort(); assert.equal(await code(p4), 'CANCELLED');
  assert.equal(m.pending, 2); r1(); await Promise.all([p2, p3]); assert.deepEqual(order, [2, 3]);
  const r = await m.acquire(); const q = Array.from({ length: 16 }, () => m.acquire().catch(() => {})); assert.equal(await code(m.acquire()), 'BUSY'); assert.equal(m.cancelAll(), 16); r(); await Promise.all(q);
});
test('mutex: concurrent runs never overlap', async () => {
  const m = new InputMutex(); let inside = 0, max = 0; await Promise.all(Array.from({ length: 8 }, () => m.run(undefined, async () => { inside++; max = Math.max(max, inside); await new Promise((r) => setTimeout(r, 5)); inside--; }))); assert.equal(max, 1);
});
test('state machine: legal flow, illegal transitions rejected, cancelled latch', () => {
  const s = new StateMachine(); for (const x of ['OBSERVING', 'RESOLVING', 'VALIDATING', 'EXECUTING', 'VERIFYING', 'COMPLETED'] as const) s.to(x);
  assert.throws(() => s.to('EXECUTING')); s.to('IDLE'); s.to('OBSERVING'); s.force('CANCELLED'); assert.throws(() => s.to('OBSERVING')); s.to('IDLE');
});
const v: C.ViewportState = { scrollX: 0, scrollY: 300, width: 1000, height: 700, devicePixelRatio: 2 };
test('coords: transforms roundtrip', () => {
  const p = { x: 120, y: 450 }; assert.deepEqual(C.viewport2doc(C.doc2viewport(p, v), v), p); assert.deepEqual(C.viewport2norm(C.norm2viewport({ x: .25, y: .5 }, v), v), { x: .25, y: .5 });
});
const win = { x: 100, y: 80, w: 1000, h: 800 };
const mk = (sx: number, sy: number, ox: number, oy: number, noise = 0) => [{ x: 10, y: 10 }, { x: 900, y: 20 }, { x: 40, y: 600 }, { x: 800, y: 650 }].map((c, i) => ({ client: c, screen: { x: ox + sx * c.x + (i === 1 ? noise : 0), y: oy + sy * c.y } }));
test('calibration: recovers scale/offset (zoom 1.25) and maps back', () => {
  const c = C.fitCalibration(mk(1.25, 1.25, 105, 152), { window: win, dpr: 2, zoomPrior: 1.25 }); assert.ok(Math.abs(c.sx - 1.25) < 1e-9 && Math.abs(c.ox - 105) < 1e-9);
  const s = C.viewport2screen({ x: 500, y: 300 }, c); assert.ok(Math.hypot(...Object.values(C.screen2viewport(s, c)).map((v, i) => v - [500, 300][i])) < 1e-9);
});
test('calibration: rejects too few, degenerate, noisy, wrong-scale', () => {
  assert.throws(() => C.fitCalibration(mk(1, 1, 0, 0).slice(0, 2), { window: win, dpr: 1 }), { code: 'CALIBRATION_FAILED' });
  assert.throws(() => C.fitCalibration([1, 2, 3].map(() => ({ client: { x: 5, y: 5 }, screen: { x: 9, y: 9 } })), { window: win, dpr: 1 }), { code: 'CALIBRATION_FAILED' });
  assert.throws(() => C.fitCalibration(mk(1, 1, 0, 0, 20), { window: win, dpr: 1 }), { code: 'CALIBRATION_FAILED' });
  assert.throws(() => C.fitCalibration(mk(2, 2, 0, 0), { window: win, dpr: 1, zoomPrior: 1 }), { code: 'CALIBRATION_FAILED' });
  assert.throws(() => C.fitCalibration([{ client: { x: NaN, y: 0 }, screen: { x: 0, y: 0 } }, ...mk(1, 1, 0, 0)], { window: win, dpr: 1 }), { code: 'CALIBRATION_FAILED' });
});
const disp: C.Display[] = [{ id: 0, x: 0, y: 0, width: 1512, height: 982, scale: 2 }, { id: 1, x: -1920, y: -200, width: 1920, height: 1080, scale: 1 }];
test('coords: physical conversion and multi-monitor negative origin', () => {
  const r = C.screen2physical({ x: 100.5, y: 50 }, disp); assert.equal(r.x, 201); assert.equal(r.display.id, 0);
  const n = C.screen2physical({ x: -1000, y: 0 }, disp); assert.equal(n.display.id, 1); assert.equal(n.x, 920); assert.deepEqual(C.physical2screen(n.display, n.x, n.y), { x: -1000, y: 0 });
  assert.throws(() => C.screen2physical({ x: 5000, y: 0 }, disp), { code: 'COORDINATES_UNRELIABLE' });
});
test('resolveTarget: invalidates on move/dpr/age/offscreen', () => {
  const c = C.fitCalibration(mk(1, 1, 100, 150), { window: win, dpr: 2 }); const now = { window: win, dpr: 2 };
  assert.deepEqual(C.resolveTarget({ x: 10, y: 10 }, v, c, disp, now), { x: 110, y: 160 });
  assert.throws(() => C.resolveTarget({ x: 10, y: 10 }, v, c, disp, { window: { ...win, x: 160 }, dpr: 2 }), { code: 'COORDINATES_UNRELIABLE' });
  assert.throws(() => C.resolveTarget({ x: 10, y: 10 }, v, c, disp, { window: win, dpr: 1 }), { code: 'COORDINATES_UNRELIABLE' });
  assert.throws(() => C.resolveTarget({ x: 10, y: 10 }, v, undefined, disp, now), { code: 'COORDINATES_UNRELIABLE' });
  assert.throws(() => C.resolveTarget({ x: 5000, y: 10 }, v, c, disp, now), { code: 'NOT_VISIBLE' });
  const far = C.fitCalibration(mk(1, 1, 9000, 150), { window: win, dpr: 2 }); assert.throws(() => C.resolveTarget({ x: 10, y: 10 }, v, far, disp, now), { code: 'COORDINATES_UNRELIABLE' });
});
async function ctl() { const sim = new SimulationProvider(); const c = new InputController(sim); c.timeScale = 50; await c.start(); return { sim, c }; }
test('controller: path replay produces ordered moves; click down/up', async () => {
  const { sim, c } = await ctl(); const b = new Budget(lim()); await c.run(b, async () => { await c.movePath(b, [0, .01, .02], [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }]); await c.click(b); });
  assert.deepEqual(sim.events.map((e) => e.type), ['move', 'move', 'move', 'down', 'up']); b.dispose();
});
test('controller: user input mid-path cancels immediately, releases buttons, latches until resume', async () => {
  const { sim, c } = await ctl(); c.timeScale = 1; const b = new Budget(lim()); await sim.mouseDown(0);
  const t = [...Array(100).keys()].map((i) => i * 0.02), pts = t.map((_, i) => ({ x: i, y: i }));
  const run = c.run(b, () => c.movePath(b, t, pts)); setTimeout(() => sim.injectUser(), 60);
  assert.equal(await code(run), 'CANCELLED'); assert.ok(sim.events.filter((e) => e.type === 'move').length < 10); assert.equal(sim.buttons.size, 0); assert.ok(sim.events.some((e) => e.type === 'releaseAll'));
  assert.equal(await code(c.run(new Budget(lim()), async () => {})), 'RESUME_REQUIRED'); assert.throws(() => c.resume(false), { code: 'NOT_AUTHORIZED' }); c.resume(true); await c.run(new Budget(lim()), async () => {}); b.dispose();
});
test('controller: emergency stop cancels queued ops', async () => {
  const { sim, c } = await ctl(); c.timeScale = 1; const b1 = new Budget(lim()), b2 = new Budget(lim());
  const r1 = c.run(b1, () => b1.sleep(2000)), r2 = c.run(b2, async () => {}); setTimeout(() => sim.injectUser('emergency_stop'), 30);
  assert.deepEqual([await code(r1), await code(r2)], ['CANCELLED', 'CANCELLED']); assert.equal(c.reason, 'emergency_stop'); b1.dispose(); b2.dispose();
});
test('controller: provider failure surfaces and releases', async () => {
  const { sim, c } = await ctl(); sim.failNext = new Error('boom'); const b = new Budget(lim()); assert.equal(await code(c.run(b, () => c.movePath(b, [0], [{ x: 1, y: 1 }]))), 'Error'); assert.equal(c.cancelled, false); b.dispose();
});
test('controller: scroll carries remainders and uses wheel sign', async () => {
  const { sim, c } = await ctl(); const b = new Budget(lim()); await c.run(b, () => c.scrollPath(b, [0, .01, .02], [0, 10.4, 20.9], 'y'));
  const sum = sim.events.filter((e) => e.type === 'scroll').reduce((a, e: any) => a + e.dy, 0); assert.equal(sum, -21); b.dispose();
});
test('controller: typing guard failure stops immediately', async () => {
  const { sim, c } = await ctl(); const b = new Budget(lim({ maxActions: 100 }));
  const r = c.run(b, () => c.typeSchedule(b, [...'abcdef'], [0, .01, .01, .01, .01, .01], async (i) => { if (i === 3) throw new AutomationError('FOCUS_LOST', 'focus moved'); }));
  assert.equal(await code(r), 'FOCUS_LOST'); assert.equal(sim.events.filter((e) => e.type === 'text').length, 3); b.dispose();
});
test('controller: typing respects maxActions', async () => {
  const { c } = await ctl(); const b = new Budget(lim({ maxActions: 2 })); assert.equal(await code(c.run(b, () => c.typeSchedule(b, [...'abcd'], [0, 0, 0, 0]))), 'MAX_ACTIONS_EXCEEDED'); b.dispose();
});
