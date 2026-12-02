import { describe, expect, it } from 'vitest';
import { causeOf, easeOut, frameAt, type Tween } from '@/components/payoff/useRaysTween';
import type { RaysScene } from '@/components/payoff/raysLayout';

const scene = (values: number[], over: Partial<RaysScene> = {}): RaysScene => ({
  kind: 'up', coin: 'BTC', n: values.length, stepPct: 1, range: 0.02, prices: values.map((_, i) => 100 + i), values, yMax: 10, yMin: -10, breakevens: [101], ticks: [0], ...over,
});
const A = scene([1, 2, 3, 4, 5]);
const B = scene([-1, -2, -3, -4, -5], { kind: 'down', yMax: 20, yMin: -5 });
const tween = (cause: Tween['cause'], reduced = false): Tween => ({ cause, reduced, from: { values: A.values, yMax: A.yMax, yMin: A.yMin, bars: 1, base: 1, marks: 1 }, to: B, t0: 0 });

describe('easeOut', () => {
  it('is the curve cubic-bezier(.16,1,.3,1)', () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    // Points of the curve at u = 0.5 and u = 0.8.
    expect(easeOut(0.2975)).toBeCloseTo(0.875, 5);
    expect(easeOut(0.64256)).toBeCloseTo(0.992, 5);
    for (let t = 0; t < 1; t += 0.05) expect(easeOut(t + 0.05)).toBeGreaterThanOrEqual(easeOut(t));
  });
});

describe('causeOf', () => {
  it('names what changed', () => {
    expect(causeOf(null, A)).toBe('enter');
    expect(causeOf(A, B)).toBe('kind');
    expect(causeOf(A, scene([1, 2, 3, 4, 6]))).toBe('live');
    expect(causeOf(A, { ...A, stepPct: 2 })).toBe('range');
    expect(causeOf(A, { ...B, stepPct: 2 })).toBe('range');
    expect(causeOf(A, { ...A, coin: 'ETH' })).toBe('range');
    expect(causeOf(A, scene([1, 2, 3]))).toBe('snap');
  });
});

describe('frameAt', () => {
  it('grows bars from the zero line, the middle first', () => {
    const f0 = frameAt(tween('enter'), 0);
    expect(f0.values).toEqual([0, 0, 0, 0, 0].map(() => expect.closeTo(0, 12)));
    expect(f0.yMax).toBe(20);
    const f = frameAt(tween('enter'), 30);
    expect(Math.abs((f.values[2] as number) / -3)).toBeGreaterThan(Math.abs((f.values[1] as number) / -2));
    expect(f.values[0]).toBeCloseTo(0, 12); // 36 ms away from the middle
    expect(f.minH(0)).toBe(0);
    expect(frameAt(tween('enter'), 300).marks).toBe(0);
    expect(frameAt(tween('enter'), 400).marks).toBeCloseTo(0.5, 10);
    expect(frameAt(tween('enter'), 735).done).toBe(false);
    const end = frameAt(tween('enter'), 736);
    expect(end.done).toBe(true);
    expect(end.values).toEqual(B.values);
  });

  it('spreads a change of product from the middle', () => {
    const f = frameAt(tween('kind'), 20);
    expect(f.values[0]).toBe(1);
    expect(f.values[2]).toBeLessThan(3);
    expect(f.yMax).toBeGreaterThan(10);
    expect(frameAt(tween('kind'), 548)).toMatchObject({ done: true, values: B.values, yMax: 20, yMin: -5, bars: 1, marks: 1 });
  });

  it('moves all bars together on a price tick', () => {
    const f = frameAt(tween('live'), 60);
    expect((f.values[0] as number) / (f.values[4] as number)).toBeCloseTo(1 / 5, 10);
    expect(f.marks).toBe(1);
    expect(frameAt(tween('live'), 300).done).toBe(true);
  });

  it('fades the old range out before the new one grows', () => {
    const a = frameAt(tween('range'), 150);
    expect(a.values).toEqual(A.values);
    expect(a.bars).toBeCloseTo(0.5, 10);
    expect(a.yMax).toBe(10);
    const b = frameAt(tween('range'), 301);
    expect(b.bars).toBe(1);
    expect(b.yMax).toBe(20);
    expect(Math.abs(b.values[4] as number)).toBeLessThan(0.5);
    expect(frameAt(tween('range'), 700)).toMatchObject({ done: true, values: B.values });
  });

  it('does not move anything with reduced motion', () => {
    for (const cause of ['enter', 'kind', 'range', 'live'] as const) expect(frameAt(tween(cause, true), 0).values).toEqual(B.values);
    expect(frameAt(tween('kind', true), 75).bars).toBeCloseTo(0.5, 10);
    expect(frameAt(tween('kind', true), 150).done).toBe(true);
    expect(frameAt(tween('live', true), 0).done).toBe(true);
    expect(frameAt(tween('enter', true), 0)).toMatchObject({ done: true, marks: 1, bars: 1 });
  });
});
