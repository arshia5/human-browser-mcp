import { AutomationError } from './result.js';
/** FIFO mutex serializing all native input. cancelAll() rejects queued waiters; the holder is expected to observe its Budget signal. */
export class InputMutex {
  private queue: Array<{ resolve: (release: () => void) => void; reject: (e: unknown) => void; signal?: AbortSignal; onAbort?: () => void }> = []; private held = false;
  get pending() { return this.queue.length; } get locked() { return this.held; }
  acquire(signal?: AbortSignal, maxQueue = 16): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(new AutomationError('CANCELLED', 'Cancelled before acquiring input'));
    if (this.queue.length >= maxQueue) return Promise.reject(new AutomationError('BUSY', 'Input queue is full'));
    return new Promise((resolve, reject) => {
      const w: (typeof this.queue)[number] = { resolve, reject, signal };
      if (signal) { w.onAbort = () => { const i = this.queue.indexOf(w); if (i >= 0) { this.queue.splice(i, 1); reject(new AutomationError('CANCELLED', 'Cancelled while queued')); } }; signal.addEventListener('abort', w.onAbort, { once: true }); }
      this.queue.push(w); this.pump();
    });
  }
  private pump() {
    if (this.held) return; const w = this.queue.shift(); if (!w) return;
    if (w.onAbort) w.signal?.removeEventListener('abort', w.onAbort);
    this.held = true; let released = false;
    w.resolve(() => { if (released) return; released = true; this.held = false; this.pump(); });
  }
  cancelAll(reason = 'Cancelled') { const q = this.queue.splice(0); for (const w of q) { if (w.onAbort) w.signal?.removeEventListener('abort', w.onAbort); w.reject(new AutomationError('CANCELLED', reason)); } return q.length; }
  async run<T>(signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> { const release = await this.acquire(signal); try { return await fn(); } finally { release(); } }
}
