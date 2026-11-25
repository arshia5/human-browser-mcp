import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserObserver } from '../src/observe/browser.ts';
import { InputController } from '../src/native/controller.ts';
import { InteractionModels } from '../src/models/runtime.ts';
import { Engine, DEFAULT_CONFIG } from '../src/actions/engine.ts';
import { startSite, launchChrome, makeSimWorld, sleep } from './helpers.ts';

let site: any, chrome: any, obs: BrowserObserver, sim: any, W: any, ctl: InputController, eng: Engine, models: InteractionModels, closeW: () => Promise<void>;
const goto = async (path: string) => { const pg = W.page(); await pg.goto(site.url + path); await pg.waitForLoadState('load'); await sleep(150); };
const ref = async (id: string): Promise<string> => { const s: any = await obs.snapshot(); const e = s.elements.find((x: any) => x.id === id); if (!e) throw new Error('no element ' + id); return e.ref; };
const text = (sel: string) => W.page().locator(sel).innerText();

before(async () => {
  site = await startSite(); chrome = await launchChrome(site.url + '/index.html'); obs = new BrowserObserver(); await obs.connect(chrome.endpoint);
  const w = await makeSimWorld(chrome.endpoint); W = w.world; sim = w.sim; closeW = w.close; ctl = new InputController(sim); await ctl.start(); models = await InteractionModels.load();
  eng = new Engine(obs, ctl, models, { ...DEFAULT_CONFIG, authorizeInput: true, timeScale: 25, seed: 7 }); await sleep(300);
});
after(async () => { await ctl.stop(); await closeW(); await obs.disconnect(); chrome.kill(); await site.close(); });
beforeEach(async () => { if (ctl.cancelled) ctl.resume(true); sim.events.length = 0; W.world; W.drop = false; W.map = { ox: 100, oy: 150, s: 1 }; });

test('calibration recovers hidden offset (100,150) via passive probe', async () => {
  const b = new (await import('../src/core/bounds.ts')).Budget({ deadlineMs: 20000, maxActions: 50, maxRetries: 2, maxIterations: 100 }); const c = await eng.calibrate(b); b.dispose();
  assert.ok(Math.abs(c.ox - 100) < 1.5 && Math.abs(c.oy - 150) < 1.5 && Math.abs(c.sx - 1) < 5e-3, JSON.stringify(c)); assert.ok(c.residualPx < 1);
});
test('click: success with verification (element state change)', async () => {
  await goto('/index.html'); const r: any = await eng.click({ ref: await ref('counter') });
  assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await text('#counter'), 'Clicked 1'); assert.equal(r.verification.verified, true); assert.ok(r.actionId.startsWith('act_')); assert.ok(r.durationMs > 0);
  assert.ok(sim.events.some((e: any) => e.type === 'down') && sim.events.some((e: any) => e.type === 'up'));
});
test('click: SPA navigation detected (URL change without reload)', async () => {
  await goto('/index.html'); const r: any = await eng.click({ ref: await ref('spa-btn') }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.verification.checks.outcome, 'spa_navigation'); assert.ok((await obs.tabs())[0].url.endsWith('/about'));
});
test('click: full navigation via link', async () => {
  await goto('/index.html'); const r: any = await eng.click({ ref: await ref('to-form') }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.verification.checks.outcome, 'navigation');
});
test('click: hash change classified, reload classified', async () => {
  await goto('/index.html'); let r: any = await eng.click({ ref: await ref('hash-btn') }); assert.equal(r.verification.checks.outcome, 'hash_change', JSON.stringify(r));
  await goto('/index.html'); r = await eng.click({ ref: await ref('reload-btn') }); assert.equal(r.verification.checks.outcome, 'reload', JSON.stringify(r));
});
test('click: target=_blank opens new tab and is reported', async () => {
  await goto('/index.html'); const r: any = await eng.click({ ref: await ref('newtab') }); assert.equal(r.verification.checks.outcome, 'new_tab', JSON.stringify(r)); assert.ok((await obs.tabs()).length >= 2);
  for (const p of W.ctx.pages()) if (p.url().endsWith('/newtab.html')) await p.close(); await sleep(300);
});
test('click: no observable effect => partial, unverified, exactly one click (never repeated)', async () => {
  await goto('/index.html'); const r: any = await eng.click({ ref: await ref('noop') }); assert.equal(r.status, 'partial'); assert.equal(r.verification.verified, false); assert.ok(['no_observable_change', 'focus_changed'].includes(r.verification.checks.outcome));
  assert.equal(sim.events.filter((e: any) => e.type === 'down').length, 1);
});
test('click: same-URL link handled by JS is detected via DOM change (URL unchanged != failure)', async () => {
  await goto('/index.html'); const r: any = await eng.click({ ref: await ref('same-url') }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.verification.checks.urlChanged, false); assert.equal(r.verification.verified, true);
});
test('click: disabled / hidden rejected before any input', async () => {
  await goto('/index.html'); for (const [id, code] of [['disabled', 'NOT_ACTIONABLE'], ['hidden', 'NOT_VISIBLE']] as const) { sim.events.length = 0; const r: any = await eng.click({ ref: await ref(id) }); assert.equal(r.error?.code, code, id + JSON.stringify(r)); assert.equal(sim.events.filter((e: any) => e.type === 'down').length, 0); }
});
test('click: stale element (page changed) rejected', async () => {
  await goto('/index.html'); const rf = await ref('counter'); await goto('/form.html'); const r: any = await eng.click({ ref: rf }); assert.equal(r.error?.code, 'STALE_ELEMENT', JSON.stringify(r)); assert.equal(sim.events.filter((e: any) => e.type === 'down').length, 0);
});
test('click: overlay covering target => OCCLUDED, no click', async () => {
  await goto('/dynamic.html'); const cover = await ref('cover'); let r: any = await eng.click({ ref: cover }); assert.equal(r.status, 'ok', JSON.stringify(r)); sim.events.length = 0;
  r = await eng.click({ ref: await ref('shift-target') }); assert.equal(r.error?.code, 'OCCLUDED', JSON.stringify(r)); assert.equal(sim.events.filter((e: any) => e.type === 'down').length, 0);
});
test('click: modal opens (modal_changed) and is closable', async () => {
  await goto('/dynamic.html'); let r: any = await eng.click({ ref: await ref('open-modal') }); assert.equal(r.verification.checks.outcome, 'modal_changed', JSON.stringify(r)); r = await eng.click({ ref: await ref('close-modal') }); assert.equal(r.status, 'ok', JSON.stringify(r));
});
test('click: layout shift before action is detected, never clicks a moving target', async () => {
  await goto('/dynamic.html?shift=250'); const rf = await ref('shift-target'); const r: any = await eng.click({ ref: rf });
  // either it waited for stability and clicked the final position, or refused; it must never mis-click
  if (r.status === 'ok' || r.status === 'partial') assert.equal(await text('#out'), 'shift-target clicked'); else assert.ok(['LAYOUT_SHIFT', 'STALE_ELEMENT'].includes(r.error.code), JSON.stringify(r));
});
test('click: sensitive target requires confirmation', async () => {
  await goto('/form.html'); const s: any = await obs.snapshot(); const del = s.elements.find((e: any) => e.id === 'delete'); await W.page().evaluate(() => window.scrollTo(0, 0));
  await W.page().evaluate(() => { document.getElementById('delete')!.scrollIntoView(); }); await sleep(100); const s2: any = await obs.snapshot(); const rf = s2.elements.find((e: any) => e.id === 'delete').ref;
  let r: any = await eng.click({ ref: rf }); assert.equal(r.error?.code, 'CONFIRMATION_REQUIRED', JSON.stringify(r)); r = await eng.click({ ref: rf, confirm: true }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); void del;
});
test('click: autoscroll brings offscreen element into view with native scroll', async () => {
  await goto('/form.html'); const rf = await ref('submit'); const r: any = await eng.click({ ref: rf }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.equal(await text('#result'), 'submitted:0'); assert.ok(sim.events.some((e: any) => e.type === 'scroll'));
});
test('authorization: refused without --authorize-input, and domain allowlist enforced', async () => {
  await goto('/index.html'); const rf = await ref('counter'); eng.cfg.authorizeInput = false; let r: any = await eng.click({ ref: rf }); assert.equal(r.error?.code, 'NOT_AUTHORIZED'); eng.cfg.authorizeInput = true;
  eng.cfg.allowedDomains = ['example.com']; r = await eng.click({ ref: rf }); assert.equal(r.error?.code, 'DOMAIN_NOT_ALLOWED'); eng.cfg.allowedDomains = ['127.0.0.1']; r = await eng.click({ ref: rf }); assert.equal(r.status, 'ok', JSON.stringify(r)); eng.cfg.allowedDomains = undefined;
});
test('calibration unreliable: dropped events and moved window => explicit failure, no click', async () => {
  await goto('/index.html'); const rf = await ref('counter'); W.drop = true; (eng as any).cal.clear(); let r: any = await eng.click({ ref: rf }); assert.equal(r.error?.code, 'CALIBRATION_FAILED', JSON.stringify(r)); assert.equal(sim.events.filter((e: any) => e.type === 'down').length, 0); W.drop = false;
});
test('calibration cached then invalidated when window geometry changes (recalibrates)', async () => {
  await goto('/index.html'); let r: any = await eng.click({ ref: await ref('counter') }); assert.equal(r.status, 'ok'); const cal = (eng as any).cal; const k = [...cal.keys()][0]; cal.get(k).window.x += 50; W.map = { ox: 100, oy: 150, s: 1 };
  r = await eng.click({ ref: await ref('counter') }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.ok(r.warnings.some((w: string) => /Recalibrating/.test(w)));
});
test('wrong coordinate mapping after calibration is caught by hit-test before click (no wrong-target click)', async () => {
  await goto('/index.html'); await eng.click({ ref: await ref('counter') }); W.map = { ox: 100 + 200, oy: 150, s: 1 }; sim.events.length = 0; // OS silently shifts the window by 200px
  const before = await text('#counter'); const r: any = await eng.click({ ref: await ref('counter') });
  assert.notEqual(r.status, 'ok', 'must not report success'); assert.equal(await text('#counter'), before); assert.equal(r.error?.code, 'COORDINATES_UNRELIABLE', JSON.stringify(r)); assert.equal(sim.events.filter((e: any) => e.type === 'down').length, 0);
});
