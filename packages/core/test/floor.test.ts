import { describe, expect, it } from 'vitest';
import { backstopPrice, budgetUsed, floorHit, marginTarget, optionSize, positionLoss, positionPnl, rebalanceDelta, shrinksReached, shrunkSize, tradableDelta, unitPrice } from '../src';

describe('loss', () => {
  it('adds every part', () => {
    const p = { realized: -30, unrealized: -20, fees: 4, funding: -1 };
    expect(positionPnl(p)).toBe(-55);
    expect(positionLoss(p)).toBe(55);
    expect(budgetUsed(55, 100)).toBe(0.55);
    expect(budgetUsed(-5, 100)).toBe(0);
    expect(budgetUsed(120, 100)).toBe(1);
  });
});

describe('floor and shrink', () => {
  it('closes at 97%', () => {
    expect(floorHit(96.99, 100, 0.97)).toBe(false);
    expect(floorHit(97, 100, 0.97)).toBe(true);
  });
  it('levels fire once, in order, and a gap takes both', () => {
    const L = [0.7, 0.9];
    expect(shrinksReached(69.9, 100, L, 0)).toBe(0);
    expect(shrinksReached(70, 100, L, 0)).toBe(1);
    expect(shrinksReached(71, 100, L, 1)).toBe(1);
    expect(shrinksReached(50, 100, L, 1)).toBe(1);
    expect(shrinksReached(90, 100, L, 1)).toBe(2);
    expect(shrinksReached(95, 100, L, 0)).toBe(2);
  });
  it('exact replication keeps the size, worse replication shrinks it', () => {
    const open = { S: 100, K: 100, T: 7 / 365, sigma: 0.6 };
    const q = optionSize(100, unitPrice('up', open));
    const later = { S: 97, K: 100, T: 3 / 365, sigma: 0.6 };
    const exactLoss = 100 - q * unitPrice('up', later);
    expect(shrunkSize('up', q, 100, exactLoss, later)).toBeCloseTo(q, 8);
    expect(shrunkSize('up', q, 100, exactLoss + 5, later)).toBeLessThan(q);
    expect(shrunkSize('up', q, 100, exactLoss - 5, later)).toBe(q);
    expect(shrunkSize('up', q, 100, 130, later)).toBe(0);
  });
});

describe('backstop', () => {
  it('long and short', () => {
    expect(backstopPrice(100, 2, 100, 40, 10)).toBe(70);
    expect(backstopPrice(100, -2, 100, 40, 10)).toBe(130);
  });
  it('is skipped for a tiny hedge or a price below zero', () => {
    expect(backstopPrice(100, 0.05, 100, 0, 10)).toBeNull();
    expect(backstopPrice(100, 0.5, 100, 0, 10)).toBeNull();
  });
  it('loses exactly the budget at the stop', () => {
    const S = 60_000;
    const h = 0.0123;
    const px = backstopPrice(S, h, 100, 12, 10) as number;
    expect(12 + (S - px) * h).toBeCloseTo(100, 8);
  });
});

describe('rebalance', () => {
  const base = { target: 1, held: 1, q: 1, mark: 1000, szDecimals: 3, band: 0.05, minOrderUsd: 10 };
  it('stays inside the band', () => {
    expect(rebalanceDelta({ ...base, held: 0.951 })).toBe(0);
    expect(rebalanceDelta({ ...base, held: 0.9499 })).toBe(0.05);
    expect(rebalanceDelta({ ...base, held: 1.2 })).toBe(-0.2);
  });
  it('drops orders under the minimum', () => {
    expect(rebalanceDelta({ ...base, held: 0.9, mark: 50 })).toBe(0);
    expect(tradableDelta(0.0004, 1e6, 3, 10)).toBe(0);
    expect(tradableDelta(-0.0126, 1000, 3, 10)).toBe(-0.013);
  });
});

describe('margin keeps liquidation beyond the stop', () => {
  it('covers what is left of the budget and the maintenance margin', () => {
    expect(marginTarget({ budget: 100, loss: 40, hedgeNotional: 2000, maxLeverage: 20 })).toBe(60 + 50);
    expect(marginTarget({ budget: 100, loss: 140, hedgeNotional: 0, maxLeverage: 20 })).toBe(0);
  });
  it('counts the maintenance margin at the stop price, where a short needs more', () => {
    expect(marginTarget({ budget: 100, loss: 40, hedgeNotional: -2000, maxLeverage: 20 })).toBe(60 + 2060 / 40);
  });
  it('holds for both sides, at every size and leverage', () => {
    for (const side of [1, -1]) for (const [S, q, maxLeverage] of [[59_500, 0.0026, 40], [4000, 0.04, 20], [150, 8, 10], [2, 400, 3]] as const) for (const loss of [0, 4, 9]) {
      const h = side * q;
      const margin = marginTarget({ budget: 10, loss, hedgeNotional: h * S, maxLeverage });
      const stop = backstopPrice(S, h, 10, loss, 0) as number;
      // Hyperliquid liquidates when equity falls below |size| * price / (2 * max leverage).
      const equityAtStop = margin + h * (stop - S);
      expect(equityAtStop).toBeGreaterThanOrEqual((q * stop) / (2 * maxLeverage) - 1e-9);
    }
  });
});
