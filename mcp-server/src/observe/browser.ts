/**
 * The ONLY module allowed to import playwright-core. Strictly read-only: attach over CDP, enumerate tabs/frames, evaluate read-only scripts,
 * read aria snapshots and listen to events. No click/fill/type/press/scroll/goto/bringToFront/focus/dispatchEvent/mouse/keyboard/setContent/route/etc.
 * (enforced by test/isolation.test.ts). Page content is untrusted data.
 */
import { chromium, type Browser, type Page, type Frame, type Dialog } from 'playwright-core';
import { EventEmitter } from 'node:events';
import { AutomationError } from '../core/result.js';
import { COLLECT_SRC, RESOLVE_SRC, SIGNATURE_SRC, SCROLLER_SRC, PROBE_INSTALL_SRC, PROBE_READ_SRC, FIND_SRC, SCROLLSAFE_SRC } from './pageScripts.js';

export interface TabInfo { id: string; url: string; title: string; active: boolean; opener?: string; openedAt: number; dialogOpen: boolean; closed: boolean }
export interface NavEvent { at: number; tab: string; type: 'framenavigated' | 'load' | 'domcontentloaded' | 'popup' | 'close' | 'dialog'; url?: string; main?: boolean; detail?: string }
export interface ElementRef { frame: string; path: string; fp: string }
export const encodeRef = (r: ElementRef) => `${r.frame}/${r.path}#${Buffer.from(r.fp).toString('base64url')}`;
export function decodeRef(s: string): ElementRef {
  const m = /^([0-9.]*)\/([0-9.S]+)#([A-Za-z0-9_-]*)$/.exec(s); if (!m) throw new AutomationError('INVALID_ARGUMENT', `Malformed element ref: ${s.slice(0, 40)}`);
  return { frame: m[1], path: m[2], fp: Buffer.from(m[3], 'base64url').toString() };
}
const wait = <T>(p: Promise<T>, ms: number, what: string): Promise<T> => new Promise((res, rej) => { const t = setTimeout(() => rej(new AutomationError('DEADLINE_EXCEEDED', `${what} timed out after ${ms}ms (page may be blocked by a dialog or hung)`)), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });

export class BrowserObserver extends EventEmitter {
  private browser?: Browser; private ids = new Map<Page, string>(); private byId = new Map<string, Page>(); private seq = 0; private dialogs = new Map<Page, Dialog[]>();
  private meta = new Map<string, { opener?: string; openedAt: number; closed: boolean }>(); readonly events: NavEvent[] = []; connected = false; opTimeoutMs = 4000; lastActive?: string;
  get isConnected() { return this.connected && !!this.browser?.isConnected(); }
  private log(e: Omit<NavEvent, 'at'>) { this.events.push({ at: Date.now(), ...e }); if (this.events.length > 500) this.events.shift(); this.emit('event', e); }
  async connect(endpoint: string) {
    if (!/^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/.test(endpoint)) throw new AutomationError('NOT_AUTHORIZED', 'Only loopback CDP endpoints are allowed (local operation by default)');
    const next = await wait(chromium.connectOverCDP(endpoint), 10_000, 'CDP connect');
    // Switching browsers (e.g. a second browser_launch): drop everything that belonged to the previous one so its tabs can never be targeted by mistake.
    const prev = this.browser; this.browser = next; this.connected = true; this.ids.clear(); this.byId.clear(); this.meta.clear(); this.dialogs.clear(); this.lastActive = undefined; this.pidCache = undefined; if (prev) void this.detach(prev);
    next.on('disconnected', () => { if (this.browser !== next) return; /* an old browser we replaced */ this.connected = false; this.emit('disconnected'); });
    for (const ctx of this.browser.contexts()) { ctx.on('page', (p) => this.track(p, true)); for (const p of ctx.pages()) this.track(p, false); }
  }
  /** The single detach point: for a connectOverCDP browser, close() only drops our connection (the browser process keeps running). */
  private async detach(b?: Browser) { try { await b?.close(); } catch { /* already gone */ } }
  async disconnect() { await this.detach(this.browser); this.connected = false; }
  private track(p: Page, isNew: boolean) {
    if (this.ids.has(p)) return; const id = `tab${++this.seq}`; this.ids.set(p, id); this.byId.set(id, p);
    let opener: string | undefined; p.opener().then((o) => { if (o && this.ids.get(o)) { const m = this.meta.get(id); if (m) m.opener = this.ids.get(o); } }).catch(() => {});
    this.meta.set(id, { opener, openedAt: Date.now(), closed: false });
    if (isNew) this.log({ tab: id, type: 'popup', url: p.url() });
    p.on('framenavigated', (f) => this.log({ tab: id, type: 'framenavigated', url: f.url(), main: f === p.mainFrame() }));
    p.on('load', () => this.log({ tab: id, type: 'load', url: p.url() })); p.on('domcontentloaded', () => this.log({ tab: id, type: 'domcontentloaded', url: p.url() }));
    // Record dialogs but never accept/dismiss them: that would be an interaction. The page stays blocked until a human/native input handles it.
    p.on('dialog', (d) => { const l = this.dialogs.get(p) ?? []; l.push(d); this.dialogs.set(p, l); this.log({ tab: id, type: 'dialog', detail: `${d.type()}` }); });
    // Dialog lifecycle via read-only CDP events (the Playwright Dialog object has no 'closed' event).
    p.context().newCDPSession(p).then(async (cdp) => { cdp.on('Page.javascriptDialogClosed', () => { this.dialogs.delete(p); }); cdp.on('Page.javascriptDialogOpening', (d: any) => { if (!(this.dialogs.get(p)?.length)) this.dialogs.set(p, [{ type: () => d.type } as any]); }); await cdp.send('Page.enable'); }).catch(() => {});
    p.on('close', () => { const m = this.meta.get(id); if (m) m.closed = true; this.log({ tab: id, type: 'close' }); });
  }
  private page(id?: string): { id: string; page: Page } {
    if (!this.isConnected) throw new AutomationError('BROWSER_DISCONNECTED', 'Browser is not connected');
    const open = (k?: string) => !!k && !!this.byId.get(k) && !this.meta.get(k)?.closed && !this.byId.get(k)!.isClosed();
    const useId = id ?? (open(this.lastActive) ? this.lastActive : [...this.byId.keys()].filter((k) => open(k)).pop());
    const page = useId ? this.byId.get(useId) : undefined; if (!page || this.meta.get(useId!)?.closed || page.isClosed()) throw new AutomationError('ELEMENT_NOT_FOUND', `Unknown or closed tab: ${id ?? '(none)'}`);
    return { id: useId!, page };
  }
  dialogOpen(id: string) { const p = this.byId.get(id); return !!p && (this.dialogs.get(p)?.length ?? 0) > 0 && this.dialogsStillOpen(p); }
  private dialogsStillOpen(p: Page) { return (this.dialogs.get(p) ?? []).length > 0; }
  /** Called when a native action is observed to have handled a dialog (the 'dialog' object has no closed event in the API); caller clears after verifying page responsiveness. */
  clearDialogs(id: string) { const p = this.byId.get(id); if (p) this.dialogs.delete(p); }
  private guard(id: string) { if (this.dialogOpen(id)) throw new AutomationError('DIALOG_BLOCKING', 'A JavaScript dialog is open; the page is blocked until it is handled by the user or by authorized native input'); }
  async tabs(): Promise<TabInfo[]> {
    if (!this.isConnected) throw new AutomationError('BROWSER_DISCONNECTED', 'Browser is not connected');
    const out: TabInfo[] = [];
    for (const [id, page] of this.byId) {
      const m = this.meta.get(id)!; if (m.closed || page.isClosed()) { out.push({ id, url: '', title: '', active: false, openedAt: m.openedAt, opener: m.opener, dialogOpen: false, closed: true }); continue; }
      const dlg = this.dialogOpen(id); let active = false, title = '';
      if (!dlg) { try { active = await wait(page.mainFrame().evaluate('document.visibilityState === "visible" && document.hasFocus()') as Promise<boolean>, this.opTimeoutMs, 'tab state'); title = await wait(page.title(), this.opTimeoutMs, 'title'); } catch { /* unresponsive tab */ } }
      out.push({ id, url: page.url(), title, active, opener: m.opener, openedAt: m.openedAt, dialogOpen: dlg, closed: false }); if (active) this.lastActive = id;
    }
    return out;
  }
  private frameChain(page: Page, f: Frame): string { const idx: number[] = []; let cur: Frame | null = f; while (cur && cur.parentFrame()) { const p: Frame = cur.parentFrame()!; idx.unshift(p.childFrames().indexOf(cur)); cur = p; } return idx.join('.'); }
  private frameByChain(page: Page, chain: string): Frame { let f = page.mainFrame(); if (chain) for (const i of chain.split('.')) { const c = f.childFrames()[Number(i)]; if (!c) throw new AutomationError('STALE_ELEMENT', 'Frame no longer exists'); f = c; } return f; }
  private async frameOffset(f: Frame): Promise<{ x: number; y: number }> {
    let x = 0, y = 0, cur: Frame | null = f;
    while (cur && cur.parentFrame()) {
      const h = await wait(cur.frameElement(), this.opTimeoutMs, 'frameElement');
      const r = await wait(h.evaluate((el: Element) => { const b = el.getBoundingClientRect(); return { x: b.x + (el as HTMLElement).clientLeft, y: b.y + (el as HTMLElement).clientTop }; }), this.opTimeoutMs, 'frame offset');
      x += r.x; y += r.y; cur = cur.parentFrame();
    }
    return { x, y };
  }
  async snapshot(tab?: string, opts: { maxElements?: number; includeText?: boolean; maxText?: number; frames?: boolean } = {}) {
    const { id, page } = this.page(tab); this.guard(id); const frames = opts.frames === false ? [page.mainFrame()] : page.frames(); const results: any[] = [];
    for (const f of frames) {
      try {
        const r: any = await wait(f.evaluate(`(${COLLECT_SRC})(${JSON.stringify(opts)})`), this.opTimeoutMs, 'snapshot'); const off = f === page.mainFrame() ? { x: 0, y: 0 } : await this.frameOffset(f), chain = this.frameChain(page, f);
        r.frame = chain; r.frameOffset = off; for (const e of r.elements) { e.frame = chain; e.ref = encodeRef({ frame: chain, path: e.ref, fp: e.fp }); e.topRect = { x: e.rect.x + off.x, y: e.rect.y + off.y, w: e.rect.w, h: e.rect.h }; delete e.fp; }
        for (const s of r.scrollContainers) { s.frame = chain; s.ref = encodeRef({ frame: chain, path: s.ref, fp: '' }); }
        results.push(r);
      } catch (e) { if (f === page.mainFrame()) throw e; results.push({ frame: this.frameChain(page, f), error: 'frame not observable', url: f.url() }); }
    }
    const main = results[0]; return { tab: id, ...main, frames: results.slice(1), elements: results.flatMap((r) => r.elements ?? []), scrollContainers: results.flatMap((r) => r.scrollContainers ?? []), untrusted: true as const };
  }
  /** Read-only locator search across all frames (Playwright-style: text / role / label / placeholder / css). Returns refs usable by click/type. */
  async find(tab: string | undefined, q: Record<string, unknown>) {
    const { id, page } = this.page(tab); this.guard(id); const out: any[] = []; let total = 0;
    for (const f of page.frames()) {
      try {
        const r: any = await wait(f.evaluate(`(${FIND_SRC})(${JSON.stringify(q)})`), this.opTimeoutMs, 'find'); const chain = this.frameChain(page, f), off = f === page.mainFrame() ? { x: 0, y: 0 } : await this.frameOffset(f);
        total += r.total; for (const m of r.matches) { out.push({ ...m, ref: encodeRef({ frame: chain, path: m.ref, fp: m.fp }), frame: chain, topRect: { x: m.rect.x + off.x, y: m.rect.y + off.y, w: m.rect.w, h: m.rect.h }, fp: undefined }); }
      } catch (e: any) { if (/Invalid CSS selector/.test(String(e?.message))) throw new AutomationError('INVALID_ARGUMENT', 'Invalid CSS selector'); if (f === page.mainFrame()) throw e; }
    }
    out.sort((a, b) => (b.exact ? 1 : 0) - (a.exact ? 1 : 0)); return { tab: id, total, matches: out };
  }
  /** PID of the browser process (read-only CDP SystemInfo.getProcessInfo); used only to bring the window to the front through the OS helper. */
  private pidCache?: number;
  async browserPid(): Promise<number | undefined> {
    if (this.pidCache) return this.pidCache; if (!this.browser) return undefined;
    try { const cdp = await wait(this.browser.newBrowserCDPSession(), this.opTimeoutMs, 'cdp session'); try { const r: any = await wait(cdp.send('SystemInfo.getProcessInfo' as any), this.opTimeoutMs, 'process info'); const b = (r.processInfo ?? []).find((x: any) => x.type === 'browser'); this.pidCache = b?.id; } finally { await cdp.detach().catch(() => {}); } } catch { /* optional */ }
    return this.pidCache;
  }
  /** Which of these frame-coordinate points would route a wheel event to `containerRef` (or to the document when undefined)? */
  async scrollSafe(tab: string | undefined, containerRef: string | undefined, pts: { x: number; y: number }[]): Promise<boolean[]> {
    const { id, page } = this.page(tab); this.guard(id); const r = containerRef ? decodeRef(containerRef) : undefined; const f = r ? this.frameByChain(page, r.frame) : page.mainFrame();
    return wait(f.evaluate(`(${SCROLLSAFE_SRC})(${JSON.stringify({ pts, want: r?.path ?? null })})`), this.opTimeoutMs, 'scrollsafe') as Promise<boolean[]>;
  }
  async aria(tab?: string) { const { id, page } = this.page(tab); this.guard(id); return { tab: id, yaml: await wait(page.locator('body').ariaSnapshot(), this.opTimeoutMs * 2, 'aria snapshot'), untrusted: true as const }; }
  /** Fresh geometry for one element in top-level viewport coordinates. */
  async resolve(tab: string | undefined, ref: string, point?: { x: number; y: number }) {
    const { id, page } = this.page(tab); this.guard(id); const r = decodeRef(ref), f = this.frameByChain(page, r.frame);
    const g: any = await wait(f.evaluate(`(${RESOLVE_SRC})(${JSON.stringify({ ref: r.path, point })})`), this.opTimeoutMs, 'resolve');
    if (!g.found) throw new AutomationError('STALE_ELEMENT', 'Element no longer exists at the recorded location');
    if (r.fp && g.fp !== r.fp) throw new AutomationError('STALE_ELEMENT', 'Element at this location changed identity since it was observed', { expected: r.fp, actual: g.fp });
    const off = f === page.mainFrame() ? { x: 0, y: 0 } : await this.frameOffset(f); const mainVp: any = f === page.mainFrame() ? g.viewport : await wait(page.mainFrame().evaluate('({width:innerWidth,height:innerHeight,scrollX,scrollY,devicePixelRatio,visualScale:(window.visualViewport&&window.visualViewport.scale)||1})'), this.opTimeoutMs, 'viewport');
    const win: any = f === page.mainFrame() ? g.window : await wait(page.mainFrame().evaluate('({screenX,screenY,outerWidth,outerHeight,innerWidth,innerHeight})'), this.opTimeoutMs, 'window');
    return { tab: id, ...g, frame: r.frame, frameOffset: off, topRect: { x: g.rect.x + off.x, y: g.rect.y + off.y, w: g.rect.w, h: g.rect.h }, topCenter: g.center ? { x: g.center.x + off.x, y: g.center.y + off.y } : null, viewport: mainVp, window: win };
  }
  async viewport(tab?: string) { const { id, page } = this.page(tab); this.guard(id); return { tab: id, ...(await wait(page.mainFrame().evaluate(`(${SCROLLER_SRC})(null)`), this.opTimeoutMs, 'viewport') as any), ...(await wait(page.mainFrame().evaluate('({devicePixelRatio,screenX,screenY,outerWidth,outerHeight,innerWidth,innerHeight,scrollX,scrollY})'), this.opTimeoutMs, 'window') as any) }; }
  async scroller(tab: string | undefined, ref?: string) { const { id, page } = this.page(tab); this.guard(id); if (!ref) return wait(page.mainFrame().evaluate(`(${SCROLLER_SRC})(null)`), this.opTimeoutMs, 'scroller') as Promise<any>; const r = decodeRef(ref); return wait(this.frameByChain(page, r.frame).evaluate(`(${SCROLLER_SRC})(${JSON.stringify({ ref: r.path })})`), this.opTimeoutMs, 'scroller') as Promise<any>; }
  async signature(tab: string | undefined, ref?: string) {
    const { id, page } = this.page(tab); const out: any = { tab: id, dialogOpen: this.dialogOpen(id), url: page.url(), pages: [...this.byId].filter(([k]) => !this.meta.get(k)?.closed).length, eventSeq: this.events.length, counts: this.counts(id) };
    if (out.dialogOpen) return out;
    const r = ref ? decodeRef(ref) : undefined; const f = r ? this.frameByChain(page, r.frame) : page.mainFrame();
    Object.assign(out, { dom: await wait(f.evaluate(`(${SIGNATURE_SRC})(${JSON.stringify(r ? { ref: r.path } : {})})`), this.opTimeoutMs, 'signature') });
    if (r && f !== page.mainFrame()) out.mainDom = await wait(page.mainFrame().evaluate(`(${SIGNATURE_SRC})({})`), this.opTimeoutMs, 'signature'); return out;
  }
  counts(id: string) { const c = { frameNav: 0, mainNav: 0, load: 0, popup: 0, dialog: 0 }; for (const e of this.events) { if (e.tab !== id) { if (e.type === 'popup') c.popup++; continue; } if (e.type === 'framenavigated') { c.frameNav++; if (e.main) c.mainNav++; } if (e.type === 'load') c.load++; if (e.type === 'dialog') c.dialog++; } return c; }
  async globalCounts() { return { popups: this.events.filter((e) => e.type === 'popup').length, tabs: this.byId.size }; }
  async installProbe(tab?: string, frame = '') { const { id, page } = this.page(tab); this.guard(id); return wait(this.frameByChain(page, frame).evaluate(`(${PROBE_INSTALL_SRC})()`), this.opTimeoutMs, 'probe install') as Promise<boolean>; }
  async readProbe(tab?: string, frame = '') { const { id, page } = this.page(tab); this.guard(id); return wait(this.frameByChain(page, frame).evaluate(`(${PROBE_READ_SRC})()`), this.opTimeoutMs, 'probe read') as Promise<{ n: number; last: any } | null>; }
  async geometry(tab?: string) { const { id, page } = this.page(tab); this.guard(id); return { tab: id, ...(await wait(page.mainFrame().evaluate('({url:location.href,dpr:devicePixelRatio,scale:(window.visualViewport&&window.visualViewport.scale)||1,screenX,screenY,outerWidth,outerHeight,innerWidth,innerHeight,screenW:screen.width,screenH:screen.height,availLeft:screen.availLeft,availTop:screen.availTop,fullscreen:!!document.fullscreenElement||(outerWidth===screen.width&&outerHeight===screen.height)})'), this.opTimeoutMs, 'geometry') as any) }; }
  /** Returns the element's text/value without exposing sensitive fields (redaction happens in-page). */
  async valueOf(tab: string | undefined, ref: string) { const g = await this.resolve(tab, ref); return g.value; }
  recentEvents(sinceIndex = 0) { return this.events.slice(sinceIndex); }
}
