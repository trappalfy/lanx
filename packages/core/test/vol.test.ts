import { describe, expect, it } from 'vitest';
import { HOURS_PER_YEAR, interpolateIv, nearestIv, pricingVol, realizedVol } from '../src';

describe('realized vol', () => {
  it('recovers a known volatility', () => {
    // Alternating +-x log returns have a known sample deviation.
    const x = 0.01;
    const closes = [100];
    for (let i = 0; i < 1000; i++) closes.push((closes[i] as number) * Math.exp(i % 2 ? -x : x));
    const v = realizedVol(closes, HOURS_PER_YEAR) as number;
    expect(v).toBeCloseTo(x * Math.sqrt((1000 / 999) * HOURS_PER_YEAR), 8);
  });
  it('rejects short or broken input', () => {
    expect(realizedVol([1, 2], 10)).toBeNull();
    expect(realizedVol([1, 0, 2], 10)).toBeNull();
    expect(realizedVol([0, 1, 2], 10)).toBeNull();
  });
});

describe('implied vol', () => {
  const chain = [
    { T: 0.02, strikes: [{ K: 90, iv: 0.8 }, { K: 100, iv: 0.6 }, { K: 110, iv: 0 }] },
    { T: 0.08, strikes: [{ K: 100, iv: 0.5 }] },
    { T: 0.04, strikes: [] },
    { T: 0, strikes: [{ K: 100, iv: 9 }] },
  ];
  it('picks the nearest strike with a quote', () => {
    expect(nearestIv(chain[0]!.strikes, 92)).toBe(0.8);
    expect(nearestIv(chain[0]!.strikes, 130)).toBe(0.6);
    expect(nearestIv([], 100)).toBeNull();
  });
  it('interpolates total variance and holds the edges flat', () => {
    expect(interpolateIv(chain, 100, 0.01)).toBe(0.6);
    expect(interpolateIv(chain, 100, 0.5)).toBe(0.5);
    const tv = (0.36 * 0.02 + 0.25 * 0.08) / 2;
    expect(interpolateIv(chain, 100, 0.05)).toBeCloseTo(Math.sqrt(tv / 0.05), 12);
    expect(interpolateIv([], 100, 0.05)).toBeNull();
  });
  it('floor then cushion', () => {
    expect(pricingVol(0.1, 1.2, 0.15)).toBeCloseTo(0.18, 12);
    expect(pricingVol(0.5, 1.2, 0.15)).toBeCloseTo(0.6, 12);
  });
});
