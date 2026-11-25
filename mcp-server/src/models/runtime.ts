import * as ort from 'onnxruntime-node';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pchip } from './pchip.js';
import { Rng, seededRng } from './rng.js';

export const MODELS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'models');
const sha256 = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

export interface MouseSchedule { t: Float64Array; x: Float64Array; y: Float64Array; metadata: { durationS: number; boundsConstrained: boolean; extrapolatedDistance: boolean; zeroMovement: boolean; residualScale?: number } }
export interface ScrollSchedule { t: Float64Array; position: Float64Array; boutCount: number; durationS: number; horizontalTransferUnvalidated: boolean }
export interface TypingSchedule { delaysS: number[]; fallbackIndices: number[]; warnings: string[]; style: { index: number; logMean: number; logScale: number } }

export class ModelIntegrityError extends Error { code = 'MODEL_INTEGRITY'; }

export class InteractionModels {
  private constructor(private mouseS: ort.InferenceSession, private scrollS: ort.InferenceSession, private typingS: ort.InferenceSession,
    readonly manifest: any, private reg: any, private styles: number[][]) {}
  static async load(dir = MODELS_DIR): Promise<InteractionModels> {
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    const check = (file: string, expected: string) => { const got = sha256(join(dir, file)); if (got !== expected) throw new ModelIntegrityError(`${file}: sha256 mismatch (expected ${expected}, got ${got})`); };
    for (const k of ['mouse', 'scroll', 'typing']) check(manifest.models[k].file, manifest.models[k].sha256);
    check('typing_styles.json', manifest.models.typing.styles_sha256); check('registry.json', manifest.registry_sha256);
    const opts: ort.InferenceSession.SessionOptions = { executionProviders: ['cpu'], graphOptimizationLevel: 'all' };
    const [m, s, t] = await Promise.all(['mouse', 'scroll', 'typing'].map((k) => ort.InferenceSession.create(join(dir, manifest.models[k].file), opts)));
    const reg = JSON.parse(readFileSync(join(dir, 'registry.json'), 'utf8'));
    const styles = JSON.parse(readFileSync(join(dir, 'typing_styles.json'), 'utf8')).styles;
    return new InteractionModels(m, s, t, manifest, reg, styles);
  }
  /** Run a kernel sampler with explicit draws (used by parity tests and by production sampling). */
  async kernel(kind: 'mouse' | 'scroll', cond: number[][], u: number[], j: number[], alpha: number[]): Promise<Float32Array[]> {
    const sess = kind === 'mouse' ? this.mouseS : this.scrollS; const n = cond.length, k = cond[0].length;
    const out = await sess.run({ cond: new ort.Tensor('float32', Float32Array.from(cond.flat()), [n, k]), u_choice: new ort.Tensor('float32', Float32Array.from(u), [n]),
      j_pick: new ort.Tensor('int64', BigInt64Array.from(j.map(BigInt)), [n]), alpha: new ort.Tensor('float32', Float32Array.from(alpha), [n]) });
    const t = out.trajectory; const w = t.dims[1]; const data = t.data as Float32Array;
    return Array.from({ length: n }, (_, r) => data.slice(r * w, (r + 1) * w));
  }
  private draws(n: number, kind: 'mouse' | 'scroll', rng: Rng) {
    const blend = kind === 'mouse' ? 0.03 : 0.03;
    return { u: Array.from({ length: n }, () => rng.random()), j: Array.from({ length: n }, () => rng.integers(12)), alpha: Array.from({ length: n }, () => rng.uniform(0.01, blend)) };
  }
  private static inside(xs: Float64Array, ys: Float64Array, w: number, h: number) { for (let i = 0; i < xs.length; i++) if (xs[i] < 0 || ys[i] < 0 || xs[i] > w - 1 || ys[i] > h - 1) return false; return true; }
  private static times(duration: number, rate: number): Float64Array {
    if (!Number.isFinite(rate) || rate < 20 || rate > 1000) throw new RangeError('sample_rate_hz must be in [20,1000]');
    const n = Math.max(3, Math.ceil(duration * rate) + 1); return Float64Array.from({ length: n }, (_, i) => (duration * i) / (n - 1));
  }
  /** Mouse path in the same coordinate space as start/end (caller supplies absolute logical screen coordinates). */
  async mouse(start: [number, number], end: [number, number], opts: { screen?: [number, number]; seed?: number; rate?: number; rng?: Rng } = {}): Promise<MouseSchedule> {
    if (![...start, ...end].every(Number.isFinite)) throw new RangeError('start/end must be finite');
    const rate = opts.rate ?? 120, rng = opts.rng ?? seededRng(opts.seed), scr = opts.screen;
    if (scr && (scr[0] < 2 || scr[1] < 2)) throw new RangeError('screen must be >= 2');
    if (scr && ![start, end].every(([x, y]) => x >= 0 && y >= 0 && x <= scr[0] - 1 && y <= scr[1] - 1)) throw new RangeError('Endpoints lie outside the screen');
    const dx = end[0] - start[0], dy = end[1] - start[1], dist = Math.hypot(dx, dy);
    if (dist === 0) return { t: Float64Array.of(0), x: Float64Array.of(start[0]), y: Float64Array.of(start[1]), metadata: { durationS: 0, boundsConstrained: false, extrapolatedDistance: false, zeroMovement: true } };
    const ax = dx / dist, ay = dy / dist, bx = -ay, by = ax, ts = this.reg.mouse.time_scale as number, [dmin, dmax] = this.reg.mouse.supported_training_distance_px as number[];
    const count = scr ? 16 : 1, d = this.draws(count, 'mouse', rng);
    const rows = await this.kernel('mouse', Array(count).fill([Math.log(dist), ax, ay]), d.u, d.j, d.alpha);
    let sel: { t: Float64Array; x: Float64Array; y: Float64Array } | undefined;
    for (const row of rows) {
      const T = Math.exp(Math.min(Math.max(row[124] + Math.log(ts), Math.log(0.06)), Math.log(5)));
      const u = Float64Array.from({ length: 64 }, (_, i) => i / 63), px = new Float64Array(64), py = new Float64Array(64);
      for (let i = 0; i < 64; i++) { let l0 = u[i], l1 = 0; if (i > 0 && i < 63) { l0 += row[(i - 1) * 2]; l1 = row[(i - 1) * 2 + 1]; } px[i] = start[0] + dist * (l0 * ax + l1 * bx); py[i] = start[1] + dist * (l0 * ay + l1 * by); }
      const knots = u.map((v) => v * T), t = InteractionModels.times(T, rate), x = pchip(knots, px, t), y = pchip(knots, py, t);
      x[0] = start[0]; y[0] = start[1]; x[x.length - 1] = end[0]; y[y.length - 1] = end[1];
      sel = { t, x, y }; if (!scr || InteractionModels.inside(x, y, scr[0], scr[1])) break;
    }
    let { t, x, y } = sel!; let constrained = false, residualScale: number | undefined;
    if (scr && !InteractionModels.inside(x, y, scr[0], scr[1])) {
      let factor = 1; const T = t[t.length - 1];
      const bx_ = new Float64Array(t.length), by_ = new Float64Array(t.length);
      for (let i = 0; i < t.length; i++) { const p = t[i] / T, pr = Math.min(Math.max(10 * p ** 3 - 15 * p ** 4 + 6 * p ** 5, 0), 1); bx_[i] = start[0] + pr * dx; by_[i] = start[1] + pr * dy; }
      const lim = [scr[0] - 1, scr[1] - 1];
      for (let i = 0; i < t.length; i++) for (const [r, b, L] of [[x[i] - bx_[i], bx_[i], lim[0]], [y[i] - by_[i], by_[i], lim[1]]] as const) {
        if (r > 1e-10) factor = Math.min(factor, (L - b) / r); else if (r < -1e-10) factor = Math.min(factor, -b / r);
      }
      factor = Math.max(0, factor); if (factor < 1) factor *= 0.999;
      x = x.map((v, i) => bx_[i] + factor * (v - bx_[i])); y = y.map((v, i) => by_[i] + factor * (v - by_[i]));
      x[0] = start[0]; y[0] = start[1]; x[x.length - 1] = end[0]; y[y.length - 1] = end[1]; constrained = true; residualScale = factor;
    }
    return { t, x, y, metadata: { durationS: t[t.length - 1], boundsConstrained: constrained, extrapolatedDistance: dist < dmin || dist > dmax, zeroMovement: false, residualScale } };
  }
  async scroll(amount: number, opts: { direction?: 'up' | 'down' | 'left' | 'right'; seed?: number; rate?: number; rng?: Rng } = {}): Promise<ScrollSchedule> {
    if (!Number.isFinite(amount)) throw new RangeError('amount must be finite');
    const rate = opts.rate ?? 120, rng = opts.rng ?? seededRng(opts.seed); let horizontal = false;
    if (opts.direction) { if (amount < 0) throw new RangeError('Use a nonnegative amount with direction'); horizontal = opts.direction === 'left' || opts.direction === 'right'; if (opts.direction === 'up' || opts.direction === 'left') amount = -amount; }
    if (amount === 0) return { t: Float64Array.of(0), position: Float64Array.of(0), boutCount: 0, durationS: 0, horizontalTransferUnvalidated: horizontal };
    const maxBout = this.reg.scroll.max_bout_px as number, count = Math.max(1, Math.ceil(Math.abs(amount) / maxBout));
    if (count > 10000) throw new RangeError('Request exceeds 10000 modeled scroll bouts');
    const pieces = Array(count).fill(amount / count); pieces[count - 1] = amount - pieces.slice(0, -1).reduce((a, b) => a + b, 0);
    const d = this.draws(count, 'scroll', rng), rows = await this.kernel('scroll', pieces.map((p) => [Math.log(Math.abs(p)), Math.sign(p)]), d.u, d.j, d.alpha);
    const gaps = this.reg.scroll.inter_bout_gaps_s as number[]; const T: number[] = [], P: number[] = []; let ot = 0, op = 0;
    rows.forEach((row, i) => {
      const dur = Math.exp(Math.min(Math.max(row[63] + Math.log(this.reg.scroll.time_scale), Math.log(0.06)), Math.log(5)));
      const logits = Array.from(row.slice(0, 63)), mx = Math.max(...logits), w = logits.map((l) => Math.exp(l - mx)), sw = w.reduce((a, b) => a + b, 0);
      const cum = [0]; w.forEach((v) => cum.push(cum[cum.length - 1] + v / sw)); const cumulative = cum.map((c) => c * pieces[i]); cumulative[63] = pieces[i];
      const t = InteractionModels.times(dur, rate), p = pchip(Float64Array.from({ length: 64 }, (_, k) => (dur * k) / 63), cumulative, t);
      for (let k = i === 0 ? 0 : 1; k < t.length; k++) { T.push(t[k] + ot); P.push(p[k] + op); }
      ot += dur; op += pieces[i];
      if (i < count - 1) { const gap = gaps[rng.integers(gaps.length)], steps = Math.max(1, Math.ceil(gap * rate)); for (let k = 1; k <= steps; k++) { T.push(ot + (k * gap) / steps); P.push(op); } ot += gap; }
    });
    P[P.length - 1] = amount;
    return { t: Float64Array.from(T), position: Float64Array.from(P), boutCount: count, durationS: T[T.length - 1], horizontalTransferUnvalidated: horizontal };
  }
  /** Per-character keydown delays (seconds). Characters outside printable ASCII are NOT covered by the model: they get an explicit fallback timing + warning. */
  async typing(text: string, opts: { seed?: number; styleIndex?: number; rng?: Rng } = {}): Promise<TypingSchedule> {
    const rng = opts.rng ?? seededRng(opts.seed), chars = Array.from(text);
    const idx = opts.styleIndex ?? rng.integers(this.styles.length); const [mean, scale] = this.styles[idx];
    const style = { index: idx, logMean: mean, logScale: scale };
    if (chars.length === 0) return { delaysS: [], fallbackIndices: [], warnings: [], style };
    const supported = (c: string) => c.length === 1 && c.charCodeAt(0) >= 32 && c.charCodeAt(0) <= 126;
    const L = Math.max(1, chars.length - 1), pairs = new BigInt64Array(L * 2).fill(1n);
    for (let i = 0; i < chars.length - 1; i++) if (supported(chars[i]) && supported(chars[i + 1])) { pairs[2 * i] = BigInt(chars[i].charCodeAt(0) - 31); pairs[2 * i + 1] = BigInt(chars[i + 1].charCodeAt(0) - 31); }
    const o = await this.typingS.run({ pairs: new ort.Tensor('int64', pairs, [1, L, 2]) });
    const logw = o.logw.data as Float32Array, mu = o.mu.data as Float32Array, sd = o.sd.data as Float32Array, phi = o.phi.data as Float32Array, K = (o.mu.dims[2] as number);
    const draws: Array<[number, number]> = Array.from({ length: Math.max(0, chars.length - 1) }, () => [rng.random(), rng.normal()]);
    return { ...this.ar(chars, supported, logw, mu, sd, phi, K, draws, mean, scale), style };
  }
  /** Deterministic AR step given recorded draws (exposed for fixture parity). */
  ar(chars: string[], supported: (c: string) => boolean, logw: Float32Array, mu: Float32Array, sd: Float32Array, phi: Float32Array, K: number, draws: Array<[number, number]>, mean: number, scale: number) {
    const out = [0], fallback: number[] = []; let prev = mean; const lo = Math.log(0.005), hi = Math.log(10);
    for (let i = 0; i < chars.length - 1; i++) {
      const [u, z] = draws[i]; let cur: number;
      if (supported(chars[i]) && supported(chars[i + 1])) {
        const w = Array.from({ length: K }, (_, k) => Math.exp(logw[i * K + k])), sw = w.reduce((a, b) => a + b, 0); let acc = 0, k = 0;
        for (; k < K - 1; k++) { acc += w[k] / sw; if (u <= acc) break; }
        cur = mean + scale * mu[i * K + k] + phi[i * K + k] * (prev - mean) + scale * sd[i * K + k] * z;
      } else { fallback.push(i + 1); cur = mean + scale * z; }
      prev = Math.min(Math.max(cur, lo), hi); out.push(Math.exp(prev));
    }
    const warnings = fallback.length ? [`${fallback.length} character transition(s) involve characters outside printable ASCII; timing for these is a non-model fallback (style lognormal), not the validated typing model`] : [];
    return { delaysS: out, fallbackIndices: fallback, warnings };
  }
  async benchmark(iterations = 20) {
    const time = async (f: () => Promise<unknown>) => { const ts: number[] = []; for (let i = 0; i < iterations; i++) { const t0 = performance.now(); await f(); ts.push(performance.now() - t0); } ts.sort((a, b) => a - b); return { p50Ms: ts[Math.floor(ts.length / 2)], p95Ms: ts[Math.floor(ts.length * 0.95)] }; };
    const rss0 = process.memoryUsage().rss;
    const r = { mouse: await time(() => this.mouse([100, 100], [800, 500], { screen: [1920, 1080], seed: 1 })), scroll: await time(() => this.scroll(800, { direction: 'down', seed: 1 })), typing: await time(() => this.typing('The quick brown fox jumps over the lazy dog.', { seed: 1 })) };
    return { ...r, rssMiB: process.memoryUsage().rss / 2 ** 20, rssDeltaMiB: (process.memoryUsage().rss - rss0) / 2 ** 20 };
  }
  status() { return Object.fromEntries(Object.entries(this.manifest.models).map(([k, v]: [string, any]) => [k, { file: v.file, version: v.version, sha256: v.sha256, verified: true, parity: v.parity }])); }
}
