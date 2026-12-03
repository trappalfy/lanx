import { describe, expect, it } from 'vitest';
import { drawable, raysLayout, raysScene } from '@/components/payoff/raysLayout';
import { productDemo } from '@/components/site/productDemo';

const values = (k: 'up' | 'down' | 'both') => raysScene(productDemo(k), 17).values;

describe('productDemo', () => {
  it('draws the mini rays, with no labels', () => {
    for (const k of ['up', 'down', 'both'] as const) {
      expect(productDemo(k).variant).toBe('mini');
      expect(drawable(productDemo(k))).toBe(true);
    }
  });

  it('is drawn 120 px tall to fill the card, bars inside', () => {
    const i = productDemo('both');
    const l = raysLayout(i, raysScene(i, 17), 300);
    expect(l.height).toBe(120);
    expect(l.plotBottom).toBe(114);
    expect(l.y0).toBeGreaterThan(6);
    expect(l.y0).toBeLessThan(114);
  });

  it('up gains only above the price and loses the budget below it', () => {
    const v = values('up');
    expect(v.slice(0, 9).every((x) => x === -100)).toBe(true);
    expect(v[16]).toBeGreaterThan(0);
  });

  it('down mirrors up', () => {
    const v = values('down');
    expect(v.slice(8).every((x) => x === -100)).toBe(true);
    expect(v[0]).toBeGreaterThan(0);
  });

  it('both gains at either edge and loses the budget in the middle', () => {
    const v = values('both');
    expect(v[0]).toBeGreaterThan(0);
    expect(v[16]).toBeGreaterThan(0);
    expect(v[8]).toBe(-100);
  });
});
