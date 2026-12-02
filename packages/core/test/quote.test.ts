import { describe, expect, it } from 'vitest';
import { bandFor, budgetPresets, classFromCategory, configFromEnv, DEFAULT_CONFIG, ERR, minTradableBudget, quote, requiredUsdc, sizeCapFor, sizeDrifted, type MarketSpec } from '../src';

const btc: MarketSpec = { coin: 'BTC', dex: '', szDecimals: 5, maxLeverage: 40, cls: 'crypto', category: '' };
const nvda: MarketSpec = { coin: 'xyz:NVDA', dex: 'xyz', szDecimals: 3, maxLeverage: 10, cls: 'stocks', category: 'stocks' };
const base = { kind: 'up' as const, S: 100_000, K: 100_000, T: 7 / 365, sigma: 0.6, budget: 100, market: btc };
const cfg = DEFAULT_CONFIG;

describe('quote', () => {
  it('agrees with the brief example', () => {
    const r = quote(base, cfg);
    expect(r.error).toBeNull();
    expect(r.q).toBeCloseTo(0.030176, 6);
    expect(r.sizeX).toBeCloseTo(30.176, 2);
    expect(r.leverage).toBe(20);
    expect(r.maxLoss).toBe(100);
    expect(r.openFee).toBeCloseTo(1558.8 * 0.0005, 3);
    // Budget, margin for the full hedge at 20x, fees both ways, $2.
    expect(r.needs).toBeCloseTo(100 + 3017.6 / 20 + 3017.6 * 0.00095 * 2 + 2, 1);
  });
  it('caps size per market class', () => {
    expect(quote({ ...base, T: 1 / 365 }, cfg).error?.code).toBe('size_cap');
    expect(quote({ ...base, T: 1 / 365 }, cfg).error?.message).toBe(ERR.overLimit);
    expect(quote({ ...base, market: nvda, S: 150, K: 150 }, cfg).error?.code).toBe('size_cap');
    expect(sizeCapFor(cfg, btc)).toBe(60);
    expect(sizeCapFor(cfg, { ...btc, coin: 'SOL' })).toBe(40);
    expect(sizeCapFor(cfg, nvda)).toBe(15);
    expect(sizeCapFor(cfg, { ...nvda, category: 'indices' })).toBe(60);
    expect(sizeCapFor(cfg, { ...nvda, category: 'commodities' })).toBe(30);
  });
  it('a market in the indices tab does not get the indices cap by being there', () => {
    // Leveraged funds without a category and currencies share the tab.
    for (const category of ['', 'fx', 'preipo']) expect(sizeCapFor(cfg, { ...nvda, category })).toBe(15);
    // A category never lifts a main dex market.
    expect(sizeCapFor(cfg, { ...btc, coin: 'SOL', category: 'indices' })).toBe(40);
  });
  it('the band is wider for Both, and the minimum budget follows it', () => {
    expect([bandFor(cfg, 'up'), bandFor(cfg, 'down'), bandFor(cfg, 'both')]).toEqual([0.1, 0.1, 0.15]);
    const wide = quote({ ...base, kind: 'both', T: 90 / 365, sigma: 1.5 }, cfg);
    expect(0.15 * (wide.minBudget / wide.unitPrice) * base.S).toBeGreaterThanOrEqual(10);
    expect(0.15 * ((wide.minBudget - 1) / wide.unitPrice) * base.S).toBeLessThan(10);
  });
  it('enforces the budget limits', () => {
    expect(quote({ ...base, budget: 19 }, cfg).error?.code).toBe('budget_min');
    expect(quote({ ...base, budget: 1001 }, cfg).error?.code).toBe('budget_max');
  });
  it('asks for more when a rebalance would be under $10', () => {
    const r = quote({ ...base, T: 90 / 365, sigma: 1.5, budget: 20 }, cfg);
    expect(r.error?.code).toBe('budget_small');
    expect(r.error?.message).toBe(ERR.tooSmall(r.minBudget));
    expect(bandFor(cfg, 'up') * (r.minBudget / r.unitPrice) * base.S).toBeGreaterThanOrEqual(10);
  });
  it('the lot can set the minimum too', () => {
    const coarse: MarketSpec = { ...nvda, szDecimals: 0 };
    expect(minTradableBudget(10, 100, 0, 0.05, cfg)).toBe(200);
    expect(quote({ ...base, market: coarse, S: 100, K: 100, T: 30 / 365, sigma: 0.9, budget: 30 }, cfg).error?.code).toBe('budget_small');
  });
  it('rejects strikes outside 90 to 110%', () => {
    expect(quote({ ...base, K: 89_000 }, cfg).error?.code).toBe('strike_range');
    expect(quote({ ...base, K: 111_000 }, cfg).error?.code).toBe('strike_range');
    expect(quote({ ...base, K: 110_010, T: 30 / 365 }, cfg).error).toBeNull();
  });
  it('rejects nonsense', () => {
    for (const bad of [{ T: 0 }, { S: 0 }, { K: 0 }, { sigma: 0 }, { budget: 0 }])
      expect(quote({ ...base, ...bad }, cfg).error?.code).toBe('bad_input');
  });
});

it('required USDC', () => {
  expect(requiredUsdc(100, 0, 20, cfg)).toBe(102);
});

it('size drift', () => {
  expect(sizeDrifted(30, 30.5, 0.02)).toBe(false);
  expect(sizeDrifted(30, 30.7, 0.02)).toBe(true);
  expect(sizeDrifted(30, 29.3, 0.02)).toBe(true);
  expect(sizeDrifted(0, 29.3, 0.02)).toBe(true);
});

describe('messages are the ones in the brief', () => {
  it('copy', () => {
    expect(ERR.notEnough('12.40')).toBe('Not enough free USDC on Hyperliquid. Add $12.40 or lower the budget.');
    expect(ERR.alreadyHeld('BTC')).toBe('You already hold BTC on this account. Close it first or use another wallet.');
    expect(ERR.attention('BTC')).toBe('Your position on BTC changed outside Lanx. Close it or resync.');
    expect(ERR.keyExpires(12)).toBe('Your trading key expires in 12 days. Renew');
    expect(ERR.belowMin(20)).toContain('$20');
    expect(ERR.aboveMax(1000)).toContain('$1000');
  });
});

describe('config', () => {
  it('defaults and overrides', () => {
    expect(configFromEnv({})).toEqual(DEFAULT_CONFIG);
    const c = configFromEnv({ VOL_CUSHION: '1.3', SHRINK_LEVELS: '0.6, 0.8', LANX_BUILDER_FEE_F: '50', MAX_BUDGET_USD: ' ', SIZE_CAP_XYZ: '20', SIZE_CAP_XYZ_INDICES: '50', SIZE_CAP_XYZ_COMMODITIES: '25', REBALANCE_BAND: '0.08', REBALANCE_BAND_BOTH: '0.2' });
    expect(c.volCushion).toBe(1.3);
    expect(c.shrinkLevels).toEqual([0.6, 0.8]);
    expect(c.lanxFee).toBeCloseTo(0.0005, 12);
    expect(c.maxBudgetUsd).toBe(1000);
    expect(c.sizeCap).toMatchObject({ xyz: 20, xyzIndices: 50, xyzCommodities: 25 });
    expect(c.rebalanceBand).toEqual({ single: 0.08, both: 0.2 });
    expect(() => configFromEnv({ VOL_CUSHION: 'x' })).toThrow();
    expect(() => configFromEnv({ SHRINK_LEVELS: '0.7,x' })).toThrow();
  });
  it('market classes', () => {
    expect(classFromCategory('', undefined)).toBe('crypto');
    expect(classFromCategory('xyz', 'stocks')).toBe('stocks');
    expect(classFromCategory('xyz', 'stock')).toBe('stocks');
    expect(classFromCategory('xyz', 'preipo')).toBe('stocks');
    expect(classFromCategory('xyz', 'commodities')).toBe('commodities');
    expect(classFromCategory('xyz', 'crypto')).toBe('crypto');
    expect(classFromCategory('xyz', 'FX')).toBe('indices');
  });
});

describe('budget presets', () => {
  it('are the usual four at the usual limits, and only what the limits allow otherwise', () => {
    expect(budgetPresets(DEFAULT_CONFIG)).toEqual([20, 50, 100, 250]);
    expect(budgetPresets({ minBudgetUsd: 5, maxBudgetUsd: 50 })).toEqual([5, 10, 20, 50]);
    expect(budgetPresets({ minBudgetUsd: 30, maxBudgetUsd: 40 })).toEqual([30]);
  });
});
