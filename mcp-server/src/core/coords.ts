import { AutomationError } from './result.js';
export interface Pt { x: number; y: number }
/** Spaces: 'norm' (0..1 of viewport), 'doc' (document CSS px), 'viewport' (CSS px), 'screen' (OS logical points, global, origin = primary top-left, may be negative), 'physical' (device pixels of a display). */
export interface ViewportState { scrollX: number; scrollY: number; width: number; height: number; devicePixelRatio: number }
export interface Display { id: number; x: number; y: number; width: number; height: number; scale: number }   // logical frame + backing scale
/** Per-axis affine map viewport CSS px -> screen logical points: screen = offset + scale * css. */
export interface Calibration { sx: number; sy: number; ox: number; oy: number; residualPx: number; points: number; createdAt: number; window: { x: number; y: number; w: number; h: number }; dpr: number; zoomPrior: number }
export const norm2viewport = (p: Pt, v: ViewportState): Pt => ({ x: p.x * v.width, y: p.y * v.height });
export const viewport2norm = (p: Pt, v: ViewportState): Pt => ({ x: p.x / v.width, y: p.y / v.height });
export const doc2viewport = (p: Pt, v: ViewportState): Pt => ({ x: p.x - v.scrollX, y: p.y - v.scrollY });
export const viewport2doc = (p: Pt, v: ViewportState): Pt => ({ x: p.x + v.scrollX, y: p.y + v.scrollY });
export const inViewport = (p: Pt, v: ViewportState, margin = 0) => p.x >= margin && p.y >= margin && p.x <= v.width - margin && p.y <= v.height - margin;
export function viewport2screen(p: Pt, c: Calibration): Pt { return { x: c.ox + c.sx * p.x, y: c.oy + c.sy * p.y }; }
export function screen2viewport(p: Pt, c: Calibration): Pt { return { x: (p.x - c.ox) / c.sx, y: (p.y - c.oy) / c.sy }; }
export function displayAt(p: Pt, displays: Display[]): Display | undefined { return displays.find((d) => p.x >= d.x && p.y >= d.y && p.x < d.x + d.width && p.y < d.y + d.height); }
export function screen2physical(p: Pt, displays: Display[]): { display: Display; x: number; y: number } {
  const d = displayAt(p, displays); if (!d) throw new AutomationError('COORDINATES_UNRELIABLE', 'Point is outside every display', { p });
  return { display: d, x: (p.x - d.x) * d.scale, y: (p.y - d.y) * d.scale };
}
export function physical2screen(d: Display, px: number, py: number): Pt { return { x: d.x + px / d.scale, y: d.y + py / d.scale }; }
export interface Sample { screen: Pt; client: Pt }
export interface CalibrationOptions { maxResidualPx: number; scalePrior?: number; scaleTolerance: number; minPoints: number }
export const DEFAULT_CAL: CalibrationOptions = { maxResidualPx: 1.5, scaleTolerance: 0.1, minPoints: 3 };
/** Least-squares per-axis fit. Throws CALIBRATION_FAILED when the mapping is unreliable (degenerate points, non-positive scale, large residual, scale far from prior). */
export function fitCalibration(samples: Sample[], meta: { window: Calibration['window']; dpr: number; zoomPrior?: number }, opts: CalibrationOptions = DEFAULT_CAL): Calibration {
  if (samples.length < opts.minPoints) throw new AutomationError('CALIBRATION_FAILED', `Need >= ${opts.minPoints} calibration samples, got ${samples.length}`);
  if (samples.some((s) => ![s.screen.x, s.screen.y, s.client.x, s.client.y].every(Number.isFinite))) throw new AutomationError('CALIBRATION_FAILED', 'Non-finite calibration sample');
  const fit = (xs: number[], ys: number[]) => { // ys(screen) = o + s * xs(client)
    const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
    let sxx = 0, sxy = 0; for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
    if (sxx < 1e-6) throw new AutomationError('CALIBRATION_FAILED', 'Degenerate calibration points (no spread along an axis)');
    const s = sxy / sxx; return { s, o: my - s * mx };
  };
  const fx = fit(samples.map((p) => p.client.x), samples.map((p) => p.screen.x)), fy = fit(samples.map((p) => p.client.y), samples.map((p) => p.screen.y));
  const prior = meta.zoomPrior ?? opts.scalePrior ?? 1;
  for (const [name, s] of [['x', fx.s], ['y', fy.s]] as const) {
    if (!(s > 0)) throw new AutomationError('CALIBRATION_FAILED', `Non-positive ${name} scale ${s}`);
    if (Math.abs(s / prior - 1) > opts.scaleTolerance) throw new AutomationError('CALIBRATION_FAILED', `${name} scale ${s.toFixed(4)} deviates from expected ${prior} by more than ${opts.scaleTolerance * 100}%`);
  }
  let worst = 0; for (const p of samples) { const e = Math.hypot((p.screen.x - fx.o) / fx.s - p.client.x, (p.screen.y - fy.o) / fy.s - p.client.y); worst = Math.max(worst, e); }
  if (worst > opts.maxResidualPx) throw new AutomationError('CALIBRATION_FAILED', `Calibration residual ${worst.toFixed(2)} css px exceeds ${opts.maxResidualPx}`, { residual: worst });
  return { sx: fx.s, sy: fy.s, ox: fx.o, oy: fy.o, residualPx: worst, points: samples.length, createdAt: Date.now(), window: meta.window, dpr: meta.dpr, zoomPrior: prior };
}
/** A calibration is only valid for the window geometry, DPR and displays it was made under. */
export function calibrationValid(c: Calibration | undefined, now: { window: Calibration['window']; dpr: number }, maxAgeMs = 120_000): { ok: boolean; reason?: string } {
  if (!c) return { ok: false, reason: 'not calibrated' };
  if (Date.now() - c.createdAt > maxAgeMs) return { ok: false, reason: 'calibration expired' };
  const w = c.window, n = now.window;
  if (Math.abs(w.x - n.x) > 1 || Math.abs(w.y - n.y) > 1 || Math.abs(w.w - n.w) > 1 || Math.abs(w.h - n.h) > 1) return { ok: false, reason: 'window moved or resized' };
  if (Math.abs(c.dpr - now.dpr) > 1e-6) return { ok: false, reason: 'devicePixelRatio changed (zoom or display change)' };
  return { ok: true };
}
/** Final gate before any real input: point must be inside a display and inside the (visible) viewport, and mapping must be valid. */
export function resolveTarget(viewportPt: Pt, v: ViewportState, c: Calibration | undefined, displays: Display[], now: { window: Calibration['window']; dpr: number }, margin = 1): Pt {
  const ok = calibrationValid(c, now); if (!ok.ok) throw new AutomationError('COORDINATES_UNRELIABLE', `Coordinate mapping unreliable: ${ok.reason}`);
  if (!inViewport(viewportPt, v, margin)) throw new AutomationError('NOT_VISIBLE', 'Target is outside the viewport', { viewportPt });
  const s = viewport2screen(viewportPt, c!); if (!displayAt(s, displays)) throw new AutomationError('COORDINATES_UNRELIABLE', 'Mapped point is outside every display', { s });
  return s;
}
