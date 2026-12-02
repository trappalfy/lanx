import { describe, expect, it } from 'vitest';
import { loadAccount, loadAgents, loadBuilderApproval, loadCandles, loadMarkets, loadSurface } from '../src/index';

/** Read-only checks of the public APIs: `INTEGRATION=1 pnpm test`. */
const ADDR = '0x000000000000000000000000000000000000dead';

describe.skipIf(!process.env.INTEGRATION)('public APIs', () => {
  it('Hyperliquid: markets of both dexes with the facts the engine needs', async () => {
    const m = await loadMarkets();
    const btc = m.find((x) => x.coin === 'BTC');
    expect(btc).toMatchObject({ asset: 0, dex: '', szDecimals: 5 });
    const xyz = m.filter((x) => x.dex === 'xyz');
    expect(xyz.length).toBeGreaterThan(3);
    for (const x of xyz) expect(x.asset).toBeGreaterThanOrEqual(110_000);
    for (const x of m) expect(x.mark > 0 && x.maxLeverage >= 5 && x.szDecimals >= 0).toBe(true);
  }, 20_000);
  it('Hyperliquid: candles and account reads', async () => {
    const now = Date.now();
    expect((await loadCandles('BTC', '1h', now - 6 * 3_600_000, now)).length).toBeGreaterThan(3);
    expect(await loadAccount(ADDR, 'xyz')).toMatchObject({ positions: [] });
    expect(await loadBuilderApproval(ADDR, ADDR)).toBe(0);
    expect(Array.isArray(await loadAgents(ADDR))).toBe(true);
  }, 20_000);
  it('Derive: an implied surface for BTC, realized for the rest', async () => {
    const b = await loadSurface('BTC', { maxDays: 90 });
    expect(b.source).toBe('derive');
    expect(b.chain.length).toBeGreaterThan(2);
    expect((await loadSurface('xyz:NVDA', { maxDays: 90 })).source).toBe('realized');
  }, 30_000);
});
