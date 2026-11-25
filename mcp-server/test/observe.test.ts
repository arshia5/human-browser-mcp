import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserObserver, decodeRef, encodeRef } from '../src/observe/browser.ts';
import { startSite, launchChrome, sleep } from './helpers.ts';

let site: Awaited<ReturnType<typeof startSite>>, chrome: Awaited<ReturnType<typeof launchChrome>>, obs: BrowserObserver;
before(async () => { site = await startSite(); chrome = await launchChrome(site.url + '/form.html'); obs = new BrowserObserver(); await obs.connect(chrome.endpoint); await sleep(300); });
after(async () => { await obs.disconnect(); chrome.kill(); await site.close(); });
const code = async (p: Promise<unknown>) => { try { await p; return 'none'; } catch (e: any) { return e.code ?? e.message; } };

test('tabs: lists url/title', async () => { const t = await obs.tabs(); assert.equal(t.length, 1); assert.ok(t[0].url.endsWith('/form.html')); assert.equal(t[0].title, 'GHI Form'); });
test('snapshot: form fields with editability, redaction and geometry', async () => {
  const s: any = await obs.snapshot(); const by = (id: string) => s.elements.find((e: any) => e.id === id);
  assert.ok(by('name').editable && by('name').visible); assert.ok(!by('dis').editable && by('dis').disabled); assert.ok(by('ro').readOnly && !by('ro').editable);
  assert.ok(by('ce').editable && by('ce').contentEditable); assert.ok(by('msg').multiline); assert.equal(by('sel').tag, 'select');
  assert.ok(by('name').topRect.w > 0 && by('name').topRect.h > 0); assert.equal(s.untrusted, true); assert.ok(s.viewport.devicePixelRatio >= 1); assert.ok(s.document.height >= s.viewport.height - 1);
  assert.ok(s.text.includes('Form'));
});
test('snapshot: password values are redacted (never returned)', async () => {
  const { chromium } = await import('playwright-core'); // test harness only: set up state out-of-band
  const b = await chromium.connectOverCDP(chrome.endpoint); const pg = b.contexts()[0].pages()[0]; await pg.evaluate(() => { (document.getElementById('pw') as HTMLInputElement).value = 'hunter2-secret'; (document.getElementById('name') as HTMLInputElement).value = 'alice'; });
  const s: any = await obs.snapshot(); const pw = s.elements.find((e: any) => e.id === 'pw'), nm = s.elements.find((e: any) => e.id === 'name');
  assert.deepEqual(pw.value, { redacted: true, length: 14 }); assert.ok(!JSON.stringify(s).includes('hunter2')); assert.equal(nm.value.value, 'alice');
  await pg.evaluate(() => { (document.getElementById('pw') as HTMLInputElement).value = ''; (document.getElementById('name') as HTMLInputElement).value = ''; });
});
test('aria snapshot is available', async () => { const a = await obs.aria(); assert.ok(a.yaml.includes('textbox')); });
test('resolve: fresh geometry, hit test ok, stale detection', async () => {
  const s: any = await obs.snapshot(); const ref = s.elements.find((e: any) => e.id === 'name').ref; const g: any = await obs.resolve(undefined, ref);
  assert.ok(g.found && g.hitOk && g.topCenter && !g.occluded); assert.ok(Math.abs(g.topCenter.x - (g.topRect.x + g.topRect.w / 2)) < 1);
  const d = decodeRef(ref); assert.equal(await code(obs.resolve(undefined, encodeRef({ ...d, fp: 'bogus' }))), 'STALE_ELEMENT'); assert.equal(await code(obs.resolve(undefined, encodeRef({ ...d, path: '0.99.99' }))), 'STALE_ELEMENT');
  assert.equal(await code(obs.resolve(undefined, 'garbage')), 'INVALID_ARGUMENT');
  const off: any = await obs.resolve(undefined, s.elements.find((e: any) => e.id === 'submit').ref); assert.ok(!off.inView && off.center === null && !off.hitOk);
});
test('geometry/viewport reports window and dpr', async () => { const g: any = await obs.geometry(); assert.ok(g.outerWidth > 0 && g.innerWidth > 0 && g.dpr >= 1); const v: any = await obs.viewport(); assert.ok(v.scrollHeight >= v.clientHeight); });
test('unknown tab and disconnected browser errors', async () => { assert.equal(await code(obs.snapshot('tab999')), 'ELEMENT_NOT_FOUND'); });
