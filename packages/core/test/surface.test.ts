import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, sigmaFor, type VolSurface } from '../src';

const now = Date.UTC(2026, 11, 2);
const day = 86_400_000;
const derive: VolSurface = {
  coin: 'BTC', source: 'derive', ts: now, base: 0.4,
  chain: [
    { expiry: now + 5 * day, strikes: [{ m: 0.95, iv: 0.6 }, { m: 1, iv: 0.5 }] },
    { expiry: now + 20 * day, strikes: [{ m: 1, iv: 0.45 }] },
  ],
};

describe('sigmaFor', () => {
  it('uses the implied chain with the cushion', () => {
    const r = sigmaFor(derive, now, 1, now + 5 * day, DEFAULT_CONFIG)!;
    expect(r.source).toBe('derive');
    expect(r.base).toBeCloseTo(0.5, 12);
    expect(r.sigma).toBeCloseTo(0.6, 12);
    expect(sigmaFor(derive, now, 0.93, now + 5 * day, DEFAULT_CONFIG)!.base).toBe(0.6);
  });
  it('falls back to realized', () => {
    const r = sigmaFor({ ...derive, chain: [] }, now, 1, now + day, DEFAULT_CONFIG)!;
    expect(r.source).toBe('realized');
    expect(r.sigma).toBeCloseTo(0.48, 12);
    const only = sigmaFor({ ...derive, source: 'realized', base: 0.05 }, now, 1, now + day, DEFAULT_CONFIG)!;
    expect(only.sigma).toBeCloseTo(0.18, 12);
  });
  it('has no answer without data or after expiry', () => {
    expect(sigmaFor({ ...derive, source: 'realized', base: null }, now, 1, now + day, DEFAULT_CONFIG)).toBeNull();
    expect(sigmaFor(derive, now, 1, now, DEFAULT_CONFIG)).toBeNull();
  });
});
