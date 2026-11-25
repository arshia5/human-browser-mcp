import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AutomationError } from '../core/result.js';
import type { Display, Pt } from '../core/coords.js';
import type { InputProvider, Permissions, UserInputEvent } from './provider.js';

export const NATIVE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'native', 'bin');
export function verifyHelper(path = join(NATIVE_DIR, 'ghi-input')) {
  if (process.platform !== 'darwin') throw new AutomationError('INPUT_ERROR', `Native input is only implemented for macOS (platform: ${process.platform})`);
  if (!existsSync(path)) throw new AutomationError('INPUT_ERROR', `Native helper missing at ${path}; run "npm run build:native"`);
  const shaFile = path + '.sha256';
  if (existsSync(shaFile)) { const want = readFileSync(shaFile, 'utf8').split(/\s+/)[0], got = createHash('sha256').update(readFileSync(path)).digest('hex'); if (want !== got) throw new AutomationError('INPUT_ERROR', 'Native helper sha256 mismatch'); }
  return path;
}
export class NativeProvider implements InputProvider {
  readonly name = 'macos-coregraphics'; readonly simulated = false;
  private proc?: ChildProcessWithoutNullStreams; private seq = 0; private pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void; timer: NodeJS.Timeout }>();
  private listeners = new Set<(e: UserInputEvent) => void>(); private ready?: Promise<void>; exited = false;
  constructor(private path?: string, private timeoutMs = 3000) {}
  async start() {
    if (this.proc) return this.ready;
    const bin = verifyHelper(this.path); this.proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stderr.on('data', (d) => process.stderr.write(`[ghi-input] ${d}`));
    this.proc.on('exit', (code) => { this.exited = true; for (const p of this.pending.values()) { clearTimeout(p.timer); p.rej(new AutomationError('INPUT_ERROR', `native helper exited (${code})`)); } this.pending.clear(); });
    this.proc.on('error', (e) => { this.exited = true; });
    this.ready = new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new AutomationError('INPUT_ERROR', 'native helper did not become ready')), 5000);
      createInterface({ input: this.proc!.stdout }).on('line', (line) => {
        let m: any; try { m = JSON.parse(line); } catch { return; }
        if (m.event === 'ready') { clearTimeout(t); resolve(); }
        else if (m.event === 'user_input') this.listeners.forEach((l) => l({ kind: 'user_input', via: m.via, detail: m }));
        else if (m.event === 'tap_disabled') this.listeners.forEach((l) => l({ kind: 'user_input', via: 'tap_disabled', detail: m }));
        else if (m.event === 'emergency_stop') this.listeners.forEach((l) => l({ kind: 'emergency_stop', via: m.via }));
        else if (m.id !== undefined) { const p = this.pending.get(m.id); if (p) { this.pending.delete(m.id); clearTimeout(p.timer); m.ok ? p.res(m.result) : p.rej(new AutomationError('INPUT_ERROR', String(m.error))); } }
      });
    });
    return this.ready;
  }
  async stop() { if (!this.proc || this.exited) return; try { await this.call('releaseAll'); } catch {} this.proc.stdin.end(); this.proc.kill('SIGTERM'); this.proc = undefined; }
  private call(cmd: string, args: Record<string, unknown> = {}): Promise<any> {
    if (!this.proc || this.exited) return Promise.reject(new AutomationError('INPUT_ERROR', 'native helper not running'));
    const id = ++this.seq;
    return new Promise((res, rej) => {
      const timer = setTimeout(() => { this.pending.delete(id); rej(new AutomationError('INPUT_ERROR', `native helper timeout for ${cmd}`)); }, this.timeoutMs);
      this.pending.set(id, { res, rej, timer }); this.proc!.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n');
    });
  }
  displays() { return this.call('displays').then((r) => r.displays as Display[]); }
  permissions() { return this.call('permissions') as Promise<Permissions>; }
  cursor() { return this.call('cursor') as Promise<Pt>; }
  async moveTo(p: Pt) { await this.call('move', p as any); }
  async mouseDown(button = 0, clicks = 1) { await this.call('mouseDown', { button, clicks }); }
  async mouseUp(button = 0, clicks = 1) { await this.call('mouseUp', { button, clicks }); }
  async scroll(dx: number, dy: number) { await this.call('scroll', { dx, dy }); }
  async typeText(text: string, holdMs = 20) { await this.call('typeText', { text, holdMs }); }
  async key(key: string, modifiers: string[] = [], holdMs = 30) { await this.call('key', { key, modifiers, holdMs }); }
  async releaseAll() { await this.call('releaseAll'); }
  async arm(on: boolean) { await this.call('arm', { on }); }
  state() { return this.call('state') as Promise<{ flags: Record<string, boolean>; keys: Record<string, boolean>; buttons: Record<string, boolean>; helperPressedKeys: number; helperPressedButtons: number }>; }
  windows(owner?: string) { return this.call('windows', { owner }).then((r) => r.windows as any[]); }
  frontmost() { return this.call('frontmost'); }
  activate(pid: number) { return this.call('activate', { pid }); }
  onUserInput(cb: (e: UserInputEvent) => void) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
}
