import { AutomationError, ToolResult, newActionId, fail } from '../core/result.js';
import { Budget, DEFAULT_LIMITS, Limits } from '../core/bounds.js';
import { StateMachine, ExecState } from '../core/state.js';
import { Calibration, Display, Pt, ViewportState, fitCalibration, calibrationValid, displayAt, resolveTarget, Sample } from '../core/coords.js';
import { BrowserObserver, decodeRef, encodeRef } from '../observe/browser.js';
import { InputController } from '../native/controller.js';
import { InteractionModels } from '../models/runtime.js';
import { seededRng } from '../models/rng.js';

export interface TargetQuery { text?: string; role?: string; label?: string; placeholder?: string; name?: string; selector?: string; tag?: string; exact?: boolean; nth?: number; waitMs?: number }
export interface EngineConfig { authorizeInput: boolean; allowedDomains?: string[]; limits: Limits; timeScale: number; verifyWindowMs: number; seed?: number; maxTypeChars: number; sensitiveRegex: RegExp; resumeAuthorized: boolean; allowDegradedDetection?: boolean; allowAddressBar?: boolean; autoActivate?: boolean }
export const DEFAULT_CONFIG: EngineConfig = { authorizeInput: false, limits: DEFAULT_LIMITS, timeScale: 1, verifyWindowMs: 1500, maxTypeChars: 2000, sensitiveRegex: /delete|remove|pay\b|purchase|buy now|place order|transfer|wire|confirm payment|unsubscribe|deactivate|close account/i, resumeAuthorized: true };
const sleepRaw = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Engine {
  readonly sm = new StateMachine(); private cal = new Map<string, Calibration>(); private displaysCache?: Display[]; lastResult?: ToolResult; private cancelNote?: string; private rng;
  constructor(readonly obs: BrowserObserver, readonly input: InputController, readonly models: InteractionModels, public cfg: EngineConfig = DEFAULT_CONFIG, public confirmer?: (message: string) => Promise<boolean | undefined>) {
    this.input.timeScale = cfg.timeScale; this.rng = seededRng(cfg.seed);
    this.obs.on('disconnected', () => { this.sm.force('DISCONNECTED'); void this.input.cancelAll('browser_disconnected', false, 'BROWSER_DISCONNECTED'); });
    this.input.onCancel = (reason) => { this.cancelNote = reason; this.sm.force('CANCELLED'); };
  }
  get state(): ExecState { return this.sm.state; }
  private enter(s: ExecState) { try { this.sm.to(s); } catch { /* terminal states are forced by cancellation */ } }
  // ---------------- guards ----------------
  private requireAuth() { if (!this.cfg.authorizeInput) throw new AutomationError('NOT_AUTHORIZED', 'Browser interaction is not authorized. Start the server with --authorize-input (or HBM_AUTHORIZE_INPUT=1) to allow native input.'); }
  private checkDomain(url: string) {
    const d = this.cfg.allowedDomains; if (!d || d.length === 0) return; let host = ''; try { host = new URL(url).hostname; } catch { throw new AutomationError('DOMAIN_NOT_ALLOWED', `Unparseable URL: ${url.slice(0, 80)}`); }
    if (!d.some((a) => host === a || host.endsWith('.' + a))) throw new AutomationError('DOMAIN_NOT_ALLOWED', `Domain "${host}" is not in the allowlist`);
  }
  private async tabUrl(tab?: string) { const t = (await this.obs.tabs()).filter((x) => !x.closed); const x = tab ? t.find((y) => y.id === tab) : (t.find((y) => y.active) ?? t[t.length - 1]); if (!x) throw new AutomationError('ELEMENT_NOT_FOUND', 'No such tab'); return x; }
  async displays() { return (this.displaysCache = await this.input.provider.displays()); }
  /** Runs an authorized interactive operation with a budget, state machine, structured result and guaranteed cleanup. */
  async run<T>(name: string, opts: { interactive: boolean; limits?: Partial<Limits> }, fn: (b: Budget, id: string, warnings: string[]) => Promise<{ data?: T; verification?: ToolResult['verification']; partial?: boolean }>): Promise<ToolResult> {
    const id = newActionId(), started = Date.now(), warnings: string[] = []; const b = new Budget({ ...this.cfg.limits, ...opts.limits }); let tracked = false;
    try {
      if (opts.interactive) this.requireAuth();
      if (!this.obs.isConnected) throw new AutomationError('BROWSER_DISCONNECTED', 'Browser is not connected');
      if (opts.interactive) { if (this.input.cancelled) throw new AutomationError('RESUME_REQUIRED', `Input is cancelled (${this.input.reason}); call resume with explicit authorization`); }
      if (opts.interactive) {
        const perms: any = await this.input.provider.permissions();
        if (!perms.accessibility) throw new AutomationError('PERMISSION_DENIED', 'Accessibility permission is missing for the native input helper (System Settings → Privacy & Security → Accessibility).', { permissions: perms });
        if (!perms.eventTap && !this.cfg.allowDegradedDetection) throw new AutomationError('PERMISSION_DENIED', 'Physical-input detection (event tap / Input Monitoring) is unavailable, so manual interruption cannot be detected reliably. Grant Input Monitoring, or start the server with --allow-degraded-detection to accept best-effort cursor-divergence detection only.', { permissions: perms });
        this.input.track(b); tracked = true; await this.input.armForCall();   // physical input anywhere during this tool call (even between input phases) cancels it
      }
      if (this.sm.state === 'CANCELLED' || this.sm.state === 'DISCONNECTED') { if (this.sm.state === 'DISCONNECTED' && !this.obs.isConnected) throw new AutomationError('BROWSER_DISCONNECTED', 'Browser disconnected'); this.sm.to('IDLE'); }
      if (this.sm.state === 'COMPLETED' || this.sm.state === 'FAILED') this.sm.to('IDLE'); this.enter('OBSERVING');
      const r = await fn(b, id, warnings); if (this.sm.state !== 'CANCELLED') this.enter('COMPLETED');
      const res: ToolResult<T> = { status: r.partial ? 'partial' : 'ok', actionId: id, durationMs: Date.now() - started, state: this.sm.state, verification: r.verification, data: r.data, warnings, untrustedContent: true };
      return (this.lastResult = res as ToolResult);
    } catch (e) {
      let err: AutomationError;
      if (e instanceof AutomationError) err = e;
      else if (/closed|disconnected|Target|Connection|Protocol error/i.test(String((e as Error)?.message))) { await sleepRaw(400); err = !this.obs.isConnected ? new AutomationError('BROWSER_DISCONNECTED', 'Browser disconnected') : new AutomationError('ELEMENT_NOT_FOUND', 'The tab or frame was closed during the action'); }
      else err = new AutomationError('INTERNAL', (e as Error)?.message ?? String(e));
      if (err.code === 'CANCELLED' || err.code === 'RESUME_REQUIRED') this.sm.force('CANCELLED'); else if (err.code === 'BROWSER_DISCONNECTED') this.sm.force('DISCONNECTED'); else if (this.sm.state !== 'CANCELLED' && this.sm.state !== 'DISCONNECTED') this.sm.force('FAILED');
      return (this.lastResult = fail(id, started, this.sm.state, err, warnings));
    } finally { if (b.signal.aborted) { try { await this.input.provider.releaseAll(); } catch {} } if (tracked) this.input.untrack(b); b.dispose(); }
  }
  // ---------------- calibration ----------------
  private winKey(g: any) { return { window: { x: g.screenX, y: g.screenY, w: g.outerWidth, h: g.outerHeight }, dpr: g.dpr }; }
  async calibrate(b: Budget, tab?: string, warnings: string[] = []): Promise<Calibration> {
    const g: any = await this.obs.geometry(tab); const t = g.tab as string; this.checkDomain(g.url);
    await this.obs.installProbe(t); const disps = await this.displays();
    // Prior from window geometry. Blink reports screenX/outerWidth/innerWidth in zoom-ADJUSTED CSS px, so convert with the zoom factor
    // estimated from devicePixelRatio / display backing scale (a sanity prior only; the empirical fit below is authoritative).
    const nearest = disps.find((d) => g.screenX >= d.x && g.screenX < d.x + d.width && g.screenY >= d.y && g.screenY < d.y + d.height) ?? disps[0];
    const zoomEst = Math.min(5, Math.max(0.25, Math.round((g.dpr / (nearest?.scale ?? 1)) * 20) / 20));
    const bx = (g.outerWidth - g.innerWidth) / 2, ox0 = zoomEst * (g.screenX + bx), oy0 = zoomEst * (g.screenY + (g.outerHeight - g.innerHeight) - bx);
    const pts = [[0.2, 0.2], [0.8, 0.3], [0.45, 0.8], [0.7, 0.65]].map(([fx, fy]) => ({ x: ox0 + fx * g.innerWidth * zoomEst, y: oy0 + fy * g.innerHeight * zoomEst }));
    const samples: Sample[] = []; const screenEv: Array<{ s: Pt; c: Pt }> = [];
    await this.input.run(b, async () => {
      const cur = await this.input.provider.cursor();
      for (const p of pts) {
        b.tick(); if (!displayAt(p, disps)) throw new AutomationError('CALIBRATION_FAILED', 'Calibration point is outside every display (is the window off-screen?)');
        const before = (await this.obs.readProbe(t))?.n ?? 0; let ok = false;
        for (let attempt = 0; attempt < 2 && !ok; attempt++) {
          await this.input.provider.moveTo({ x: p.x + (attempt ? 2 : 0), y: p.y + (attempt ? 2 : 0) }); await b.sleep(60 / this.cfg.timeScale + 25);
          const r = await this.obs.readProbe(t); if (r && r.n > before && r.last) { samples.push({ screen: { x: p.x + (attempt ? 2 : 0), y: p.y + (attempt ? 2 : 0) }, client: { x: r.last.clientX, y: r.last.clientY } }); screenEv.push({ s: { x: r.last.screenX, y: r.last.screenY }, c: { x: r.last.clientX, y: r.last.clientY } }); ok = true; }
        }
        if (!ok) throw new AutomationError('CALIBRATION_FAILED', 'The page did not receive the calibration mouse events (window not frontmost, covered, or input not delivered)');
      }
      void cur;
    });
    // Scale prior = estimated browser zoom (event.screenX is zoom-adjusted too, so it cannot serve as an independent prior).
    const c = fitCalibration(samples, { ...this.winKey(g), zoomPrior: zoomEst }, { maxResidualPx: 1.5, scaleTolerance: 0.1, minPoints: 3 });
    if (Math.abs(c.sx / c.sy - 1) > 0.02) throw new AutomationError('CALIBRATION_FAILED', `Anisotropic mapping (sx=${c.sx.toFixed(4)}, sy=${c.sy.toFixed(4)})`);
    if (Math.abs(zoomEst - 1) > 0.01) warnings.push(`Browser zoom ≈ ${Math.round(zoomEst * 100)}% detected; calibrated scale ${c.sx.toFixed(3)} css→screen`);
    if (g.fullscreen) warnings.push('Window appears to be full-screen');
    this.cal.set(t, c); return c;
  }
  private async ensureCalibration(b: Budget, tab: string | undefined, warnings: string[]): Promise<{ cal: Calibration; geo: any }> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const g: any = await this.obs.geometry(tab); const c = this.cal.get(g.tab); const v = calibrationValid(c, this.winKey(g));
      if (v.ok) return { cal: c!, geo: g }; if (attempt === 0) warnings.push(`Recalibrating: ${v.reason}`); await this.calibrate(b, g.tab, warnings);
    }
    throw new AutomationError('CALIBRATION_FAILED', 'Calibration did not stabilize');
  }
  // ---------------- shared pieces ----------------
  private vp(g: any): ViewportState { return { scrollX: g.scrollX ?? 0, scrollY: g.scrollY ?? 0, width: g.width ?? g.innerWidth, height: g.height ?? g.innerHeight, devicePixelRatio: g.devicePixelRatio ?? g.dpr ?? 1 }; }
  private async requireFocus(tab: string) {
    let s: any = await this.obs.signature(tab); if (s.dialogOpen) throw new AutomationError('DIALOG_BLOCKING', 'A JavaScript dialog is open');
    if (!s.dom?.hasFocus && this.cfg.autoActivate !== false && this.input.provider.activate) { // bring the browser to the front the way a person would click its Dock icon / window
      const pid = await this.obs.browserPid(); if (pid) { try { await this.input.provider.activate(pid); } catch { /* fall through to FOCUS_LOST */ } await sleepRaw(350 / this.cfg.timeScale + 150); s = await this.obs.signature(tab); }
    }
    if (!s.dom?.hasFocus) throw new AutomationError('FOCUS_LOST', 'The browser page does not have focus (bring the browser window to the front, and select the tab)'); return s;
  }
  /** Is the focused element the one we targeted? Same DOM position, or - when the page re-parented/re-rendered it (typeaheads, frameworks) - the same identity (tag+id+name+label) provided it has an id or name. */
  private sameField(focus: any, ref: string, target?: { x: number; y: number; w: number; h: number }): boolean { return this.fieldMatch(focus, ref, target) !== false; }
  /** 'same' = identical element/identity; 'equivalent' = the page swapped in a different editable that sits on top of the target (e.g. Wikipedia's search overlay); false = focus really went elsewhere. */
  private fieldMatch(focus: any, ref: string, target?: { x: number; y: number; w: number; h: number }): 'same' | 'equivalent' | false {
    if (!focus) return false; const d = decodeRef(ref); if (focus.path === d.path && focus.fp === d.fp) return 'same'; const parts = d.fp.split('|'); if (focus.fp === d.fp && (parts[1] || parts[2])) return 'same';
    if (target && focus.editable && focus.rect && /^(input|textarea)$/.test(focus.tag)) { const cx = focus.rect.x + focus.rect.w / 2, cy = focus.rect.y + focus.rect.h / 2; if (cx >= target.x - 6 && cx <= target.x + target.w + 6 && cy >= target.y - 6 && cy <= target.y + target.h + 6) return 'equivalent'; }
    return false;
  }
  /** A native <select> popup left open would swallow the next click; close it first (only if the select is still focused). */
  private openPopupTab?: string;
  private async dismissPopup(b: Budget, tab: string) {
    if (!this.openPopupTab) return; const t = this.openPopupTab; this.openPopupTab = undefined; if (t !== tab) return;
    const sg: any = await this.obs.signature(tab); if (sg.dom?.focus?.tag !== 'select') return;
    await this.input.run(b, async () => { b.action(); await this.input.provider.key('escape'); await b.sleep(150 / this.cfg.timeScale + 40); });
  }
  /** Observe → Resolve → Validate: returns a fresh stable target with mapped screen point. */
  private async resolveStable(b: Budget, tab: string | undefined, ref: string, warnings: string[], opts: { needVisible?: boolean } = {}) {
    let prev: any = undefined;
    for (let attempt = 0; attempt < 4; attempt++) {
      b.tick(); this.enter('RESOLVING'); const g: any = await this.obs.resolve(tab, ref);
      if (prev && Math.hypot(g.topRect.x - prev.topRect.x, g.topRect.y - prev.topRect.y) <= 2 && Math.abs(g.topRect.w - prev.topRect.w) <= 2) return g;
      prev = g; await b.sleep(60 / this.cfg.timeScale + 20);
    }
    throw new AutomationError('LAYOUT_SHIFT', 'Target geometry kept changing; refusing to act on unstable layout');
  }
  /** If the MCP client supports elicitation, the HUMAN is asked (the model cannot self-confirm). Otherwise the model-supplied confirm flag is the only gate (documented limitation). */
  private async humanConfirms(flag: boolean | undefined, message: string): Promise<boolean> { if (this.confirmer) { const v = await this.confirmer(message); if (v !== undefined) return v; } return flag === true; }
  private validateTarget(g: any, kind: 'click' | 'type') {
    if (g.hidden) throw new AutomationError('NOT_VISIBLE', 'Element is not visible (display/visibility/opacity/size)');
    if (g.pointerEvents === 'none') throw new AutomationError('NOT_ACTIONABLE', 'Element has pointer-events: none');
    if (g.disabled) throw new AutomationError('NOT_ACTIONABLE', 'Element is disabled');
    if (kind === 'type' && !g.editable) throw new AutomationError('NOT_ACTIONABLE', g.readOnly ? 'Field is read-only' : 'Element is not an editable field');
  }
  private async sensitiveGate(g: any, confirm?: boolean) { const label = `${g.fp ?? ''}`; if (this.cfg.sensitiveRegex.test(label) && !(await this.humanConfirms(confirm, `The automation wants to interact with a sensitive/irreversible target: "${label.slice(0, 60)}". Allow?`))) throw new AutomationError('CONFIRMATION_REQUIRED', `Target looks sensitive or irreversible ("${label.slice(0, 40)}"); repeat with confirm=true after the user approves`, { fingerprint: label.slice(0, 60) }); }
  private async moveToScreen(b: Budget, target: Pt, disp: Display[], warnings: string[]) {
    const d = displayAt(target, disp)!; const cur = await this.input.provider.cursor(); const start = { x: Math.min(Math.max(cur.x, d.x), d.x + d.width - 1), y: Math.min(Math.max(cur.y, d.y), d.y + d.height - 1) };
    if (start.x !== cur.x || start.y !== cur.y) warnings.push('Cursor was on another display; path starts at the nearest point of the target display');
    const dist = Math.hypot(target.x - start.x, target.y - start.y); if (dist < 0.5) return;
    const m = await this.models.mouse([start.x - d.x, start.y - d.y], [target.x - d.x, target.y - d.y], { screen: [d.width, d.height], rng: this.rng });
    if (m.metadata.extrapolatedDistance) warnings.push('Mouse distance outside the model\'s recorded 20-957 px range (extrapolation)'); if (m.metadata.boundsConstrained) warnings.push('Mouse path was deformed to stay on-screen');
    const pts = Array.from(m.x, (x, i) => ({ x: x + d.x, y: m.y[i] + d.y })); await this.input.movePath(b, m.t, pts);
  }
  /** After the cursor stops, confirm the PAGE actually received the pointer where we intended. Catches silently shifted windows/mappings. */
  private async probeCount(tab: string, frame: string) { await this.obs.installProbe(tab, frame); return (await this.obs.readProbe(tab, frame))?.n ?? 0; }
  private async verifyLanding(b: Budget, tab: string, frame: string, expected: Pt, n0: number, tol = 3) {
    await b.sleep(30 / this.cfg.timeScale + 25); let r = await this.obs.readProbe(tab, frame);
    if (!r || r.n <= n0) { // probe was just installed: nudge by re-posting the final position (a no-op move to the same place is not delivered), so ask the user's cursor to move 1px and back
      const cur = await this.input.provider.cursor(); await this.input.provider.moveTo({ x: cur.x + 1, y: cur.y }); await b.sleep(30 / this.cfg.timeScale + 25); await this.input.provider.moveTo(cur); await b.sleep(30 / this.cfg.timeScale + 25); r = await this.obs.readProbe(tab, frame);
    }
    if (!r?.last || r.n <= n0) throw new AutomationError('COORDINATES_UNRELIABLE', 'The page did not receive the cursor movement (it may be outside the window); action not performed');
    let err = Math.hypot(r.last.clientX - expected.x, r.last.clientY - expected.y);
    for (let k = 0; k < 4 && err > tol; k++) { await b.sleep(90 / this.cfg.timeScale + 30); const r2 = await this.obs.readProbe(tab, frame); if (r2?.last) { r = r2; err = Math.hypot(r.last.clientX - expected.x, r.last.clientY - expected.y); } } /* a busy page delivers the final mousemove late */
    if (err > tol) throw new AutomationError('COORDINATES_UNRELIABLE', `Cursor landed ${err.toFixed(1)} px from the intended point (page saw ${r.last.clientX.toFixed(0)},${r.last.clientY.toFixed(0)}, expected ${expected.x.toFixed(0)},${expected.y.toFixed(0)}); action not performed`, { error: err });
  }
  // ---------------- click ----------------
  async click(a0: { ref?: string; target?: TargetQuery; tab?: string; button?: 'left' | 'right'; confirm?: boolean; autoScroll?: boolean; limits?: Partial<Limits>; hoverOnly?: boolean }) {
    return this.run(a0.hoverOnly ? 'hover' : 'click', { interactive: true, limits: a0.limits }, async (b, id, warnings) => {
      const t0 = await this.tabUrl(a0.tab); this.checkDomain(t0.url); const tab = t0.id; const { ref, matched } = await this.resolveRef(tab, a0, 'click'); const args = { ...a0, ref }; const dec = decodeRef(ref);
      await this.requireFocus(tab); await this.dismissPopup(b, tab); const before = await this.obs.signature(tab, args.ref);
      let g = await this.resolveStable(b, tab, args.ref, warnings);
      if (args.autoScroll !== false) g = await this.ensureReachable(b, tab, args.ref, g, warnings);
      this.enter('VALIDATING'); this.validateTarget(g, 'click'); if (!args.hoverOnly) await this.sensitiveGate(g, args.confirm);
      if (!g.center) throw new AutomationError('NOT_VISIBLE', 'No visible portion of the element'); if (!g.hitOk) throw new AutomationError('OCCLUDED', 'Another element covers the click point', { blocker: g.hit });
      const { cal } = await this.ensureCalibration(b, tab, warnings); const disp = await this.displays();
      let vpPoint = this.pickPoint(g); { const gp: any = await this.obs.resolve(tab, args.ref, f2p(vpPoint, g.frameOffset)); if (!gp.hitOk) vpPoint = { ...g.topCenter }; /* something else sits on the random spot (rounded corner, overlay): fall back to the centre */ } const gv: any = await this.obs.geometry(tab);
      const screenPt = resolveTarget(vpPoint, { ...this.vp(g.viewport), width: g.viewport.width, height: g.viewport.height }, cal, disp, this.winKey(gv));
      this.enter('EXECUTING');
      await this.input.run(b, async () => {
        const n0 = await this.probeCount(tab, dec.frame); await this.moveToScreen(b, screenPt, disp, warnings); await this.verifyLanding(b, tab, dec.frame, f2p(vpPoint, g.frameOffset), n0); b.action();
        // Refresh geometry immediately before pressing: layout may have moved during the path.
        const g2: any = await this.obs.resolve(tab, args.ref, f2p(vpPoint, g.frameOffset));
        if (!g2.hitOk) throw new AutomationError(g2.found === false ? 'STALE_ELEMENT' : 'LAYOUT_SHIFT', 'Target moved or became covered while moving the cursor; click not sent', { hit: g2.hit });
        if (Math.hypot(g2.topRect.x - g.topRect.x, g2.topRect.y - g.topRect.y) > 4) throw new AutomationError('LAYOUT_SHIFT', 'Target shifted while moving the cursor; click not sent');
        if (!args.hoverOnly) { await this.input.click(b, args.button === 'right' ? 1 : 0, 55 + Math.floor(this.rng.random() * 50)); if (g.select) this.openPopupTab = tab; } else await b.sleep(250 / this.cfg.timeScale + 60); /* let hover menus open */
      });
      this.enter('VERIFYING'); const verification = await this.verifyClick(b, tab, args.ref, before, args.hoverOnly ? 500 : undefined); if (args.hoverOnly) verification.verified = true; /* the pointer landed on the target (verified above); a hover need not change the page */
      return { data: { target: { tag: g.tag, topRect: g.topRect }, matched, scrolledPx: g.scrolledPx ?? 0, screenPoint: screenPt, outcome: verification.checks.outcome, ref: dec.path ? undefined : undefined }, verification, partial: !verification.verified };
    });
  }
  hover(a: { ref?: string; target?: TargetQuery; tab?: string; limits?: Partial<Limits> }) { return this.click({ ...a, hoverOnly: true }); }
  private async verifyClick(b: Budget, tab: string, ref: string | undefined, before: any, windowMs = this.cfg.verifyWindowMs) {
    const deadline = Date.now() + windowMs / this.cfg.timeScale; let last: any = before, stable = 0, changed = false;
    for (let i = 0; i < 30 && Date.now() < deadline; i++) {
      b.tick(); await b.sleep(80 / this.cfg.timeScale + 10); let s: any; try { s = await this.obs.signature(tab, ref); } catch (e) { if ((e as AutomationError).code === 'BROWSER_DISCONNECTED') throw e; s = last; }
      const d = this.diff(before, s); const dl = this.diff(last, s); if (d.any) changed = true;
      if (changed && !dl.any) { if (++stable >= 2) { last = s; break; } } else stable = 0; last = s; if (s.dialogOpen) break;
    }
    const d = this.diff(before, last); const checks: Record<string, unknown> = { ...d, outcome: d.outcome, inputDelivered: d.focusChanged || d.any };
    return { verified: d.any, checks };
  }
  /** Classify what happened between two signatures. Unchanged URL is NOT failure; nothing changed at all is reported as unverified (never retried). */
  private diff(a: any, b: any) {
    const urlChanged = a.url !== b.url; const popups = (b.counts.popup + 0) - (a.counts.popup + 0); const newTabs = b.pages - a.pages;
    const docChanged = !!a.dom && !!b.dom && a.dom.origin !== undefined && a.dom.origin !== b.dom.origin; /* performance.timeOrigin is per document: differs after a real navigation/reload even if 'load' has not fired yet */ const loaded = b.counts.load > a.counts.load || docChanged; const reload = loaded && !urlChanged && b.counts.mainNav > a.counts.mainNav; const navLoaded = loaded && urlChanged;
    const spa = urlChanged && !navLoaded && b.counts.mainNav > a.counts.mainNav; const hash = urlChanged && a.url.split('#')[0] === b.url.split('#')[0] && !navLoaded;
    const dialogNative = !!b.dialogOpen && !a.dialogOpen; const da = a.dom, db = b.dom; const dom = !!da && !!db; const layout = dom && da.layoutHash !== db.layoutHash;
    const modal = dom && db.dialogs !== da.dialogs; const domChanged = dom && (da.elementCount !== db.elementCount || da.textHash !== db.textHash || da.title !== db.title);
    const targetChanged = dom && JSON.stringify(da.target) !== JSON.stringify(db.target); const focusChanged = dom && JSON.stringify(da.focus) !== JSON.stringify(db.focus); const scrolled = dom && (da.scrollY !== db.scrollY || da.scrollX !== db.scrollX);
    const outcome = newTabs > 0 || popups > 0 ? 'new_tab' : dialogNative ? 'native_dialog' : reload ? 'reload' : navLoaded ? 'navigation' : hash ? 'hash_change' : spa ? 'spa_navigation' : modal ? 'modal_changed' : urlChanged ? 'url_changed' : domChanged ? 'dom_changed' : layout ? 'layout_changed' : targetChanged ? 'element_state_changed' : focusChanged ? 'focus_changed' : scrolled ? 'scrolled' : 'no_observable_change';
    return { any: outcome !== 'no_observable_change' && outcome !== 'focus_changed', outcome, urlChanged, reload, spa, hash, newTab: newTabs > 0 || popups > 0, nativeDialog: dialogNative, modalChanged: modal, domChanged, targetChanged, focusChanged, scrolled, urlBefore: a.url, urlAfter: b.url };
  }
  // ---------------- scrolling ----------------
  private axisDelta(start: number, len: number, cStart: number, cLen: number) { const c = start + len / 2, m = Math.min(24, cLen * 0.1); return c >= cStart + m && c <= cStart + cLen - m ? 0 : c - (cStart + cLen / 2); }
  /** Playwright-style scrollIntoViewIfNeeded, done with real wheel input: scrolls clipping nested containers (innermost first), then the document. mode 'unoccluded' re-positions an in-view target that something (sticky header, overlay) covers. Bounded; fails with NOT_VISIBLE when it cannot reach the element. */
  private async bringIntoView(b: Budget, tab: string, ref: string, warnings: string[], mode: 'visible' | 'unoccluded' = 'visible') {
    const dec = decodeRef(ref); let g: any, scrolledPx = 0, occl = 0, stuck = 0;
    for (let i = 0; i < 12; i++) {
      b.tick(); g = await this.obs.resolve(tab, ref); if (g.hidden) break; if (g.inView && g.center && (mode === 'visible' || g.hitOk)) break;
      let moved = false;
      if (mode === 'visible') for (const a of g.scrollAncestors ?? []) {
        const cref = encodeRef({ frame: dec.frame, path: a.ref, fp: '' }); const sc: any = await this.obs.scroller(tab, cref); if (!sc.found) continue;
        const dy = a.sy ? this.axisDelta(g.rect.y, g.rect.h, sc.rect.y, sc.rect.h) : 0, dx = a.sx ? this.axisDelta(g.rect.x, g.rect.w, sc.rect.x, sc.rect.w) : 0; if (Math.abs(dy) < 1 && Math.abs(dx) < 1) continue;
        const axis = Math.abs(dy) >= 1 ? 'y' : 'x'; const r = await this.scrollRaw(b, tab, cref, axis === 'y' ? dy : dx, axis, warnings); if (Math.abs(r.achieved) >= 1) { scrolledPx += Math.abs(r.achieved); moved = true; break; }
      }
      if (moved) { stuck = 0; continue; }
      const vw = g.viewport.width, vh = g.viewport.height; let dy = 0, dx = 0;
      if (mode === 'unoccluded') { if (occl++ >= 2) break; dy = g.topCenter ? g.topCenter.y - vh * (occl === 1 ? 0.7 : 0.3) : 0; }
      else { dy = this.axisDelta(g.topRect.y, g.topRect.h, 0, vh); dx = this.axisDelta(g.topRect.x, g.topRect.w, 0, vw); }
      if (Math.abs(dy) < 1 && Math.abs(dx) < 1) break;
      const axis = Math.abs(dy) >= 1 ? 'y' : 'x'; const r = await this.scrollRaw(b, tab, undefined, axis === 'y' ? dy : dx, axis, warnings);
      if (Math.abs(r.achieved) < 1) { if (++stuck >= 2 || mode === 'visible') break; } else { scrolledPx += Math.abs(r.achieved); stuck = 0; }
    }
    g = await this.obs.resolve(tab, ref); g.scrolledPx = Math.round(scrolledPx);
    if (mode === 'visible' && !g.hidden && (!g.inView || !g.center)) throw new AutomationError('NOT_VISIBLE', 'Could not scroll the element into view (clipped by a non-scrollable container, or end of scrollable area)', { scrolledPx: g.scrolledPx });
    return g;
  }
  /** Make the target reachable for a pointer: scroll it into view if needed, and move it out from under sticky/overlay occluders when possible. */
  private async ensureReachable(b: Budget, tab: string, ref: string, g: any, warnings: string[]) {
    let px = 0;
    if (!g.hidden && (!g.inView || !g.center)) { this.enter('EXECUTING'); g = await this.bringIntoView(b, tab, ref, warnings, 'visible'); px += g.scrolledPx ?? 0; this.enter('RESOLVING'); }
    if (!g.hidden && g.inView && g.center && !g.hitOk) { this.enter('EXECUTING'); g = await this.bringIntoView(b, tab, ref, warnings, 'unoccluded'); px += g.scrolledPx ?? 0; this.enter('RESOLVING'); }
    g.scrolledPx = px; return g;
  }
  /** Playwright-style targeting: an explicit ref, or a locator (text/role/label/placeholder/name/selector[,nth]) resolved here with read-only observation. Ambiguity is an error with candidates, never a guess. */
  private async resolveRef(tab: string, a: { ref?: string; target?: TargetQuery }, kind: 'click' | 'type' | 'any') {
    if (a.ref && a.target) throw new AutomationError('INVALID_ARGUMENT', 'Pass either ref or target, not both');
    if (a.ref) return { ref: a.ref as string, matched: undefined as any };
    const t = a.target; if (!t || !['text', 'role', 'label', 'placeholder', 'name', 'selector'].some((k) => (t as any)[k] !== undefined && (t as any)[k] !== '')) throw new AutomationError('INVALID_ARGUMENT', 'Provide ref (from page_snapshot) or target {text|role|label|placeholder|name|selector, nth?}');
    const { nth, waitMs, ...q } = t; const deadline = Date.now() + Math.min(Math.max(waitMs ?? 2000, 0), 10_000); let r = await this.obs.find(tab, q);
    while (r.matches.length === 0 && Date.now() < deadline) { await sleepRaw(Math.min(250, Math.max(deadline - Date.now(), 0))); r = await this.obs.find(tab, q); } // dynamic content: wait (bounded) for the element to appear, like Playwright's auto-wait
    let m: any[] = r.matches;
    if (kind === 'type' && m.some((x) => x.editable)) m = m.filter((x) => x.editable); if (m.length > 1 && m.some((x) => !x.disabled)) m = m.filter((x) => !x.disabled);
    const brief = (x: any) => ({ ref: x.ref, tag: x.tag, role: x.role, name: x.name, inViewport: x.inViewport });
    if (m.length === 0) { let pageHint: any; try { const sn: any = await this.obs.snapshot(tab, { maxElements: 1, maxText: 200, includeText: true }); pageHint = { url: sn.url, title: sn.title, readyState: sn.readyState, text: String(sn.text ?? '').replace(/\s+/g, ' ').slice(0, 160) }; } catch { /* best effort */ }
      throw new AutomationError('ELEMENT_NOT_FOUND', `No visible element matches ${JSON.stringify(q)} on "${String(pageHint?.title ?? '').slice(0, 60)}" (${pageHint?.url ?? 'unknown url'}); use page_snapshot to see what is on the page (content may need scrolling/loading first)`, { pageHint }); }
    let pick: any;
    if (nth !== undefined) { pick = m[nth]; if (!pick) throw new AutomationError('ELEMENT_NOT_FOUND', `nth=${nth} out of range: ${m.length} match(es)`, { candidates: m.slice(0, 8).map(brief) }); }
    else if (m.length === 1) pick = m[0]; else { const ex = m.filter((x) => x.exact); const pool = ex.length ? ex : m; const seen = pool.filter((x) => x.inViewport); if (ex.length === 1) pick = ex[0]; else if (seen.length === 1) pick = seen[0]; /* several candidates but only one is on screen: take the one a person would see */ else throw new AutomationError('AMBIGUOUS_TARGET', `${m.length} elements match ${JSON.stringify(q)}; add nth (0-based) or narrow the target, or pass one of the candidate refs`, { candidates: m.slice(0, 8).map(brief) }); }
    return { ref: pick.ref as string, matched: brief(pick) };
  }
  async scrollTo(a0: { ref?: string; target?: TargetQuery; tab?: string; limits?: Partial<Limits> }) {
    return this.run('scroll_to', { interactive: true, limits: a0.limits }, async (b, id, warnings) => {
      const t0 = await this.tabUrl(a0.tab); this.checkDomain(t0.url); const tab = t0.id; await this.requireFocus(tab); const { ref, matched } = await this.resolveRef(tab, a0, 'any');
      let g = await this.resolveStable(b, tab, ref, warnings); g = await this.ensureReachable(b, tab, ref, g, warnings); this.enter('VERIFYING');
      const ok = !!g.inView && !!g.center; return { data: { ref, matched, inViewport: ok, scrolledPx: g.scrolledPx, topRect: g.topRect, occluded: g.center ? !g.hitOk : undefined }, verification: { verified: ok, checks: { inViewport: ok, scrolledPx: g.scrolledPx } }, partial: !ok };
    });
  }
  /** Scroll by `deltaPx` (page px; positive = down/right) over the document or a container; measures achieved displacement and corrects once for gain error. */
  async scrollRaw(b: Budget, tab: string, containerRef: string | undefined, deltaPx: number, axis: 'x' | 'y', warnings: string[]) {
    if (containerRef) { const d = decodeRef(containerRef); if (d.fp) containerRef = encodeRef({ frame: d.frame, path: d.path, fp: '' }); } // containers are identified by position only: their text changes as virtualized/infinite lists scroll
    const { cal } = await this.ensureCalibration(b, tab, warnings); const disp = await this.displays(); let before: any = await this.obs.scroller(tab, containerRef); if (!before.found) throw new AutomationError('STALE_ELEMENT', 'Scroll container disappeared');
    const rect = before.rect; const gv: any = await this.obs.geometry(tab); const frameOff = containerRef ? ((await this.obs.resolve(tab, containerRef)) as any).frameOffset : { x: 0, y: 0 };
    const cand = Array.from({ length: 6 }, () => ({ x: rect.x + rect.w * (0.5 + (this.rng.random() - 0.5) * 0.4), y: rect.y + rect.h * (0.5 + (this.rng.random() - 0.5) * 0.4) })); for (let i = 0; i < 10; i++) cand.push({ x: rect.x + rect.w * (0.1 + this.rng.random() * 0.8), y: rect.y + rect.h * (0.1 + this.rng.random() * 0.8) }); /* wider band when the middle is covered by a nested scroller */ cand.push({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
    /* not exactly the middle: a random spot in the central band, but only one where the wheel really scrolls the intended target (not a nested scroller under it) */
    let rest = cand[cand.length - 1]; const centreIdx = cand.length - 1; try { const ok = await this.obs.scrollSafe(tab, containerRef, cand); const k = ok.findIndex(Boolean); if (k >= 0) rest = cand[k]; else warnings.push('Could not find a spot where the wheel is routed to the intended scroll target; using the centre'); } catch { /* best effort */ } const pt = { x: frameOff.x + rest.x, y: frameOff.y + rest.y }; const screenPt = resolveTarget(pt, { scrollX: 0, scrollY: 0, width: gv.innerWidth, height: gv.innerHeight, devicePixelRatio: gv.dpr }, cal, disp, this.winKey(gv));
    let remaining = deltaPx, achieved = 0, gain = 1, after = before;
    await this.input.run(b, async () => {
      const fr = containerRef ? decodeRef(containerRef).frame : '', n0 = await this.probeCount(tab, fr); await this.moveToScreen(b, screenPt, disp, warnings);
      await this.verifyLanding(b, tab, fr, rest, n0, 4);
      for (let pass = 0; pass < 3 && Math.abs(remaining) >= 1; pass++) {
        b.action(); const key = axis === 'y' ? 'scrollTop' : 'scrollLeft'; const sched = await this.models.scroll(Math.abs(remaining) * gain, { direction: axis === 'y' ? (remaining > 0 ? 'down' : 'up') : (remaining > 0 ? 'right' : 'left'), rng: this.rng });
        if (sched.horizontalTransferUnvalidated && pass === 0) warnings.push('Horizontal scroll timing is an unvalidated transfer of the vertical model');
        await this.input.scrollPath(b, sched.t, sched.position, axis, 1); await b.sleep(120 / this.cfg.timeScale + 60);
        const now: any = await this.obs.scroller(tab, containerRef); const moved = now[key] - after[key]; achieved += moved; after = now;
        if (pass === 0 && Math.abs(moved) >= 1 && Math.sign(moved) !== Math.sign(deltaPx)) throw new AutomationError('INPUT_ERROR', `Scrolled the opposite way (requested ${deltaPx}, moved ${moved.toFixed(0)}); wheel direction is inverted on this system. Stopped.`, { requested: deltaPx, moved });
        if (Math.abs(moved) < 0.5) break; if (pass === 0 && Math.abs(moved) > 1) gain = Math.min(Math.max(Math.abs(remaining) / Math.abs(moved), 0.2), 5) * 1; remaining = deltaPx - achieved; if (Math.sign(remaining) !== Math.sign(deltaPx)) break;
      }
    });
    const key = axis === 'y' ? 'scrollTop' : 'scrollLeft'; return { achieved, remaining: deltaPx - achieved, before: before[key], after: after[key], atEnd: Math.abs(deltaPx - achieved) >= 1 && achieved === 0 };
  }
  async scroll(args: { tab?: string; direction?: 'up' | 'down' | 'left' | 'right'; amount?: number; containerRef?: string; limits?: Partial<Limits> }) {
    return this.run('scroll', { interactive: true, limits: args.limits }, async (b, id, warnings) => {
      const t = await this.tabUrl(args.tab); this.checkDomain(t.url); await this.requireFocus(t.id); await this.dismissPopup(b, t.id); const amount = args.amount ?? 400; if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) throw new AutomationError('INVALID_ARGUMENT', 'amount must be in (0, 100000]');
      const dir = args.direction ?? 'down'; const axis = dir === 'up' || dir === 'down' ? 'y' : 'x'; const delta = (dir === 'up' || dir === 'left' ? -1 : 1) * amount; this.enter('EXECUTING');
      const r = await this.scrollRaw(b, t.id, args.containerRef, delta, axis, warnings); this.enter('VERIFYING');
      const verified = Math.abs(r.achieved) >= 1; if (!verified) warnings.push('No scroll displacement observed (end of scrollable area, wrong container, or input not delivered)');
      return { data: { requested: delta, achieved: r.achieved, remaining: r.remaining, scrollBefore: r.before, scrollAfter: r.after }, verification: { verified, checks: { achieved: r.achieved, within2px: Math.abs(r.remaining) <= 2 } }, partial: !verified || Math.abs(r.remaining) > 2 };
    });
  }
  /** Bounded progressive inspection: scroll page by pages, collecting de-duplicated content, stopping on limits, repetition, or no progress. */
  async inspectScroll(args: { tab?: string; containerRef?: string; maxSteps?: number; maxItems?: number; maxMs?: number; stepFraction?: number }) {
    const maxSteps = Math.min(args.maxSteps ?? 8, 50), maxItems = Math.min(args.maxItems ?? 300, 2000);
    return this.run('inspect_scroll', { interactive: true, limits: { deadlineMs: Math.min(args.maxMs ?? 60_000, 300_000), maxActions: maxSteps * 6, maxIterations: maxSteps * 20 } }, async (b, id, warnings) => {
      const t = await this.tabUrl(args.tab); this.checkDomain(t.url); await this.requireFocus(t.id); const seen = new Map<string, { text: string; tag: string }>(); const states: string[] = []; const heights: number[] = []; let stop = 'max_steps', steps = 0;
      const maxMs = Math.min(args.maxMs ?? 60_000, 300_000), started = Date.now();
      try { // budget limits end the inspection gracefully: whatever was collected is returned as a PARTIAL result (never thrown away)
      for (; steps < maxSteps; steps++) {
        if (Date.now() - started > maxMs * 0.8) { stop = 'time_limit'; break; } // soft stop before a step that could not finish inside the deadline
        b.tick(); this.enter('OBSERVING') ; const snap: any = await this.obs.snapshot(t.id, { includeText: true, maxText: 20000, maxElements: 400 }); const sc: any = await this.obs.scroller(t.id, args.containerRef); heights.push(sc.scrollHeight);
        for (const line of String(snap.text ?? '').split('\n')) { const l = line.trim(); if (l.length > 1 && !seen.has(l) && seen.size < maxItems) seen.set(l, { text: l.slice(0, 120), tag: 'text' }); }
        for (const e of snap.elements) { const k = `${e.tag}|${e.id ?? ''}|${(e.text || e.label || '').slice(0, 60)}`; if (!seen.has(k) && (e.text || e.label) && seen.size < maxItems) seen.set(k, { text: (e.text || e.label).slice(0, 80), tag: e.tag }); }
        const sig = `${sc.scrollTop}|${sc.scrollHeight}|${seen.size}`; if (states.includes(sig)) { stop = 'repeated_state'; break; } states.push(sig);
        if (seen.size >= maxItems) { stop = 'content_limit'; break; } if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2 && steps > 0 && heights[heights.length - 1] === heights[heights.length - 2]) { stop = 'end_of_content'; break; }
        this.enter('EXECUTING'); const r = await this.scrollRaw(b, t.id, args.containerRef, sc.clientHeight * (args.stepFraction ?? 0.8), 'y', warnings);
        if (Math.abs(r.achieved) < 1) { stop = 'no_progress'; break; } this.enter('VERIFYING');
      }
      } catch (e) { if (e instanceof AutomationError && (e.code === 'DEADLINE_EXCEEDED' || e.code === 'MAX_ACTIONS_EXCEEDED')) { stop = e.code === 'DEADLINE_EXCEEDED' ? 'time_limit' : 'action_limit'; warnings.push(`${e.message}; returning the partial result collected so far`); } else throw e; }
      const growing = heights.length > 1 && heights[heights.length - 1] > heights[0]; const partial = !['end_of_content'].includes(stop);
      return { data: { stopReason: stop, steps, distinctItems: seen.size, items: [...seen.values()].slice(0, maxItems), documentHeights: heights, heightGrewDuringInspection: growing }, verification: { verified: true, checks: { stopReason: stop } }, partial };
    });
  }
  // ---------------- typing ----------------
  async type(a0: { ref?: string; target?: TargetQuery; text: string; mode?: 'replace' | 'append'; tab?: string; confirm?: boolean; limits?: Partial<Limits> }) {
    return this.run('type', { interactive: true, limits: a0.limits }, async (b, id, warnings) => {
      const args: any = { ...a0 };
      if (typeof args.text !== 'string') throw new AutomationError('INVALID_ARGUMENT', 'text must be a string'); const text: string = (args.text as string).replace(/\r\n?/g, '\n'); const chars: string[] = Array.from(text);
      if (text.includes('\t')) throw new AutomationError('INVALID_ARGUMENT', 'Tab characters are not typed (they move focus); use press_key {key:"tab"}');
      if (chars.length > this.cfg.maxTypeChars) throw new AutomationError('INVALID_ARGUMENT', `Text exceeds ${this.cfg.maxTypeChars} characters`);
      const t0 = await this.tabUrl(args.tab); this.checkDomain(t0.url); const tab = t0.id; await this.requireFocus(tab); const rr = await this.resolveRef(tab, a0, 'type'); args.ref = rr.ref;
      const g0 = await this.resolveStable(b, tab, args.ref, warnings); this.enter('VALIDATING'); this.validateTarget(g0, 'type'); if (text.includes('\n') && !g0.multiline) throw new AutomationError('INVALID_ARGUMENT', 'Newlines would press Return (submitting forms) in a single-line field; use a multiline field or press_key explicitly');
      const sensitive = !!g0.value?.redacted; const targetPath = decodeRef(args.ref).path;
      // 1. native click to focus the field (resolve/validate/execute with the same safety checks as click)
      b.limits; const c = await this.clickInternal(b, tab, args.ref, warnings);
      // 2. verify focus actually landed on the intended field
      const fs: any = await this.obs.signature(tab, args.ref); if (!fs.dom?.hasFocus || !this.sameField(fs.dom.focus, args.ref, c.frameOffset ? { x: c.rect.x + c.frameOffset.x, y: c.rect.y + c.frameOffset.y, w: c.rect.w, h: c.rect.h } : c.topRect)) throw new AutomationError('FOCUS_MISMATCH', 'Clicking the field did not focus it', { focused: fs.dom?.focus?.tag, focusedFp: fs.dom?.focus?.fp, expected: decodeRef(args.ref).fp, documentHasFocus: !!fs.dom?.hasFocus });
      const mode = args.mode ?? 'replace'; this.enter('EXECUTING'); const mod = ['cmd'];
      await this.input.run(b, async () => {
        if (mode === 'replace' && (g0.value?.length ?? 0) > 0) { await this.input.provider.key('a', mod); await b.sleep(40 / this.cfg.timeScale); await this.input.provider.key('backspace'); }
        else if (mode === 'append') await this.input.provider.key(g0.multiline ? 'down' : 'right', ['cmd']);
        const sched = await this.models.typing(text, { rng: this.rng }); warnings.push(...sched.warnings);
        const guard = async (i: number) => { const s: any = await this.obs.signature(tab, args.ref); if (s.dialogOpen) throw new AutomationError('DIALOG_BLOCKING', 'Dialog opened while typing'); if (!s.dom?.hasFocus || !this.sameField(s.dom.focus, args.ref, c.topRect)) throw new AutomationError('FOCUS_LOST', `Focus changed while typing (after ${i} of ${chars.length} characters); typing stopped`, { typed: i, expected: decodeRef(args.ref).fp, focused: s.dom?.focus ? { tag: s.dom.focus.tag, fp: s.dom.focus.fp } : null, documentHasFocus: !!s.dom?.hasFocus }); };
        let i = 0; try {
          for (; i < chars.length; i++) {
            if (i > 0) await b.sleep(sched.delaysS[i] * 1000 / this.cfg.timeScale); b.check(); if (i % 1 === 0) await guard(i); b.action();
            const ch = chars[i]; if (ch === '\n' || ch === '\r') await this.input.provider.key('return'); else if (ch === '\t') await this.input.provider.key('tab'); else await this.input.provider.typeText(ch);
          }
        } catch (e) { if (e instanceof AutomationError) e.details = { ...(e.details ?? {}), typedCharacters: i }; throw e; }
      });
      this.enter('VERIFYING'); await b.sleep(60 / this.cfg.timeScale + 20); let after: any; const swapped = (await this.obs.signature(tab, args.ref).catch(() => null) as any)?.dom?.focus; const equivalent = !!swapped && this.fieldMatch(swapped, args.ref, c.topRect) === 'equivalent';
      if (equivalent) { warnings.push('The page replaced the field with an equivalent one while you interacted (e.g. a search overlay); verified on the focused field'); after = { value: swapped.value }; } else try { after = await this.obs.resolve(tab, args.ref); } catch (e) { // the page re-rendered the field while typing: find it again by identity instead of failing after the input was already delivered
        if (!(e instanceof AutomationError) || e.code !== 'STALE_ELEMENT') throw e; const [tag, id, name] = decodeRef(args.ref).fp.split('|'); const esc = (x: string) => x.replace(/["\\]/g, '\\$&'); const sel = id ? `${tag}[id="${esc(id)}"]` : name ? `${tag}[name="${esc(name)}"]` : '';
        const f: any = sel ? await this.obs.find(tab, { selector: sel, max: 3, waitMs: 0 }) : { matches: [] }; if (f.matches.length !== 1) { warnings.push('The field was re-rendered by the page while typing; could not re-locate it to verify the value'); return { data: { typedCharacters: chars.length, matched: rr.matched, mode, sensitiveField: sensitive }, verification: { verified: false, checks: { sensitive, relocated: false } }, partial: true }; }
        after = await this.obs.resolve(tab, f.matches[0].ref); warnings.push('The page re-rendered the field while typing; verified on the re-located element'); }
      const v = after.value; let verified = false; const checks: Record<string, unknown> = { sensitive };
      const expectedLen = mode === 'replace' ? chars.length : (g0.value?.length ?? 0) + chars.length; const normalized = text;
      if (v?.redacted) { verified = v.length === expectedLen; checks.lengthMatches = verified; } else if (v) { verified = mode === 'replace' ? v.value === normalized || (v.length === normalized.length && !v.truncated && v.value === normalized) : v.length === expectedLen; checks.valueMatches = verified; }
      if (!verified) warnings.push('Resulting field value did not match the typed text (may be transformed by the page, e.g. input masks)');
      return { data: { typedCharacters: chars.length, matched: rr.matched, scrolledPx: c.scrolledPx ?? 0, mode, sensitiveField: sensitive, durationModelStyle: undefined }, verification: { verified, checks }, partial: !verified };
    });
  }
  /** Where to put the pointer inside the target: a human never hits the exact centre. Gaussian around the centre of the VISIBLE box (sd ~ 20% of each side), clamped to an inner margin (>= 12% of the side, >= 3 px) so the point is always safely inside the element. Returns top-level viewport coordinates. */
  private pickPoint(g: any): Pt {
    const off = g.frameOffset ?? { x: 0, y: 0 }; const r = g.visRect ?? { x: g.rect.x, y: g.rect.y, w: g.rect.w, h: g.rect.h };
    const axis = (start: number, len: number) => { const m = Math.min(Math.max(3, len * 0.12), len / 2.5); const lo = start + m, hi = start + len - m; const c = start + len / 2; if (hi <= lo) return c; const u1 = Math.max(this.rng.random(), 1e-9), u2 = this.rng.random(); const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); return Math.min(hi, Math.max(lo, c + z * len * 0.2)); };
    return { x: axis(r.x, r.w) + off.x, y: axis(r.y, r.h) + off.y };
  }
  private async clickInternal(b: Budget, tab: string, ref: string, warnings: string[]) {
    await this.dismissPopup(b, tab);
    let g = await this.resolveStable(b, tab, ref, warnings); g = await this.ensureReachable(b, tab, ref, g, warnings);
    if (!g.hitOk) throw new AutomationError('OCCLUDED', 'Another element covers the field', { blocker: g.hit });
    const { cal } = await this.ensureCalibration(b, tab, warnings); const disp = await this.displays(); const gv: any = await this.obs.geometry(tab);
    let vp = this.pickPoint(g); { const gp: any = await this.obs.resolve(tab, ref, f2p(vp, g.frameOffset)); if (!gp.hitOk) vp = { ...g.topCenter }; } const sp = resolveTarget(vp, { scrollX: 0, scrollY: 0, width: g.viewport.width, height: g.viewport.height, devicePixelRatio: gv.dpr }, cal, disp, this.winKey(gv));
    this.enter('EXECUTING');
    await this.input.run(b, async () => { const fr = decodeRef(ref).frame, n0 = await this.probeCount(tab, fr); await this.moveToScreen(b, sp, disp, warnings); await this.verifyLanding(b, tab, fr, f2p(vp, g.frameOffset), n0); b.action(); const g2: any = await this.obs.resolve(tab, ref, f2p(vp, g.frameOffset)); if (!g2.hitOk) throw new AutomationError('LAYOUT_SHIFT', 'Field moved or became covered; click not sent'); await this.input.click(b, 0, 60 + Math.floor(this.rng.random() * 40)); if (g.select) this.openPopupTab = tab; await b.sleep(40 / this.cfg.timeScale + 15); });
    return g;
  }
  // ---------------- keyboard / navigation ----------------
  async pressKey(args: { key: string; modifiers?: string[]; tab?: string; confirm?: boolean }) {
    return this.run('press_key', { interactive: true }, async (b, id, warnings) => {
      const t = await this.tabUrl(args.tab); this.checkDomain(t.url); await this.requireFocus(t.id); const before = await this.obs.signature(t.id); this.enter('EXECUTING');
      if (!/^[a-z0-9\-=\[\];',./\\`]$|^(return|enter|tab|space|delete|backspace|escape|esc|left|right|up|down|home|end|pageup|pagedown|forwarddelete|f([1-9]|1[0-2]))$/i.test(args.key)) throw new AutomationError('INVALID_ARGUMENT', `Unsupported key "${args.key}"`);
      const mods = args.modifiers ?? []; if (mods.some((m) => !['cmd', 'command', 'shift', 'alt', 'option', 'ctrl', 'control'].includes(m.toLowerCase()))) throw new AutomationError('INVALID_ARGUMENT', 'Unsupported modifier');
      if (mods.map((m) => m.toLowerCase()).some((m) => m === 'cmd' || m === 'command') && /^(q|w)$/i.test(args.key) && !(await this.humanConfirms(args.confirm, `Allow the shortcut Cmd+${args.key.toUpperCase()} (quit/close)?`))) throw new AutomationError('CONFIRMATION_REQUIRED', 'Quit/close shortcuts require explicit human confirmation (confirm=true or client elicitation)');
      await this.input.run(b, async () => { b.action(); await this.input.provider.key(args.key.toLowerCase(), mods.map((m) => m.toLowerCase())); });
      this.enter('VERIFYING'); const v = await this.verifyClick(b, t.id, undefined, before, 800); return { data: { key: args.key, modifiers: mods, outcome: v.checks.outcome }, verification: v, partial: false };
    });
  }
  /** Human-like navigation: click a link on the current page that leads to `url`. Typing into the address bar is OFF by default (cfg.allowAddressBar / --allow-address-bar). */
  async navigate(args: { url: string; tab?: string; confirm?: boolean }) {
    if (this.cfg.allowAddressBar) return this.navigateViaAddressBar(args);
    const t0 = Date.now(); const norm = (h: string) => { try { const u = new URL(h); u.hash = u.hash === '#' ? '' : u.hash; return u.href.replace(/\/$/, ''); } catch { return h; } };
    let found: { ref: string; name: string; href: string } | undefined; let candidates: any[] = [];
    const lookup = await this.run('navigate', { interactive: true }, async () => {
      let u: URL; try { u = new URL(args.url); } catch { throw new AutomationError('INVALID_ARGUMENT', 'Invalid URL'); } if (!/^https?:$/.test(u.protocol)) throw new AutomationError('INVALID_ARGUMENT', 'Only http(s) URLs are allowed'); this.checkDomain(u.href);
      const t = await this.tabUrl(args.tab); this.checkDomain(t.url); const r: any = await this.obs.find(t.id, { selector: 'a[href]', max: 400, includeHidden: false }); const all: any[] = r.matches.filter((m: any) => m.href);
      const want = norm(u.href); const hit = all.filter((m) => norm(m.href) === want); const pick = hit.find((m) => m.inViewport) ?? hit[0];
      if (!pick) { candidates = all.slice(0, 15).map((m) => ({ name: m.name, href: m.href })); throw new AutomationError('ELEMENT_NOT_FOUND', `No link on the current page leads to ${u.href}. Navigation is done by clicking links like a person (address-bar typing is disabled); click a suitable link or menu item first, or start the server with --allow-address-bar.`, { candidates }); }
      found = { ref: pick.ref, name: pick.name, href: pick.href }; return { data: { link: { name: pick.name, href: pick.href } }, verification: { verified: true, checks: { linkFound: true } } };
    });
    if (lookup.status === 'failed' || !found) return lookup;
    const r = await this.click({ ref: found.ref, tab: args.tab, confirm: args.confirm }); r.data = { ...(r.data as any), via: 'link', link: { name: found.name, href: found.href } }; void t0; return r;
  }
  /** Choose an option in a dropdown: native <select> (real click + keyboard, verified) or a custom dropdown (click trigger, then click the option). */
  async selectOption(a0: { ref?: string; target?: TargetQuery; option: string | { label?: string; value?: string; index?: number }; tab?: string; confirm?: boolean; limits?: Partial<Limits> }) {
    const started = Date.now(); const id0 = newActionId(); const want: any = typeof a0.option === 'string' ? { label: a0.option } : a0.option;
    if (!want || (want.label === undefined && want.value === undefined && want.index === undefined)) return fail(id0, started, this.state, new AutomationError('INVALID_ARGUMENT', 'option must be a label string or {label|value|index}'));
    const st = { kind: 'custom' as 'native' | 'custom', ref: '' };
    const pre = await this.run<any>('select_option', { interactive: true, limits: a0.limits }, async (b, id, warnings) => {
      const t0 = await this.tabUrl(a0.tab); this.checkDomain(t0.url); const tab = t0.id; await this.requireFocus(tab); const rr = await this.resolveRef(tab, a0, 'any'); st.ref = rr.ref; const g0: any = await this.resolveStable(b, tab, st.ref, warnings);
      if (g0.select) { st.kind = 'native'; return this.selectNative(b, tab, st.ref, g0, want, rr.matched, warnings); } st.kind = 'custom'; return { data: { custom: true }, verification: { verified: true, checks: {} } };
    });
    const ref = st.ref; if (st.kind === 'native' || pre.status === 'failed') return pre;
    // custom dropdown: open the trigger with a real click, wait (bounded) for the option to appear, click it
    const trig = await this.click({ ref, tab: a0.tab, confirm: a0.confirm, limits: a0.limits }); if (trig.status === 'failed') return trig;
    const label = String(want.label ?? want.value ?? ''); if (!label) return fail(id0, started, this.state, new AutomationError('INVALID_ARGUMENT', 'custom dropdowns need an option label'));
    let opt: any; let ambiguous: any[] = [];
    for (let i = 0; i < 8 && !opt; i++) {
      await sleepRaw(120 / this.cfg.timeScale + 40);
      for (const role of ['option', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'treeitem', undefined]) {
        const q: any = role ? { role, text: label } : { text: label, exact: true }; const r: any = await this.obs.find(a0.tab, q); const ms = r.matches.filter((m: any) => m.ref !== ref && !m.disabled); const ex = ms.filter((m: any) => m.exact);
        const pool = ex.length ? ex : ms; if (pool.length === 1) { opt = pool[0]; break; } if (pool.length > 1) { ambiguous = pool; }
      }
      if (!opt && ambiguous.length) break;
    }
    if (!opt && !ambiguous.length) { // virtualized / long menus: scroll inside the open list (bounded) and look again
      const lists: any = await this.obs.find(a0.tab, { selector: '[role=listbox],[role=menu],[role=tree],ul,ol', max: 20 }); const cands = lists.matches.filter((x: any) => x.inViewport);
      for (const l of cands.slice(0, 3)) { if (opt) break; let last = -1;
        for (let k = 0; k < 10 && !opt; k++) {
          const sc: any = await this.obs.scroller(a0.tab, l.ref).catch(() => null); if (!sc?.found || sc.scrollHeight <= sc.clientHeight + 1 || sc.scrollTop === last) break; last = sc.scrollTop;
          const rr = await this.scrollTo2(l.ref, sc.clientHeight * 0.8, a0); if (!rr) break;
          for (const role of ['option', 'menuitem', 'treeitem', undefined]) { const q: any = role ? { role, text: label, waitMs: 0 } : { text: label, exact: true }; const r: any = await this.obs.find(a0.tab, q); const ms = r.matches.filter((m: any) => m.ref !== ref && !m.disabled); if (ms.length === 1) { opt = ms[0]; break; } }
        }
        if (opt) { // virtualized rows are recycled when the list scrolls: centre the option in the list ourselves so the click needs no further scrolling
          for (let c = 0; c < 3; c++) {
            const lr: any = await this.obs.scroller(a0.tab, l.ref).catch(() => null); const f: any = await this.obs.find(a0.tab, { text: label, exact: true, waitMs: 0 }); const o = f.matches.filter((m: any) => m.ref !== ref)[0]; if (!lr?.found || !o) break; opt = o;
            const dy = (o.rect.y + o.rect.h / 2) - (lr.rect.y + lr.rect.h / 2); if (Math.abs(dy) < lr.rect.h * 0.3) break; if (!(await this.scrollTo2(l.ref, dy, a0))) break;
          }
          const f2: any = await this.obs.find(a0.tab, { text: label, exact: true, waitMs: 0 }); const o2 = f2.matches.filter((m: any) => m.ref !== ref)[0]; if (o2) opt = o2;
        } }
    }
    if (!opt) return fail(id0, started, this.state, new AutomationError(ambiguous.length ? 'AMBIGUOUS_TARGET' : 'ELEMENT_NOT_FOUND', ambiguous.length ? `${ambiguous.length} options match "${label}"; pass a more specific label` : `Dropdown opened but no option "${label.slice(0, 40)}" appeared (the menu may still be open; use find_elements/page_snapshot to inspect it)`, ambiguous.length ? { candidates: ambiguous.slice(0, 8).map((m: any) => ({ ref: m.ref, role: m.role, name: m.name })) } : undefined));
    const res = await this.click({ ref: opt.ref, tab: a0.tab, confirm: a0.confirm, limits: a0.limits }); res.data = { ...(res.data as any), via: 'custom-dropdown', option: opt.name }; return res;
  }
  private async scrollTo2(containerRef: string, px: number, a0: { tab?: string; limits?: Partial<Limits> }): Promise<boolean> {
    const r = await this.run<any>('scroll', { interactive: true, limits: a0.limits }, async (b, _id, warnings) => { const t = await this.tabUrl(a0.tab); const x = await this.scrollRaw(b, t.id, containerRef, px, 'y', warnings); return { data: { achieved: x.achieved }, verification: { verified: Math.abs(x.achieved) >= 1, checks: {} }, partial: Math.abs(x.achieved) < 1 }; });
    return r.status !== 'failed' && Math.abs((r.data as any)?.achieved ?? 0) >= 1;
  }
  private async selectNative(b: Budget, tab: string, ref: string, g0: any, want: any, matched: any, warnings: string[]) {
    const sel = g0.select; if (sel.multiple) throw new AutomationError('INVALID_ARGUMENT', 'Multi-select lists are not supported by select_option (use click with ctrl/cmd per option)');
    this.validateTarget(g0, 'click'); const opts: any[] = sel.options; const eq = (a: string, c: string) => a.trim().toLowerCase() === c.trim().toLowerCase();
    let idx = -1; if (want.index !== undefined) idx = want.index; else if (want.value !== undefined) idx = opts.findIndex((o) => o.value === want.value); else { const l = String(want.label); idx = opts.findIndex((o) => o.label === l); if (idx < 0) idx = opts.findIndex((o) => eq(o.label, l)); if (idx < 0) { const part = opts.filter((o) => o.label.toLowerCase().includes(l.toLowerCase())); if (part.length === 1) idx = part[0].i; else if (part.length > 1) throw new AutomationError('AMBIGUOUS_TARGET', `${part.length} options contain "${l}"`, { options: part.slice(0, 10).map((o) => o.label) }); } }
    const o = opts[idx]; if (!o) throw new AutomationError('ELEMENT_NOT_FOUND', 'No such option', { available: opts.slice(0, 25).map((x) => x.label) }); if (o.disabled) throw new AutomationError('NOT_ACTIONABLE', `Option "${o.label}" is disabled`);
    if (sel.selectedIndex === idx) return { data: { selected: o.label, value: o.value, changed: false, matched }, verification: { verified: true, checks: { alreadySelected: true } } };
    const targetPath = decodeRef(ref).path; await this.clickInternal(b, tab, ref, warnings); // real click: scrolls into view, opens the list, focuses
    const fs: any = await this.obs.signature(tab, ref); if (!fs.dom?.hasFocus || !this.sameField(fs.dom.focus, ref)) throw new AutomationError('FOCUS_MISMATCH', 'Clicking the dropdown did not focus it', { focused: fs.dom?.focus?.tag });
    this.enter('EXECUTING'); const enabled = opts.filter((x) => !x.disabled).map((x) => x.i); const from = enabled.indexOf(sel.selectedIndex >= 0 && enabled.includes(sel.selectedIndex) ? sel.selectedIndex : -1), to = enabled.indexOf(idx);
    const steps = from < 0 ? to + 1 : to - from; // from -1: nothing selected -> first ArrowDown selects first enabled option
    await this.input.run(b, async () => { await b.sleep(300 / this.cfg.timeScale + 40); /* the OS popup needs a moment to open */ for (let i = 0; i < Math.abs(steps); i++) { b.action(); await this.input.provider.key(steps > 0 ? 'down' : 'up'); await b.sleep(90 / this.cfg.timeScale + 10); } await b.sleep(90 / this.cfg.timeScale + 10); b.action(); await this.input.provider.key('return'); }); this.openPopupTab = undefined;
    this.enter('VERIFYING'); let after: any = await this.obs.resolve(tab, ref); for (let i = 0; i < 15 && after.select?.selectedIndex !== idx; i++) { await b.sleep(100 / this.cfg.timeScale + 20); after = await this.obs.resolve(tab, ref); } /* the popup commits shortly after Return (observed on real macOS) */ const ok = after.select?.selectedIndex === idx;
    if (!ok) { await this.input.run(b, async () => { await this.input.provider.key('escape'); }); this.openPopupTab = undefined; throw new AutomationError('VERIFY_FAILED', `Dropdown ended on "${after.select?.options?.[after.select.selectedIndex]?.label ?? '?'}" instead of "${o.label}"; list closed`, { requested: o.label }); }
    return { data: { selected: o.label, value: o.value, changed: true, matched, steps: Math.abs(steps) }, verification: { verified: true, checks: { selectedIndex: after.select.selectedIndex, valueMatches: true } } };
  }
  private async navigateViaAddressBar(args: { url: string; tab?: string }) {
    return this.run('navigate', { interactive: true }, async (b, id, warnings) => {
      let u: URL; try { u = new URL(args.url); } catch { throw new AutomationError('INVALID_ARGUMENT', 'Invalid URL'); } if (!/^https?:$/.test(u.protocol)) throw new AutomationError('INVALID_ARGUMENT', 'Only http(s) URLs are allowed'); this.checkDomain(u.href);
      const t = await this.tabUrl(args.tab); this.checkDomain(t.url); await this.requireFocus(t.id); const before = await this.obs.signature(t.id); this.enter('EXECUTING');
      await this.input.run(b, async () => { b.action(); await this.input.provider.key('l', ['cmd']); await b.sleep(120 / this.cfg.timeScale + 30); for (const ch of Array.from(u.href)) { b.action(); await this.input.provider.typeText(ch, 5); await b.sleep(8 / this.cfg.timeScale); } await b.sleep(60 / this.cfg.timeScale); b.action(); await this.input.provider.key('return'); });
      this.enter('VERIFYING'); const v = await this.verifyClick(b, t.id, undefined, before, Math.max(this.cfg.verifyWindowMs, 3000)); const after = await this.tabUrl(t.id); const ok = after.url.replace(/\/$/, '') === u.href.replace(/\/$/, ''); if (!ok) warnings.push(`Tab URL is ${after.url} (expected ${u.href})`);
      return { data: { requested: u.href, finalUrl: after.url }, verification: { verified: ok, checks: v.checks }, partial: !ok };
    });
  }
  resume(authorized: boolean) { if (!this.cfg.resumeAuthorized) throw new AutomationError('NOT_AUTHORIZED', 'Resume disabled'); this.input.resume(authorized); if (this.sm.state === 'CANCELLED') this.sm.to('IDLE'); return { resumed: true, previousReason: this.cancelNote }; }
  async stop(reason = 'stop_tool') { await this.input.cancelAll(reason); this.sm.force('CANCELLED'); return { stopped: true, reason }; }
}
function f2p(p: Pt, off: Pt): Pt { return { x: p.x - off.x, y: p.y - off.y }; }
