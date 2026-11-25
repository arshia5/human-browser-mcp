import { AutomationError } from './result.js';
export interface Limits { deadlineMs: number; maxActions: number; maxRetries: number; maxIterations: number; }
export const DEFAULT_LIMITS: Limits = { deadlineMs: 30_000, maxActions: 50, maxRetries: 2, maxIterations: 100 };
/** Execution budget: deadline + cancellation + action/retry/iteration counters. Everything long-running must call check()/tick(). */
export class Budget {
  readonly controller = new AbortController(); private timer: NodeJS.Timeout; private actions = 0; private iterations = 0; private retries = 0;
  readonly startedAt = Date.now(); private expired = false;
  constructor(readonly limits: Limits = DEFAULT_LIMITS, parent?: AbortSignal) {
    if (!(limits.deadlineMs > 0) || !(limits.maxActions >= 0) || !(limits.maxRetries >= 0) || !(limits.maxIterations > 0)) throw new AutomationError('INVALID_ARGUMENT', 'Invalid limits');
    this.timer = setTimeout(() => { this.expired = true; this.controller.abort(new AutomationError('DEADLINE_EXCEEDED', `Deadline of ${limits.deadlineMs}ms exceeded`)); }, limits.deadlineMs);
    this.timer.unref?.();
    if (parent) { if (parent.aborted) this.controller.abort(parent.reason); else parent.addEventListener('abort', () => this.controller.abort(parent.reason), { once: true }); }
  }
  get signal() { return this.controller.signal; }
  get remainingMs() { return Math.max(0, this.limits.deadlineMs - (Date.now() - this.startedAt)); }
  cancel(reason: AutomationError = new AutomationError('CANCELLED', 'Cancelled')) { if (!this.signal.aborted) this.controller.abort(reason); }
  check() { if (this.signal.aborted) { const r = this.signal.reason; throw r instanceof AutomationError ? r : new AutomationError('CANCELLED', String(r ?? 'aborted')); } }
  action() { this.check(); if (++this.actions > this.limits.maxActions) throw new AutomationError('MAX_ACTIONS_EXCEEDED', `Action limit ${this.limits.maxActions} reached`); }
  tick() { this.check(); if (++this.iterations > this.limits.maxIterations) throw new AutomationError('MAX_ACTIONS_EXCEEDED', `Iteration limit ${this.limits.maxIterations} reached`); }
  retry() { this.check(); if (++this.retries > this.limits.maxRetries) throw new AutomationError('MAX_RETRIES_EXCEEDED', `Retry limit ${this.limits.maxRetries} reached`); }
  get counters() { return { actions: this.actions, iterations: this.iterations, retries: this.retries, expired: this.expired }; }
  dispose() { clearTimeout(this.timer); }
  /** Sleep that wakes immediately on cancel/deadline. */
  sleep(ms: number): Promise<void> {
    return new Promise((res, rej) => {
      if (this.signal.aborted) return rej(this.signal.reason);
      const t = setTimeout(() => { this.signal.removeEventListener('abort', on); res(); }, Math.max(0, ms));
      const on = () => { clearTimeout(t); rej(this.signal.reason instanceof AutomationError ? this.signal.reason : new AutomationError('CANCELLED', 'Cancelled')); };
      this.signal.addEventListener('abort', on, { once: true });
    });
  }
  /** Race a promise against the budget (best-effort: the underlying work is abandoned, not killed). */
  async guard<T>(p: Promise<T>): Promise<T> {
    this.check();
    return new Promise<T>((res, rej) => {
      const on = () => rej(this.signal.reason instanceof AutomationError ? this.signal.reason : new AutomationError('CANCELLED', 'Cancelled'));
      this.signal.addEventListener('abort', on, { once: true });
      p.then((v) => { this.signal.removeEventListener('abort', on); res(v); }, (e) => { this.signal.removeEventListener('abort', on); rej(e); });
    });
  }
}
/** Retry only for idempotent operations. Destructive/non-idempotent callers pass idempotent=false and get exactly one attempt. */
export async function withRetry<T>(budget: Budget, idempotent: boolean, fn: (attempt: number) => Promise<T>, retryable: (e: unknown) => boolean): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(attempt); } catch (e) {
      if (!idempotent || !retryable(e)) throw e;
      if (attempt >= budget.limits.maxRetries) throw new AutomationError('MAX_RETRIES_EXCEEDED', `Gave up after ${attempt + 1} attempts: ${e instanceof Error ? e.message : String(e)}`, { lastError: e instanceof Error ? e.message : String(e) });
      budget.retry(); await budget.sleep(50 * 2 ** attempt);
    }
  }
}
