/** Port of scipy.interpolate.PchipInterpolator (Fritsch–Carlson, scipy edge rule). */
function sign(v: number): number { return v > 0 ? 1 : v < 0 ? -1 : 0; }
function edge(h0: number, h1: number, m0: number, m1: number): number {
  let d = ((2 * h0 + h1) * m0 - h0 * m1) / (h0 + h1);
  if (sign(d) !== sign(m0)) d = 0;
  else if (sign(m0) !== sign(m1) && Math.abs(d) > 3 * Math.abs(m0)) d = 3 * m0;
  return d;
}
export function pchipDerivatives(x: ArrayLike<number>, y: ArrayLike<number>): Float64Array {
  const n = x.length;
  if (n < 2) throw new Error('pchip needs >= 2 points');
  const h = new Float64Array(n - 1), m = new Float64Array(n - 1), d = new Float64Array(n);
  for (let i = 0; i < n - 1; i++) {
    h[i] = x[i + 1] - x[i];
    if (!(h[i] > 0)) throw new Error('pchip x must be strictly increasing');
    m[i] = (y[i + 1] - y[i]) / h[i];
  }
  if (n === 2) { d[0] = d[1] = m[0]; return d; }
  for (let k = 1; k < n - 1; k++) {
    if (sign(m[k - 1]) * sign(m[k]) > 0) {
      const w1 = 2 * h[k] + h[k - 1], w2 = h[k] + 2 * h[k - 1];
      d[k] = (w1 + w2) / (w1 / m[k - 1] + w2 / m[k]);
    }
  }
  d[0] = edge(h[0], h[1], m[0], m[1]);
  d[n - 1] = edge(h[n - 2], h[n - 3], m[n - 2], m[n - 3]);
  return d;
}
export function pchip(x: ArrayLike<number>, y: ArrayLike<number>, q: ArrayLike<number>): Float64Array {
  const d = pchipDerivatives(x, y), n = x.length, out = new Float64Array(q.length);
  let k = 0;
  for (let i = 0; i < q.length; i++) {
    const t = q[i];
    k = 0;
    // binary search (queries are mostly monotone but keep it general and bounded)
    let lo = 0, hi = n - 2;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (x[mid] <= t) lo = mid; else hi = mid - 1; }
    k = lo;
    const h = x[k + 1] - x[k], s = (t - x[k]) / h, s2 = s * s, s3 = s2 * s;
    out[i] = (2 * s3 - 3 * s2 + 1) * y[k] + (s3 - 2 * s2 + s) * h * d[k] + (-2 * s3 + 3 * s2) * y[k + 1] + (s3 - s2) * h * d[k + 1];
  }
  return out;
}
