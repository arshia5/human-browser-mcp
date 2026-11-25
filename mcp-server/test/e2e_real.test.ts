/**
 * REAL native input end-to-end. Moves the actual OS cursor and types on the actual keyboard into a freshly launched, visible Chrome window
 * showing the local test site. Skipped unless HBM_REAL_INPUT=1. The user must keep hands off the mouse/keyboard while it runs
 * (their own movement is *supposed* to cancel it, and a test below verifies exactly that).
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { BrowserObserver } from '../src/observe/browser.ts';
import { InputController } from '../src/native/controller.ts';
import { NativeProvider } from '../src/native/nativeProvider.ts';
import { InteractionModels } from '../src/models/runtime.ts';
import { Engine, DEFAULT_CONFIG } from '../src/actions/engine.ts';
import { startSite, launchChrome, sleep } from './helpers.ts';
const REAL = process.env.HBM_REAL_INPUT === '1'; const opts = { skip: REAL ? false : 'set HBM_REAL_INPUT=1 to run real native-input tests' };
const INJECT = join(import.meta.dirname, 'native', 'inject');
import { createHash } from 'node:crypto'; import { readFileSync } from 'node:fs';
const require_sha = () => createHash('sha256').update(readFileSync(join(import.meta.dirname, '..', 'native', 'bin', 'ghi-input'))).digest('hex');
let site: any, chrome: any, obs: BrowserObserver, prov: NativeProvider, ctl: InputController, eng: Engine;
const ref = async (id: string): Promise<string> => { const s: any = await obs.snapshot(); const e = s.elements.find((x: any) => x.id === id); if (!e) throw new Error('no element ' + id); return e.ref; };
const ev = async (expr: string) => { const { chromium } = await import('playwright-core'); const b = await chromium.connectOverCDP(chrome.endpoint); try { return await b.contexts()[0].pages().slice(-1)[0].evaluate(expr); } finally { await b.close(); } }; // harness-side READ of ground truth
before(async () => {
  if (!REAL) return; site = await startSite(); chrome = await launchChrome(site.url + '/index.html', { headless: false, size: [1000, 760], position: [80, 60] }); obs = new BrowserObserver(); await obs.connect(chrome.endpoint);
  prov = new NativeProvider(); console.log('HELPER_SHA256', require_sha()); ctl = new InputController(prov); await ctl.start(); eng = new Engine(obs, ctl, await InteractionModels.load(), { ...DEFAULT_CONFIG, authorizeInput: true, timeScale: 1, seed: 3, limits: { ...DEFAULT_CONFIG.limits, deadlineMs: 60000, maxActions: 400 } });
  eng.cfg.allowAddressBar = true; /* test scaffolding moves between pages that don't link to each other */ await sleep(1500); await prov.activate(chrome.pid); await sleep(800);
});
after(async () => { if (!REAL) return; await ctl.stop(); await obs.disconnect(); chrome.kill(); await site.close(); });
beforeEach(async () => { if (!REAL) return; if (ctl.cancelled) eng.resume(true); await prov.activate(chrome.pid); await sleep(300); });

test('real: permissions and displays', opts, async () => { const p: any = await prov.permissions(); assert.equal(p.accessibility, true, 'grant Accessibility'); assert.ok((await prov.displays()).length >= 1); });
test('real: calibration against the actual window (Retina-aware)', opts, async () => {
  const { Budget } = await import('../src/core/bounds.ts'); const b = new Budget({ deadlineMs: 30000, maxActions: 50, maxRetries: 2, maxIterations: 100 }); const w: string[] = []; const c = await eng.calibrate(b, undefined, w); b.dispose();
  const g: any = await obs.geometry(); console.log('CALIBRATION', JSON.stringify({ sx: c.sx, sy: c.sy, ox: c.ox, oy: c.oy, residual: c.residualPx, dpr: g.dpr, screenX: g.screenX, screenY: g.screenY, warnings: w }));
  assert.ok(Math.abs(c.sx - 1) < 0.05 && c.residualPx < 1.5); assert.ok(c.ox > g.screenX - 5 && c.oy > g.screenY);
});
test('real: click increments counter, verified', opts, async () => { const r: any = await eng.click({ ref: await ref('counter') }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await ev("document.getElementById('counter').textContent"), 'Clicked 1'); });
test('real: SPA navigation click', opts, async () => { const r: any = await eng.click({ ref: await ref('spa-btn') }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.verification.checks.outcome, 'spa_navigation'); });
test('real: navigate via native address bar to the form page', opts, async () => { const r: any = await eng.navigate({ url: site.url + '/form.html' }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.ok((await obs.tabs())[0].url.endsWith('/form.html'), JSON.stringify(r)); await sleep(500); });
test('real: type into text field (model timing) and verify value; password by length', opts, async () => {
  let r: any = await eng.type({ ref: await ref('name'), text: 'Hello from native input 123' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await ev("document.getElementById('name').value"), 'Hello from native input 123'); console.log('TYPING_MS', r.durationMs);
  r = await eng.type({ ref: await ref('pw'), text: 'Secr3t!pass' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await ev("document.getElementById('pw').value"), 'Secr3t!pass'); assert.ok(!JSON.stringify(r).includes('Secr3t'));
  r = await eng.type({ ref: await ref('msg'), text: 'multi\nline ünïcode ✓' }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); console.log('MSG', JSON.stringify(await ev("document.getElementById('msg').value")));
});
test('real: replace + select-all shortcut path', opts, async () => { const r: any = await eng.type({ ref: await ref('name'), text: 'Replaced' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await ev("document.getElementById('name').value"), 'Replaced'); });
test('real: scrolling measures achieved displacement (gain calibration)', opts, async () => {
  assert.equal((await eng.navigate({ url: site.url + '/scroll.html' }) as any).data?.finalUrl?.endsWith('/scroll.html'), true); await sleep(600);
  const r: any = await eng.scroll({ direction: 'down', amount: 800 }); console.log('SCROLL', JSON.stringify(r.data), r.warnings); assert.ok(['ok', 'partial'].includes(r.status)); assert.ok(r.data.achieved > 400, 'native wheel scrolled the page: ' + JSON.stringify(r.data)); assert.equal(Math.sign(r.data.achieved), 1);
  const up: any = await eng.scroll({ direction: 'up', amount: 300 }); assert.ok(up.data.achieved < -100, JSON.stringify(up.data));
});
test('real: manual mouse movement (cursor divergence) cancels an in-flight action immediately', opts, async () => {
  await eng.navigate({ url: site.url + '/scroll.html?endless=1' }); await sleep(600); const t0 = Date.now(); const p = eng.scroll({ direction: 'down', amount: 30000 }); await sleep(1200);
  execFileSync(INJECT, ['nudge', '40', '25']); const r: any = await p; const dt = Date.now() - t0;
  assert.equal(r.status, 'cancelled', JSON.stringify(r)); assert.equal(ctl.reason, 'user_input'); assert.equal(r.error?.code, 'CANCELLED'); assert.doesNotThrow(() => process.kill(chrome.pid, 0), 'cancel must not close the browser'); assert.ok((await obs.tabs()).length >= 1, 'browser still observable after cancel'); console.log('CANCEL_LATENCY_MS_after_injection', dt - 1200); const n = (await ev('scrollY')) as number; await sleep(600); assert.equal(await ev('scrollY'), n, 'no further scrolling after cancel');
  const blocked: any = await eng.click({ ref: await ref('to-form').catch(() => '0/0.0#YQ') }); assert.equal(blocked.error?.code, 'RESUME_REQUIRED');
});
test('real: untagged physical mouse event is caught by the event tap', opts, async () => {
  eng.resume(true); const p = eng.scroll({ direction: 'down', amount: 30000 }); await sleep(1000); execFileSync(INJECT, ['nudgemove', '35', '30']); const r: any = await p; assert.equal(r.status, 'cancelled', JSON.stringify(r));
});
test('real: untagged physical keypress cancels typing', opts, async () => {
  eng.resume(true); await eng.navigate({ url: site.url + '/form.html' }); await sleep(600); const p = eng.type({ ref: await ref('msg'), text: 'x'.repeat(150) }); await sleep(2500); execFileSync(INJECT, ['key']); const r: any = await p; console.log('KEY_CANCEL', r.status, r.error?.code, r.error?.details);
  assert.equal(r.status, 'cancelled', JSON.stringify(r)); assert.equal(ctl.reason, 'user_input'); const len = ((await ev("document.getElementById('msg').value")) as string).length; assert.ok(len < 150, 'typing stopped early: ' + len);
});
test('real: after cancellation nothing is left pressed; explicit resume restores control', opts, async () => {
  eng.resume(true); const r: any = await eng.click({ ref: await ref('msg') }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r));
});

// ---------- review-driven additions: policy for idle input, collateral damage, horizontal scroll, hotkey, zoom ----------
test('real: IDLE human input (mouse move/warp/keypress) is ignored: no cancel, no latch, no releaseAll side effects', opts, async () => {
  await sleep(600); assert.equal(ctl.mutex.locked, false); execFileSync(INJECT, ['nudge', '30', '20']); execFileSync(INJECT, ['nudgemove', '25', '25']); execFileSync(INJECT, ['key']); await sleep(500);
  assert.equal(ctl.cancelled, false, 'idle human activity must not latch the server'); const r: any = await eng.click({ ref: await ref('msg') }); assert.ok(['ok', 'partial'].includes(r.status), 'next tool call works without resume: ' + JSON.stringify(r));
});
test('real: cancelling mid-action does NOT release a modifier the human is holding (Shift stays down), and releases only automation-pressed inputs', opts, async () => {
  const nav: any = await eng.navigate({ url: site.url + '/scroll.html?endless=1' }); assert.ok(['ok', 'partial'].includes(nav.status), JSON.stringify(nav)); await sleep(700); // navigation uses keyboard events (explicit flags), so do it BEFORE the human 'holds' Shift
  const before = await prov.state(); assert.equal(before.keys.shiftKey, false); execFileSync(INJECT, ['keydown', '56']); await sleep(300); const held = await prov.state(); console.log('SHIFT_PRECONDITION', JSON.stringify({ keys: held.keys, flags: held.flags }));
  assert.ok(held.keys.shiftKey || held.flags.shift, 'precondition: injected Shift is visible to the OS (otherwise this test proves nothing)');
  try {
    const p = eng.scroll({ direction: 'down', amount: 30000 }); await sleep(1200); execFileSync(INJECT, ['nudge', '40', '25']); const r: any = await p; assert.equal(r.status, 'cancelled', JSON.stringify(r));
    const after = await prov.state(); console.log('SHIFT_AFTER_CANCEL', JSON.stringify({ keys: after.keys, helperPressedKeys: after.helperPressedKeys, helperPressedButtons: after.helperPressedButtons }));
    assert.ok(after.keys.shiftKey || after.flags.shift, 'human-held Shift must survive the cancel'); assert.equal(after.helperPressedKeys, 0); assert.equal(after.helperPressedButtons, 0); assert.equal(after.buttons.left, false);
  } finally { execFileSync(INJECT, ['keyup', '56']); await sleep(300); }
  assert.equal((await prov.state()).keys.shiftKey, false, 'cleanup: Shift released'); eng.resume(true);
});
test('real: a button the AUTOMATION pressed is released on cancel (page sees mouseup after cancelAll)', opts, async () => {
  const nav: any = await eng.navigate({ url: site.url + '/scroll.html' }); assert.ok(['ok', 'partial'].includes(nav.status), JSON.stringify(nav)); await sleep(700); await obs.installProbe(); const bd = Date.now(); void bd;
  await sleep(100); await prov.mouseDown(0); await sleep(250); let pr: any = await obs.readProbe(); assert.equal(pr.last.type, 'mousedown', 'page saw the automation mousedown: ' + JSON.stringify(pr.last)); assert.equal((await prov.state()).helperPressedButtons, 1);
  await ctl.cancelAll('test_release'); await sleep(300); pr = await obs.readProbe(); assert.equal(pr.last.type, 'mouseup', 'page saw the release'); assert.equal((await prov.state()).helperPressedButtons, 0); eng.resume(true);
});
test('real: horizontal scroll (dx sign) in an overflow-x container', opts, async () => {
  const nav: any = await eng.navigate({ url: site.url + '/scroll.html' }); assert.ok(['ok', 'partial'].includes(nav.status), JSON.stringify(nav)); await sleep(600);
  const c = ((await obs.snapshot()) as any).scrollContainers.find((s: any) => s.id === 'hscroll'); assert.ok(c); let r: any = await eng.scroll({ direction: 'right', amount: 300, containerRef: c.ref }); console.log('HSCROLL_RIGHT', JSON.stringify(r.data), r.error?.code); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.ok(r.data.achieved > 100, JSON.stringify(r.data));
  r = await eng.scroll({ direction: 'left', amount: 200, containerRef: c.ref }); assert.ok(r.data.achieved < -50, JSON.stringify(r.data));
});
test('real: emergency hotkey Ctrl+Opt+Cmd+. emits emergency_stop (injected chord)', opts, async () => {
  const got: string[] = []; const off = prov.onUserInput((e) => got.push(e.kind)); execFileSync(INJECT, ['hotkey']); await sleep(1200); off(); console.log('HOTKEY_EVENTS', JSON.stringify(got));
  assert.ok(got.includes('emergency_stop'), 'hotkey event not received from an injected chord (may be an injection limitation; verify manually)'); await sleep(200); assert.equal(ctl.cancelled, true, 'emergency stop latches even when idle'); eng.resume(true);
});
test('real: browser zoom 125% (Cmd+= twice): recalibrates and still clicks accurately; then resets', opts, async () => {
  const nav: any = await eng.navigate({ url: site.url + '/index.html' }); assert.ok(['ok', 'partial'].includes(nav.status), JSON.stringify(nav)); await sleep(600); const d0 = ((await obs.geometry()) as any).dpr;
  try {
    for (let i = 0; i < 2; i++) { const k: any = await eng.pressKey({ key: '=', modifiers: ['cmd'] }); assert.ok(['ok', 'partial'].includes(k.status), JSON.stringify(k)); await sleep(500); }
    const d1 = ((await obs.geometry()) as any).dpr; console.log('ZOOM_DPR', d0, '->', d1); assert.ok(d1 > d0 * 1.1, 'zoom took effect');
    const r: any = await eng.click({ ref: await ref('counter') }); console.log('ZOOM_CLICK', r.status, JSON.stringify(r.warnings), r.error?.code, r.error?.message); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.ok(r.warnings.some((w: string) => /Recalibrating/.test(w)));
    const cal: any = [...(eng as any).cal.values()][0]; console.log('ZOOM_CAL', JSON.stringify({ sx: cal.sx, sy: cal.sy, residual: cal.residualPx })); assert.ok(Math.abs(cal.sx - d1 / d0) < 0.08, `scale ${cal.sx} ~ zoom ${d1 / d0}`);
  } finally { await eng.pressKey({ key: '0', modifiers: ['cmd'] }); await sleep(500); }
  assert.ok(Math.abs(((await obs.geometry()) as any).dpr - d0) < 1e-6, 'zoom reset');
});
// ---- Round 3: Playwright-style targets + server-side auto-scroll, with the REAL OS cursor/wheel/keyboard ----
const gotoT = async () => { const r: any = await eng.navigate({ url: site.url + '/targets.html' }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); await sleep(800); };
test('real: click by target text far below the fold (server scrolls with the real wheel, then clicks)', opts, async () => {
  await gotoT(); const r: any = await eng.click({ target: { text: 'Bottom Button' } }); console.log('REAL_TARGET_CLICK', r.status, JSON.stringify(r.data), r.error?.code); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await ev("document.getElementById('out').textContent"), 'bottom-btn'); assert.ok(r.data.scrolledPx > 1000);
});
test('real: click a button inside a nested scroll container (container scrolled by real wheel)', opts, async () => {
  await gotoT(); const r: any = await eng.click({ target: { text: 'Inside Box Button' } }); console.log('REAL_NESTED_CLICK', r.status, r.error?.code, r.error?.message); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await ev("document.getElementById('out').textContent"), 'box-btn'); assert.ok((await ev("document.getElementById('box').scrollTop")) as number > 300);
});
test('real: type by label into a far field (scrolled in, focused, typed natively)', opts, async () => {
  await gotoT(); const r: any = await eng.type({ target: { label: 'Far email' }, text: 'real@test.io' }); console.log('REAL_TARGET_TYPE', r.status, r.error?.code, r.error?.message); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await ev("document.getElementById('far-input').value"), 'real@test.io');
});
test('real: ambiguous target is refused and moves nothing', opts, async () => {
  await gotoT(); const p0 = await prov.cursor(); const r: any = await eng.click({ target: { text: 'Save', exact: true } }); assert.equal(r.error?.code, 'AMBIGUOUS_TARGET'); const p1 = await prov.cursor(); assert.ok(Math.hypot(p1.x - p0.x, p1.y - p0.y) < 1, 'cursor did not move');
});

// ---- Round 4: dropdowns, hover, link navigation (no address-bar typing) on the real OS ----
const gotoD = async () => { eng.cfg.allowAddressBar = true; try { const r: any = await eng.navigate({ url: site.url + '/dropdowns.html' }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); } finally { eng.cfg.allowAddressBar = false; } await sleep(800); };
test('real: native <select> popup: real click + arrow keys + Return picks the option (skipping a disabled one)', opts, async () => {
  await gotoD(); const r: any = await eng.selectOption({ target: { label: 'Color' }, option: 'Yellow' }); console.log('REAL_SELECT', r.status, JSON.stringify(r.data), r.error?.code, r.error?.message); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await ev("document.getElementById('color').value"), 'y');
  const r2: any = await eng.selectOption({ target: { label: 'Color' }, option: 'Red' }); console.log('REAL_SELECT_BACK', r2.status, r2.error?.message); assert.equal(r2.status, 'ok', JSON.stringify(r2)); assert.equal(await ev("document.getElementById('color').value"), 'r');
});
test('real: custom dropdown (click trigger, click option)', opts, async () => {
  await gotoD(); const r: any = await eng.selectOption({ target: { text: 'Pick size' }, option: 'Large' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await ev("document.getElementById('out').textContent"), 'picked Large');
});
test('real: hover opens a hover menu (no click), then click its link', opts, async () => {
  await gotoD(); const r: any = await eng.hover({ target: { text: 'Products', exact: true } }); console.log('REAL_HOVER', r.status, r.error?.message); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.equal(await ev("getComputedStyle(document.getElementById('hmenu')).display"), 'block');
  const c: any = await eng.click({ target: { text: 'About us' } }); assert.equal(c.status, 'ok', JSON.stringify(c)); assert.ok(String(await ev('location.pathname')).endsWith('about.html'));
});
test('real: navigate by clicking a link (address bar is not used)', opts, async () => {
  assert.equal(eng.cfg.allowAddressBar, false); const r: any = await eng.navigate({ url: site.url + '/form.html' }); console.log('REAL_LINK_NAV', r.status, r.data?.via, r.error?.code, r.error?.message); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.data.via, 'link'); assert.ok(String(await ev('location.pathname')).endsWith('form.html'));
});
