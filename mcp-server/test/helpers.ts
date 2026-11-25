import { createServer, Server } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'test-site');
const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
export async function startSite(): Promise<{ url: string; server: Server; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    let p = new URL(req.url ?? '/', 'http://x').pathname; if (p === '/') p = '/index.html'; if (p === '/about') p = '/about.html';
    const f = join(ROOT, p.replace(/\.\./g, '')); if (!existsSync(f)) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'text/plain' }); res.end(readFileSync(f));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); const port = (server.address() as any).port;
  return { url: `http://127.0.0.1:${port}`, server, close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); }) };
}
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
/** Launch Chrome as a plain child process (NOT through Playwright) with a loopback CDP port and the URL as a launch argument. */
export async function launchChrome(url: string, opts: { headless?: boolean; size?: [number, number]; position?: [number, number] } = {}): Promise<{ endpoint: string; kill: () => void; pid: number }> {
  const dir = mkdtempSync(join(tmpdir(), 'ghi-chrome-')); const [w, h] = opts.size ?? [1000, 800]; const [x, y] = opts.position ?? [60, 60];
  const args = ['--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', `--window-size=${w},${h}`, `--window-position=${x},${y}`, '--disable-features=Translate', '--hide-crash-restore-bubble'];
  if (opts.headless !== false) args.push('--headless=new'); args.push(url);
  const proc = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise<string>((res, rej) => { const t = setTimeout(() => rej(new Error('chrome did not start')), 20000); let buf = ''; proc.stderr.on('data', (d) => { buf += d; const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(buf); if (m) { clearTimeout(t); res(m[1]); } }); proc.on('exit', () => rej(new Error('chrome exited'))); });
  return { endpoint, pid: proc.pid!, kill: () => { try { proc.kill('SIGKILL'); } catch {} setTimeout(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} }, 500); } };
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
import { chromium, type Page } from 'playwright-core';
import { SimulationProvider, type SimEvent } from '../src/native/simProvider.ts';
/** TEST HARNESS ONLY: a fake "OS" that turns simulated native events into real browser input on a separate Playwright connection.
 *  Production code never does this (Playwright is read-only there). The true screen->client mapping is configurable so calibration can be tested. */
export async function makeSimWorld(endpoint: string, map = { ox: 100, oy: 150, s: 1 }) {
  const b = await chromium.connectOverCDP(endpoint); const ctx = b.contexts()[0];
  const sessions = new Map<Page, any>(); const focusOn = async (p: Page) => { if (!sessions.has(p)) { p.on('dialog', (d) => { world.dialogs.push(d); /* harness must not auto-dismiss: the test acts as the 'human' */ }); const c = await ctx.newCDPSession(p); await c.send('Emulation.setFocusEmulationEnabled', { enabled: true }); sessions.set(p, c); } };
  const world = { map: { ...map }, page: () => ctx.pages().filter((p) => !p.isClosed()).slice(-1)[0] as Page, focusedIdx: undefined as number | undefined, drop: false, invertWheel: false, dialogs: [] as any[], log: [] as SimEvent[], ctx, browser: b, focusOn };
  for (const p of ctx.pages()) await focusOn(p); ctx.on('page', (p) => void focusOn(p));
  const sink = async (e: SimEvent) => { try { await sink0(e); } catch (err: any) { if (!/closed|Target|Connection/i.test(String(err?.message))) throw err; /* a real OS keeps accepting input after the browser dies */ } };
  const sink0 = async (e: SimEvent) => {
    world.log.push(e); if (world.drop) return; const pg = world.page(); if (!pg) return; /* browser gone: a real OS would not care */ await focusOn(pg); const m = world.map; const toC = (p: { x: number; y: number }) => ({ x: (p.x - m.ox) / m.s, y: (p.y - m.oy) / m.s });
    if (e.type === 'move') { const c = toC(e.p); await pg.mouse.move(c.x, c.y); }
    else if (e.type === 'down') await pg.mouse.down({ button: e.button === 1 ? 'right' : 'left' });
    else if (e.type === 'up') await Promise.race([pg.mouse.up({ button: e.button === 1 ? 'right' : 'left' }).catch(() => {}), new Promise((r) => setTimeout(r, 150))]); // a JS dialog blocks CDP input ack; real CGEvent posting never blocks
    else if (e.type === 'scroll') { const f = world.invertWheel ? -1 : 1; await pg.mouse.wheel(-e.dx * f, -e.dy * f); }
    else if (e.type === 'text') await pg.keyboard.insertText(e.text);
    else if (e.type === 'key' && e.modifiers.length === 0 && ['down', 'up', 'return'].includes(e.key) && await selectPopupKey(pg, e.key)) { /* emulated native <select> popup (headless Chrome ignores synthetic keys while the popup is open; real macOS popups get real keys - verified in the real-input run) */ }
    else if (e.type === 'key') await pg.keyboard.press([...e.modifiers.map((x) => ({ cmd: 'Meta', command: 'Meta', shift: 'Shift', alt: 'Alt', option: 'Alt', ctrl: 'Control', control: 'Control' } as any)[x]), ({ return: 'Enter', backspace: 'Backspace', escape: 'Escape', esc: 'Escape', left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', tab: 'Tab', space: ' ' } as any)[e.key] ?? e.key].join('+'));
  };
  const sim = new SimulationProvider([{ id: 0, x: 0, y: 0, width: 1512, height: 982, scale: 1 }], sink);
  (world as any).setFocusEmulation = async (on: boolean) => { for (const c of sessions.values()) await c.send('Emulation.setFocusEmulationEnabled', { enabled: on }); };
  return { world, sim, close: async () => { await b.close(); } };
}

/** TEST HARNESS ONLY: emulate the OS-drawn <select> popup's keyboard handling (ArrowUp/Down skip disabled options, Return commits with input+change events). */
async function selectPopupKey(pg: Page, key: string): Promise<boolean> {
  return pg.evaluate(`((key) => { const el = document.activeElement; if (!el || el.tagName !== 'SELECT') return false; const st = window.__simPopup && window.__simPopup.el === el ? window.__simPopup : (window.__simPopup = { el: el, idx: el.selectedIndex });
    if (key === 'return') { if (st.idx !== el.selectedIndex) { el.selectedIndex = st.idx; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } window.__simPopup = null; return true; }
    const d = key === 'down' ? 1 : -1; let i = st.idx + d; while (i >= 0 && i < el.options.length && el.options[i].disabled) i += d; if (i >= 0 && i < el.options.length) st.idx = i; return true; })(${JSON.stringify(key)})`) as Promise<boolean>;
}
