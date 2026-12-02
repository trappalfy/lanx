import { describe, expect, it } from 'vitest';
import { parseMarkets } from '../src/hl';

const ctx = { markPx: '100', oraclePx: '101', midPx: null, prevDayPx: '99', funding: '0.00001', dayNtlVlm: '5000000', openInterest: '10' };

describe('parseMarkets', () => {
  it('skips delisted and unpriced markets without shifting asset ids', () => {
    const out = parseMarkets(
      'xyz',
      1,
      [
        {
          universe: [
            { name: 'xyz:OLD', szDecimals: 2, maxLeverage: 10, isDelisted: true },
            { name: 'xyz:NVDA', szDecimals: 3, maxLeverage: 10, marginMode: 'noCross', growthMode: 'enabled' },
            { name: 'xyz:ZERO', szDecimals: 3, maxLeverage: 10 },
            { name: 'xyz:GOLD', szDecimals: 4, maxLeverage: 20, onlyIsolated: true },
          ],
        },
        [ctx, ctx, { ...ctx, markPx: '0' }, ctx],
      ],
      new Map([['xyz:NVDA', 'stocks']]),
    );
    expect(out.map((m) => [m.coin, m.symbol, m.asset, m.cls, m.category, m.marginMode, m.growthMode])).toEqual([
      ['xyz:NVDA', 'NVDA', 110_001, 'stocks', 'stocks', 'noCross', true],
      // No category on Hyperliquid: shown somewhere, but with an empty risk class.
      ['xyz:GOLD', 'GOLD', 110_003, 'indices', '', 'noCross', false],
    ]);
    expect(out[0]).toMatchObject({ mark: 100, oracle: 101, mid: null, openInterest: 1000 });
  });

  it('main dex ids are plain indexes', () => {
    const out = parseMarkets('', 0, [{ universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] }, [ctx]], new Map());
    expect(out[0]).toMatchObject({ coin: 'BTC', asset: 0, cls: 'crypto', marginMode: 'cross' });
  });
});
