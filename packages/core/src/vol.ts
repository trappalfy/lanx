/** Realized volatility from equally spaced closes: stdev of log returns, annualized. */
export function realizedVol(closes: readonly number[], periodsPerYear: number): number | null {
  if (closes.length < 3) return null;
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1] as number;
    const b = closes[i] as number;
    if (!(a > 0) || !(b > 0)) return null;
    r.push(Math.log(b / a));
  }
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  const v = r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v * periodsPerYear);
}

export const HOURS_PER_YEAR = 24 * 365;

export interface IvStrike {
  K: number;
  iv: number;
}
export interface IvExpiry {
  /** Time to expiry in years. */
  T: number;
  strikes: IvStrike[];
}

/** IV at the strike closest to K. */
export function nearestIv(strikes: readonly IvStrike[], K: number): number | null {
  let best: IvStrike | null = null;
  for (const s of strikes) {
    if (!(s.iv > 0)) continue;
    if (best === null || Math.abs(s.K - K) < Math.abs(best.K - K)) best = s;
  }
  return best === null ? null : best.iv;
}

/**
 * IV for (K, T): nearest strike per expiry, then linear interpolation of total
 * variance between the two neighbouring expiries. Outside the listed range the
 * edge volatility is held flat.
 */
export function interpolateIv(chain: readonly IvExpiry[], K: number, T: number): number | null {
  const pts = chain
    .filter((e) => e.T > 0)
    .map((e) => ({ T: e.T, iv: nearestIv(e.strikes, K) }))
    .filter((p): p is { T: number; iv: number } => p.iv !== null)
    .sort((a, b) => a.T - b.T);
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (!first || !last) return null;
  if (T <= first.T) return first.iv;
  if (T >= last.T) return last.iv;
  const hi = pts.findIndex((p) => p.T >= T);
  const a = pts[hi - 1] as { T: number; iv: number };
  const b = pts[hi] as { T: number; iv: number };
  const w = (T - a.T) / (b.T - a.T);
  const tv = a.iv * a.iv * a.T * (1 - w) + b.iv * b.iv * b.T * w;
  return Math.sqrt(tv / T);
}

/** Pricing volatility: lower bound, then cushion. */
export function pricingVol(base: number, cushion: number, minBase: number): number {
  return Math.max(base, minBase) * cushion;
}
