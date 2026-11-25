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
test('native <select>: picks an option by label with real click + arrow keys, skipping a disabled option, and verifies', async () => {
  await goto('/dropdowns.html'); const r: any = await eng.selectOption({ target: { label: 'Color' }, option: 'Yellow' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.data.selected, 'Yellow'); assert.equal(r.data.steps, 2, 'Blue is disabled so Red->Green->Yellow');
  assert.equal(await W.page().locator('#color').inputValue(), 'y'); assert.equal(await out(), 'color y'); assert.ok(sim.events.some((e: any) => e.type === 'down'), 'a real click was sent'); assert.ok(sim.events.filter((e: any) => e.type === 'key').length >= 3);
});
test('native <select>: backwards, by value and by index; select with nothing chosen yet', async () => {
  await goto('/dropdowns.html'); let r: any = await eng.selectOption({ target: { label: 'Color' }, option: { value: 'p' } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await W.page().locator('#color').inputValue(), 'p');
  r = await eng.selectOption({ target: { label: 'Color' }, option: 'red' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await W.page().locator('#color').inputValue(), 'r');
  r = await eng.selectOption({ target: { label: 'Empty one' }, option: { index: 2 } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await W.page().locator('#empty').inputValue(), 'b');
});
test('native <select>: already-selected is a no-op (no input); disabled/missing/ambiguous options fail without input', async () => {
  await goto('/dropdowns.html'); sim.events.length = 0; let r: any = await eng.selectOption({ target: { label: 'Color' }, option: 'Red' }); assert.equal(r.status, 'ok'); assert.equal(r.data.changed, false); assert.equal(sim.events.length, 0);
  r = await eng.selectOption({ target: { label: 'Color' }, option: 'Blue (off)' }); assert.equal(r.error.code, 'NOT_ACTIONABLE'); r = await eng.selectOption({ target: { label: 'Color' }, option: 'Orange' }); assert.equal(r.error.code, 'ELEMENT_NOT_FOUND'); assert.ok(r.error.details.available.includes('Red'));
  r = await eng.selectOption({ target: { label: 'Empty one' }, option: 'a' }); assert.equal(r.error.code, 'AMBIGUOUS_TARGET'); assert.equal(sim.events.length, 0, 'no input for refused selections'); assert.equal(await W.page().locator('#color').inputValue(), 'r');
});
test('custom dropdown: opens the trigger with a click, waits for the options, clicks the option', async () => {
  await goto('/dropdowns.html'); const r: any = await eng.selectOption({ target: { text: 'Pick size' }, option: 'Medium' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await out(), 'picked Medium'); assert.equal(r.data.via, 'custom-dropdown');
  const r2: any = await eng.selectOption({ target: { text: 'Pick size' }, option: 'Huge' }); assert.equal(r2.error.code, 'ELEMENT_NOT_FOUND', JSON.stringify(r2));
});
test('hover opens a hover menu without clicking; the revealed link can then be clicked', async () => {
  await goto('/dropdowns.html'); sim.events.length = 0; const r: any = await eng.hover({ target: { text: 'Products', exact: true } }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.equal(sim.events.filter((e: any) => e.type === 'down').length, 0, 'hover sends no button press');
  assert.equal(await W.page().locator('#hmenu').isVisible(), true, 'menu opened'); const c: any = await eng.click({ target: { text: 'About us' } }); assert.equal(c.status, 'ok', JSON.stringify(c)); assert.match(W.page().url(), /about/);
});
test('navigate clicks a link that leads to the URL (no address bar typing)', async () => {
  await goto('/index.html'); sim.events.length = 0; const r: any = await eng.navigate({ url: site.url + '/form.html' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(r.data.via, 'link'); assert.match(W.page().url(), /form\.html$/);
  assert.equal(sim.events.filter((e: any) => e.type === 'key' && e.key === 'l').length, 0, 'no Cmd+L'); assert.equal(sim.events.filter((e: any) => e.type === 'text').length, 0, 'nothing typed');
});
test('navigate with no matching link fails with the available links and sends no input', async () => {
  await goto('/index.html'); sim.events.length = 0; const r: any = await eng.navigate({ url: site.url + '/dropdowns.html' }); assert.equal(r.status, 'failed'); assert.equal(r.error.code, 'ELEMENT_NOT_FOUND'); assert.ok(r.error.details.candidates.length >= 3); assert.equal(sim.events.length, 0);
});
test('address-bar navigation exists only when explicitly enabled', async () => {
  await goto('/index.html'); eng.cfg.allowAddressBar = true; try { sim.events.length = 0; await eng.navigate({ url: site.url + '/form.html' }); assert.ok(sim.events.some((e: any) => e.type === 'key' && e.key === 'l'), 'Cmd+L used when enabled'); } finally { eng.cfg.allowAddressBar = false; }
});
test('physical mouse movement mid-action cancels with an error and leaves the browser open and usable', async () => {
  await goto('/scroll.html?endless=1'); eng.cfg.timeScale = 1; ctl.timeScale = 1; const p = eng.scroll({ direction: 'down', amount: 20000 }); await sleep(700); sim.injectUser('mouse_moved'); const r: any = await p;
  assert.equal(r.status, 'cancelled'); assert.equal(r.error.code, 'CANCELLED'); assert.match(r.error.message, /detected via simulation/); assert.equal(r.error.details.via, 'simulation'); assert.doesNotThrow(() => process.kill(chrome.pid, 0), 'browser process still running'); assert.ok((await obs.tabs()).length >= 1, 'still observable');
  const pageAlive = await W.page().evaluate(() => document.readyState); assert.equal(pageAlive, 'complete'); eng.cfg.timeScale = 30; ctl.timeScale = 30;
  const r2: any = await eng.click({ target: { text: 'x' } }); assert.equal(r2.error.code, 'RESUME_REQUIRED', 'needs explicit resume, does not silently continue');
});
test('a native <select> popup left open is closed (Escape) before the next click instead of failing', async () => {
  await goto('/dropdowns.html'); let r: any = await eng.click({ target: { label: 'Color' } }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); sim.events.length = 0;
  r = await eng.click({ target: { text: 'Pick size' } }); assert.equal(r.status, 'ok', JSON.stringify(r)); const keys = sim.events.filter((e: any) => e.type === 'key').map((e: any) => e.key); assert.deepEqual(keys, ['escape'], 'Escape sent once before the click'); assert.equal(await W.page().locator('#dd-menu').isVisible(), true);
});
test('browser not focused: the server brings it to the front through the OS helper and continues', async () => {
  await goto('/dropdowns.html'); const orig = obs.signature.bind(obs); let activated = false; sim.activations.length = 0; sim.onActivate = () => { activated = true; };
  (obs as any).signature = async (...a: any[]) => { const s: any = await (orig as any)(...a); if (!activated && s.dom) s.dom.hasFocus = false; return s; };
  try { const r: any = await eng.click({ target: { text: 'Pick size' } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(sim.activations.length, 1, 'activate called once'); assert.ok(sim.activations[0] > 0, 'with the browser pid ' + sim.activations[0]); }
  finally { sim.onActivate = undefined; (obs as any).signature = orig; }
});
test('browser not focused and activation does not help: FOCUS_LOST with a clear message, no input sent', async () => {
  await goto('/dropdowns.html'); const orig = obs.signature.bind(obs); sim.events.length = 0; (obs as any).signature = async (...a: any[]) => { const s: any = await (orig as any)(...a); if (s.dom) s.dom.hasFocus = false; return s; };
  try { const r: any = await eng.click({ target: { text: 'Pick size' } }); assert.equal(r.error.code, 'FOCUS_LOST'); assert.match(r.error.message, /front/); assert.equal(sim.events.filter((e: any) => e.type !== 'releaseAll').length, 0); } finally { (obs as any).signature = orig; }
});
test('virtualized dropdown: the option is not in the DOM until the open list is scrolled; server scrolls inside the menu to find it', async () => {
  await goto('/dropdowns.html'); const r: any = await eng.selectOption({ target: { text: 'Pick country' }, option: 'Country 17' }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await out(), 'country 17');
});
test('dynamic content: a target that appears after ~1.2 s is waited for (bounded), and waitMs:0 fails fast', async () => {
  await goto('/dropdowns.html'); const f: any = await eng.click({ target: { text: 'Late arrival', waitMs: 0 } }); assert.equal(f.error?.code, 'ELEMENT_NOT_FOUND', JSON.stringify(f).slice(0, 200));
  const r: any = await eng.click({ target: { text: 'Late arrival' } }); assert.equal(r.status, 'ok', JSON.stringify(r)); assert.equal(await out(), 'late clicked');
});
test('a page that re-renders (re-parents) the focused field while typing does not trigger FOCUS_LOST; value is verified on the re-located element', async () => {
  await goto('/reparent.html'); const r: any = await eng.type({ target: { label: 'Search box' }, text: 'Alan Turing' }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.equal(await W.page().locator('#q').inputValue(), 'Alan Turing'); assert.equal(r.verification.verified, true, JSON.stringify(r.verification));
});
test('page swaps the focused field for an equivalent overlay input (Wikipedia-style): typing continues and is verified on the overlay', async () => {
  await goto('/overlay.html'); const r: any = await eng.type({ target: { selector: '#orig' }, text: 'Alan Turing' }); assert.ok(['ok', 'partial'].includes(r.status), JSON.stringify(r)); assert.equal(await W.page().locator('#overlay').inputValue(), 'Alan Turing'); assert.equal(r.verification.verified, true, JSON.stringify(r)); assert.ok(r.warnings.some((w: string) => /equivalent/.test(w)), JSON.stringify(r.warnings));
});
test('focus that really goes to an unrelated field is still FOCUS_LOST / FOCUS_MISMATCH (equivalence needs overlap with the target)', async () => {
  await goto('/form.html?steal=1'); const r: any = await eng.type({ target: { selector: '#name' }, text: 'abcdefghij' }); assert.equal(r.error?.code, 'FOCUS_LOST', JSON.stringify(r));
});
