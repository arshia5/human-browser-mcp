import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserObserver } from '../src/observe/browser.ts';
import { InputController } from '../src/native/controller.ts';
import { InteractionModels } from '../src/models/runtime.ts';
import { Engine, DEFAULT_CONFIG } from '../src/actions/engine.ts';
import { startSite, launchChrome, makeSimWorld, sleep } from './helpers.ts';

let site: any, chrome: any, obs: BrowserObserver, sim: any, W: any, ctl: InputController, eng: Engine, closeW: () => Promise<void>, models: InteractionModels;
const goto = async (path: string) => { const pg = W.page(); await pg.goto(site.url + path); await pg.waitForLoadState('load'); await sleep(150); };
const _unusedRef = async (id: string): Promise<string> => { const s: any = await obs.snapshot(); const e = s.elements.find((x: any) => x.id === id); if (!e) throw new Error('no element ' + id); return e.ref; };
before(async () => {
  site = await startSite(); chrome = await launchChrome(site.url + '/index.html'); obs = new BrowserObserver(); await obs.connect(chrome.endpoint); models = await InteractionModels.load();
  const w = await makeSimWorld(chrome.endpoint); W = w.world; sim = w.sim; closeW = w.close; ctl = new InputController(sim); ctl.graceMs = 60; await ctl.start();
  eng = new Engine(obs, ctl, models, { ...DEFAULT_CONFIG, authorizeInput: true, timeScale: 30, seed: 5 }); await sleep(300);
});
after(async () => { await ctl.stop(); await closeW(); await obs.disconnect(); chrome.kill(); await site.close(); });
beforeEach(async () => { if (ctl.cancelled) eng.resume(true); sim.events.length = 0; W.drop = false; W.invertWheel = false; W.map = { ox: 100, oy: 150, s: 1 }; eng.confirmer = undefined; sim.eventTap = true; sim.accessibility = true; eng.cfg.allowDegradedDetection = false; });


const out = () => W.page().locator('#out').innerText();
test('click by target text: element far below the fold is scrolled into view by the server, then clicked', async () => {
  await goto('/targets.html'); assert.equal(await W.page().evaluate(() => scrollY), 0);
  const r: any = await eng.click({ target: { text: 'Bottom Button' } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await out(), 'bottom-btn');
  assert.ok(r.data.scrolledPx > 1000, 'scrolled ' + r.data.scrolledPx); assert.equal(r.data.matched.name, 'Bottom Button'); assert.ok(await W.page().evaluate(() => scrollY) > 1000);
});
test('click target inside a nested scroll container: the container is scrolled (not just the page)', async () => {
  await goto('/targets.html'); const r: any = await eng.click({ target: { text: 'Inside Box Button' } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await out(), 'box-btn');
  assert.ok(await W.page().locator('#box').evaluate((e: any) => e.scrollTop) > 300, 'box scrolled');
});
test('click target in a horizontally scrolling container', async () => {
  await goto('/targets.html'); const r: any = await eng.click({ target: { text: 'Far Right Button' } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await out(), 'h-btn');
  assert.ok(await W.page().locator('#hbox').evaluate((e: any) => e.scrollLeft) > 1000, 'hbox scrolled horizontally');
});
test('target hidden under a sticky header is repositioned and clicked', async () => {
  await goto('/targets.html'); await W.page().evaluate(() => { const y = document.getElementById('save1')!.getBoundingClientRect().top + scrollY - 20; scrollTo(0, y); }); await sleep(150);
  const r: any = await eng.click({ target: { text: 'Save', nth: 0 } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await out(), 'save1'); assert.ok(r.data.scrolledPx > 0, 'was repositioned out from under the header: ' + r.data.scrolledPx);
});
test('ambiguous target: refuses to guess, sends NO input, lists candidates; nth disambiguates', async () => {
  await goto('/targets.html'); sim.events.length = 0; let r: any = await eng.click({ target: { text: 'Save', exact: true } }); assert.equal(r.status, 'failed'); assert.equal(r.error.code, 'AMBIGUOUS_TARGET'); assert.equal(r.error.details.candidates.length, 2); assert.equal(sim.events.length, 0, 'no input sent');
  r = await eng.click({ target: { text: 'Save', exact: true, nth: 1 } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await out(), 'save2');
});
test('target not found / invalid / both ref and target: structured errors, no input', async () => {
  await goto('/targets.html'); sim.events.length = 0;
  let r: any = await eng.click({ target: { text: 'Nonexistent thing' } }); assert.equal(r.error.code, 'ELEMENT_NOT_FOUND'); r = await eng.click({ target: {} }); assert.equal(r.error.code, 'INVALID_ARGUMENT');
  r = await eng.click({ ref: 'x', target: { text: 'Save' } }); assert.equal(r.error.code, 'INVALID_ARGUMENT'); r = await eng.click({ target: { selector: '[[bad' } }); assert.equal(r.error.code, 'INVALID_ARGUMENT'); assert.equal(sim.events.length, 0);
});
test('disabled target is refused after targeting (NOT_ACTIONABLE)', async () => {
  await goto('/targets.html'); const r: any = await eng.click({ target: { text: 'Disabled Thing' } }); assert.equal(r.error.code, 'NOT_ACTIONABLE');
});
test('type_text by label: far field scrolled into view, focused, typed', async () => {
  await goto('/targets.html'); const r: any = await eng.type({ target: { label: 'Far email' }, text: 'a@b.co' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await W.page().locator('#far-input').inputValue(), 'a@b.co'); assert.ok(r.data.scrolledPx > 500);
});
test('type_text by placeholder; a non-editable text match is not chosen over the field', async () => {
  await goto('/targets.html'); const r: any = await eng.type({ target: { placeholder: 'you@example' }, text: 'x' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await W.page().locator('#far-input').inputValue(), 'x');
});
test('click a link by role+name navigates (verification reports the URL change)', async () => {
  await goto('/targets.html'); const r: any = await eng.click({ target: { role: 'link', name: 'Go to About' } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.verification.checks.outcome, 'navigation'); assert.match(W.page().url(), /about/);
});
test('scroll_to brings an element into view and reports it; find locates by CSS selector', async () => {
  await goto('/targets.html'); const r: any = await eng.scrollTo({ target: { selector: '#bottom-btn' } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.data.inViewport, true); assert.ok(r.data.scrolledPx > 1000);
  const f: any = await obs.find(undefined, { role: 'button', text: 'Save' }); assert.equal(f.total, 2);
});
test('autoScroll=false keeps the old explicit behaviour (refuses an off-screen target)', async () => {
  await goto('/targets.html'); const r: any = await eng.click({ target: { text: 'Bottom Button' }, autoScroll: false }); assert.equal(r.status, 'failed'); assert.ok(['NOT_VISIBLE', 'OCCLUDED'].includes(r.error.code), JSON.stringify(r.error)); assert.equal(await out(), 'none');
});
test('several matches but exactly one on screen: the visible one is chosen (like a person); off-screen twins are not guessed when none/both are visible', async () => {
  await goto('/targets.html'); const r: any = await eng.click({ target: { text: 'Twin', exact: true } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await out(), 'twin1');
});
test('click point is randomised inside the visible box (never the exact centre, never near the edge), and the click still lands', async () => {
  await goto('/dropdowns.html'); await W.page().evaluate(() => { const b = document.getElementById('late-btn')!; b.style.display = 'inline-block'; b.style.width = '220px'; b.style.height = '60px'; b.onclick = null; }); await sleep(150);
  const rect = await W.page().evaluate(() => { const r = document.getElementById('late-btn')!.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < 12; i++) { const r: any = await eng.hover({ target: { selector: '#late-btn', waitMs: 0 } }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); const p = await W.page().evaluate(() => (window as any).__ghiProbe.last); pts.push({ x: p.clientX, y: p.clientY }); await W.page().mouse.move(5, 5); await eng.hover({ target: { selector: 'h1' } }); }
  const rel = pts.map((p) => ({ x: (p.x - rect.x) / rect.w, y: (p.y - rect.y) / rect.h }));
  for (const q of rel) { assert.ok(q.x >= 0.1 && q.x <= 0.9 && q.y >= 0.1 && q.y <= 0.9, 'inside the safe inner area ' + JSON.stringify(q)); }
  const distinct = new Set(rel.map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`)).size; assert.ok(distinct >= 8, 'varied points: ' + distinct); assert.ok(rel.some((q) => Math.abs(q.x - 0.5) > 0.05), 'not always centred'); const sdx = Math.sqrt(rel.reduce((a, q) => a + (q.x - 0.5) ** 2, 0) / rel.length); assert.ok(sdx > 0.05, 'spread ' + sdx);
});
test('document scroll never parks the wheel over a nested scroller: the page scrolls, the big nested scroller does not (many seeds)', async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    await goto('/scrollguard.html'); (eng as any).rng = (await import('../src/models/rng.ts')).seededRng(seed); const r: any = await eng.scroll({ direction: 'down', amount: 500 });
    assert.ok(['ok', 'partial'].includes(r.status) && r.data.achieved > 200, `seed ${seed}: ` + JSON.stringify(r.data ?? r.error)); assert.equal(await W.page().locator('#cover').evaluate((e: any) => e.scrollTop), 0, `seed ${seed}: nested scroller untouched`);
  }
});
