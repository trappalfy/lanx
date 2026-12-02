import { describe, expect, it } from 'vitest';
import { breakevens, callPrice, d1d2, hedgeTarget, normCdf, optionSize, pricingVol, putPrice, unitPrice, type Kind } from '../src';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

// Brief section 3.4: BTC, S = K = 100 000, T = 7/365, base vol 0.50, cushion 1.20, B = $100.
const sigma = pricingVol(0.5, 1.2, 0.15);
const i = { S: 100_000, K: 100_000, T: 7 / 365, sigma };
const B = 100;

// Independent reference: Simpson integration of the normal density, so the expected
// numbers do not come from the code under test.
function cdfRef(x: number): number {
  const n = 20_000;
  const h = x / n;
  const f = (t: number) => Math.exp(-0.5 * t * t) / Math.sqrt(2 * Math.PI);
  let s = f(0) + f(x);
  for (let k = 1; k < n; k++) s += (k % 2 ? 4 : 2) * f(k * h);
  return 0.5 + (s * h) / 3;
}

describe('brief example 3.4', () => {
  it('sigma, d1 and N(d1)', () => {
    expect(sigma).toBeCloseTo(0.6, 12);
    const { d1 } = d1d2(i);
    expect(d1).toBeCloseTo(0.041545, 6);
    expect(normCdf(d1)).toBeCloseTo(0.516569, 6);
  });

  it('matches an independent reference within 1e-6 relative', () => {
    const sd = 0.6 * Math.sqrt(7 / 365);
    const C = 100_000 * (cdfRef(sd / 2) - cdfRef(-sd / 2));
    const N1 = cdfRef(sd / 2);
    const cases: [Kind, number, number][] = [
      ['up', C, (B / C) * N1],
      ['down', C, -(B / C) * (1 - N1)],
      ['both', 2 * C, (B / (2 * C)) * (2 * N1 - 1)],
    ];
    for (const [kind, unit, hedge] of cases) {
      const p = unitPrice(kind, i);
      expect(rel(p, unit)).toBeLessThan(1e-6);
      const q = optionSize(B, p);
      expect(rel(q, B / unit)).toBeLessThan(1e-6);
      expect(rel(hedgeTarget(kind, q, i), hedge)).toBeLessThan(1e-6);
    }
  });

  it.each([
    ['up', 3313.9, 0.030176, 3017.6, 30.2, 0.015588, 1558.8, [103_313.9]],
    ['down', 3313.9, 0.030176, 3017.6, 30.2, -0.014588, -1458.8, [96_686.1]],
    ['both', 6627.79, 0.015088, 1508.8, 15.1, 0.0005, 50.0, [93_372.2, 106_627.8]],
  ] as [Kind, number, number, number, number, number, number, number[]][])(
    '%s prints the table in the brief',
    (kind, unit, q, notional, x, hedge, hedgeUsd, be) => {
      const p = unitPrice(kind, i);
      const size = optionSize(B, p);
      expect(p.toFixed(2)).toBe(unit.toFixed(2));
      expect(size.toFixed(6)).toBe(q.toFixed(6));
      expect((size * i.S).toFixed(1)).toBe(notional.toFixed(1));
      expect(((size * i.S) / B).toFixed(1)).toBe(x.toFixed(1));
      const h = hedgeTarget(kind, size, i);
      expect(h.toFixed(6)).toBe(hedge.toFixed(6));
      expect((h * i.S).toFixed(1)).toBe(hedgeUsd.toFixed(1));
      expect(breakevens(kind, size, i.K, B).map((v) => v.toFixed(1))).toEqual(be.map((v) => v.toFixed(1)));
    },
  );

  it('call equals put at the money', () => {
    expect(rel(callPrice(i), putPrice(i))).toBeLessThan(1e-9);
  });
});
