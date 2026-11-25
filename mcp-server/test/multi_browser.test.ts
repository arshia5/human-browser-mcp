import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserObserver } from '../src/observe/browser.ts';
import { startSite, launchChrome, sleep } from './helpers.ts';
test('connecting to a second browser forgets the first one completely (no stale tabs, no spurious disconnect)', async () => {
  const site = await startSite(); const a = await launchChrome(site.url + '/index.html'); const b = await launchChrome(site.url + '/about.html'); const obs = new BrowserObserver(); let disconnects = 0; obs.on('disconnected', () => disconnects++);
  try {
    await obs.connect(a.endpoint); await sleep(300); assert.match((await obs.tabs()).find((t: any) => t.active)!.url, /index/);
    await obs.connect(b.endpoint); await sleep(500); const tabs: any[] = (await obs.tabs()).filter((t) => !t.closed); assert.equal(tabs.length, 1, JSON.stringify(tabs)); assert.match(tabs[0].url, /about/);
    const snap: any = await obs.snapshot(); assert.match(snap.url, /about/); assert.equal(disconnects, 0, 'replacing the browser is not a disconnect');
    a.kill(); await sleep(800); assert.equal(obs.isConnected, true); assert.equal(disconnects, 0, 'the old browser dying does not disconnect the current one');
    b.kill(); await sleep(1500); assert.equal(disconnects, 1);
  } finally { a.kill(); b.kill(); await obs.disconnect().catch(() => {}); await site.close(); }
});
