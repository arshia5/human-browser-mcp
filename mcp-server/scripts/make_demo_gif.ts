/**
 * Records docs/assets/demo.gif: a real MCP client drives the real server (native macOS input) across a local demo page and several public sites.
 *
 *  - The browser page is captured with Chrome's own screenshot API (no screen-recording permission; nothing outside the page is captured).
 *  - A cursor overlay (pointer-events:none, style-only updates) follows the REAL mouse events the page receives, because screenshots do not contain the OS cursor.
 *  - The caption bar (MCP call + verified result + real duration) is rendered separately and composited afterwards, so the sites' layouts are untouched.
 *  - Idle waits (page loads, verification windows) are trimmed so the GIF shows motion; the durations in the captions are the real ones.
 *
 * Takes over your mouse and keyboard for a few minutes. Keep your hands off until it prints "done".
 * Visits public pages only (no logins, nothing submitted). Usage (from mcp-server/):  npm run build && npm run demo:gif
 * DEMO_SELFTEST=1 checks the video pipeline with synthetic frames (no browser, no input).
 */
import { chromium, type Page } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSite, launchChrome, sleep } from '../test/helpers.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = process.env.DEMO_OUT ?? join(ROOT, '..', 'docs', 'assets', 'demo.gif');
const WORK = join(ROOT, '..', 'training', 'tmp', 'demo-frames'); // gitignored scratch
const W = 720, BAR = 78, FPS = 10, IDLE_CAP = 0.3, FRAME_CAP = 0.25;
rmSync(WORK, { recursive: true, force: true }); mkdirSync(WORK, { recursive: true });

type Step = { name: string; args: Record<string, unknown>; pause?: number };
type Segment = { site: string; url: (local: string) => string; steps: Step[] };
const SEGMENTS: Segment[] = [
  { site: 'local demo page', url: (l) => l + '/demo.html', steps: [
    { name: 'type_text', args: { target: { label: 'Your name' }, text: 'Ada Lovelace' } },
    { name: 'select_option', args: { target: { label: 'Priority' }, option: 'High' } },
    { name: 'click', args: { target: { role: 'button', name: 'Send message' } } } ] },
  { site: 'quotes.toscrape.com', url: () => 'https://quotes.toscrape.com/', steps: [
    { name: 'click', args: { target: { role: 'link', text: 'Next' } } },
    { name: 'click', args: { target: { text: '(about)', nth: 0 } } } ] },
  { site: 'the-internet.herokuapp.com', url: () => 'https://the-internet.herokuapp.com/', steps: [
    { name: 'click', args: { target: { role: 'link', name: 'Dropdown', exact: true } } },
    { name: 'select_option', args: { target: { selector: '#dropdown' }, option: 'Option 2' } },
    { name: 'press_key', args: { key: '[', modifiers: ['cmd'] }, pause: 900 },
    { name: 'click', args: { target: { role: 'link', name: 'Hovers', exact: true } } },
    { name: 'hover', args: { target: { selector: '.figure', nth: 1 } } } ] },
  { site: 'en.wikipedia.org', url: () => 'https://en.wikipedia.org/wiki/Main_Page', steps: [
    { name: 'type_text', args: { target: { selector: 'input[name=search]' }, text: 'Alan Turing' } },
    { name: 'press_key', args: { key: 'return' }, pause: 1200 },
    { name: 'scroll_to', args: { target: { role: 'heading', text: 'Early life and education' } } } ] },
  { site: 'www.python.org', url: () => 'https://www.python.org/', steps: [
    { name: 'hover', args: { target: { role: 'link', text: 'Downloads', exact: true, nth: 0 } } },
    { name: 'click', args: { target: { role: 'link', text: 'Windows', exact: true } } } ] },
];
const HOSTS = ['127.0.0.1', 'quotes.toscrape.com', 'the-internet.herokuapp.com', 'en.wikipedia.org', 'python.org'];

type Frame = { t: number; buf: Buffer };
type Marker = { site: string; call: string; res: string; err: boolean; start: number; resultAt: number; end: number };

/** frames -> concat list with idle compression; returns output-time mapper */
function buildTimeline(frames: Frame[]) {
  let list = '', out = 0, idleRun = 0, prevHash = ''; const outT: number[] = [];
  frames.forEach((f, i) => {
    const file = join(WORK, `f${String(i).padStart(5, '0')}.jpg`); writeFileSync(file, f.buf); const h = createHash('md5').update(f.buf).digest('hex');
    const raw = i + 1 < frames.length ? (frames[i + 1].t - f.t) / 1000 : 1.8; let d: number;
    if (h === prevHash) { d = Math.max(0, Math.min(raw, IDLE_CAP - idleRun)); idleRun += raw; } else { idleRun = 0; d = Math.min(raw, FRAME_CAP); }
    prevHash = h; if (d < 0.001) d = 0.001; outT.push(out); out += d; list += `file '${file}'\nduration ${d.toFixed(3)}\n`;
  });
  list += `file '${join(WORK, `f${String(frames.length - 1).padStart(5, '0')}.jpg`)}'\n`; writeFileSync(join(WORK, 'list.txt'), list);
  const at = (t: number) => { let k = frames.findIndex((f) => f.t >= t); if (k < 0) k = frames.length - 1; return outT[k]; };
  return { at, total: out };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
async function renderCaptions(markers: Marker[]) {
  const ch = await launchChrome('about:blank', { headless: true, size: [W, BAR + 40] }); const b = await chromium.connectOverCDP(ch.endpoint); const pg = b.contexts()[0].pages()[0]; await pg.setViewportSize({ width: W, height: BAR });
  const shot = async (file: string, site: string, call: string, res: string, err: boolean) => {
    await pg.setContent(`<body style="margin:0;background:#0b1020;color:#e2e8f0;font:14px ui-monospace,Menlo,monospace;width:${W}px;height:${BAR}px;overflow:hidden">
      <div style="display:flex;gap:10px;align-items:center;padding:12px 16px 0"><span style="background:#4f46e5;color:#fff;padding:2px 8px;border-radius:5px;font-size:11px;letter-spacing:.05em">MCP</span><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600">${esc(call)}</span></div>
      <div style="display:flex;justify-content:space-between;gap:12px;padding:10px 16px 0;font-size:13px"><span style="color:#94a3b8">${esc(site)}</span><span style="color:${err ? '#f87171' : '#4ade80'};white-space:nowrap">${esc(res)}</span></div></body>`);
    await pg.screenshot({ path: file, type: 'png' });
  };
  const files: { file: string; a: number; b: number }[] = [];
  await shot(join(WORK, 'cap-base.png'), 'real mouse · real keyboard · real browser', 'human-browser-mcp', '', false);
  for (let i = 0; i < markers.length; i++) { const m = markers[i]; const f1 = join(WORK, `cap-${i}a.png`), f2 = join(WORK, `cap-${i}b.png`); await shot(f1, m.site, m.call, 'running…', false); await shot(f2, m.site, m.call, m.res, m.err); files.push({ file: f1, a: m.start, b: m.resultAt }, { file: f2, a: m.resultAt, b: m.end }); }
  await b.close(); ch.kill(); return { base: join(WORK, 'cap-base.png'), files };
}

function encode(frames: Frame[], markers: Marker[], caps: { base: string; files: { file: string; a: number; b: number }[] }, tl: ReturnType<typeof buildTimeline>) {
  const inputs = ['-f', 'concat', '-safe', '0', '-i', join(WORK, 'list.txt'), '-i', caps.base]; caps.files.forEach((c) => inputs.push('-i', c.file));
  let g = `[0:v]fps=${FPS},scale=${W}:-2:flags=lanczos,pad=${W}:ih+${BAR}:0:${BAR}:color=0x0b1020[v0];[v0][1:v]overlay=0:0[v1]`; let n = 1;
  caps.files.forEach((c, i) => { const a = tl.at(c.a), b = tl.at(c.b) + 0.001; g += `;[v${n}][${i + 2}:v]overlay=0:0:enable='between(t,${a.toFixed(3)},${b.toFixed(3)})'[v${n + 1}]`; n++; });
  g += `;[v${n}]split[x][y];[x]palettegen=max_colors=128:stats_mode=diff[p];[y][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[out]`; writeFileSync(join(WORK, 'graph.txt'), g);
  mkdirSync(join(OUT, '..'), { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex_script', join(WORK, 'graph.txt'), '-map', '[out]', '-loop', '0', OUT]);
  console.log(`done: ${frames.length} frames, ${markers.length} steps, ${tl.total.toFixed(1)} s -> ${OUT} (${(statSync(OUT).size / 1048576).toFixed(1)} MB)`);
}

if (process.env.DEMO_SELFTEST === '1') { // pipeline check with synthetic frames: no browser window, no input
  const ch = await launchChrome('about:blank', { headless: true, size: [1180, 800] }); const b = await chromium.connectOverCDP(ch.endpoint); const pg = b.contexts()[0].pages()[0];
  const frames: Frame[] = []; let t = Date.now(); for (let i = 0; i < 60; i++) { await pg.setContent(`<body style="margin:0;background:hsl(${i * 5},60%,80%)"><h1 style="padding:${i * 4}px">frame ${i}</h1>`); frames.push({ t, buf: await pg.screenshot({ type: 'jpeg', quality: 70 }) }); t += i < 20 ? 100 : 1500; }
  await b.close(); ch.kill();
  const markers: Marker[] = [{ site: 'selftest.example', call: 'click {"target":{"text":"Go"}}', res: '✓ ok · verified · 1.2 s · navigation', err: false, start: frames[2].t, resultAt: frames[10].t, end: frames[30].t }, { site: 'selftest.example', call: 'type_text {"target":{"label":"Q"},"text":"hello"}', res: '✗ failed ELEMENT_NOT_FOUND', err: true, start: frames[30].t, resultAt: frames[40].t, end: frames[59].t }];
  const tl = buildTimeline(frames); encode(frames, markers, await renderCaptions(markers), tl); rmSync(WORK, { recursive: true, force: true }); process.exit(0);
}

// ------------------------------------------------------------------ real recording
const site = await startSite();
const chrome = await launchChrome(SEGMENTS[0].url(site.url), { headless: false, size: [1180, 880], position: [60, 40] });
const pw = await chromium.connectOverCDP(chrome.endpoint); const ctx = pw.contexts()[0]; const page: Page = ctx.pages()[0];
let lastPos: { x: number; y: number } | null = null;
await page.exposeFunction('__hbmSave', (x: number, y: number) => { lastPos = { x, y }; }); await page.exposeFunction('__hbmLoad', () => lastPos);
/** Plain JS string on purpose: a transpiled function would carry helper calls (e.g. esbuild's __name) that do not exist in the page and the overlay would silently never run. */
export const CURSOR_SCRIPT = `(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const ensure = () => { let c = document.getElementById('__hbm_cur'); if (!c && document.documentElement) { c = document.createElementNS(NS, 'svg'); c.id = '__hbm_cur'; c.setAttribute('viewBox', '0 0 24 24'); c.style.cssText = 'position:fixed;left:0;top:0;width:28px;height:28px;pointer-events:none;z-index:2147483647;transform:translate(-100px,-100px);filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))'; c.innerHTML = '<path d="M3 2l7.5 19 2.6-7.8L21 10.6z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>'; document.documentElement.appendChild(c); } return c; };
  const place = (x, y) => { const c = ensure(); if (c) c.style.transform = 'translate(' + (x - 3) + 'px,' + (y - 2) + 'px)'; };
  let raf = 0, last = null;
  addEventListener('mousemove', (e) => { last = e; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (last) { place(last.clientX, last.clientY); if (window.__hbmSave) window.__hbmSave(last.clientX, last.clientY); } }); }, true);
  addEventListener('mousedown', () => { const c = ensure(); if (c) c.style.scale = '0.78'; }, true);
  addEventListener('mouseup', () => { const c = ensure(); if (c) c.style.scale = '1'; }, true);
  const restore = () => { if (window.__hbmLoad) window.__hbmLoad().then((p) => { if (p) place(p.x, p.y); }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', restore); else restore();
})();`;
await ctx.addInitScript(CURSOR_SCRIPT);
await page.reload(); await sleep(800);

const transport = new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'dist/cli.js'), '--authorize-input', ...HOSTS.flatMap((h) => ['--allow-domain', h])], stderr: 'pipe' });
const client = new Client({ name: 'demo-recorder', version: '1' }, { capabilities: {} }); await client.connect(transport);
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args }, undefined, { timeout: 180000 })).structuredContent as any;
await call('browser_connect', { endpoint: chrome.endpoint });

const frames: Frame[] = []; let recording = true, paused = true;
const rec = (async () => { while (recording) { if (paused) { await sleep(30); continue; } const buf = await page.screenshot({ type: 'jpeg', quality: 72 }).catch(() => null); if (buf && !paused) frames.push({ t: Date.now(), buf }); } })();
const hidden = async <T>(fn: () => Promise<T>) => { paused = true; await sleep(80); try { return await fn(); } finally { await sleep(80); paused = false; } }; // not recorded
const summary = (r: any) => (r.status === 'failed' || r.status === 'cancelled' ? `✗ ${r.status} ${r.error?.code ?? ''}` : `✓ ${r.status}${r.verification?.verified ? ' · verified' : ''}`) + ` · ${(r.durationMs / 1000).toFixed(1)} s` + (r.data?.scrolledPx ? ` · auto-scrolled ${r.data.scrolledPx} px` : '') + (r.verification?.checks?.outcome ? ` · ${r.verification.checks.outcome}` : '');

const markers: Marker[] = []; const failures: string[] = [];
for (const seg of SEGMENTS) {
  await hidden(async () => { await page.goto(seg.url(site.url), { waitUntil: 'load', timeout: 45000 }).catch(() => {}); await sleep(1200); const c = await call('calibrate'); if (c.status === 'failed') throw new Error('calibration failed: ' + JSON.stringify(c.error)); });
  await sleep(350);
  for (const st of seg.steps) {
    const text = `${st.name} ${JSON.stringify(st.args)}`; const start = Date.now(); await sleep(200);
    const r = await call(st.name, st.args); const resultAt = Date.now(); const bad = r.status === 'failed' || r.status === 'cancelled'; if (bad) failures.push(`${seg.site}: ${text} -> ${JSON.stringify(r.error)}`);
    await sleep(st.pause ?? 450); markers.push({ site: seg.site, call: text, res: summary(r), err: bad, start, resultAt, end: Date.now() });
  }
}
await sleep(1000); recording = false; await rec;
await client.close(); await pw.close(); chrome.kill(); await site.close();
if (failures.length) { console.error('demo steps failed; not writing a GIF:\n' + failures.join('\n')); process.exit(1); }
for (let i = 0; i + 1 < markers.length; i++) if (markers[i].site === markers[i + 1].site) markers[i].end = markers[i + 1].start; // continuous captions within a site; the hidden page load between sites shows the base caption
const tl = buildTimeline(frames); encode(frames, markers, await renderCaptions(markers), tl); rmSync(WORK, { recursive: true, force: true });
