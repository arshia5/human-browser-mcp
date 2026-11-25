// Drives the INSTALLED human-browser-mcp package over MCP stdio, exactly like an agent client, against real public websites.
// Usage: node real_sites.mjs <path to installed human-browser-mcp binary> <log file> [time-scale]
// Real native input: takes over the mouse/keyboard while it runs. Only public pages; no logins, no form submissions that change anything.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { appendFileSync, writeFileSync } from 'node:fs';
const [bin, logFile, ts = '1'] = process.argv.slice(2); writeFileSync(logFile, '');
const HOSTS = ['example.com', 'iana.org', 'quotes.toscrape.com', 'books.toscrape.com', 'the-internet.herokuapp.com', 'en.wikipedia.org', 'news.ycombinator.com', 'www.python.org', 'python.org'];
const only = (process.env.SITES ?? '').split(',').filter(Boolean);
const cmd = bin.endsWith('.js') ? { command: process.execPath, pre: [bin] } : { command: bin, pre: [] }; // .js => run with the same node that runs this driver
const transport = new StdioClientTransport({ command: cmd.command, args: [...cmd.pre, '--authorize-input', ...HOSTS.flatMap((h) => ['--allow-domain', h]), '--time-scale', ts], stderr: 'pipe' });
const client = new Client({ name: 'real-sites-driver', version: '1' }, { capabilities: {} }); transport.stderr?.on('data', (d) => appendFileSync(logFile, '[server] ' + d));
const log = (o) => appendFileSync(logFile, JSON.stringify(o) + '\n'); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(name, args = {}) {
  const t0 = Date.now(); const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 180000 }); const sr = r.structuredContent ?? JSON.parse(r.content[0].text);
  log({ call: name, args, ms: Date.now() - t0, status: sr.status, error: sr.error, outcome: sr.verification?.checks?.outcome, data: sr.data && JSON.stringify(sr.data).slice(0, 400), warnings: sr.warnings?.length ? sr.warnings : undefined });
  console.log(`  ${name} ${JSON.stringify(args).slice(0, 90)} -> ${sr.status}${sr.error ? ' ' + sr.error.code + ': ' + sr.error.message.slice(0, 90) : ''} (${Date.now() - t0} ms)`); return sr;
}
const report = []; const issue = (site, step, ok, detail = '') => { report.push({ site, step, ok, detail }); console.log(`${ok ? 'PASS' : 'ISSUE'} [${site}] ${step} ${detail}`); log({ site, step, ok, detail }); };
const activeUrl = async () => { const t = (await call('tabs_list')).data.tabs.filter((x) => !x.closed); const a = t.find((x) => x.active) ?? t[t.length - 1]; return a?.url ?? ''; };
const text = async (n = 700) => (await call('page_snapshot', { maxElements: 1, includeText: true, maxText: n })).data?.text ?? '';
const done = (r) => r.status === 'ok' || r.status === 'partial';
async function launch(url) { const r = await call('browser_launch', { url }); await sleep(2500); return r; }
const back = () => call('press_key', { key: '[', modifiers: ['cmd'] });
async function site(name, fn) { if (only.length && !only.includes(name)) return; console.log('\n== ' + name); try { await fn(); } catch (e) { issue(name, 'script error', false, String(e?.message ?? e).slice(0, 200)); } }

await client.connect(transport);
const tools = (await client.listTools()).tools.map((t) => t.name); log({ tools }); console.log('tools:', tools.length);
console.log('permissions:', JSON.stringify((await call('permission_diagnostics')).data).slice(0, 200));

await site('example.com', async () => {
  let r = await launch('https://example.com/'); issue('example.com', 'launch', done(r));
  r = await call('click', { target: { role: 'link', text: 'Learn more' } }); issue('example.com', 'click link (below the fold)', done(r), r.error?.message ?? r.verification?.checks?.outcome); await sleep(1500);
  const u = await activeUrl(); issue('example.com', 'landed on iana.org', /iana\.org/.test(u), u);
});
await site('quotes', async () => {
  await launch('https://quotes.toscrape.com/'); const t = await text(500); issue('quotes', 'read page text', /Einstein|quote/i.test(t), t.slice(0, 60).replace(/\n/g, ' '));
  let r = await call('click', { target: { role: 'link', text: 'Next' } }); await sleep(1500); issue('quotes', 'click Next (below the fold, auto-scroll)', done(r) && /\/page\/2/.test(await activeUrl()), r.error?.message ?? '');
  r = await call('scroll_to', { target: { text: 'GoodReads.com' } }); issue('quotes', 'scroll_to footer link', done(r) && r.data?.inViewport === true);
  r = await call('click', { target: { text: '(about)', nth: 0 } }); await sleep(1500); issue('quotes', 'click first (about)', done(r) && /\/author\//.test(await activeUrl()), r.error?.message ?? '');
  r = await call('navigate', { url: 'https://quotes.toscrape.com/' }); await sleep(1500); issue('quotes', 'navigate home by clicking a link', done(r) && r.data?.via === 'link', r.error?.message ?? '');
  r = await call('find_elements', { target: { selector: '.quote .text' } }); issue('quotes', 'find_elements quotes', r.data?.total >= 5, 'total=' + r.data?.total);
});
await site('books', async () => {
  await launch('https://books.toscrape.com/');
  let r = await call('click', { target: { role: 'link', text: 'Travel' } }); await sleep(1500); issue('books', 'click category Travel', done(r) && /travel/i.test(await activeUrl()), r.error?.message ?? '');
  r = await call('click', { target: { selector: 'h3 a', nth: 0 } }); await sleep(1500); issue('books', 'open first book', done(r) && /catalogue/.test(await activeUrl()), r.error?.message ?? '');
  r = await call('scroll_to', { target: { text: 'Product Information' } }); issue('books', 'scroll_to Product Information', done(r));
  r = await call('navigate', { url: 'https://books.toscrape.com/index.html' }); await sleep(1500); issue('books', 'navigate home via Home link', done(r), r.error?.message ?? '');
});
await site('internet', async () => {
  await launch('https://the-internet.herokuapp.com/');
  let r = await call('click', { target: { role: 'link', name: 'Dropdown', exact: true } }); await sleep(1500); issue('internet', 'open Dropdown page', done(r) && /dropdown/.test(await activeUrl()), r.error?.message ?? '');
  r = await call('select_option', { target: { selector: '#dropdown' }, option: 'Option 2' }); const el = await call('find_elements', { target: { selector: '#dropdown' } });
  issue('internet', 'native <select> -> Option 2', done(r) && r.data?.selected === 'Option 2', r.error?.message ?? JSON.stringify(r.data).slice(0, 100));
  await back(); await sleep(1500);
  r = await call('click', { target: { role: 'link', name: 'Hovers', exact: true } }); await sleep(1500);
  r = await call('hover', { target: { selector: '.figure', nth: 1 } }); const f = await call('find_elements', { target: { text: 'View profile' } }); issue('internet', 'hover reveals caption', done(r) && f.data?.matches?.some((m) => m.inViewport), r.error?.message ?? '');
  await back(); await sleep(1500);
  r = await call('click', { target: { role: 'link', name: 'Checkboxes', exact: true } }); await sleep(1500);
  r = await call('click', { target: { selector: 'input[type=checkbox]', nth: 0 } }); issue('internet', 'tick checkbox', done(r), r.error?.message ?? r.verification?.checks?.outcome);
  await back(); await sleep(1500);
  r = await call('click', { target: { role: 'link', name: 'Key Presses', exact: true } }); await sleep(1500);
  r = await call('click', { target: { selector: '#target' } }); r = await call('press_key', { key: 'a' }); const t = await text(300); issue('internet', 'key press echoed by the page', /You entered: A/i.test(t), t.slice(-40).replace(/\n/g, ' '));
  await back(); await sleep(1500);
  r = await call('click', { target: { role: 'link', name: 'Infinite Scroll', exact: true } }); await sleep(1500); const h0 = (await call('document_geometry')).data?.scroll?.scrollHeight;
  r = await call('scroll', { direction: 'down', amount: 2500 }); await sleep(800); r = await call('scroll', { direction: 'down', amount: 2500 }); await sleep(1200); const h1 = (await call('document_geometry')).data?.scroll?.scrollHeight;
  issue('internet', 'infinite scroll loads more', h1 > h0, `height ${h0} -> ${h1}`);
});
await site('wikipedia', async () => {
  await launch('https://en.wikipedia.org/wiki/Main_Page');
  let r = await call('type_text', { target: { selector: 'input[name=search]', waitMs: 1000 }, text: 'Alan Turing' });
  if (!done(r)) { await call('click', { target: { role: 'button', text: 'Search' } }); r = await call('type_text', { target: { selector: 'input[name=search]' }, text: 'Alan Turing' }); } // narrow layouts hide the box behind a Search button
  issue('wikipedia', 'type in search box', done(r), r.error?.message ?? '');
  r = await call('press_key', { key: 'return' }); await sleep(3500); const u = await activeUrl(); issue('wikipedia', 'search submitted', /Turing/.test(u), u);
  r = await call('scroll_to', { target: { role: 'heading', text: 'References' } }); issue('wikipedia', 'scroll_to References heading', done(r), r.error?.message ?? '');
});
await site('hackernews', async () => {
  await launch('https://news.ycombinator.com/');
  let r = await call('click', { target: { role: 'link', text: 'more', exact: true } }); await sleep(2000); issue('hackernews', 'click "more" at page bottom', done(r) && /p=2/.test(await activeUrl()), r.error?.message ?? '');
  r = await call('click', { target: { selector: 'a[href^="item?id"]', text: 'comment', nth: 0 } }); await sleep(2000); issue('hackernews', 'open a comments page', done(r) && /item\?id=/.test(await activeUrl()), r.error?.message ?? '');
});
await site('python', async () => {
  await launch('https://www.python.org/');
  let r = await call('hover', { target: { role: 'link', text: 'Downloads', exact: true, nth: 0 } }); const f = await call('find_elements', { target: { text: 'Windows', exact: true } }); issue('python', 'hover menu shows submenu', done(r) && f.data?.matches?.some((m) => m.inViewport), r.error?.message ?? '');
  r = await call('click', { target: { role: 'link', text: 'Windows', exact: true } }); await sleep(2000); issue('python', 'click submenu item', done(r) && /windows/i.test(await activeUrl()), r.error?.message ?? await activeUrl());
});

const bad = report.filter((x) => !x.ok); console.log(`\nSUMMARY ${report.length - bad.length}/${report.length} steps ok`); for (const b of bad) console.log(' ISSUE', JSON.stringify(b)); log({ summary: { total: report.length, bad } });
await client.close(); process.exit(0);
