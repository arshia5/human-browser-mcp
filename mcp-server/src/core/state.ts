import { AutomationError } from './result.js';
export type ExecState = 'IDLE' | 'OBSERVING' | 'RESOLVING' | 'VALIDATING' | 'EXECUTING' | 'VERIFYING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'DISCONNECTED';
const T: Record<ExecState, ExecState[]> = {
  IDLE: ['OBSERVING', 'CANCELLED', 'DISCONNECTED'],
  OBSERVING: ['RESOLVING', 'FAILED', 'CANCELLED', 'DISCONNECTED', 'COMPLETED'],
  RESOLVING: ['VALIDATING', 'FAILED', 'CANCELLED', 'DISCONNECTED'],
  VALIDATING: ['EXECUTING', 'OBSERVING', 'FAILED', 'CANCELLED', 'DISCONNECTED'],
  EXECUTING: ['VERIFYING', 'FAILED', 'CANCELLED', 'DISCONNECTED'],
  VERIFYING: ['COMPLETED', 'FAILED', 'CANCELLED', 'DISCONNECTED', 'OBSERVING'],
  COMPLETED: ['IDLE', 'OBSERVING', 'CANCELLED', 'DISCONNECTED'],
  FAILED: ['IDLE', 'OBSERVING', 'CANCELLED', 'DISCONNECTED'],
  CANCELLED: ['IDLE'],           // only explicit resume leaves CANCELLED (see Orchestrator.resume)
  DISCONNECTED: ['IDLE'],
};
export class StateMachine {
  private s: ExecState = 'IDLE'; readonly history: Array<{ at: number; from: ExecState; to: ExecState }> = [];
  get state() { return this.s; }
  to(next: ExecState) {
    if (next === this.s) return;
    if (!T[this.s].includes(next)) throw new AutomationError('INTERNAL', `Illegal transition ${this.s} -> ${next}`);
    this.history.push({ at: Date.now(), from: this.s, to: next }); if (this.history.length > 200) this.history.shift(); this.s = next;
  }
  /** Terminal-state helper used for cleanup: always succeeds towards CANCELLED/DISCONNECTED. */
  force(next: 'CANCELLED' | 'DISCONNECTED' | 'FAILED') { if (this.s !== next) { this.history.push({ at: Date.now(), from: this.s, to: next }); this.s = next; } }
  get terminal() { return ['COMPLETED', 'FAILED', 'CANCELLED', 'DISCONNECTED'].includes(this.s); }
}
