import type { Display, Pt } from '../core/coords.js';
import type { InputProvider, Permissions, UserInputEvent } from './provider.js';
export type SimEvent = { type: 'move'; p: Pt } | { type: 'down' | 'up'; button: number; at: Pt } | { type: 'scroll'; dx: number; dy: number } | { type: 'text'; text: string } | { type: 'key'; key: string; modifiers: string[] } | { type: 'releaseAll' };
/** Controlled simulation: records events, never touches the OS. A sink lets tests route events into a simulated world; injectUser() simulates physical interference. */
export class SimulationProvider implements InputProvider {
  /** test hook: what 'bringing the browser to the front' does in the simulated OS */ onActivate?: (pid: number) => void; activations: number[] = []; async activate(pid: number) { this.activations.push(pid); this.onActivate?.(pid); return { activated: true }; }
  readonly name = 'simulation'; readonly simulated = true; events: SimEvent[] = []; pos: Pt = { x: 0, y: 0 }; buttons = new Set<number>();
  private listeners = new Set<(e: UserInputEvent) => void>(); started = false; armed = false; eventTap = true; accessibility = true; failNext?: Error; latencyMs = 0;
  constructor(public disp: Display[] = [{ id: 0, x: 0, y: 0, width: 1512, height: 982, scale: 2 }], public sink?: (e: SimEvent) => void | Promise<void>) {}
  async start() { this.started = true; } async stop() { this.started = false; await this.releaseAll(); }
  async displays() { return this.disp; }
  async permissions(): Promise<Permissions> { return { accessibility: this.accessibility, inputMonitoring: this.eventTap, postEvent: true, eventTap: this.eventTap, note: 'simulation' }; }
  async cursor() { return { ...this.pos }; }
  private async rec(e: SimEvent) { if (!this.started) throw new Error('sim provider not started'); if (this.failNext) { const f = this.failNext; this.failNext = undefined; throw f; } if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs)); this.events.push(e); await this.sink?.(e); }
  async moveTo(p: Pt) { await this.rec({ type: 'move', p }); this.pos = { ...p }; }
  async mouseDown(button = 0) { await this.rec({ type: 'down', button, at: this.pos }); this.buttons.add(button); }
  async mouseUp(button = 0) { await this.rec({ type: 'up', button, at: this.pos }); this.buttons.delete(button); }
  async scroll(dx: number, dy: number) { await this.rec({ type: 'scroll', dx, dy }); }
  async typeText(text: string) { await this.rec({ type: 'text', text }); }
  async key(key: string, modifiers: string[] = []) { await this.rec({ type: 'key', key, modifiers }); }
  async releaseAll() { for (const b of [...this.buttons]) this.events.push({ type: 'up', button: b, at: this.pos }); this.buttons.clear(); this.events.push({ type: 'releaseAll' }); }
  async arm(on: boolean) { this.armed = on; }
  onUserInput(cb: (e: UserInputEvent) => void) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  /** Test hook: pretend the human moved the mouse / pressed the emergency stop. */
  injectUser(kind: 'user_input' | 'emergency_stop' = 'user_input') { this.listeners.forEach((l) => l({ kind, via: 'simulation' })); }
}
