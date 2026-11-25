import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserObserver } from '../src/observe/browser.ts';
import { InputController } from '../src/native/controller.ts';
import { InteractionModels } from '../src/models/runtime.ts';
import { Engine, DEFAULT_CONFIG } from '../src/actions/engine.ts';
import { startSite, launchChrome, makeSimWorld, sleep } from './helpers.ts';

let site: any, chrome: any, obs: BrowserObserver, sim: any, W: any, ctl: InputController, eng: Engine, closeW: () => Promise<void>, models: InteractionModels;
const goto = async (path: string) => { const pg = W.page(); await pg.goto(site.url + path); await pg.waitForLoadState('load'); await sleep(150); };
const ref = async (id: string): Promise<string> => { const s: any = await obs.snapshot(); const e = s.elements.find((x: any) => x.id === id); if (!e) throw new Error('no element ' + id); return e.ref; };
before(async () => {
  site = await startSite(); chrome = await launchChrome(site.url + '/index.html'); obs = new BrowserObserver(); await obs.connect(chrome.endpoint); models = await InteractionModels.load();
  const w = await makeSimWorld(chrome.endpoint); W = w.world; sim = w.sim; closeW = w.close; ctl = new InputController(sim); ctl.graceMs = 60; await ctl.start();
  eng = new Engine(obs, ctl, models, { ...DEFAULT_CONFIG, authorizeInput: true, timeScale: 30, seed: 5 }); await sleep(300);
});
after(async () => { await ctl.stop(); await closeW(); await obs.disconnect(); chrome.kill(); await site.close(); });
beforeEach(async () => { if (ctl.cancelled) eng.resume(true); sim.events.length = 0; W.drop = false; W.invertWheel = false; W.map = { ox: 100, oy: 150, s: 1 }; eng.confirmer = undefined; sim.eventTap = true; sim.accessibility = true; eng.cfg.allowDegradedDetection = false; });

test('type: newline in single-line field and tab characters are rejected before ANY input (no accidental form submit / focus move)', async () => {
  await goto('/form.html'); sim.events.length = 0; let r: any = await eng.type({ ref: await ref('name'), text: 'abc\ndef' }); assert.equal(r.error?.code, 'INVALID_ARGUMENT'); assert.equal(sim.events.length, 0, 'no input sent');
  r = await eng.type({ ref: await ref('name'), text: 'a\tb' }); assert.equal(r.error?.code, 'INVALID_ARGUMENT'); assert.equal(sim.events.length, 0); assert.equal(await W.page().locator('#result').innerText(), '');
});
test('type: CRLF normalized to a single newline in multiline fields', async () => {
  await goto('/form.html'); const r: any = await eng.type({ ref: await ref('msg'), text: 'a\r\nb' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await W.page().locator('#msg').inputValue(), 'a\nb'); assert.equal(sim.events.filter((e: any) => e.type === 'key' && e.key === 'return').length, 1);
});
test('scroll: inverted wheel direction is detected after the first pass and stops (does not run away)', async () => {
  await goto('/scroll.html'); await W.page().evaluate(() => window.scrollTo(0, 1200)); await sleep(200); W.invertWheel = true; const r: any = await eng.scroll({ direction: 'down', amount: 600 }); assert.equal(r.status, 'failed', JSON.stringify(r)); assert.equal(r.error.code, 'INPUT_ERROR'); assert.match(r.error.message, /opposite/);
  const y = await W.page().evaluate(() => scrollY); assert.ok(y >= 600, 'did not keep scrolling the wrong way: ' + y);
});
test('scroll: horizontal container scrolls right and back left (dx sign)', async () => {
  await goto('/scroll.html'); const c = (await obs.snapshot() as any).scrollContainers.find((s: any) => s.id === 'hscroll'); assert.ok(c, 'hscroll container observed');
  let r: any = await eng.scroll({ direction: 'right', amount: 300, containerRef: c.ref }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); const x = await W.page().locator('#hscroll').evaluate((e: any) => e.scrollLeft); assert.ok(x > 150, 'scrollLeft ' + x); assert.ok(r.warnings.some((w: string) => /unvalidated transfer/.test(w)));
  r = await eng.scroll({ direction: 'left', amount: 200, containerRef: c.ref }); const x2 = await W.page().locator('#hscroll').evaluate((e: any) => e.scrollLeft); assert.ok(x2 < x - 80, `${x} -> ${x2}`);
});
test('idle policy: human input while no action is running neither cancels nor latches; helper is disarmed after the grace window', async () => {
  await goto('/index.html'); await eng.click({ ref: await ref('counter') }); await sleep(250); assert.equal((sim as any).armed, false, 'disarmed when idle'); const before = sim.events.length;
  for (let i = 0; i < 20; i++) sim.injectUser('user_input'); assert.equal(ctl.cancelled, false); assert.ok(ctl.ignoredIdleEvents >= 20); assert.equal(sim.events.length, before, 'no releaseAll or other input posted by idle noise');
  const r: any = await eng.click({ ref: await ref('noop') }); assert.ok(['ok', 'partial'].includes(r.status), 'next call works without resume: ' + JSON.stringify(r));
});
test('one interference incident cancels exactly once (event storm collapsed)', async () => {
  await goto('/scroll.html?endless=1'); eng.cfg.timeScale = 1; ctl.timeScale = 1; const p = eng.scroll({ direction: 'down', amount: 20000 }); await sleep(800); const n0 = sim.events.filter((e: any) => e.type === 'releaseAll').length; for (let i = 0; i < 50; i++) sim.injectUser('user_input'); const r: any = await p; eng.cfg.timeScale = 30; ctl.timeScale = 30;
  assert.equal(r.status, 'cancelled'); assert.equal(sim.events.filter((e: any) => e.type === 'releaseAll').length - n0 <= 4, true, 'releaseAll not spammed');
});
test('browser disconnect during an action is reported as BROWSER_DISCONNECTED (not CANCELLED) and does not latch', async () => {
  const c2 = await launchChrome(site.url + '/scroll.html?endless=1'); const o2 = new BrowserObserver(); await o2.connect(c2.endpoint); await sleep(400);
  const w2 = await makeSimWorld(c2.endpoint); const ctl2 = new InputController(w2.sim); ctl2.graceMs = 60; await ctl2.start(); const e2 = new Engine(o2, ctl2, models, { ...DEFAULT_CONFIG, authorizeInput: true, timeScale: 1, seed: 2 });
  const p = e2.scroll({ direction: 'down', amount: 20000 }); await sleep(1500); c2.kill(); const r: any = await p; assert.equal(r.error?.code, 'BROWSER_DISCONNECTED', JSON.stringify(r).slice(0, 700)); assert.equal(ctl2.cancelled, false); await ctl2.stop(); await w2.close().catch(() => {}); await o2.disconnect().catch(() => {});
});
test('human confirmation: when a confirmer (MCP elicitation) exists the model-supplied confirm flag is ignored', async () => {
  await goto('/form.html'); await W.page().evaluate(() => document.getElementById('delete')!.scrollIntoView()); await sleep(100); const rf = await ref('delete');
  eng.confirmer = async () => false; let r: any = await eng.click({ ref: rf, confirm: true }); assert.equal(r.error?.code, 'CONFIRMATION_REQUIRED', 'model cannot self-approve when human declines'); assert.equal(sim.events.filter((e: any) => e.type === 'down').length, 0);
  eng.confirmer = async () => true; r = await eng.click({ ref: rf }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.equal(await W.page().locator('#result').innerText(), 'deleted!');
});

test('browser zoom 125% (DPR 1.25, 1 css px = 1.25 points): zoom-aware prior recalibrates and clicks accurately', async () => {
  await goto('/index.html'); await eng.click({ ref: await ref('counter') }); const cdp = await W.ctx.newCDPSession(W.page());
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1.25, mobile: false }); W.map = { ox: 100, oy: 150, s: 1.25 }; await sleep(300);
    const r: any = await eng.click({ ref: await ref('counter') }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.ok(r.warnings.some((w: string) => /Recalibrating/.test(w)) && r.warnings.some((w: string) => /zoom ≈ 125%/.test(w)), JSON.stringify(r.warnings));
    const cal: any = [...(eng as any).cal.values()][0]; assert.ok(Math.abs(cal.sx - 1.25) < 0.02, 'scale ' + cal.sx); assert.match(await W.page().locator('#counter').innerText(), /Clicked [23]/);
  } finally { await cdp.send('Emulation.clearDeviceMetricsOverride'); W.map = { ox: 100, oy: 150, s: 1 }; }
});

test('physical input during an OBSERVATION GAP inside a tool call cancels the call (not treated as idle)', async () => {
  const p = eng.run('gap', { interactive: true }, async (b) => { await b.sleep(900); return {}; }); setTimeout(() => sim.injectUser('user_input'), 120); const r: any = await p;
  assert.equal(r.status, 'cancelled', JSON.stringify(r)); assert.equal(r.error.code, 'CANCELLED'); assert.equal(ctl.reason, 'user_input'); assert.ok(r.durationMs < 600, 'cancelled promptly: ' + r.durationMs);
});
test('multi-phase tool (type = click + focus check + typing): human input between phases cancels', async () => {
  await goto('/form.html'); eng.cfg.timeScale = 1; ctl.timeScale = 1; const rf = await ref('name'); const p = eng.type({ ref: rf, text: 'abcdefghijkl' }); let hit = false;
  const t = setInterval(() => { if (sim.events.some((e: any) => e.type === 'up') && !hit) { hit = true; sim.injectUser('user_input'); } }, 5); const r: any = await p; clearInterval(t); eng.cfg.timeScale = 30; ctl.timeScale = 30;
  assert.equal(r.status, 'cancelled', JSON.stringify(r).slice(0, 300)); assert.ok(sim.events.filter((e: any) => e.type === 'text').length < 12);
});
test('degraded detection fails conservatively: no event tap => PERMISSION_DENIED unless the human opted in; missing Accessibility always denied', async () => {
  await goto('/index.html'); const rf = await ref('counter'); sim.eventTap = false; sim.events.length = 0;
  let r: any = await eng.click({ ref: rf }); assert.equal(r.error?.code, 'PERMISSION_DENIED', JSON.stringify(r)); assert.match(r.error.message, /--allow-degraded-detection/); assert.equal(sim.events.length, 0, 'no input sent');
  eng.cfg.allowDegradedDetection = true; r = await eng.click({ ref: rf }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); eng.cfg.allowDegradedDetection = false;
  sim.eventTap = true; sim.accessibility = false; sim.events.length = 0; r = await eng.click({ ref: rf }); assert.equal(r.error?.code, 'PERMISSION_DENIED'); assert.equal(sim.events.length, 0); sim.accessibility = true;
});
test('tap_disabled style events are treated as interference while a call is active', async () => {
  const p = eng.run('tapdis', { interactive: true }, async (b) => { await b.sleep(800); return {}; }); setTimeout(() => sim.injectUser('user_input'), 100); assert.equal(((await p) as any).status, 'cancelled');
});
