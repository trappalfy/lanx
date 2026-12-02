/** Manual read-only check against the live APIs: `npx tsx test/live.ts`. */
import { DEFAULT_CONFIG, sigmaFor } from '@lanx/core';
import { loadMarkets, loadSurface } from '../src';

const all = await loadMarkets({ dexes: ['xyz'], minVolume24h: 0, minLeverage: 1 });
for (const v of [0, 500_000, 1_000_000, 2_000_000, 5_000_000]) {
  const f = all.filter((m) => m.volume24h >= v && m.maxLeverage >= 5 && m.marginMode !== 'strictIsolated');
  const by: Record<string, number> = {};
  for (const m of f) by[m.cls] = (by[m.cls] ?? 0) + 1;
  console.log('volume >=', v, f.length, JSON.stringify(by));
}
console.log(all.slice(0, 14).map((m) => `${m.coin} ${m.maxLeverage}x ${Math.round(m.volume24h / 1e6)}M ${m.marginMode}`).join(' | '));
const now = Date.now();
for (const coin of ['BTC', 'ETH', 'SOL', 'HYPE', 'xyz:NVDA', 'xyz:SP500', 'xyz:GOLD']) {
  const s = await loadSurface(coin);
  const line = [1, 3, 7, 14, 30].map((d) => {
    const r = sigmaFor(s, now, 1, now + d * 86_400_000, DEFAULT_CONFIG);
    return `${d}d ${r ? (r.base * 100).toFixed(1) : '-'}`;
  });
  console.log(coin, s.source, 'rv30', s.base ? (s.base * 100).toFixed(1) : null, line.join(' '), 'expiries', s.chain.length, 'age s', Math.round((now - s.ts) / 1000));
}
