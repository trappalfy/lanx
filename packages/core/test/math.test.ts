import { describe, expect, it } from 'vitest';
import { callPrice, d1d2, hedgeTarget, normCdf, normPdf, payoff, payoffCurve, putPrice, unitPrice, yearsBetween, MS_PER_YEAR } from '../src';

describe('normal distribution', () => {
  it('known values', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 15);
    expect(normCdf(1)).toBeCloseTo(0.8413447460685429, 14);
    expect(normCdf(-1.96)).toBeCloseTo(0.024997895148220435, 14);
    expect(normCdf(-8)).toBeCloseTo(6.220960574271785e-16, 22);
    expect(normCdf(40)).toBe(1);
    expect(normCdf(-40)).toBe(0);
    expect(normCdf(Infinity)).toBe(1);
    expect(normCdf(-Infinity)).toBe(0);
    expect(normCdf(NaN)).toBeNaN();
    expect(normPdf(0)).toBeCloseTo(0.3989422804014327, 15);
  });
});

describe('Black-Scholes', () => {
  it('put-call parity, C - P = S - K', () => {
    for (const S of [50, 95, 100, 105, 200])
      for (const K of [90, 100, 110])
        for (const T of [1 / 365, 7 / 365, 30 / 365, 1])
          for (const sigma of [0.1, 0.5, 1.5]) {
            const i = { S, K, T, sigma };
            expect(callPrice(i) - putPrice(i)).toBeCloseTo(S - K, 8);
          }
  });

  it('is monotone in vol and time', () => {
    for (const kind of ['up', 'down', 'both'] as const) {
      let prev = 0;
      for (let s = 0.1; s <= 2; s += 0.1) {
        const p = unitPrice(kind, { S: 100, K: 102, T: 7 / 365, sigma: s });
        expect(p).toBeGreaterThan(prev);
        prev = p;
      }
      prev = 0;
      for (let d = 1; d <= 90; d++) {
        const p = unitPrice(kind, { S: 100, K: 102, T: d / 365, sigma: 0.6 });
        expect(p).toBeGreaterThan(prev);
        prev = p;
      }
    }
  });

  it('deep in and out of the money', () => {
    const deep = { S: 1000, K: 100, T: 7 / 365, sigma: 0.5 };
    expect(callPrice(deep)).toBeCloseTo(900, 8);
    expect(putPrice(deep)).toBeCloseTo(0, 8);
    expect(hedgeTarget('up', 2, deep)).toBeCloseTo(2, 10);
    expect(hedgeTarget('down', 2, deep)).toBeCloseTo(0, 10);
    expect(hedgeTarget('both', 2, deep)).toBeCloseTo(2, 10);
    const out = { S: 10, K: 100, T: 7 / 365, sigma: 0.5 };
    expect(callPrice(out)).toBeCloseTo(0, 10);
    expect(putPrice(out)).toBeCloseTo(90, 8);
    expect(hedgeTarget('both', 2, out)).toBeCloseTo(-2, 10);
  });

  it('T to zero becomes intrinsic', () => {
    for (const S of [90, 100, 110]) {
      for (const T of [0, -1]) {
        const i = { S, K: 100, T, sigma: 0.5 };
        expect(callPrice(i)).toBe(Math.max(S - 100, 0));
        expect(putPrice(i)).toBe(Math.max(100 - S, 0));
      }
      const near = { S, K: 100, T: 1e-9, sigma: 0.5 };
      expect(callPrice(near)).toBeCloseTo(Math.max(S - 100, 0), 2);
    }
    expect(d1d2({ S: 100, K: 100, T: 0, sigma: 0.5 })).toEqual({ d1: 0, d2: 0 });
    expect(hedgeTarget('up', 1, { S: 101, K: 100, T: 0, sigma: 0.5 })).toBe(1);
    expect(hedgeTarget('up', 1, { S: 99, K: 100, T: 0, sigma: 0.5 })).toBe(0);
    expect(hedgeTarget('down', 1, { S: 99, K: 100, T: 0, sigma: 0.5 })).toBe(-1);
  });

  it('hedge is the derivative of the price', () => {
    for (const kind of ['up', 'down', 'both'] as const) {
      const i = { S: 100, K: 98, T: 14 / 365, sigma: 0.7 };
      const h = 1e-4;
      const num = (unitPrice(kind, { ...i, S: 100 + h }) - unitPrice(kind, { ...i, S: 100 - h })) / (2 * h);
      expect(hedgeTarget(kind, 1, i)).toBeCloseTo(num, 6);
    }
  });
});

describe('payoff', () => {
  it('each product', () => {
    expect(payoff('up', 2, 100, 10, 110)).toBe(10);
    expect(payoff('up', 2, 100, 10, 90)).toBe(-10);
    expect(payoff('down', 2, 100, 10, 90)).toBe(10);
    expect(payoff('down', 2, 100, 10, 110)).toBe(-10);
    expect(payoff('both', 2, 100, 10, 90)).toBe(10);
    expect(payoff('both', 2, 100, 10, 110)).toBe(10);
    expect(payoff('both', 2, 100, 10, 100)).toBe(-10);
  });
  it('curve has the requested samples and ends', () => {
    const c = payoffCurve('both', 2, 100, 10, 80, 120, 5);
    expect(c.map((p) => p.x)).toEqual([80, 90, 100, 110, 120]);
    expect(c.map((p) => p.y)).toEqual([30, 10, -10, 10, 30]);
    expect(payoffCurve('up', 1, 1, 1, 0, 2)).toHaveLength(81);
  });
});

it('yearsBetween', () => {
  expect(yearsBetween(0, MS_PER_YEAR)).toBe(1);
  expect(yearsBetween(10, 0)).toBe(0);
});
