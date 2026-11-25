import { AutomationError } from '../core/result.js';
import { Budget } from '../core/bounds.js';
import { InputMutex } from '../core/mutex.js';
import type { Pt } from '../core/coords.js';
import type { InputProvider, UserInputEvent } from './provider.js';

export interface TimingOptions { timeScale: number }  // 1 = real time; tests use large values to run fast
/** Owns the InputProvider: serializes operations, replays model schedules in (scaled) real time, and enforces manual-intervention priority. */
export class InputController {
  readonly mutex = new InputMutex(); private active = new Map<Budget, number>(); private cancelledReason?: string; private unsub?: () => void; timeScale = 1;
  private armed = false; private disarmTimer?: NodeJS.Timeout; ignoredIdleEvents = 0; graceMs = 250;
  onCancel?: (reason: string) => void; cancelledAt?: number;
  constructor(readonly provider: InputProvider) {}
  async start() { await this.provider.start(); this.unsub = this.provider.onUserInput((e) => this.handleUser(e)); }
  async stop() { this.unsub?.(); if (this.disarmTimer) clearTimeout(this.disarmTimer); await this.provider.arm(false).catch(() => {}); this.armed = false; await this.provider.stop(); }
  /** Physical-input detection is armed ONLY while automation is active (plus a short grace), so ordinary human use of the machine while the server idles is never treated as interference. */
  /** Register a whole tool call (not just each input phase) so physical input during observation gaps between phases still cancels it. Refcounted. */
  track(b: Budget) { this.active.set(b, (this.active.get(b) ?? 0) + 1); }
  untrack(b: Budget) { const n = (this.active.get(b) ?? 0) - 1; if (n <= 0) this.active.delete(b); else this.active.set(b, n); this.scheduleDisarm(); }
  async armForCall() { await this.armNow(); }
  private async armNow() { if (this.disarmTimer) { clearTimeout(this.disarmTimer); this.disarmTimer = undefined; } if (!this.armed) { await this.provider.arm(true); this.armed = true; } }
  private scheduleDisarm() { if (this.active.size > 0 || this.disarmTimer) return; this.disarmTimer = setTimeout(() => { this.disarmTimer = undefined; if (this.active.size === 0) { this.armed = false; void this.provider.arm(false).catch(() => {}); } }, this.graceMs); this.disarmTimer.unref?.(); }
  get cancelled() { return this.cancelledReason !== undefined; } get reason() { return this.cancelledReason; }
  /** Physical user input / emergency stop: cancel everything immediately, release inputs, latch until resume(). */
  private handleUser(e: UserInputEvent) {
    if (this.cancelledReason) return;                              // one incident = one cancel
    if (e.kind === 'user_input' && this.active.size === 0 && !this.mutex.locked) { this.ignoredIdleEvents++; return; } // not our business while idle
    const info = { via: e.via, trigger: e.detail }; this.lastTrigger = info; process.stderr.write(`[human-browser-mcp] cancelled: ${e.kind} detected via ${e.via}${e.detail ? ' ' + JSON.stringify(e.detail).slice(0, 200) : ''}\n`);
    void this.cancelAll(e.kind === 'emergency_stop' ? 'emergency_stop' : 'user_input', true, 'CANCELLED', info);
  }
  lastTrigger?: { via: string; trigger?: unknown };
  async cancelAll(reason: string, latch = true, code: 'CANCELLED' | 'BROWSER_DISCONNECTED' = 'CANCELLED', info?: { via?: string; trigger?: unknown }) {
    if (latch) { this.cancelledReason = reason; this.cancelledAt = Date.now(); }
    for (const b of this.active.keys()) b.cancel(new AutomationError(code, code === 'CANCELLED' ? `Cancelled: ${reason}${info?.via ? ` (detected via ${info.via})` : ''}` : `Aborted: ${reason}`, { reason, ...(info ?? {}) }));
    this.mutex.cancelAll(`Cancelled: ${reason}`);
    try { await this.provider.releaseAll(); } catch { /* helper also releases on exit */ }
    this.onCancel?.(reason);
  }
  /** Explicit authorization required to resume after cancellation. */
  resume(authorized: boolean) {
    if (!authorized) throw new AutomationError('NOT_AUTHORIZED', 'Resume requires explicit authorization'); this.cancelledReason = undefined; this.cancelledAt = undefined;
  }
  /** Run an input operation under the mutex with its budget registered for cancellation. */
  async run<T>(budget: Budget, fn: () => Promise<T>): Promise<T> {
    if (this.cancelledReason) throw new AutomationError('RESUME_REQUIRED', `Input is cancelled (${this.cancelledReason}); explicit resume required`);
    this.track(budget); await this.armNow();
    try {
      return await this.mutex.run(budget.signal, async () => {
        if (this.cancelledReason) throw new AutomationError('RESUME_REQUIRED', `Input is cancelled (${this.cancelledReason}); explicit resume required`);
        budget.check();
        try { return await fn(); } finally { if (this.cancelledReason || budget.signal.aborted) { try { await this.provider.releaseAll(); } catch {} } }
      });
    } finally { this.untrack(budget); }
  }
  private async wait(budget: Budget, ms: number) { await budget.sleep(ms / this.timeScale); }
  /** Replay a time-stamped mouse path. Verifies the cursor wasn't moved by someone else between samples (tag-independent fallback). */
  async movePath(budget: Budget, t: ArrayLike<number>, pts: Pt[]) {
    const t0 = performance.now();
    for (let i = 0; i < pts.length; i++) {
      budget.check(); const due = (t[i] * 1000) / this.timeScale - (performance.now() - t0); if (due > 1) await budget.sleep(due);
      budget.check(); await this.provider.moveTo({ x: Math.round(pts[i].x * 100) / 100, y: Math.round(pts[i].y * 100) / 100 });
    }
  }
  async click(budget: Budget, button = 0, holdMs = 70, clicks = 1) {
    budget.check(); await this.provider.mouseDown(button, clicks);
    try { await this.wait(budget, holdMs); } finally { await this.provider.mouseUp(button, clicks); }
  }
  /** Replay a cumulative scroll schedule as pixel wheel events. `gain` converts desired page px -> wheel px (calibrated); remainders are carried, never dropped. */
  async scrollPath(budget: Budget, t: ArrayLike<number>, position: ArrayLike<number>, axis: 'x' | 'y', gain = 1) {
    const t0 = performance.now(); let sent = 0;
    for (let i = 1; i < position.length; i++) {
      budget.check(); const due = (t[i] * 1000) / this.timeScale - (performance.now() - t0); if (due > 1) await budget.sleep(due);
      const want = Math.round(position[i] * gain), delta = want - sent; if (delta === 0) continue; sent = want;
      // wheel sign: positive wheel1 scrolls content up on macOS (scrolls view toward top); page 'down' needs negative wheel delta
      await this.provider.scroll(axis === 'x' ? -delta : 0, axis === 'y' ? -delta : 0);
    }
    return { sentWheelPx: sent };
  }
  /** Type text char-by-char following model delays. Calls `guard` before each character (focus verification) and stops at once if it throws. */
  async typeSchedule(budget: Budget, chars: string[], delaysS: number[], guard?: (i: number) => Promise<void>) {
    for (let i = 0; i < chars.length; i++) {
      if (i > 0) await this.wait(budget, delaysS[i] * 1000); budget.check();
      if (guard) await guard(i);
      budget.action(); await this.provider.typeText(chars[i]);
    }
  }
}
