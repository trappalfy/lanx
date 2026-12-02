import { HOURS_PER_YEAR, realizedVol, type VolSurface } from '@lanx/core';
import { DERIVE_CURRENCY, loadDeriveChain } from './derive';
import { loadCandles, type FetchOpts } from './hl';

export interface VolOpts {
  hl?: FetchOpts;
  derive?: FetchOpts;
  now?: number;
  /** Longest expiry Lanx can offer. */
  maxDays?: number;
}

const HOUR = 3_600_000;

/** Realized 30d volatility from closed 1h candles. */
export async function realizedBase(coin: string, now: number, o: FetchOpts = {}): Promise<number | null> {
  const c = await loadCandles(coin, '1h', now - 30 * 24 * HOUR - HOUR, now, o);
  const closed = c.filter((x) => x.t + HOUR <= now).slice(-720);
  // A market with under ten days of history is not priced.
  if (closed.length < 240) return null;
  return realizedVol(closed.map((x) => x.c), HOURS_PER_YEAR);
}

/** Implied surface when Derive lists the market and answers, realized otherwise. */
export async function loadSurface(coin: string, o: VolOpts = {}): Promise<VolSurface> {
  const now = o.now ?? Date.now();
  const cur = DERIVE_CURRENCY[coin];
  const [base, chain] = await Promise.all([
    realizedBase(coin, now, o.hl),
    cur ? loadDeriveChain(cur, now, o.maxDays ?? 130, o.derive).catch(() => null) : Promise.resolve(null),
  ]);
  if (chain) return { coin, source: 'derive', ts: chain.ts, base, chain: chain.expiries };
  return { coin, source: 'realized', ts: now, base, chain: [] };
}
