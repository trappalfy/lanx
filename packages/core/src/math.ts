/** Standard normal density. */
export function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/**
 * Standard normal CDF, double precision (Hart 1968, as published by G. West, 2005).
 * Absolute error is below 1e-15 over the whole range.
 */
export function normCdf(x: number): number {
  if (Number.isNaN(x)) return NaN;
  const z = Math.abs(x);
  let p: number;
  if (z > 37) {
    p = 0;
  } else {
    const e = Math.exp((-z * z) / 2);
    if (z < 7.07106781186547) {
      let n = 3.52624965998911e-2 * z + 0.700383064443688;
      n = n * z + 6.37396220353165;
      n = n * z + 33.912866078383;
      n = n * z + 112.079291497871;
      n = n * z + 221.213596169931;
      n = n * z + 220.206867912376;
      let d = 8.83883476483184e-2 * z + 1.75566716318264;
      d = d * z + 16.064177579207;
      d = d * z + 86.7807322029461;
      d = d * z + 296.564248779674;
      d = d * z + 637.333633378831;
      d = d * z + 793.826512519948;
      d = d * z + 440.413735824752;
      p = (e * n) / d;
    } else {
      let b = z + 0.65;
      b = z + 4 / b;
      b = z + 3 / b;
      b = z + 2 / b;
      b = z + 1 / b;
      p = e / (b * 2.506628274631);
    }
  }
  return x > 0 ? 1 - p : p;
}

export interface BsInput {
  /** Mark price. */
  S: number;
  /** Strike. */
  K: number;
  /** Time to expiry in years. */
  T: number;
  /** Volatility used for pricing (cushion already applied). */
  sigma: number;
}

/** d1 and d2. At expiry (or zero vol) they go to the sign of moneyness. */
export function d1d2({ S, K, T, sigma }: BsInput): { d1: number; d2: number } {
  const sd = sigma * Math.sqrt(Math.max(T, 0));
  if (!(sd > 0)) {
    const s = S > K ? Infinity : S < K ? -Infinity : 0;
    return { d1: s, d2: s };
  }
  const d1 = (Math.log(S / K) + (sd * sd) / 2) / sd;
  return { d1, d2: d1 - sd };
}

/** Black-Scholes call, r = 0. */
export function callPrice(i: BsInput): number {
  const { d1, d2 } = d1d2(i);
  if (!Number.isFinite(d1) || (d1 === 0 && d2 === 0)) return Math.max(i.S - i.K, 0);
  return Math.max(i.S * normCdf(d1) - i.K * normCdf(d2), 0);
}

/** Black-Scholes put, r = 0. */
export function putPrice(i: BsInput): number {
  const { d1, d2 } = d1d2(i);
  if (!Number.isFinite(d1) || (d1 === 0 && d2 === 0)) return Math.max(i.K - i.S, 0);
  return Math.max(i.K * normCdf(-d2) - i.S * normCdf(-d1), 0);
}

export const MS_PER_YEAR = 365 * 24 * 60 * 60 * 1000;

/** Milliseconds between two instants expressed in years, never negative. */
export function yearsBetween(fromMs: number, toMs: number): number {
  return Math.max(0, toMs - fromMs) / MS_PER_YEAR;
}
