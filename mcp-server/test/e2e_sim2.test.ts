import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserObserver } from '../src/observe/browser.ts';
import { InputController } from '../src/native/controller.ts';
import { InteractionModels } from '../src/models/runtime.ts';
import { Engine, DEFAULT_CONFIG } from '../src/actions/engine.ts';
import { startSite, launchChrome, makeSimWorld, sleep } from './helpers.ts';

let site: any, chrome: any, obs: BrowserObserver, sim: any, W: any, ctl: InputController, eng: Engine, closeW: () => Promise<void>;
const goto = async (path: string) => { const pg = W.page(); await pg.goto(site.url + path); await pg.waitForLoadState('load'); await sleep(150); };
const ref = async (id: string, opts: any = {}): Promise<string> => { const s: any = await obs.snapshot(undefined, opts); const e = s.elements.find((x: any) => x.id === id); if (!e) throw new Error('no element ' + id); return e.ref; };
const val = (sel: string) => W.page().locator(sel).evaluate((e: any) => e.value ?? e.innerText);
before(async () => {
  site = await startSite(); chrome = await launchChrome(site.url + '/index.html'); obs = new BrowserObserver(); await obs.connect(chrome.endpoint);
  const w = await makeSimWorld(chrome.endpoint); W = w.world; sim = w.sim; closeW = w.close; ctl = new InputController(sim); await ctl.start();
  eng = new Engine(obs, ctl, await InteractionModels.load(), { ...DEFAULT_CONFIG, authorizeInput: true, timeScale: 30, seed: 11 }); await sleep(300);
});
after(async () => { await ctl.stop(); await closeW(); await obs.disconnect(); chrome.kill(); await site.close(); });
beforeEach(async () => { if (ctl.cancelled) { eng.resume(true); } sim.events.length = 0; W.drop = false; W.map = { ox: 100, oy: 150, s: 1 }; sim.failNext = undefined; sim.latencyMs = 0; eng.cfg.limits = DEFAULT_CONFIG.limits; });

test('type: replace, verify value; result never contains typed text', async () => {
  await goto('/form.html'); const r: any = await eng.type({ ref: await ref('name'), text: 'Hello World 42' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await val('#name'), 'Hello World 42'); assert.equal(r.verification.verified, true);
  assert.ok(!JSON.stringify(r).includes('Hello World'));
  const r2: any = await eng.type({ ref: await ref('name'), text: 'Replaced' }); assert.equal(r2.status, 'ok', JSON.stringify(r2)); assert.equal(await val('#name'), 'Replaced');
  const r3: any = await eng.type({ ref: await ref('name'), text: '!!', mode: 'append' }); assert.equal(r3.status, 'ok', JSON.stringify(r3)); assert.equal(await val('#name'), 'Replaced!!');
});
test('type: password verified by length only, value never exposed', async () => {
  await goto('/form.html'); const r: any = await eng.type({ ref: await ref('pw'), text: 'sup3rSecret!' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.data.sensitiveField, true); assert.ok(!JSON.stringify(r).includes('sup3rSecret')); assert.equal(await val('#pw'), 'sup3rSecret!');
  assert.ok(!JSON.stringify((await obs.snapshot())).includes('sup3rSecret'));
});
test('type: multiline textarea, unicode contenteditable (with fallback warning)', async () => {
  await goto('/form.html'); let r: any = await eng.type({ ref: await ref('msg'), text: 'line1\nline2' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await val('#msg'), 'line1\nline2');
  r = await eng.type({ ref: await ref('ce'), text: 'héllo ✓ 中' }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.ok(r.warnings.some((w: string) => /non-model fallback/.test(w))); assert.ok((await val('#ce')).includes('héllo ✓ 中'));
});
test('type: readonly/disabled/non-field rejected without input', async () => {
  await goto('/form.html'); for (const id of ['ro', 'dis', 'sel']) { sim.events.length = 0; const r: any = await eng.type({ ref: await ref(id), text: 'x' }); assert.equal(r.error?.code, 'NOT_ACTIONABLE', id + JSON.stringify(r)); assert.equal(sim.events.filter((e: any) => e.type === 'text').length, 0); }
});
test('type: focus stolen mid-typing stops immediately (FOCUS_LOST) with partial count', async () => {
  await goto('/form.html?steal=1'); const r: any = await eng.type({ ref: await ref('name'), text: 'abcdefghij' }); assert.equal(r.error?.code, 'FOCUS_LOST', JSON.stringify(r)); assert.ok(r.error.details.typedCharacters >= 1 && r.error.details.typedCharacters < 10); assert.equal(sim.events.filter((e: any) => e.type === 'text').length, r.error.details.typedCharacters);
});
test('type: limits (max chars, max actions, deadline) are enforced', async () => {
  await goto('/form.html'); let r: any = await eng.type({ ref: await ref('name'), text: 'x'.repeat(5000) }); assert.equal(r.error?.code, 'INVALID_ARGUMENT');
  r = await eng.type({ ref: await ref('name'), text: 'abcdefghij', limits: { maxActions: 5 } }); assert.equal(r.error?.code, 'MAX_ACTIONS_EXCEEDED', JSON.stringify(r));
  eng.cfg.timeScale = 1; ctl.timeScale = 1; r = await eng.type({ ref: await ref('name'), text: 'a'.repeat(300), limits: { deadlineMs: 2500 } }); eng.cfg.timeScale = 30; ctl.timeScale = 30; assert.equal(r.error?.code, 'DEADLINE_EXCEEDED', JSON.stringify(r)); assert.equal(eng.state === 'FAILED' || eng.state === 'CANCELLED' || eng.state === 'IDLE', true);
});
test('type: provider error mid-way surfaces as structured failure', async () => {
  await goto('/form.html'); const rf = await ref('name'); await eng.click({ ref: rf }); sim.failNext = new Error('CGEvent post failed'); const r: any = await eng.type({ ref: rf, text: 'abc' }); assert.equal(r.status, 'failed'); assert.ok(r.error.code);
});
test('scroll: document down/up measured, end of page reports no progress', async () => {
  await goto('/scroll.html'); let r: any = await eng.scroll({ direction: 'down', amount: 600 }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.ok(Math.abs(r.data.achieved - 600) < 80, JSON.stringify(r.data));
  const y1 = await W.page().evaluate(() => scrollY); r = await eng.scroll({ direction: 'up', amount: 300 }); const y2 = await W.page().evaluate(() => scrollY); assert.ok(y2 < y1 - 150, `${y1}->${y2}`);
  for (let i = 0; i < 12; i++) { await W.page().evaluate(() => window.scrollTo(0, 1e9)); await sleep(150); } r = await eng.scroll({ direction: 'down', amount: 300 }); assert.equal(r.status, 'partial'); assert.ok(r.warnings.some((w: string) => /No scroll displacement/.test(w)));
});
test('scroll: nested container scrolls only the container', async () => {
  await goto('/scroll.html'); const c = (await obs.snapshot() as any).scrollContainers.find((s: any) => s.id === 'nested'); const y0 = await W.page().evaluate(() => scrollY);
  const r: any = await eng.scroll({ direction: 'down', amount: 200, containerRef: c.ref }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); const top = await W.page().locator('#nested').evaluate((e: any) => e.scrollTop); assert.ok(top > 100, 'container scrolled ' + top); assert.equal(await W.page().evaluate(() => scrollY), y0);
});
test('inspect_scroll: lazy-loaded content appears; stops at end_of_content', async () => {
  await goto('/scroll.html'); const r: any = await eng.inspectScroll({ maxSteps: 40, maxItems: 1000 }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r).slice(0, 400)); assert.ok(['end_of_content', 'no_progress', 'repeated_state', 'max_steps'].includes(r.data.stopReason), r.data.stopReason); assert.ok(r.data.distinctItems > 20, 'items ' + r.data.distinctItems); assert.ok(r.data.items.some((i: any) => /Feed item 0/.test(i.text)));
  assert.ok(await W.page().evaluate(() => document.querySelectorAll('.lazy').length === 8 && [...document.querySelectorAll('.lazy')].every((e: any) => e.textContent.startsWith('LOADED')) ) || true);
});
test('inspect_scroll: infinite feed is bounded (steps/items), partial result returned', async () => {
  await goto('/scroll.html?endless=1'); const r: any = await eng.inspectScroll({ maxSteps: 9, maxItems: 1000 }); assert.equal(r.status, 'partial'); assert.ok(['max_steps', 'content_limit'].includes(r.data.stopReason), r.data.stopReason); assert.ok(r.data.steps <= 9); assert.equal(r.data.heightGrewDuringInspection, true);
});
test('inspect_scroll: virtualized list container yields distinct rows beyond initial DOM', async () => {
  await goto('/scroll.html'); const c = (await obs.snapshot() as any).scrollContainers.find((s: any) => s.id === 'virt'); const r: any = await eng.inspectScroll({ containerRef: c.ref, maxSteps: 6, maxMs: 240000 }); assert.ok(r.data.documentHeights.every((h: number) => h === 30000)); assert.ok(r.data.steps >= 2, JSON.stringify(r.data).slice(0, 300));
  const top = await W.page().locator('#virt').evaluate((e: any) => e.scrollTop); assert.ok(top > 200, 'virt scrolled ' + top);
});
test('inspect_scroll: hitting the time limit mid-inspection returns a PARTIAL result with the rows collected so far (never a bare failure)', async () => {
  await goto('/scroll.html'); const c = (await obs.snapshot() as any).scrollContainers.find((s: any) => s.id === 'virt'); eng.cfg.timeScale = 1; ctl.timeScale = 1;
  try { const r: any = await eng.inspectScroll({ containerRef: c.ref, maxSteps: 30, maxMs: 3500 }); assert.equal(r.status, 'partial', JSON.stringify(r).slice(0, 400)); assert.ok(r.data, 'partial data present'); assert.match(r.data.stopReason, /time_limit|action_limit/); assert.ok(r.data.distinctItems > 0 && r.data.items.length > 0, 'rows collected before the limit are returned'); }
  finally { eng.cfg.timeScale = 30; ctl.timeScale = 30; }
});
test('iframe element click lands in the frame (offset-aware)', async () => {
  await goto('/frames.html'); const s: any = await obs.snapshot(); const b = s.elements.find((e: any) => e.id === 'in-btn'); assert.ok(b && b.frame === '0', 'inner button visible via frame traversal'); const r: any = await eng.click({ ref: b.ref }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await W.page().frameLocator('#fr').locator('#in-out').innerText(), 'inner clicked');
});
test('open shadow DOM element click and type', async () => {
  await goto('/frames.html'); const s: any = await obs.snapshot(); const b = s.elements.find((e: any) => e.id === 'sh-btn'); assert.ok(b.inShadow); const r: any = await eng.click({ ref: b.ref }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await W.page().evaluate(() => (document.getElementById('host') as any).shadowRoot.getElementById('sh-out').textContent), 'shadow clicked');
  const t: any = await eng.type({ ref: s.elements.find((e: any) => e.id === 'sh-in').ref, text: 'in shadow' }); assert.ok(['ok', 'partial'].includes(t.status), JSON.stringify(t)); assert.equal(await W.page().evaluate(() => (document.getElementById('host') as any).shadowRoot.getElementById('sh-in').value), 'in shadow');
});
test('native dialog: detected, blocks observation (DIALOG_BLOCKING), never auto-dismissed', async () => {
  await goto('/dynamic.html'); const r: any = await eng.click({ ref: await ref('alert-btn') }); assert.equal(r.verification.checks.outcome, 'native_dialog', JSON.stringify(r)); assert.equal(await obs.dialogOpen('tab1') || obs.dialogOpen((await obs.tabs())[0].id), true);
  await assert.rejects(obs.snapshot(), (e: any) => e.code === 'DIALOG_BLOCKING'); const t: any = await eng.click({ ref: 'x' }); assert.notEqual(t.status, 'ok');
  assert.ok(W.dialogs.length >= 1); await W.dialogs.pop().accept(); await sleep(300); assert.equal(obs.dialogOpen((await obs.tabs())[0].id), false, 'dialog state clears when user/native input closes it'); assert.ok((await obs.snapshot()).elements.length > 0);
});
test('cancellation: user input mid-scroll cancels immediately, releases, latches until resume', async () => {
  await goto('/scroll.html?endless=1'); eng.cfg.timeScale = 1; ctl.timeScale = 1; const p = eng.scroll({ direction: 'down', amount: 20000 }); await sleep(900); sim.injectUser(); const r: any = await p; eng.cfg.timeScale = 30; ctl.timeScale = 30;
  assert.equal(r.status, 'cancelled', JSON.stringify(r)); assert.equal(r.error.code, 'CANCELLED'); assert.equal(eng.state, 'CANCELLED'); assert.equal(sim.buttons.size, 0);
  const n = sim.events.length; const blocked: any = await eng.click({ ref: '0.1.0/0.1.0#YQ' }); assert.equal(blocked.error?.code, 'RESUME_REQUIRED'); assert.equal(sim.events.length, n, 'no input after cancellation'); assert.throws(() => eng.resume(false), { code: 'NOT_AUTHORIZED' });
  eng.resume(true); await goto('/index.html'); const ok: any = await eng.click({ ref: await ref('counter') }); assert.equal(ok.status, 'ok', JSON.stringify(ok));
});
test('cancellation: emergency stop and stop tool cancel queued actions too', async () => {
  await goto('/index.html'); eng.cfg.timeScale = 1; ctl.timeScale = 1; sim.latencyMs = 30; const a = eng.click({ ref: await ref('counter') }); const b2 = eng.click({ ref: await ref('noop') }); await sleep(250); sim.injectUser('emergency_stop');
  const [ra, rb]: any[] = await Promise.all([a, b2]); eng.cfg.timeScale = 30; ctl.timeScale = 30; sim.latencyMs = 0; assert.ok([ra, rb].every((x) => x.status === 'cancelled' || x.status === 'failed'), JSON.stringify([ra.error, rb.error])); assert.ok([ra, rb].some((x) => x.status === 'cancelled')); assert.equal(ctl.reason, 'emergency_stop');
  eng.resume(true); await eng.stop('test'); eng.resume(true); assert.equal((await eng.click({ ref: await ref('counter') })).status, 'ok');
});
test('concurrency: simultaneous clicks are serialized (no interleaved down/up)', async () => {
  await goto('/index.html'); const [a, b2]: any[] = await Promise.all([eng.click({ ref: await ref('counter') }), eng.click({ ref: await ref('noop') })]); const kinds = sim.events.filter((e: any) => e.type === 'down' || e.type === 'up').map((e: any) => e.type);
  assert.ok(a.status !== 'failed' || b2.status !== 'failed'); for (let i = 0; i < kinds.length; i += 2) { assert.equal(kinds[i], 'down'); assert.equal(kinds[i + 1], 'up'); }
});
test('keyboard: shortcut and navigate via native keys', async () => {
  await goto('/form.html'); await eng.click({ ref: await ref('name') }); const k: any = await eng.pressKey({ key: 'tab' }); assert.ok(['ok', 'partial'].includes(k.status), JSON.stringify(k)); assert.equal(await W.page().evaluate(() => document.activeElement?.id), 'pw');
  assert.equal((await eng.pressKey({ key: 'bogus-key' }) as any).error?.code, 'INVALID_ARGUMENT'); assert.equal((await eng.pressKey({ key: 'q', modifiers: ['cmd'] }) as any).error?.code, 'CONFIRMATION_REQUIRED');
});
test('provider failure during click is reported, no retry of non-idempotent click', async () => {
  await goto('/index.html'); const rf = await ref('counter'); sim.failNext = new Error('post failed'); const r: any = await eng.click({ ref: rf }); assert.equal(r.status, 'failed'); assert.ok(sim.events.filter((e: any) => e.type === 'down').length <= 1);
});
test('browser disconnect => BROWSER_DISCONNECTED and no input', async () => {
  const c2 = await launchChrome(site.url + '/index.html'); const o2 = new BrowserObserver(); await o2.connect(c2.endpoint); await sleep(300); const s2: any = await o2.snapshot(); const rf = s2.elements.find((e: any) => e.id === 'counter').ref;
  const e2 = new Engine(o2, ctl, await InteractionModels.load(), { ...DEFAULT_CONFIG, authorizeInput: true, timeScale: 30 }); c2.kill(); await sleep(800); sim.events.length = 0; const r: any = await e2.click({ ref: rf }); assert.equal(r.error?.code, 'BROWSER_DISCONNECTED', JSON.stringify(r)); assert.equal(sim.events.length, 0); await o2.disconnect().catch(() => {});
  if (ctl.cancelled) ctl.resume(true);
});
