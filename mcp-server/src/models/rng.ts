export interface Rng { random(): number; normal(): number; integers(n: number): number; uniform(a: number, b: number): number; }
/** Seeded PRNG (mulberry32 + Box-Muller). NOT bit-compatible with numpy; seeds are reproducible within this runtime only. */
export function seededRng(seed?: number): Rng {
  let s = (seed === undefined ? (Math.random() * 2 ** 32) >>> 0 : seed >>> 0) || 1;
  const random = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const normal = () => { let u = 0; while (u === 0) u = random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random()); };
  return { random, normal, integers: (n) => Math.floor(random() * n), uniform: (a, b) => a + (b - a) * random() };
}
